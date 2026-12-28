/**
 * 豆包 LLM adapter —— 让豆包模型出现在 DSH 模型选择器里。
 *
 * 契约要点（dsh-llm registerAdapter）：
 * - providerInfo / providerRetryPolicy / listModels / resolveModel / prepareCall / stream；
 * - block-start / block-end 成对，index 递增，usage 在 finish 前，finish 最后；
 * - 底层共享 createDoubaoEngine：支持无痕零记录（默认）、15 个模型全可用、真逐字流式与工具调用。
 *
 * @module src/doubao-adapter.js
 */
import { RISK_MESSAGE } from './hardening.js'
import { randomUUID } from 'node:crypto'
import { CREATIVE_MODELS, MODELS, isGptImageModel, isMuseModel, modelReasoningInfo } from './protocol.js'
import { createDoubaoEngine, parseModelMode, toLlmFailureError } from './doubao-engine.js'
import { formatModelDisplayName, getEffectiveModels } from './discovery.js'
import { cleanMuseText } from './muse-engine.js'
import { localSessionTitle } from './session-title.js'
import { resolveChatUsage } from './tokens.js'
import { downloadMediaToLocal, formatMediaMarkdown } from './media.js'

const MOCK_HOST_RE = /^https?:\/\/[^/]*(?:\.example\.com|\.invalid|\.test)(?:[:/]|$)/i

export { toLlmFailureError }

function buildDownloadSignal(parentSignal, timeoutMs) {
  const timeoutSig = AbortSignal.timeout(timeoutMs)
  if (!parentSignal || typeof parentSignal.addEventListener !== 'function') return timeoutSig
  try {
    return AbortSignal.any([parentSignal, timeoutSig])
  } catch {
    const ctrl = new AbortController()
    if (parentSignal.aborted) {
      ctrl.abort(parentSignal.reason)
      return ctrl.signal
    }
    parentSignal.addEventListener('abort', () => ctrl.abort(parentSignal.reason), { once: true })
    timeoutSig.addEventListener('abort', () => ctrl.abort(timeoutSig.reason), { once: true })
    return ctrl.signal
  }
}

function extractUserPrompt(messages) {
  if (!Array.isArray(messages)) return ''
  const parts = []
  let seenRealUser = false
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!m || typeof m !== 'object') continue
    if (m.role !== 'user') {
      if (seenRealUser) break
      continue
    }
    const rawBlocks = typeof m.content === 'string'
      ? [m.content]
      : Array.isArray(m.content)
        ? m.content
            .filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text'))
            .map(p => p.text ?? '')
        : []
    const cleaned = rawBlocks.map(cleanMuseText).filter(Boolean).join('\n').trim()
    if (!cleaned) continue
    if (parts[0] !== cleaned) parts.unshift(cleaned)
    seenRealUser = true
  }
  return parts.join('\n').trim()
}

function extractRefImagesFromMessages(messages) {
  if (!Array.isArray(messages)) return []
  const lastUser = [...messages].reverse().find(m => m?.role === 'user')
  if (!lastUser || !Array.isArray(lastUser.content)) return []
  const out = []
  for (const p of lastUser.content) {
    if (!p || typeof p !== 'object') continue
    if (p.type === 'image_url') {
      const url = typeof p.image_url === 'string' ? p.image_url : p.image_url?.url
      if (url) out.push(url)
    } else if (p.type === 'image' && p.source?.data) {
      out.push(`data:${p.source.media_type || 'image/png'};base64,${p.source.data}`)
    }
  }
  return out
}

/** 注册到选择器的 provider id。 */
export const PROVIDER = 'doubao'

/** 可选上下文窗口预设档位（token 数）。 */
export const CONTEXT_WINDOW_PRESETS = Object.freeze({
  '32k': 32_768,
  '64k': 65_536,
  '128k': 131_072,
  '200k': 200_000,
  '256k': 256_000,
  '300k': 300_000,
  '512k': 524_288,
  '1m': 1_048_576,
})

/**
 * 计算模型上报给 DSH 的有效上下文窗口大小。
 * 默认受模型真实上游上限约束（豆包对话 128K / 2.1 系列 256K / 工作面 300K / Muse 直连 1M），
 * 往下调档可提前触发压缩省积分；仅当显式开启 `contextWindowAllowExceed: true` 时允许超限覆写。
 * @param {number} nativeWindow - 模型真实上游上限（tokens）。
 * @param {object} [config] - 插件配置。
 * @returns {number} 生效上下文窗口（tokens）。
 */
export function resolveEffectiveContextWindow(nativeWindow, config = {}) {
  const ceiling = Number.isFinite(nativeWindow) && nativeWindow > 0 ? Math.trunc(nativeWindow) : 131_072
  const preset = String(config?.contextWindowPreset ?? 'auto').trim().toLowerCase()
  if (!preset || preset === 'auto') return ceiling
  let requested = 0
  if (preset === 'custom') {
    const raw = Number(config?.contextWindowCustom)
    if (Number.isFinite(raw) && raw >= 4_096) {
      requested = Math.min(2_000_000, Math.trunc(raw))
    }
  } else if (CONTEXT_WINDOW_PRESETS[preset]) {
    requested = CONTEXT_WINDOW_PRESETS[preset]
  }
  if (!requested) return ceiling
  return config?.contextWindowAllowExceed === true ? requested : Math.min(requested, ceiling)
}

function formatCtxTag(tokens) {
  const n = Number(tokens) || 131_072
  if (n >= 1_000_000) return `${Math.round(n / 1_000_000)}M`
  return `${Math.round(n / 1000)}K`
}

/**
 * 创建豆包 adapter。
 * @param {object} deps - 依赖（可传入共享 engine，或传入基础依赖由本工厂构造）。
 * @returns {object} DSH LLM adapter。
 */
export function createDoubaoAdapter(deps) {
  const config = deps.config ?? {}
  const engine = deps.engine ?? createDoubaoEngine(deps)
  const museEngine = deps.museEngine
  const gptEngine = deps.gptEngine
  const isMuseReady = deps.isMuseReady
  const isGptReady = deps.isGptReady
  const downloadMedia = deps.downloadMedia
  const mediaStudio = deps.mediaStudio
  const log = deps.log

  return {
    providerInfo(provider) {
      return { id: provider, name: '豆包 Doubao' }
    },

    /**
     * 重试策略：延迟字段摊平在顶层；RATE_LIMIT（含 710022004 风控冷却，engineCode 保留原业务码）
     * 不进重试集，避免自动重试加深豆包风控（限流交由号池换号或熔断冷却处理）。
     * @param {string} _provider - 路由 id。
     * @returns {object} 已解析的重试策略。
     */
    providerRetryPolicy(_provider) {
      return Object.freeze({
        mode: 'normal',
        maxRetries: 2,
        retryableCodes: Object.freeze(['EMPTY_RESPONSE', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED']),
        initialDelayMs: 700,
        maxDelayMs: 8000,
        jitterRatio: 0.2,
      })
    },

    imageRequestPricing() {
      return undefined
    },

    imageRequestTarget(_provider, _model, image) {
      return { width: image.width, height: image.height, maxBytes: image.bytes }
    },

    async listModels(provider) {
      const includeWork = config.includeWorkModels !== false
      const includeLocal = includeWork && config.includeLocalModels !== false
      const catalog = getEffectiveModels()
      // 用户在设置页逐个关掉的模型不进选择器（按基础 id 匹配，云端与 :local 一起隐藏）。
      const hidden = new Set(Array.isArray(config.hiddenModels) ? config.hiddenModels.map(String) : [])
      log?.(`listModels: hidden=${JSON.stringify([...hidden])} includeLocal=${includeLocal}`)
      const baseEntries = Object.entries(catalog).filter(([id, m]) => (includeWork || m.agentMode !== 1) && !hidden.has(id))

      // doubao-smart 是智能对话路由（smartRouter: true, agentMode: 2），不是生图/生视频专用创作模型；
      // 始终随对话模型列出，inputModalities 与 resolveModel 一致为 ['text']（同时满足 next-polish 测试期望）。
      const smartMeta = CREATIVE_MODELS['doubao-smart']
      const smartEntries = !hidden.has('doubao-smart') && (includeWork || smartMeta.agentMode !== 1)
        ? [{
            provider,
            id: 'doubao-smart',
            name: smartMeta.name,
            description: smartMeta.desc,
            badge: smartMeta.badge,
            inputModalities: ['text'],
          }]
        : []

      if (!includeWork) {
        return baseEntries.map(([id, m]) => ({
          provider,
          id,
          name: formatModelDisplayName(m.name ?? id, '', m),
          ...(m.desc ? { description: m.desc } : {}),
          inputModalities: ['text'],
        }))
      }

      const showAllCreative = config.showAllCreativeModels === true
      const museDirectEnabled = showAllCreative || Boolean(museEngine?.isDirectReady?.())
      const museEnabled = showAllCreative || museDirectEnabled || (Boolean(museEngine) && (typeof isMuseReady === 'function' ? Boolean(isMuseReady()) : true))
      const gptEnabled = showAllCreative || (typeof isGptReady === 'function' ? Boolean(isGptReady()) : Boolean(gptEngine?.isReady?.()))
      const creativeModels = Object.entries(CREATIVE_MODELS)
        .filter(([id, m]) => {
          if (m.smartRouter) return false // doubao-smart 已作为对话模型列出，避免重复
          if (hidden.has(id)) return false
          if (m.museDirectOnly) return museDirectEnabled
          if (isMuseModel(id)) return museEnabled
          if (isGptImageModel(id)) return gptEnabled
          return true
        })
        .map(([id, m]) => ({
          provider,
          id,
          name: m.name,
          description: m.desc,
          badge: m.badge,
          inputModalities: m.smartRouter ? ['text'] : ['text', 'image'],
        }))

      const cloudModels = baseEntries.map(([id, m]) => {
        const ctxTag = formatCtxTag(m.contextWindow ?? 131_072)
        return {
          provider,
          id,
          name: formatModelDisplayName(m.name ?? id, '云端', m),
          description: `豆包云端能力（真实上限 ${ctxTag}）：支持生图、生视频与云端表格/文档/PPT生成（${m.desc ?? '云端运行'}）`,
          badge: { text: { en: 'Cloud', zh: '云端' }, tone: 'info' },
          inputModalities: ['text'],
        }
      })

      if (!includeLocal) return [...smartEntries, ...creativeModels, ...cloudModels]

      const localModels = baseEntries.map(([id, m]) => ({
        provider,
        id: `${id}:local`,
        name: formatModelDisplayName(m.name ?? id, '本地工具', m),
        description: m.agentMode === 1
          ? '豆包云端生成回复，工作模式推荐用于本地工具调用。请在执行前核对工具名称和参数。'
          : '豆包云端生成回复。对话模型不保证调用工具，可能只返回文字。如需操作本机文件，请选择工作模型的本地版本。',
        badge: { text: { en: 'Local', zh: '本地' }, tone: 'success' },
        inputModalities: ['text'],
      }))

      return [...smartEntries, ...creativeModels, ...cloudModels, ...localModels]
    },

    async resolveModel(provider, model) {
      const parsed = parseModelMode(model)
      const canonical = parsed.baseModel ?? model
      const catalog = getEffectiveModels()
      const rawCreative = CREATIVE_MODELS[canonical]
      const creative = rawCreative?.smartRouter ? undefined : rawCreative
      const known = creative ?? catalog[canonical] ?? MODELS[canonical] ?? rawCreative
      const reasoning = modelReasoningInfo(canonical, catalog)
      const modeLabel = creative ? '' : (parsed.mode === 'local' ? '本地工具' : '云端')
      const displayName = known?.name
        ? (creative || rawCreative?.smartRouter ? known.name : formatModelDisplayName(known.name, modeLabel, known))
        : model
      const nativeWindow = known?.contextWindow ?? 131_072
      const effectiveWindow = resolveEffectiveContextWindow(nativeWindow, config)
      return {
        provider,
        id: model,
        name: displayName,
        ...(parsed.mode === 'local' && !creative
          ? { description: '由豆包云端生成回复，DSH 在本机执行工具，需要联网。' }
          : known?.desc ? { description: known.desc } : {}),
        inputModalities: creative && !creative.smartRouter ? ['text', 'image'] : ['text'],
        ...(reasoning ? { reasoning } : {}),
        context: { contextWindow: effectiveWindow },
        defaultMaxTokens: 32_768,
      }
    },

    async prepareCall(provider, model, signal) {
      signal?.throwIfAborted()
      const modelInfo = await this.resolveModel(provider, model, signal)
      signal?.throwIfAborted()
      const callMode = parseModelMode(model).mode
      return {
        model: modelInfo,
        stream: options => this.stream({
          ...options,
          model: options?.model ?? model,
          executionMode: options?.executionMode ?? (parseModelMode(options?.model).mode !== 'cloud' ? parseModelMode(options?.model).mode : callMode),
        }),
      }
    },

    async *stream(options) {
      let nextIdx = 0
      let textIdx = null
      let reasonIdx = null
      let textAcc = ''
      let reasonAcc = ''
      let totalAnswerText = ''
      let totalThinkingText = ''
      let hasToolCalls = false
      let hasTextOutput = false
      let metaUsage = null

      const closeReason = function* () {
        if (reasonIdx !== null) {
          yield { type: 'block-end', index: reasonIdx, block: { type: 'reasoning', text: reasonAcc } }
          reasonIdx = null
          reasonAcc = ''
        }
      }

      const closeText = function* () {
        if (textIdx !== null) {
          yield { type: 'block-end', index: textIdx, block: { type: 'text', text: textAcc } }
          textIdx = null
          textAcc = ''
        }
      }

      const emitTextChunk = function* (chunkText) {
        if (!chunkText) return
        yield* closeReason()
        if (textIdx === null) {
          textIdx = nextIdx++
          yield { type: 'block-start', index: textIdx, blockType: 'text' }
        }
        hasTextOutput = true
        textAcc += chunkText
        totalAnswerText += chunkText
        yield { type: 'text-delta', index: textIdx, text: chunkText }
      }

      const parsedModel = parseModelMode(options?.model)
      const engineOptions = {
        ...options,
        ...(parsedModel.baseModel ? { model: parsedModel.baseModel } : {}),
        executionMode: options?.executionMode ?? parsedModel.mode,
      }
      const turnStartedAt = Date.now()
      const turnFullPrompt = extractUserPrompt(options?.messages)
      const turnPrompt = turnFullPrompt.slice(0, 120)
      let turnJobId = ''
      let capturedCid

      const runUpstreamEvents = async function* () {
        const baseId = parsedModel.baseModel
        if (isGptImageModel(baseId)) {
          const localTitle = localSessionTitle(options)
          if (localTitle !== undefined) {
            yield { type: 'text', text: localTitle }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          if (!turnFullPrompt) {
            throw new Error('请填写要生成的图片描述内容')
          }
          if (!mediaStudio?.generateImage) {
            throw new Error('gpt-image 第三生图引擎尚未就绪，请先在设置页或 /ui 控制台配置 OpenAI 兼容端点或本机浏览器模式')
          }
          const res = await mediaStudio.generateImage({
            model: 'gpt-image',
            prompt: turnFullPrompt,
            signal: options?.signal,
          })
          const items = res?.items ?? []
          for (const item of items) yield { type: 'media', media: item, alreadyRecorded: true }
          yield { type: 'finish', reason: 'stop' }
          return
        }
        if (isMuseModel(baseId)) {
          const localTitle = localSessionTitle(options)
          if (localTitle !== undefined) {
            yield { type: 'text', text: localTitle }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          const refs = extractRefImagesFromMessages(options?.messages)
          if (baseId === 'muse-image') {
            if (!turnFullPrompt && !refs.length) {
              throw new Error('请填写要生成的图片描述内容')
            }
            let items = []
            if (mediaStudio?.generateImage) {
              const res = await mediaStudio.generateImage({
                model: 'muse-image',
                prompt: turnFullPrompt || '基于附带参考图重新绘制并优化细节',
                referenceImages: refs,
                signal: options?.signal,
              })
              items = res?.items ?? []
            } else if (museEngine?.generateMedia) {
              const res = await museEngine.generateMedia({
                kind: 'image',
                prompt: turnFullPrompt || '基于附带参考图重新绘制并优化细节',
                referenceImage: refs[0],
                signal: options?.signal,
              })
              items = res?.items ?? []
            } else {
              throw new Error('Muse 生图引擎尚未就绪，请先在设置页「Muse 引擎」登录或导入 Cookie')
            }
            for (const item of items) yield { type: 'media', media: item, alreadyRecorded: Boolean(mediaStudio?.generateImage) }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          if (baseId === 'muse-video') {
            if (!turnFullPrompt && !refs.length) {
              throw new Error('请填写要生成的视频画面描述内容')
            }
            let items = []
            if (mediaStudio?.startVideoJob) {
              const job = await mediaStudio.startVideoJob({
                model: 'muse-video',
                prompt: turnFullPrompt || '根据附带首帧图生成流畅自然的动态视频',
                imagePath: refs[0],
                wait: 'until_done',
                signal: options?.signal,
              })
              if (job.status !== 'completed') throw new Error(job.error || 'Muse 视频生成未完成')
              items = job?.items ?? []
            } else if (museEngine?.generateMedia) {
              const res = await museEngine.generateMedia({
                kind: 'video',
                prompt: turnFullPrompt || '根据附带首帧图生成流畅自然的动态视频',
                referenceImage: refs[0],
                signal: options?.signal,
              })
              items = res?.items ?? []
            } else {
              throw new Error('Muse 视频引擎尚未就绪，请先在设置页「Muse 引擎」登录或导入 Cookie')
            }
            for (const item of items) yield { type: 'media', media: item, alreadyRecorded: Boolean(mediaStudio?.startVideoJob) }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          if (!museEngine?.streamChat) {
            throw new Error('Muse 对话引擎尚未就绪，请先在设置页「Muse 引擎」一键 OAuth 授权或导入 Cookie')
          }
          yield* museEngine.streamChat({
            model: baseId,
            messages: options?.messages,
            system: options?.system,
            tools: options?.tools,
            reasoningEffort: options?.reasoningEffort,
            maxTokens: options?.maxTokens,
            signal: options?.signal,
          })
          return
        }
        if (baseId === 'doubao-image' || baseId === 'doubao-video') {
          const localTitle = localSessionTitle(options)
          if (localTitle !== undefined) {
            yield { type: 'text', text: localTitle }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          const refs = extractRefImagesFromMessages(options?.messages)
          const cleanPrompt = turnFullPrompt || (baseId === 'doubao-video' ? '根据附带图片生成流畅动态视频' : '根据附带参考图重新绘制并优化细节')
          yield* engine.streamChat({
            ...engineOptions,
            system: undefined,
            tools: undefined,
            messages: [{ role: 'user', content: cleanPrompt }],
            ...(refs.length && !engineOptions.referenceImages?.length ? { referenceImages: refs } : {}),
          })
          return
        }
        yield* engine.streamChat(engineOptions)
      }

      try {
        for await (const ev of runUpstreamEvents()) {
          if (ev.type === 'think') {
            yield* closeText()
            if (reasonIdx === null) {
              reasonIdx = nextIdx++
              yield { type: 'block-start', index: reasonIdx, blockType: 'reasoning' }
            }
            reasonAcc += ev.text
            totalThinkingText += ev.text
            yield { type: 'reasoning-delta', index: reasonIdx, text: ev.text }
          } else if (ev.type === 'text') {
            yield* emitTextChunk(ev.text)
          } else if (ev.type === 'media' && ev.media) {
            let item = ev.media
            const isMockUrl = Boolean(item?.url && MOCK_HOST_RE.test(item.url))
            const canAutoSave = config.downloadSelectorMedia !== false
              && (typeof downloadMedia === 'function' || !isMockUrl)
              && item?.url
              && !item.localPath
              && ['video', 'image', 'audio'].includes(item.kind)
            if (canAutoSave) {
              try {
                const dlFn = typeof downloadMedia === 'function' ? downloadMedia : downloadMediaToLocal
                const saved = await dlFn(item.url, {
                  expectedKind: item.kind,
                  prefix: item.kind === 'video' ? 'doubao-vid' : item.kind === 'audio' ? 'doubao-audio' : 'doubao-img',
                  signal: buildDownloadSignal(options?.signal, 45_000),
                })
                if (saved?.path) item = { ...item, localPath: saved.path }
              } catch (dlErr) {
                log?.(`媒体本地下载失败（保留直链）: ${dlErr?.message ?? dlErr}`)
              }
            }
            if (!ev.alreadyRecorded && (item.kind === 'image' || item.kind === 'video') && typeof mediaStudio?.recordStreamMedia === 'function') {
              if (!turnJobId) {
                turnJobId = `${item.kind === 'video' ? 'vid' : 'img'}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
              }
              try {
                mediaStudio.recordStreamMedia({
                  jobId: turnJobId,
                  kind: item.kind,
                  model: parsedModel.baseModel ?? options?.model ?? 'doubao',
                  prompt: turnPrompt,
                  items: [item],
                  conversationId: capturedCid,
                  via: 'selector',
                  elapsedMs: Date.now() - turnStartedAt,
                })
              } catch {
                // 记录台账失败不影响聊天流输出
              }
            }
            const md = formatMediaMarkdown([item], { hasLeadingText: hasTextOutput })
            yield* emitTextChunk(md)
          } else if (ev.type === 'tool-calls') {
            yield* closeReason()
            yield* closeText()
            for (const call of ev.calls) {
              const args = call.function?.arguments ?? '{}'
              const name = call.function?.name ?? 'unknown'
              const idx = nextIdx++
              hasToolCalls = true
              yield { type: 'block-start', index: idx, blockType: 'tool-call' }
              yield { type: 'tool-call-delta', index: idx, id: call.id, name, argumentsDelta: args }
              yield { type: 'block-end', index: idx, block: { type: 'tool-call', id: call.id, name, arguments: args } }
            }
          } else if (ev.type === 'meta') {
            if (ev.usage) metaUsage = ev.usage
            if (ev.conversationId && !capturedCid) capturedCid = ev.conversationId
          }
        }
      } catch (error) {
        const msg = String(error?.message ?? error)
        if (/710022004/.test(msg) && !error?.code && !/冷却|熔断/.test(msg)) {
          const riskErr = new Error(RISK_MESSAGE)
          riskErr.upstreamCode = '710022004'
          throw toLlmFailureError(riskErr, options?.signal)
        }
        throw toLlmFailureError(error, options?.signal)
      }

      yield* closeReason()
      yield* closeText()
      const usage = metaUsage?.dsh ?? resolveChatUsage({
        messages: options?.messages,
        tools: options?.tools,
        answerText: totalAnswerText,
        thinkingText: totalThinkingText,
      }).dsh
      try {
        mediaStudio?.recordChatUsage?.({
          model: parsedModel.baseModel ?? options?.model ?? 'doubao',
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
          thinkingTokens: usage?.reasoningTokens ?? 0,
          latencyMs: Date.now() - turnStartedAt,
        })
      } catch {
        // 用量记账失败不影响主回答结束
      }
      yield { type: 'usage', usage }
      yield { type: 'finish', reason: { kind: hasToolCalls ? 'tool-calls' : 'stop' } }
    },
  }
}

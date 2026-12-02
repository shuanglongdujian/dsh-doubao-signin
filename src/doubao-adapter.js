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
import { randomUUID } from 'node:crypto'
import { CREATIVE_MODELS, MODELS, modelReasoningInfo } from './protocol.js'
import { createDoubaoEngine, parseModelMode } from './doubao-engine.js'
import { getEffectiveModels } from './discovery.js'
import { resolveChatUsage } from './tokens.js'
import { downloadMediaToLocal, formatMediaMarkdown } from './media.js'

const MOCK_HOST_RE = /^https?:\/\/[^/]*(?:\.example\.com|\.invalid|\.test)(?:[:/]|$)/i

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

function extractPromptPreview(messages) {
  if (!Array.isArray(messages)) return ''
  const lastUser = [...messages].reverse().find(m => m?.role === 'user')
  if (!lastUser) return ''
  if (typeof lastUser.content === 'string') return lastUser.content.trim().slice(0, 120)
  if (Array.isArray(lastUser.content)) {
    return lastUser.content
      .filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text'))
      .map(p => p.text ?? '')
      .join(' ')
      .trim()
      .slice(0, 120)
  }
  return ''
}

/** 注册到选择器的 provider id。 */
export const PROVIDER = 'doubao'

/**
 * 创建豆包 adapter。
 * @param {object} deps - 依赖（可传入共享 engine，或传入基础依赖由本工厂构造）。
 * @returns {object} DSH LLM adapter。
 */
export function createDoubaoAdapter(deps) {
  const config = deps.config ?? {}
  const engine = deps.engine ?? createDoubaoEngine(deps)
  const downloadMedia = deps.downloadMedia
  const mediaStudio = deps.mediaStudio
  const log = deps.log

  return {
    providerInfo(provider) {
      return { id: provider, name: '豆包 Doubao' }
    },

    /**
     * 重试策略：延迟字段摊平在顶层，且 RATE_LIMIT 不进重试集（避免加深风控）。
     * @param {string} _provider - 路由 id。
     * @returns {object} 已解析的重试策略。
     */
    providerRetryPolicy(_provider) {
      return Object.freeze({
        mode: 'normal',
        maxRetries: 2,
        retryableCodes: Object.freeze(['EMPTY_RESPONSE', 'SERVER', 'TIMEOUT', 'TRANSPORT']),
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
      const baseEntries = Object.entries(catalog).filter(([, m]) => includeWork || m.agentMode !== 1)

      if (!includeWork) {
        return baseEntries.map(([id, m]) => ({
          provider,
          id,
          name: m.name ?? id,
          ...(m.desc ? { description: m.desc } : {}),
          inputModalities: ['text'],
        }))
      }

      const creativeModels = Object.entries(CREATIVE_MODELS).map(([id, m]) => ({
        provider,
        id,
        name: m.name,
        description: m.desc,
        badge: m.badge,
        inputModalities: ['text', 'image'],
      }))

      const cloudModels = baseEntries.map(([id, m]) => ({
        provider,
        id,
        name: `${m.name ?? id}（云端）`,
        description: `豆包云端能力：支持生图、生视频与云端表格/文档/PPT生成（${m.desc ?? '云端运行'}）`,
        badge: { text: { en: 'Cloud', zh: '云端' }, tone: 'info' },
        inputModalities: ['text'],
      }))

      if (!includeLocal) return [...creativeModels, ...cloudModels]

      const localModels = baseEntries.map(([id, m]) => ({
        provider,
        id: `${id}:local`,
        name: `${m.name ?? id}（本地）`,
        description: m.agentMode === 2
          ? `本地电脑操控【推荐·纯净工具通道】：无豆包云端沙箱干扰，稳定调用本机 pwsh/文件工具（${m.desc ?? '本地执行'}）`
          : `本地电脑操控【办公模型兼容】：支持本机工具调用，但上游偶发抢跑云端沙箱或截断工具格式；稳定操控推荐优先用「豆包 专家（本地）」（${m.desc ?? '本地执行'}）`,
        badge: { text: { en: 'Local', zh: '本地' }, tone: 'success' },
        inputModalities: ['text'],
      }))

      return [...creativeModels, ...cloudModels, ...localModels]
    },

    async resolveModel(provider, model) {
      const parsed = parseModelMode(model)
      const canonical = parsed.baseModel ?? model
      const catalog = getEffectiveModels()
      const creative = CREATIVE_MODELS[canonical]
      const known = creative ?? catalog[canonical] ?? MODELS[canonical]
      const reasoning = modelReasoningInfo(canonical, catalog)
      const suffix = creative ? '' : (parsed.mode === 'local' ? '（本地）' : '（云端）')
      return {
        provider,
        id: model,
        name: known?.name ? `${known.name}${suffix}` : model,
        ...(known?.desc ? { description: known.desc } : {}),
        inputModalities: creative ? ['text', 'image'] : ['text'],
        ...(reasoning ? { reasoning } : {}),
        context: { contextWindow: known?.contextWindow ?? 131_072 },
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
        yield { type: 'text-delta', index: textIdx, text: chunkText }
      }

      const parsedModel = parseModelMode(options?.model)
      const engineOptions = {
        ...options,
        ...(parsedModel.baseModel ? { model: parsedModel.baseModel } : {}),
        executionMode: options?.executionMode ?? parsedModel.mode,
      }
      const turnStartedAt = Date.now()
      const turnPrompt = extractPromptPreview(options?.messages)
      let turnJobId = ''
      let capturedCid

      try {
        for await (const ev of engine.streamChat(engineOptions)) {
          if (ev.type === 'think') {
            yield* closeText()
            if (reasonIdx === null) {
              reasonIdx = nextIdx++
              yield { type: 'block-start', index: reasonIdx, blockType: 'reasoning' }
            }
            reasonAcc += ev.text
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
            if ((item.kind === 'image' || item.kind === 'video') && typeof mediaStudio?.recordStreamMedia === 'function') {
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
        if (/710022004|人机验证|滑块/.test(msg) && !error.code && !/冷却|熔断/.test(msg)) {
          throw new Error(
            '豆包拒绝了这次请求（风控 710022004，需要人机验证）。'
            + '可行路径：① 在豆包网页端或弹出的独立浏览器窗口手工过一次滑块验证；'
            + '② 然后在设置页「豆包」点击「解除风控冷却」或重新「扫码登录」后重试。',
          )
        }
        throw error
      }

      yield* closeReason()
      yield* closeText()
      const usage = metaUsage?.dsh ?? resolveChatUsage({
        messages: options?.messages,
        tools: options?.tools,
        answerText: textAcc,
        thinkingText: reasonAcc,
      }).dsh
      yield { type: 'usage', usage }
      yield { type: 'finish', reason: { kind: hasToolCalls ? 'tool-calls' : 'stop' } }
    },
  }
}

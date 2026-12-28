/**
 * 本机 Doubao 反代网关：暴露标准 OpenAI (`/v1/models`, `/v1/chat/completions`) 与
 * Anthropic (`/v1/messages`) 兼容接口，直接让 Cherry Studio、Cursor、Cline、
 * Roo Code、Claude Code 等外部软件使用豆包 15 个模型（默认无痕、真逐字流式、支持工具调用）。
 *
 * 底层直接复用 DoubaoEngine，不额外造第二套请求链路。
 *
 * @module src/openai-gateway.js
 */
import pluginPackage from '../package.json' with { type: 'json' }
import { createServer } from 'node:http'
import { timingSafeEqual, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, resolve, sep } from 'node:path'
import { CREATIVE_MODELS, MODELS, isGptImageModel, isMuseModel } from './protocol.js'
import { parseModelMode } from './doubao-engine.js'
import { getEffectiveModels } from './discovery.js'
import { resolveChatUsage } from './tokens.js'
import { isRefusal } from './hardening.js'
import { defaultMediaDir, formatMediaMarkdown } from './media.js'
import { createMediaStudio } from './media-jobs.js'
import { renderHubDashboardHtml } from './hub-dashboard.js'
import { analyzeVision, getVisionCacheStats } from './doubao-vision.js'
import { buildPromptEnhancerMessages } from './smart-router.js'
import { explainError, formatDiagnosticMarkdown } from './error-advisor.js'

const MAX_BODY_BYTES = 24 * 1024 * 1024
const MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024
const DATA_IMAGE_RE = /^data:image\/([a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/

function sniffImageExt(buf, fallback = 'png') {
  if (!buf || buf.length < 4) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'gif'
  return fallback === 'png' || fallback === 'jpg' || fallback === 'jpeg' || fallback === 'webp' ? (fallback === 'jpeg' ? 'jpg' : fallback) : null
}

/**
 * 将网关入参里的参考图（支持本地路径、HTTP URL、data:image/...;base64,...）归一为本地路径或 URL。
 * 用于让 ComfyUI / Toonflow / 远程客户端无需共享本地磁盘也能直接传参考图与首帧图。
 * @param {string} raw - 原始参考图字段。
 * @param {string} mediaRoot - 媒体根目录。
 * @returns {string} 可直接交给 studio 的路径或 URL。
 */
let lastUploadCleanupAt = 0
const UPLOAD_CLEANUP_INTERVAL_MS = 10 * 60_000
const UPLOAD_MAX_AGE_MS = 24 * 60 * 60_000

/** 轻量清理 uploads 下超过 24h 的临时参考图 ref-*（每 10 分钟最多扫一次，失败静默）。 */
export function cleanupExpiredUploads(mediaRoot, { force = false, now = Date.now() } = {}) {
  if (!force && now - lastUploadCleanupAt < UPLOAD_CLEANUP_INTERVAL_MS) return 0
  lastUploadCleanupAt = now
  let removed = 0
  try {
    const dir = resolve(mediaRoot, 'uploads')
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('ref-')) continue
      try {
        const filePath = resolve(dir, name)
        const st = statSync(filePath)
        if (st.isFile() && now - st.mtimeMs > UPLOAD_MAX_AGE_MS) {
          unlinkSync(filePath)
          removed += 1
        }
      } catch { /* 单个文件清理失败忽略 */ }
    }
  } catch { /* 目录不存在或不可读时忽略 */ }
  return removed
}

export function materializeReferenceInput(raw, mediaRoot) {
  const val = String(raw ?? '').trim()
  if (!val) return ''
  const match = DATA_IMAGE_RE.exec(val)
  if (!match) return val
  const declared = match[1].toLowerCase()
  const b64 = match[2].replace(/\s+/g, '')
  const buf = Buffer.from(b64, 'base64')
  if (!buf.length) throw new RequestError(400, 'invalid_image_data', '参考图 Base64 内容为空。')
  if (buf.length > MAX_UPLOAD_IMAGE_BYTES) {
    throw new RequestError(413, 'image_too_large', '单张参考图解码后不能超过 15 MiB。')
  }
  const ext = sniffImageExt(buf, declared)
  if (!ext) throw new RequestError(400, 'unsupported_image_type', '不支持的参考图格式，仅支持 PNG/JPEG/WebP/GIF。')
  cleanupExpiredUploads(mediaRoot)
  const dir = resolve(mediaRoot, 'uploads')
  mkdirSync(dir, { recursive: true })
  const filePath = resolve(dir, `ref-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`)
  writeFileSync(filePath, buf)
  return filePath
}

class RequestError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''))
  const bufB = Buffer.from(String(b ?? ''))
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

/** 脱敏错误消息里的本机绝对路径，避免通过 5xx 响应泄漏目录结构。 */
function redactLocalPaths(raw) {
  const text = String(raw ?? '')
  const home = homedir()
  let out = home && text.includes(home) ? outSplitReplace(text, home, '<HOME>') : text
  out = out
    .replace(/[A-Za-z]:\\(?:[^\\/\s:*?"<>|]+\\)*[^\\/\s:*?"<>|]*/g, '<path>')
    .replace(/\/(?:Users|home|root|tmp|var|private)\/[^\s'"<>]*/g, '<path>')
    .replace(/\\\\[^\s'"<>]+/g, '<path>')
  return out
}

function outSplitReplace(text, search, replacement) {
  return text.split(search).join(replacement)
}

async function readJsonBody(request) {
  let size = 0
  const parts = []
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new RequestError(413, 'request_too_large', '请求体超过 24 MiB。')
    parts.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    throw new RequestError(400, 'invalid_json', '请求体必须是有效的 JSON。')
  }
}

/**
 * 把 OpenAI /v1/chat/completions 入参归一化成 DoubaoEngine 选项。
 * @param {object} body - OpenAI 请求体。
 * @param {Set<string>} allowedModels - 允许的模型集合。
 * @returns {object} 归一化参数。
 */
const CLOUD_MODEL_ALIASES = Object.freeze({
  'doubao-pro-chat': 'doubao',
  'doubao-lite': 'doubao-2.1-lite',
  'doubao-work-auto': 'doubao-auto',
})

function isModelAllowed(modelId, allowedModels) {
  if (typeof modelId !== 'string') return false
  if (allowedModels.has(modelId)) return true
  // 仅放行映射到白名单内云端模型的显式别名；绝不因 canonical 存在而放行 `:local` 变体。
  const aliasTarget = CLOUD_MODEL_ALIASES[modelId]
  return Boolean(aliasTarget && allowedModels.has(aliasTarget))
}

function parseOpenAIChatBody(body, allowedModels) {
  if (typeof body?.model !== 'string' || !Array.isArray(body.messages) || body.messages.length === 0) {
    throw new RequestError(400, 'invalid_request', '请提供 model 和非空 messages 数组。')
  }
  if (body.stream !== undefined && typeof body.stream !== 'boolean') {
    throw new RequestError(400, 'invalid_request', 'stream 必须是布尔值。')
  }
  const parsedMode = parseModelMode(body.model)
  const canonical = parsedMode.baseModel
  if (!canonical || !isModelAllowed(body.model, allowedModels)) {
    throw new RequestError(404, 'model_not_found', `未知或未开放模型: ${body.model}。请先 GET /v1/models 查看可用模型。`)
  }

  const messages = body.messages.map(m => {
    const role = m?.role
    if (!['system', 'developer', 'user', 'assistant', 'tool'].includes(role)) {
      throw new RequestError(400, 'unsupported_message', `不支持的消息角色: ${String(role)}`)
    }
    return {
      role: role === 'developer' ? 'system' : role,
      content: m.content ?? '',
      ...(Array.isArray(m.tool_calls) ? { tool_calls: m.tool_calls } : {}),
    }
  })

  return {
    requestedModel: body.model,
    canonicalModel: canonical,
    executionMode: parsedMode.mode,
    messages,
    stream: body.stream === true,
    includeUsage: body.stream_options?.include_usage === true,
    tools: body.tool_choice === 'none' ? undefined : body.tools,
    reasoningEffort: body.reasoning_effort,
  }
}

/**
 * 把 Anthropic /v1/messages 入参归一化成 DoubaoEngine 选项。
 * @param {object} body - Anthropic 请求体。
 * @param {Set<string>} allowedModels - 允许的模型集合。
 * @returns {object} 归一化参数。
 */
function parseAnthropicBody(body, allowedModels) {
  if (typeof body?.model !== 'string' || !Array.isArray(body.messages) || body.messages.length === 0) {
    throw new RequestError(400, 'invalid_request', '请提供 model 和非空 messages 数组。')
  }
  const parsedMode = parseModelMode(body.model)
  const canonical = parsedMode.baseModel
  if (!canonical || !isModelAllowed(body.model, allowedModels)) {
    throw new RequestError(404, 'model_not_found', `未知或未开放模型: ${body.model}。请先 GET /v1/models 查看可用模型。`)
  }

  let systemText = ''
  if (typeof body.system === 'string') systemText = body.system
  else if (Array.isArray(body.system)) {
    systemText = body.system.filter(b => b?.type === 'text').map(b => b.text ?? '').join('\n')
  }

  const messages = []
  for (const m of body.messages) {
    const role = m?.role
    if (role !== 'user' && role !== 'assistant') {
      throw new RequestError(400, 'unsupported_message', `Anthropic 接口仅支持 user/assistant，收到: ${String(role)}`)
    }
    if (typeof m.content === 'string') {
      messages.push({ role, content: m.content })
      continue
    }
    if (!Array.isArray(m.content)) continue

    const textParts = []
    const toolCalls = []
    const toolResults = []
    for (const block of m.content) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'text') textParts.push(block.text ?? '')
      else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id ?? `call_${randomUUID().slice(0, 12)}`,
          type: 'function',
          function: {
            name: block.name ?? 'unknown',
            arguments: JSON.stringify(block.input ?? {}),
          },
        })
      } else if (block.type === 'tool_result') {
        const resContent = typeof block.content === 'string'
          ? block.content
          : Array.isArray(block.content)
            ? block.content.filter(p => p?.type === 'text').map(p => p.text ?? '').join('\n')
            : JSON.stringify(block.content ?? '')
        toolResults.push(`[工具 ${block.tool_use_id ?? ''} 返回]\n${resContent}`)
      }
    }
    if (textParts.length || toolCalls.length) {
      messages.push({
        role,
        content: textParts.join(''),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      })
    }
    for (const tr of toolResults) {
      messages.push({ role: 'tool', content: tr })
    }
  }

  const tools = Array.isArray(body.tools) && body.tool_choice?.type !== 'none'
    ? body.tools.map(t => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description ?? '',
          parameters: t.input_schema ?? { type: 'object', properties: {} },
        },
      }))
    : undefined

  return {
    requestedModel: body.model,
    canonicalModel: canonical,
    executionMode: parsedMode.mode,
    system: systemText || undefined,
    messages,
    stream: body.stream === true,
    tools,
    reasoningEffort: body.thinking?.type === 'enabled' ? 'high' : undefined,
  }
}

function allowedModelMap({ modelIds = [], includeWorkModels = true, includeLocalModels = true, hiddenModels = [] } = {}) {
  const filter = Array.isArray(modelIds) && modelIds.length ? new Set(modelIds.map(String)) : null
  const hidden = new Set(Array.isArray(hiddenModels) ? hiddenModels.map(String) : [])
  const isHidden = id => hidden.has(id) || hidden.has(id.replace(/:local$/, ''))
  const catalog = getEffectiveModels()
  const out = new Map()
  for (const [id, profile] of Object.entries(catalog)) {
    if (!includeWorkModels && profile.agentMode === 1) continue
    if ((!filter || filter.has(id)) && !isHidden(id)) {
      out.set(id, { ...profile, mode: 'cloud', name: `${profile.name}（云端）` })
    }
    if (includeLocalModels) {
      const localId = `${id}:local`
      // 白名单必须显式列出 :local 才开放本地模式，防止通过 :local 绕过 modelIds 限制
      if ((!filter || filter.has(localId)) && !isHidden(localId)) {
        out.set(localId, { ...profile, mode: 'local', name: `${profile.name}（本地）` })
      }
    }
  }
  if (includeWorkModels) {
    for (const [id, profile] of Object.entries(CREATIVE_MODELS)) {
      if ((!filter || filter.has(id)) && !isHidden(id)) {
        out.set(id, { ...profile, mode: 'cloud' })
      }
    }
  }
  return out
}

function writeSseEvent(response, eventName, payload) {
  if (response.writableEnded || response.destroyed) return false
  try {
    if (eventName) response.write(`event: ${eventName}\n`)
    response.write(`data: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}\n\n`)
    return true
  } catch {
    return false
  }
}

function gatewayFullUserPrompt(parsed) {
  const list = Array.isArray(parsed?.messages) ? parsed.messages : []
  const lastUser = [...list].reverse().find(m => m?.role === 'user')
  if (!lastUser) return '网关创作'
  if (typeof lastUser.content === 'string') return lastUser.content.trim() || '网关创作'
  if (Array.isArray(lastUser.content)) {
    const txt = lastUser.content
      .filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text'))
      .map(p => p.text ?? '')
      .join(' ')
      .trim()
    return txt || '网关创作'
  }
  return '网关创作'
}

function gatewayPromptPreview(parsed) {
  return gatewayFullUserPrompt(parsed).slice(0, 120)
}

function recordGatewayMediaItem(studio, tracker, parsed, item) {
  if (!item || (item.kind !== 'image' && item.kind !== 'video')) return
  if (typeof studio?.recordStreamMedia !== 'function') return
  if (!tracker.jobId) {
    tracker.jobId = `${item.kind === 'video' ? 'vid' : 'img'}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
  }
  try {
    studio.recordStreamMedia({
      jobId: tracker.jobId,
      kind: item.kind,
      model: parsed.canonicalModel || parsed.requestedModel || 'doubao',
      prompt: tracker.prompt ?? (tracker.prompt = gatewayPromptPreview(parsed)),
      items: [item],
      via: 'gateway',
      elapsedMs: Date.now() - tracker.startedAt,
    })
  } catch {
    // 台账写入失败不阻断网关流输出
  }
}

function recordGatewayChatUsage(studio, startedAt, parsed, dshOrOpenaiUsage) {
  if (typeof studio?.recordChatUsage !== 'function' || !dshOrOpenaiUsage) return
  try {
    studio.recordChatUsage({
      model: parsed.canonicalModel || parsed.requestedModel || 'doubao',
      inputTokens: dshOrOpenaiUsage.inputTokens ?? dshOrOpenaiUsage.prompt_tokens ?? dshOrOpenaiUsage.input_tokens ?? 0,
      outputTokens: dshOrOpenaiUsage.outputTokens ?? dshOrOpenaiUsage.completion_tokens ?? dshOrOpenaiUsage.output_tokens ?? 0,
      thinkingTokens: dshOrOpenaiUsage.reasoningTokens ?? dshOrOpenaiUsage.completion_tokens_details?.reasoning_tokens ?? 0,
      latencyMs: Date.now() - startedAt,
    })
  } catch {
    // 统计失败不影响网关响应
  }
}

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
}

function resolveHttpMediaUrl(hostHeader, item) {
  if (!item) return undefined
  if (item.url && /^https?:\/\//i.test(item.url)) return item.url
  if (item.localPath && hostHeader) {
    return `http://${hostHeader}/v1/media/${encodeURIComponent(basename(item.localPath))}`
  }
  return item.url
}

function buildMuseChatAdapter(parsed, museEngine, studio, originHost) {
  if (!museEngine) {
    throw new RequestError(503, 'muse_not_ready', 'Muse 引擎尚未就绪，请先在设置页「Muse 引擎」登录或导入 Cookie。')
  }
  const canonical = parsed.canonicalModel
  if (canonical === 'muse-image' || canonical === 'muse-video') {
    const prompt = gatewayFullUserPrompt(parsed)
    const runMedia = async opts => {
      if (canonical === 'muse-image') {
        const res = await studio.generateImage({ model: 'muse-image', prompt, signal: opts.signal })
        const items = (res.items ?? []).map(it => ({ ...it, url: resolveHttpMediaUrl(originHost, it) || it.url }))
        return { text: formatMediaMarkdown(items, { hasLeadingText: false }), media: items, notes: [] }
      }
      const job = await studio.startVideoJob({ model: 'muse-video', prompt, wait: 'until_done', signal: opts.signal })
      if (job.status !== 'completed') throw new Error(job.error || 'Muse 视频生成未完成')
      const items = (job.items ?? []).map(it => ({ ...it, url: resolveHttpMediaUrl(originHost, it) || it.url }))
      return { text: formatMediaMarkdown(items, { hasLeadingText: false }), media: items, notes: [] }
    }
    return {
      async chatOnce(opts) {
        return runMedia(opts)
      },
      async *streamChat(opts) {
        const out = await runMedia(opts)
        if (out.text) yield { type: 'text', text: out.text }
        yield { type: 'finish', reason: 'stop', text: out.text }
      },
    }
  }
  return museEngine
}

function buildGptImageChatAdapter(parsed, gptEngine, studio, originHost) {
  if (!gptEngine && !studio?.generateImage) {
    throw new RequestError(503, 'gpt_image_not_ready', 'gpt-image 第三引擎尚未就绪，请先在设置页或 /ui 控制台配置端点。')
  }
  const prompt = gatewayFullUserPrompt(parsed)
  const runImage = async opts => {
    const res = await studio.generateImage({ model: 'gpt-image', prompt, signal: opts.signal })
    const items = (res.items ?? []).map(it => ({ ...it, url: resolveHttpMediaUrl(originHost, it) || it.url }))
    return { text: formatMediaMarkdown(items, { hasLeadingText: false }), media: items, notes: [] }
  }
  return {
    async chatOnce(opts) {
      return runImage(opts)
    },
    async *streamChat(opts) {
      const out = await runImage(opts)
      if (out.text) yield { type: 'text', text: out.text }
      yield { type: 'finish', reason: 'stop', text: out.text }
    },
  }
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
  let onAbort
  const abortPromise = new Promise((_, reject) => {
    onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
    signal.addEventListener('abort', onAbort, { once: true })
  })
  return Promise.race([promise, abortPromise]).finally(() => signal.removeEventListener('abort', onAbort))
}

async function nextWithAbort(iterator, signal) {
  try {
    return await raceWithAbort(iterator.next(), signal)
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') return { done: true, aborted: true }
    throw error
  }
}

function clientDisconnected(response, cancelSignal) {
  return Boolean(response.writableEnded || response.destroyed || cancelSignal?.aborted)
}

async function handleOpenAIChat(response, parsed, engine, studio, signal, keepaliveMs = 15_000, cancelSignal) {
  const opts = {
    model: parsed.canonicalModel,
    executionMode: parsed.executionMode,
    messages: parsed.messages,
    tools: parsed.tools,
    reasoningEffort: parsed.reasoningEffort,
    signal,
  }
  const mediaTracker = { startedAt: Date.now(), jobId: '', prompt: undefined }

  if (!parsed.stream) {
    const res = await raceWithAbort(Promise.resolve().then(() => engine.chatOnce(opts)), signal)
    if (clientDisconnected(response, cancelSignal)) return
    for (const m of res.media ?? []) recordGatewayMediaItem(studio, mediaTracker, parsed, m)
    const openaiUsage = res.usage?.openai ?? resolveChatUsage({
      messages: parsed.messages,
      tools: parsed.tools,
      answerText: res.text,
      thinkingText: res.thinking,
      toolCalls: res.toolCalls,
    }).openai
    recordGatewayChatUsage(studio, mediaTracker.startedAt, parsed, openaiUsage)
    const message = {
      role: 'assistant',
      content: res.text || null,
      ...(res.thinking ? { reasoning_content: res.thinking } : {}),
      ...(res.toolCalls?.length ? { tool_calls: res.toolCalls } : {}),
    }
    sendJson(response, 200, {
      id: `chatcmpl-${randomUUID().replaceAll('-', '').slice(0, 20)}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: parsed.requestedModel,
      choices: [{
        index: 0,
        message,
        finish_reason: res.toolCalls?.length ? 'tool_calls' : 'stop',
      }],
      usage: openaiUsage,
    })
    return
  }

  const cid = `chatcmpl-${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const created = Math.floor(Date.now() / 1000)
  const chunk = (delta, finish = null) => ({
    id: cid,
    object: 'chat.completion.chunk',
    created,
    model: parsed.requestedModel,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })

  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    'x-accel-buffering': 'no',
  })
  writeSseEvent(response, null, chunk({ role: 'assistant', content: '' }))

  let toolIndex = 0
  let hasTextContent = false
  let streamedUsage = null
  let streamedText = ''
  let streamedThinking = ''
  const streamedCalls = []
  const keepaliveTimer = keepaliveMs > 0
    ? setInterval(() => {
      if (!signal.aborted && !response.destroyed) response.write(': keepalive\n\n')
    }, keepaliveMs)
    : null
  keepaliveTimer?.unref?.()

  const finishWithTimeoutError = () => {
    if (clientDisconnected(response, cancelSignal)) return
    writeSseEvent(response, null, { error: { code: 'gateway_timeout', message: '网关等待上游响应超时。', type: 'server_error' } })
    writeSseEvent(response, null, '[DONE]')
    if (!response.writableEnded) response.end()
  }

  const iterator = engine.streamChat(opts)[Symbol.asyncIterator]()
  try {
    while (true) {
      const next = await nextWithAbort(iterator, signal)
      if (next.aborted || signal.aborted) {
        finishWithTimeoutError()
        return
      }
      if (next.done) break
      if (clientDisconnected(response, cancelSignal)) return
      const ev = next.value
      if (ev.type === 'think') {
        streamedThinking += ev.text ?? ''
        writeSseEvent(response, null, chunk({ reasoning_content: ev.text }))
      } else if (ev.type === 'text') {
        if (ev.text) {
          hasTextContent = true
          streamedText += ev.text
        }
        writeSseEvent(response, null, chunk({ content: ev.text }))
      } else if (ev.type === 'media' && ev.media) {
        recordGatewayMediaItem(studio, mediaTracker, parsed, ev.media)
        const md = formatMediaMarkdown([ev.media], { hasLeadingText: hasTextContent })
        if (md) {
          hasTextContent = true
          streamedText += md
          writeSseEvent(response, null, chunk({ content: md }))
        }
      } else if (ev.type === 'tool-calls') {
        streamedCalls.push(...ev.calls)
        for (const call of ev.calls) {
          writeSseEvent(response, null, chunk({
            tool_calls: [{
              index: toolIndex++,
              id: call.id,
              type: 'function',
              function: call.function,
            }],
          }))
        }
      } else if (ev.type === 'meta' && ev.usage) {
        streamedUsage = ev.usage
      }
    }
    if (clientDisconnected(response, cancelSignal)) return
    writeSseEvent(response, null, chunk({}, toolIndex > 0 ? 'tool_calls' : 'stop'))
    const finalOpenaiUsage = streamedUsage?.openai ?? resolveChatUsage({
      messages: parsed.messages,
      tools: parsed.tools,
      answerText: streamedText,
      thinkingText: streamedThinking,
      toolCalls: streamedCalls,
    }).openai
    recordGatewayChatUsage(studio, mediaTracker.startedAt, parsed, finalOpenaiUsage)
    if (parsed.includeUsage) {
      writeSseEvent(response, null, {
        id: cid,
        object: 'chat.completion.chunk',
        created,
        model: parsed.requestedModel,
        choices: [],
        usage: finalOpenaiUsage,
      })
    }
    writeSseEvent(response, null, '[DONE]')
    if (!response.writableEnded) response.end()
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') {
      finishWithTimeoutError()
      return
    }
    if (clientDisconnected(response, cancelSignal)) return
    writeSseEvent(response, null, { error: { code: error.code ?? 'doubao_upstream_error', message: redactLocalPaths(error.message) } })
    writeSseEvent(response, null, '[DONE]')
    if (!response.writableEnded) response.end()
  } finally {
    if (keepaliveTimer) clearInterval(keepaliveTimer)
    // 不 await：挂死的生成器内部 await 未结束时，iterator.return() 会排队永久阻塞
    try { void Promise.resolve(iterator.return?.()).catch(() => {}) } catch { /* ignore */ }
  }
}

async function handleAnthropicMessages(response, parsed, engine, studio, signal, keepaliveMs = 15_000, cancelSignal) {
  const opts = {
    model: parsed.canonicalModel,
    executionMode: parsed.executionMode,
    system: parsed.system,
    messages: parsed.messages,
    tools: parsed.tools,
    reasoningEffort: parsed.reasoningEffort,
    signal,
  }
  const msgId = `msg_${randomUUID().replaceAll('-', '').slice(0, 20)}`
  const mediaTracker = { startedAt: Date.now(), jobId: '', prompt: undefined }

  if (!parsed.stream) {
    const res = await raceWithAbort(Promise.resolve().then(() => engine.chatOnce(opts)), signal)
    if (clientDisconnected(response, cancelSignal)) return
    for (const m of res.media ?? []) recordGatewayMediaItem(studio, mediaTracker, parsed, m)
    const content = []
    if (res.thinking) content.push({ type: 'thinking', thinking: res.thinking })
    if (res.text) content.push({ type: 'text', text: res.text })
    for (const call of res.toolCalls ?? []) {
      let input = {}
      try { input = JSON.parse(call.function?.arguments ?? '{}') } catch { input = {} }
      content.push({
        type: 'tool_use',
        id: call.id,
        name: call.function?.name ?? 'unknown',
        input,
      })
    }
    if (content.length === 0) content.push({ type: 'text', text: '' })
    const anthropicUsage = res.usage?.anthropic ?? resolveChatUsage({
      messages: parsed.messages,
      system: parsed.system,
      tools: parsed.tools,
      answerText: res.text,
      thinkingText: res.thinking,
      toolCalls: res.toolCalls,
    }).anthropic
    recordGatewayChatUsage(studio, mediaTracker.startedAt, parsed, anthropicUsage)
    sendJson(response, 200, {
      id: msgId,
      type: 'message',
      role: 'assistant',
      model: parsed.requestedModel,
      content,
      stop_reason: res.toolCalls?.length ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: anthropicUsage,
    })
    return
  }

  const startUsage = resolveChatUsage({
    messages: parsed.messages,
    system: parsed.system,
    tools: parsed.tools,
    answerText: '',
    thinkingText: '',
  }).anthropic

  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    'x-accel-buffering': 'no',
  })
  writeSseEvent(response, 'message_start', {
    type: 'message_start',
    message: {
      id: msgId,
      type: 'message',
      role: 'assistant',
      model: parsed.requestedModel,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { ...startUsage, output_tokens: 0 },
    },
  })

  let blockIndex = 0
  let activeKind = null
  let activeIndex = -1
  let sawToolUse = false
  let hasTextContent = false
  let streamedUsage = null
  let streamedText = ''
  let streamedThinking = ''
  const streamedCalls = []
  const keepaliveTimer = keepaliveMs > 0
    ? setInterval(() => {
      if (!signal.aborted && !response.destroyed) writeSseEvent(response, 'ping', { type: 'ping' })
    }, keepaliveMs)
    : null
  keepaliveTimer?.unref?.()

  const closeActive = () => {
    if (activeKind !== null) {
      writeSseEvent(response, 'content_block_stop', { type: 'content_block_stop', index: activeIndex })
      activeKind = null
      activeIndex = -1
    }
  }

  const emitAnthropicText = text => {
    if (!text) return
    hasTextContent = true
    streamedText += text
    if (activeKind !== 'text') {
      closeActive()
      activeKind = 'text'
      activeIndex = blockIndex++
      writeSseEvent(response, 'content_block_start', {
        type: 'content_block_start',
        index: activeIndex,
        content_block: { type: 'text', text: '' },
      })
    }
    writeSseEvent(response, 'content_block_delta', {
      type: 'content_block_delta',
      index: activeIndex,
      delta: { type: 'text_delta', text },
    })
  }

  const finishWithTimeoutError = () => {
    if (clientDisconnected(response, cancelSignal)) return
    writeSseEvent(response, 'error', {
      type: 'error',
      error: { type: 'api_error', code: 'gateway_timeout', message: '网关等待上游响应超时。' },
    })
    if (!response.writableEnded) response.end()
  }

  const iterator = engine.streamChat(opts)[Symbol.asyncIterator]()
  try {
    while (true) {
      const next = await nextWithAbort(iterator, signal)
      if (next.aborted || signal.aborted) {
        finishWithTimeoutError()
        return
      }
      if (next.done) break
      if (clientDisconnected(response, cancelSignal)) return
      const ev = next.value
      if (ev.type === 'think') {
        streamedThinking += ev.text ?? ''
        if (activeKind !== 'thinking') {
          closeActive()
          activeKind = 'thinking'
          activeIndex = blockIndex++
          writeSseEvent(response, 'content_block_start', {
            type: 'content_block_start',
            index: activeIndex,
            content_block: { type: 'thinking', thinking: '' },
          })
        }
        writeSseEvent(response, 'content_block_delta', {
          type: 'content_block_delta',
          index: activeIndex,
          delta: { type: 'thinking_delta', thinking: ev.text },
        })
      } else if (ev.type === 'text') {
        emitAnthropicText(ev.text)
      } else if (ev.type === 'media' && ev.media) {
        recordGatewayMediaItem(studio, mediaTracker, parsed, ev.media)
        emitAnthropicText(formatMediaMarkdown([ev.media], { hasLeadingText: hasTextContent }))
      } else if (ev.type === 'tool-calls') {
        closeActive()
        streamedCalls.push(...ev.calls)
        for (const call of ev.calls) {
          const idx = blockIndex++
          sawToolUse = true
          writeSseEvent(response, 'content_block_start', {
            type: 'content_block_start',
            index: idx,
            content_block: { type: 'tool_use', id: call.id, name: call.function?.name ?? 'unknown', input: {} },
          })
          writeSseEvent(response, 'content_block_delta', {
            type: 'content_block_delta',
            index: idx,
            delta: { type: 'input_json_delta', partial_json: call.function?.arguments ?? '{}' },
          })
          writeSseEvent(response, 'content_block_stop', { type: 'content_block_stop', index: idx })
        }
      } else if (ev.type === 'meta' && ev.usage) {
        streamedUsage = ev.usage
      }
    }
    if (clientDisconnected(response, cancelSignal)) return
    closeActive()
    const finalAnthropicUsage = streamedUsage?.anthropic ?? resolveChatUsage({
      messages: parsed.messages,
      system: parsed.system,
      tools: parsed.tools,
      answerText: streamedText,
      thinkingText: streamedThinking,
      toolCalls: streamedCalls,
    }).anthropic
    recordGatewayChatUsage(studio, mediaTracker.startedAt, parsed, finalAnthropicUsage)
    writeSseEvent(response, 'message_delta', {
      type: 'message_delta',
      delta: { stop_reason: sawToolUse ? 'tool_use' : 'end_turn', stop_sequence: null },
      usage: { output_tokens: finalAnthropicUsage.output_tokens },
    })
    writeSseEvent(response, 'message_stop', { type: 'message_stop' })
    if (!response.writableEnded) response.end()
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') {
      finishWithTimeoutError()
      return
    }
    if (clientDisconnected(response, cancelSignal)) return
    writeSseEvent(response, 'error', {
      type: 'error',
      error: { type: 'api_error', message: redactLocalPaths(error.message) },
    })
    if (!response.writableEnded) response.end()
  } finally {
    if (keepaliveTimer) clearInterval(keepaliveTimer)
    try { void Promise.resolve(iterator.return?.()).catch(() => {}) } catch { /* ignore */ }
  }
}

function aspectRatioFromSize(size) {
  const m = /^(\d+)\s*[x*]\s*(\d+)$/i.exec(String(size ?? '').trim())
  if (!m) return undefined
  const w = Number(m[1])
  const h = Number(m[2])
  if (!w || !h) return undefined
  if (w === h) return '1:1'
  const ratio = w / h
  if (Math.abs(ratio - 16 / 9) < 0.15) return '16:9'
  if (Math.abs(ratio - 9 / 16) < 0.15) return '9:16'
  if (Math.abs(ratio - 4 / 3) < 0.1) return '4:3'
  if (Math.abs(ratio - 3 / 4) < 0.1) return '3:4'
  return `${w}:${h}`
}

async function handleImageGenerations(response, body, studio, signal, hostHeader, mediaRoot) {
  const prompt = String(body?.prompt ?? '').trim()
  if (!prompt) throw new RequestError(400, 'invalid_request', '请提供生图提示词 prompt。')
  const parsed = typeof body?.model === 'string' && parseModelMode(body.model).baseModel
    ? parseModelMode(body.model).baseModel
    : undefined
  const aspectRatio = body.aspect_ratio || aspectRatioFromSize(body.size)
  const rawRefs = []
  if (Array.isArray(body.images)) rawRefs.push(...body.images)
  if (Array.isArray(body.images_base64)) {
    for (const b64 of body.images_base64) {
      const s = String(b64 ?? '').trim()
      if (s) rawRefs.push(s.startsWith('data:image/') ? s : `data:image/png;base64,${s}`)
    }
  }
  const singleRef = body.image || body.image_url || body.image_path
  if (singleRef) rawRefs.push(singleRef)
  if (body.image_base64) {
    const s = String(body.image_base64).trim()
    if (s) rawRefs.push(s.startsWith('data:image/') ? s : `data:image/png;base64,${s}`)
  }
  const refs = rawRefs.map(item => materializeReferenceInput(item, mediaRoot)).filter(Boolean)

  const isCompare = body.compare === true || String(body?.model || '').trim().toLowerCase() === 'compare'
  const count = Math.max(1, Math.min(4, Number(body.n ?? body.count ?? 1) || 1))
  const res = isCompare && typeof studio.compareDualEngineImage === 'function'
    ? await studio.compareDualEngineImage({
        prompt,
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(body.style ? { style: String(body.style) } : {}),
        referenceImages: refs,
        download: body.download !== false || body.response_format === 'b64_json',
        signal,
      })
    : await studio.generateImage({
        prompt,
        ...(parsed ? { model: parsed } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(body.style ? { style: String(body.style) } : {}),
        count,
        referenceImages: refs,
        download: body.download !== false || body.response_format === 'b64_json',
        signal,
      })
  if (!res.ok || !res.items?.length) {
    throw new RequestError(502, 'image_generation_empty', res.summary || '上游未返回生成图片。')
  }
  const wantB64 = body.response_format === 'b64_json'
  const data = res.items.map(item => {
    let b64
    if (wantB64 && item.localPath) {
      try { b64 = readFileSync(item.localPath).toString('base64') } catch { /* ignore */ }
    }
    return {
      url: resolveHttpMediaUrl(hostHeader, item),
      ...(item.localPath ? { local_path: item.localPath } : {}),
      ...(item.engine ? { engine: item.engine } : {}),
      ...(item.model ? { model: item.model } : {}),
      ...(b64 ? { b64_json: b64 } : {}),
      revised_prompt: prompt,
    }
  })
  sendJson(response, 200, {
    created: Math.floor(Date.now() / 1000),
    data,
  })
}

async function handleVideoCreate(response, body, studio, signal, hostHeader, mediaRoot) {
  const prompt = String(body?.prompt ?? '').trim()
  if (!prompt) throw new RequestError(400, 'invalid_request', '请提供视频描述 prompt。')
  const parsed = typeof body?.model === 'string' && parseModelMode(body.model).baseModel
    ? parseModelMode(body.model).baseModel
    : undefined
  let rawImage = body.image_url || body.image_path || body.image || body.input_reference || ''
  if (!rawImage && body.image_base64) {
    const s = String(body.image_base64).trim()
    if (s) rawImage = s.startsWith('data:image/') ? s : `data:image/png;base64,${s}`
  }
  const imagePath = rawImage ? materializeReferenceInput(rawImage, mediaRoot) : ''
  let rawEndImage = body.end_image_url || body.end_image_path || body.end_image || body.end_frame || body.last_frame || ''
  if (!rawEndImage && body.end_image_base64) {
    const s = String(body.end_image_base64).trim()
    if (s) rawEndImage = s.startsWith('data:image/') ? s : `data:image/png;base64,${s}`
  }
  const endImagePath = rawEndImage ? materializeReferenceInput(rawEndImage, mediaRoot) : ''
  const aspectRatio = body.aspect_ratio || aspectRatioFromSize(body.size)
  const wait = body.wait ?? (body.sync === true ? 'until_done' : body.async === true ? 'none' : 'grace')
  const job = await studio.startVideoJob({
    prompt,
    ...(parsed ? { model: parsed } : {}),
    ...(imagePath ? { imagePath } : {}),
    ...(endImagePath ? { endImagePath } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(body.duration !== undefined ? { duration: body.duration } : {}),
    wait,
    ...(body.wait_grace_ms !== undefined ? { waitGraceMs: body.wait_grace_ms } : {}),
    download: body.download !== false,
    signal,
  })
  if (job?.local_path && (!job.url || job.url.startsWith('file://')) && hostHeader) {
    job.url = `http://${hostHeader}/v1/media/${encodeURIComponent(basename(job.local_path))}`
  }
  const statusCode = job.status === 'queued' || job.status === 'in_progress' ? 202 : 200
  sendJson(response, statusCode, job)
}

const MCP_TOOLS = [
  {
    name: 'doubao_image',
    description: '调用豆包（Seedream）或 Muse（model="muse-image"）生成或参考图编辑图片，并自动下载无水印原图落盘。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '画面描述词。' },
        model: { type: 'string', description: '可选模型 ID（默认豆包，可填 muse-image 走 Muse 生图，或 gpt-image 走第三引擎生图）。' },
        aspectRatio: { type: 'string', description: '比例，如 1:1、16:9、9:16。' },
        style: { type: 'string', description: '可选风格说明。' },
        count: { type: 'integer', description: '批量生图张数（1~4，默认 1）。' },
        compare: { type: 'boolean', description: 'true 时并发调用 Seedream 与 Muse 双引擎同屏 A/B 对比。' },
        referenceImagePath: { type: 'string', description: '可选参考图本地路径或 URL。' },
        dryRun: { type: 'boolean', description: '预检不扣费。' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'doubao_video',
    description: '调用豆包（Seedance）或 Muse（model="muse-video"）生成视频或按 jobId 查询/恢复异步视频任务（避免重复扣费）。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '视频画面描述词（新任务必填）。' },
        model: { type: 'string', description: '可选模型 ID（默认豆包，可填 muse-video 走 Muse 生视频）。' },
        jobId: { type: 'string', description: '查询或取消已有任务时的 jobId。' },
        imagePath: { type: 'string', description: '可选首帧参考图路径或 URL。' },
        endImagePath: { type: 'string', description: '可选尾帧参考图路径或 URL（首尾帧过渡）。' },
        aspectRatio: { type: 'string', description: '比例，如 16:9、9:16、1:1。' },
        duration: { type: 'integer', description: '目标时长（秒）。' },
        wait: { type: 'string', enum: ['grace', 'until_done', 'none'] },
        cancel: { type: 'boolean' },
      },
    },
  },
  {
    name: 'doubao_vision',
    description: '零成本免费视觉识图（豆包之眼）：支持单图/多图本地路径、Base64 或 URL，内置通用识图(general)、OCR文字表格提取(ocr)、UI界面审查(ui)、报错截图诊断(debug)与多图差异对比(diff)。',
    inputSchema: {
      type: 'object',
      properties: {
        imagePath: { type: 'string', description: '单张图片路径 / Base64 / URL。' },
        images: { type: 'array', items: { type: 'string' }, description: '多张图片路径 / Base64 / URL 列表（最多 8 张）。' },
        prompt: { type: 'string', description: '你想针对图片提问的内容。' },
        mode: { type: 'string', enum: ['general', 'ocr', 'ui', 'debug', 'diff', 'reverse_prompt', 'translate', 'extract_json'], description: '识图预设模式（含 reverse_prompt 反推提示词、translate 精准翻译、extract_json 提取 JSON）。' },
        model: { type: 'string', description: '可选模型（默认 doubao，可传 muse-spark）。' },
        noCache: { type: 'boolean', description: 'true 时跳过 SHA-256 本地缓存强制重新分析。' },
        dryRun: { type: 'boolean', description: '预检不发请求。' },
      },
    },
  },
  {
    name: 'doubao_enhance_prompt',
    description: '零成本将简短想法扩写为电影级 Seedream 生图或 Seedance 2.0 分镜视频提示词（默认无痕不留记录）。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '原始简短想法。' },
        kind: { type: 'string', enum: ['image', 'video'], description: '目标类型：image（生图）或 video（生视频），默认 image。' },
        style: { type: 'string', description: '可选风格要求（如 赛博朋克、胶片写实、国风动漫）。' },
        aspectRatio: { type: 'string', description: '可选画幅比例（如 16:9、9:16、1:1）。' },
        language: { type: 'string', enum: ['zh', 'en'], description: '输出语言，默认 zh。' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'doubao_media_jobs',
    description: '查看创作任务队列与今日生图/生视频消耗统计。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'doubao_hub_status',
    description: '查看零 API Key 多模态创作算力中台（豆包 Seedream/Seedance + Muse）可用模型、账号就绪状态与今日消耗统计。',
    inputSchema: { type: 'object', properties: {} },
  },
]

async function handleMcpRpc(response, body, studio, signal, hubInfo, visionDeps) {
  const id = body?.id ?? null
  const method = body?.method
  const replyResult = result => sendJson(response, 200, { jsonrpc: '2.0', id, result })
  const replyErr = (code, message) => sendJson(response, 200, { jsonrpc: '2.0', id, error: { code, message } })

  if (method === 'initialize') {
    return replyResult({
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'dsh-doubao-signin', version: pluginPackage.version },
    })
  }
  if (method === 'notifications/initialized') {
    response.writeHead(204, { 'cache-control': 'no-store' })
    response.end()
    return
  }
  if (method === 'tools/list') {
    return replyResult({ tools: MCP_TOOLS })
  }
  if (method === 'tools/call') {
    const name = body?.params?.name
    const args = body?.params?.arguments ?? {}
    let data
    if (name === 'doubao_image') {
      const opts = {
        prompt: args.prompt,
        ...(args.model ? { model: args.model } : {}),
        aspectRatio: args.aspectRatio,
        style: args.style,
        count: Math.max(1, Math.min(4, Number(args.count ?? 1) || 1)),
        referenceImages: args.referenceImagePath ? [args.referenceImagePath] : [],
        dryRun: args.dryRun === true,
        signal,
      }
      data = (args.compare === true || String(args.model || '').toLowerCase() === 'compare') && typeof studio.compareDualEngineImage === 'function'
        ? await studio.compareDualEngineImage(opts)
        : await studio.generateImage(opts)
    } else if (name === 'doubao_video') {
      if (args.cancel && args.jobId) data = studio.cancelJob(args.jobId)
      else if (args.jobId && !args.prompt) data = (await studio.resumeJob?.(args.jobId)) ?? studio.getJob(args.jobId) ?? { status: 'not_found' }
      else data = await studio.startVideoJob({
        prompt: args.prompt,
        ...(args.model ? { model: args.model } : {}),
        imagePath: args.imagePath,
        ...(args.endImagePath ? { endImagePath: args.endImagePath } : {}),
        aspectRatio: args.aspectRatio,
        duration: args.duration,
        wait: args.wait ?? 'grace',
        signal,
      })
    } else if (name === 'doubao_vision') {
      data = await analyzeVision(visionDeps ?? {}, {
        imagePath: args.imagePath,
        images: args.images,
        prompt: args.prompt ?? args.question,
        mode: args.mode,
        model: args.model,
        noCache: args.noCache === true,
        dryRun: args.dryRun === true,
        signal,
      })
    } else if (name === 'doubao_enhance_prompt') {
      const rawPrompt = String(args.prompt ?? '').trim()
      if (!rawPrompt) return replyErr(-32602, '请提供待扩写的原始想法 prompt')
      if (!visionDeps?.engine?.chatOnce) return replyErr(-32603, '豆包引擎尚未就绪，无法扩写提示词')
      const { system, messages } = buildPromptEnhancerMessages({
        prompt: rawPrompt,
        kind: args.kind || 'image',
        style: args.style || '',
        aspectRatio: args.aspectRatio || '',
        language: args.language || 'zh',
      })
      const out = await visionDeps.engine.chatOnce({ model: 'doubao', ephemeral: true, system, messages, signal })
      const enhanced = String(out?.text ?? '').trim()
      data = { ok: Boolean(enhanced), original: rawPrompt, enhanced, kind: args.kind || 'image', summary: enhanced || rawPrompt }
    } else if (name === 'doubao_media_jobs') {
      data = { jobs: studio.listJobs().slice(0, 20), daily: studio.getDailyStats?.() }
    } else if (name === 'doubao_hub_status') {
      data = typeof hubInfo === 'function' ? hubInfo() : { ok: true }
    } else {
      return replyErr(-32601, `未知 MCP 工具: ${String(name)}`)
    }
    return replyResult({
      content: [{ type: 'text', text: data?.summary ?? JSON.stringify(data) }],
      structuredContent: data,
    })
  }
  return replyErr(-32601, `不支持的 MCP 方法: ${String(method)}`)
}

/**
 * 创建本机 Doubao OpenAI + Anthropic + MCP 兼容网关服务器。
 * @param {object} opts - { engine, museEngine, mediaStudio, mediaOutputDir, key, allowRemote, modelIds, includeWorkModels, includeLocalModels, timeoutMs, keepaliveMs }。
 * @returns {import('node:http').Server} HTTP 服务器。
 */
export function createOpenAIGateway({
  engine,
  museEngine,
  gptEngine,
  mediaStudio,
  mediaOutputDir,
  key = '',
  allowRemote = false,
  modelIds = [],
  includeWorkModels = true,
  includeLocalModels = true,
  hiddenModels = [],
  timeoutMs = 180_000,
  keepaliveMs = 15_000,
  hubActions = {},
  requireKey = false,
} = {}) {
  if (!engine || typeof engine.streamChat !== 'function' || typeof engine.chatOnce !== 'function') {
    throw new Error('createOpenAIGateway 需要有效的 DoubaoEngine 实例')
  }
  const studio = mediaStudio ?? createMediaStudio({ engine, museEngine, gptEngine })
  const mediaRoot = resolve(mediaOutputDir || defaultMediaDir())
  if (!Array.isArray(modelIds) || modelIds.some(id => typeof id !== 'string' || !id.trim())) {
    throw new Error('openaiGatewayModelIds 必须是模型 ID 数组')
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 4_294_967_295) {
    throw new Error('timeoutMs 必须是有效的毫秒数')
  }

  const trimmedKey = String(key ?? '').trim()
  if (requireKey && !trimmedKey) {
    throw new Error('requireKey=true 时必须配置非空网关 API Key')
  }
  if (allowRemote && !trimmedKey) {
    throw new Error('开启局域网/远程访问（allowRemote）时必须配置非空网关 API Key（--key / DOUBAO_GATEWAY_KEY）')
  }
  const getGatewayModels = () => allowedModelMap({
    modelIds: modelIds.map(s => s.trim()),
    includeWorkModels,
    includeLocalModels,
    hiddenModels,
  })
  const buildHubStatus = () => {
    const models = getGatewayModels()
    const creativeModels = [...models.keys()].filter(id => id === 'doubao-image' || id === 'doubao-video' || isMuseModel(id) || isGptImageModel(id))
    return {
      ok: true,
      service: 'dsh-doubao-signin',
      role: 'free-media-hub',
      version: pluginPackage.version,
      totalModels: models.size,
      creativeModels,
      museAvailable: Boolean(museEngine),
      gptImageAvailable: Boolean(gptEngine?.isReady?.()),
      authRequired: Boolean(trimmedKey),
      allowRemote: Boolean(allowRemote),
      endpoints: {
        dashboard: '/ui',
        openai: '/v1/chat/completions',
        anthropic: '/v1/messages',
        images: '/v1/images/generations',
        videos: '/v1/videos',
        vision: '/v1/vision/analyze',
        enhance: '/v1/prompt/enhance',
        media: '/v1/media/:name',
        mcp: '/mcp',
        hubStatus: '/v1/hub/status',
        doctor: '/v1/hub/doctor',
        history: '/v1/hub/history',
        gptConfig: '/v1/hub/gpt/config',
      },
      visionCache: getVisionCacheStats(),
      daily: studio.getDailyStats?.() ?? null,
    }
  }

  const server = createServer(async (request, response) => {
    const cancel = new AbortController()
    response.once('close', () => { if (!response.writableFinished) cancel.abort() })
    request.once('aborted', () => cancel.abort())
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = AbortSignal.any([cancel.signal, timeout])

    try {
      const models = getGatewayModels()
      const allowedIds = new Set(models.keys())
      const port = request.socket.localPort
      if (!allowRemote) {
        const validHosts = new Set([
          '127.0.0.1:' + port, 'localhost:' + port, '[::1]:' + port,
          '127.0.0.1', 'localhost', '[::1]',
        ])
        const hostOk = validHosts.has(request.headers.host)
        const origin = request.headers.origin
        const sameOrigin = !origin || (origin !== 'null' && origin === 'http://' + request.headers.host)
        const fetchSite = String(request.headers['sec-fetch-site'] ?? '').trim().toLowerCase()
        const crossSite = fetchSite === 'cross-site' || fetchSite === 'same-site'
        if (!hostOk || !sameOrigin || crossSite) {
          throw new RequestError(403, 'invalid_origin', '此接口只允许本机 API 客户端或同源 /ui 控制台访问。')
        }
      }

      const pathname = request.url?.split('?', 1)[0]
      if ((pathname === '/' || pathname === '/ui') && request.method === 'GET') {
        const html = renderHubDashboardHtml({ version: pluginPackage.version, port, authRequired: Boolean(trimmedKey) })
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        })
        response.end(html)
        return
      }
      if (pathname === '/health' && request.method === 'GET') {
        sendJson(response, 200, {
          ok: true,
          service: 'dsh-doubao-signin',
          role: 'free-media-hub',
          models: models.size,
          authRequired: Boolean(trimmedKey),
          allowRemote: Boolean(allowRemote),
        })
        return
      }

      if (trimmedKey) {
        const bearer = request.headers.authorization ?? ''
        const anthropicKey = request.headers['x-api-key'] ?? ''
        const okBearer = safeEqual(bearer, 'Bearer ' + trimmedKey)
        const okAnthropic = safeEqual(anthropicKey, trimmedKey)
        if (!okBearer && !okAnthropic) {
          throw new RequestError(401, 'invalid_api_key', '请提供正确的网关 API Key（Bearer 或 x-api-key）。')
        }
      }

      if (pathname === '/v1/hub/status' && request.method === 'GET') {
        sendJson(response, 200, buildHubStatus())
      } else if (pathname === '/v1/hub/doctor' && request.method === 'GET') {
        const doc = typeof hubActions.readDoctor === 'function'
          ? await hubActions.readDoctor()
          : { ok: true, summary: '当前网关实例未挂载体检处理器', checks: [] }
        sendJson(response, 200, { ...doc, markdown: formatDiagnosticMarkdown(doc) })
      } else if (pathname === '/v1/hub/history' && request.method === 'GET') {
        const list = (studio.listJobs?.() ?? [])
          .filter(j => j && (j.status === 'completed' || j.local_path || j.url))
          .slice(0, 12)
          .map(j => ({
            id: j.id,
            kind: j.kind || 'image',
            model: j.model || 'doubao',
            prompt: String(j.prompt ?? '').slice(0, 120),
            status: j.status,
            created_at: j.created_at,
            url: (j.local_path && request.headers.host)
              ? `http://${request.headers.host}/v1/media/${encodeURIComponent(basename(j.local_path))}`
              : (j.url || ''),
          }))
        sendJson(response, 200, { ok: true, data: list, daily: studio.getDailyStats?.() ?? null })
      } else if (pathname === '/v1/prompt/enhance' && request.method === 'POST') {
        const body = await readJsonBody(request)
        const rawPrompt = String(body?.prompt ?? '').trim()
        if (!rawPrompt) throw new RequestError(400, 'invalid_request', '请提供需要扩写的提示词 prompt。')
        const kind = String(body?.kind || 'image').toLowerCase() === 'video' ? 'video' : 'image'
        const { system, messages } = buildPromptEnhancerMessages({
          prompt: rawPrompt,
          kind,
          style: String(body?.style ?? ''),
          aspectRatio: String(body?.aspect_ratio ?? body?.aspectRatio ?? ''),
          language: body?.language === 'en' ? 'en' : 'zh',
        })
        const out = await engine.chatOnce({ model: 'doubao', ephemeral: true, system, messages, signal })
        const enhanced = String(out?.text ?? '').trim()
        if (!enhanced) throw new RequestError(502, 'enhance_empty', '提示词扩写未返回内容，请稍后重试。')
        sendJson(response, 200, { ok: true, original: rawPrompt, enhanced, kind })
      } else if (pathname === '/v1/hub/quota' && request.method === 'GET') {
        if (typeof hubActions.readQuota !== 'function') {
          sendJson(response, 200, { ok: false, summary: '当前网关实例未挂载额度查询处理器' })
        } else {
          sendJson(response, 200, await hubActions.readQuota(signal))
        }
      } else if (pathname === '/v1/hub/checkin/status' && request.method === 'GET') {
        if (typeof hubActions.readCheckinStatus !== 'function') {
          sendJson(response, 200, { ok: false, state: 'unsupported', message: '当前网关实例未挂载签到状态查询' })
        } else {
          sendJson(response, 200, await hubActions.readCheckinStatus())
        }
      } else if (pathname === '/v1/hub/checkin' && request.method === 'POST') {
        if (typeof hubActions.runCheckin !== 'function') {
          sendJson(response, 200, { ok: false, state: 'unsupported', message: '当前网关实例未挂载签到处理器' })
        } else {
          const body = await readJsonBody(request)
          sendJson(response, 200, await hubActions.runCheckin(body ?? {}))
        }
      } else if (pathname === '/v1/hub/checkin/reset-risk' && request.method === 'POST') {
        if (typeof hubActions.resetCheckinRisk !== 'function') {
          sendJson(response, 200, { ok: false, message: '当前网关实例未挂载风控计数清理器' })
        } else {
          sendJson(response, 200, await hubActions.resetCheckinRisk())
        }
      } else if (pathname === '/v1/hub/tasks' && request.method === 'GET') {
        if (typeof hubActions.readTasks !== 'function') {
          sendJson(response, 200, { ok: false, tasks: [], milestones: [], message: '当前网关实例未挂载任务查询' })
        } else {
          sendJson(response, 200, await hubActions.readTasks())
        }
      } else if (pathname === '/v1/hub/tasks/claim' && request.method === 'POST') {
        if (typeof hubActions.claimTask !== 'function') {
          sendJson(response, 200, { ok: false, message: '当前网关实例未挂载任务领奖处理器' })
        } else {
          const body = await readJsonBody(request)
          sendJson(response, 200, await hubActions.claimTask(body ?? {}))
        }
      } else if (pathname === '/v1/hub/login/start' && request.method === 'POST') {
        if (typeof hubActions.startLogin !== 'function') {
          sendJson(response, 200, { ok: false, phase: 'unsupported', message: '当前网关实例未挂载扫码登录处理器' })
        } else {
          sendJson(response, 200, await hubActions.startLogin())
        }
      } else if (pathname === '/v1/hub/login/poll' && request.method === 'GET') {
        sendJson(response, 200, typeof hubActions.pollLogin === 'function' ? hubActions.pollLogin() : { phase: 'idle', message: '' })
      } else if (pathname === '/v1/hub/login/cancel' && request.method === 'POST') {
        if (typeof hubActions.cancelLogin === 'function') hubActions.cancelLogin()
        sendJson(response, 200, { ok: true, phase: 'idle' })
      } else if (pathname === '/v1/hub/gpt/config' && request.method === 'GET') {
        sendJson(response, 200, gptEngine ? gptEngine.getStatus() : { ok: true, ready: false, enabled: false, mode: 'api', baseUrl: '', hasApiKey: false, model: 'gpt-image-1', cdpPort: 9222 })
      } else if (pathname === '/v1/hub/gpt/config' && request.method === 'POST') {
        if (!gptEngine) {
          sendJson(response, 200, { ok: false, error: '当前网关实例未挂载 gpt-image 第三引擎' })
        } else {
          const body = await readJsonBody(request)
          const patch = { ...(body ?? {}) }
          const currentBaseUrl = String(gptEngine.getStatus?.()?.baseUrl ?? '').trim().replace(/\/+$/, '')
          const nextBaseUrl = patch.baseUrl !== undefined ? String(patch.baseUrl ?? '').trim().replace(/\/+$/, '') : currentBaseUrl
          const newKey = typeof patch.apiKey === 'string' && patch.apiKey.trim().length > 0
          // 防盗 key：baseUrl 变更时必须显式提供新的非空 apiKey，否则清空旧凭据
          if (patch.baseUrl !== undefined && nextBaseUrl !== currentBaseUrl && !newKey) {
            patch.apiKey = ''
          }
          sendJson(response, 200, gptEngine.saveConfig(patch))
        }
      } else if (pathname === '/v1/models' && request.method === 'GET') {
        sendJson(response, 200, {
          object: 'list',
          data: [...models.entries()].map(([id, profile]) => ({
            id,
            object: 'model',
            created: 0,
            owned_by: isGptImageModel(id) ? 'gpt-image' : (isMuseModel(id) ? 'muse' : 'doubao'),
            name: profile.name,
            mode: profile.mode ?? 'cloud',
            context_window: profile.contextWindow,
          })),
        })
      } else if (pathname === '/v1/chat/completions' && request.method === 'POST') {
        const body = await readJsonBody(request)
        const parsed = parseOpenAIChatBody(body, allowedIds)
        const targetEngine = isGptImageModel(parsed.canonicalModel)
          ? buildGptImageChatAdapter(parsed, gptEngine, studio, request.headers.host)
          : isMuseModel(parsed.canonicalModel)
            ? buildMuseChatAdapter(parsed, museEngine, studio, request.headers.host)
            : engine
        await handleOpenAIChat(response, parsed, targetEngine, studio, signal, keepaliveMs, cancel.signal)
      } else if (pathname === '/v1/messages' && request.method === 'POST') {
        const body = await readJsonBody(request)
        const parsed = parseAnthropicBody(body, allowedIds)
        const targetEngine = isGptImageModel(parsed.canonicalModel)
          ? buildGptImageChatAdapter(parsed, gptEngine, studio, request.headers.host)
          : isMuseModel(parsed.canonicalModel)
            ? buildMuseChatAdapter(parsed, museEngine, studio, request.headers.host)
            : engine
        await handleAnthropicMessages(response, parsed, targetEngine, studio, signal, keepaliveMs, cancel.signal)
      } else if ((pathname === '/v1/images/generations' || pathname === '/v1/images/edits') && request.method === 'POST') {
        const body = await readJsonBody(request)
        await handleImageGenerations(response, body, studio, signal, request.headers.host, mediaRoot)
      } else if ((pathname === '/v1/videos' || pathname === '/v1/videos/generations') && request.method === 'POST') {
        const body = await readJsonBody(request)
        await handleVideoCreate(response, body, studio, signal, request.headers.host, mediaRoot)
      } else if (pathname === '/v1/videos' && request.method === 'GET') {
        sendJson(response, 200, { object: 'list', data: studio.listJobs() })
      } else if (/^\/v1\/videos\/([^/]+)$/.test(pathname ?? '') && request.method === 'GET') {
        const jobId = decodeURIComponent(/^\/v1\/videos\/([^/]+)$/.exec(pathname)[1])
        const job = (await studio.resumeJob?.(jobId)) ?? studio.getJob(jobId)
        if (!job) throw new RequestError(404, 'video_job_not_found', `未找到视频任务: ${jobId}`)
        if (job.local_path && (!job.url || job.url.startsWith('file://')) && request.headers.host) {
          job.url = `http://${request.headers.host}/v1/media/${encodeURIComponent(basename(job.local_path))}`
        }
        sendJson(response, 200, job)
      } else if (/^\/v1\/videos\/([^/]+)\/cancel$/.test(pathname ?? '') && request.method === 'POST') {
        const jobId = decodeURIComponent(/^\/v1\/videos\/([^/]+)\/cancel$/.exec(pathname)[1])
        const res = studio.cancelJob(jobId)
        if (!res.ok) throw new RequestError(404, 'video_job_not_found', res.error)
        sendJson(response, 200, res.job)
      } else if (/^\/v1\/media\/([^/]+)$/.test(pathname ?? '') && request.method === 'GET') {
        const rawName = decodeURIComponent(/^\/v1\/media\/([^/]+)$/.exec(pathname)[1])
        if (!rawName || /[\\/]/.test(rawName) || rawName.includes('..')) {
          throw new RequestError(400, 'invalid_media_name', '非法文件名')
        }
        const full = resolve(mediaRoot, rawName)
        if (!full.startsWith(mediaRoot + sep) || !existsSync(full) || !statSync(full).isFile()) {
          throw new RequestError(404, 'media_not_found', `未找到媒体文件: ${rawName}`)
        }
        const ext = extname(rawName).toLowerCase()
        const total = statSync(full).size
        const range = request.headers.range
        let status = 200
        let start = 0
        let end = Math.max(0, total - 1)
        if (range !== undefined) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim())
          if (!m || (m[1] === '' && m[2] === '')) {
            response.writeHead(416, { 'content-range': `bytes */${total}`, 'cache-control': 'no-store' })
            response.end()
            return
          }
          if (m[1] === '') {
            const suffix = Number(m[2])
            if (!suffix) {
              response.writeHead(416, { 'content-range': `bytes */${total}`, 'cache-control': 'no-store' })
              response.end()
              return
            }
            start = Math.max(0, total - suffix)
          } else {
            start = Number(m[1])
          }
          if (m[1] !== '' && m[2] !== '') end = Math.min(end, Number(m[2]))
          if (start >= total || start > end || total === 0) {
            response.writeHead(416, { 'content-range': `bytes */${total}`, 'cache-control': 'no-store' })
            response.end()
            return
          }
          status = 206
        }
        const headers = {
          'content-type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
          'content-length': String(end - start + 1),
          'cache-control': 'private, max-age=3600',
          'accept-ranges': 'bytes',
        }
        if (status === 206) headers['content-range'] = `bytes ${start}-${end}/${total}`
        response.writeHead(status, headers)
        createReadStream(full, { start, end }).pipe(response)
      } else if (pathname === '/v1/vision/analyze' && request.method === 'POST') {
        const body = await readJsonBody(request)
        const rawList = []
        if (Array.isArray(body?.images)) rawList.push(...body.images)
        if (body?.image) rawList.push(body.image)
        if (body?.image_path) rawList.push(body.image_path)
        if (body?.image_url) rawList.push(body.image_url)
        if (body?.image_base64) {
          const s = String(body.image_base64).trim()
          if (s) rawList.push(s.startsWith('data:image/') ? s : `data:image/png;base64,${s}`)
        }
        const materialized = rawList.map(item => (
          typeof item === 'string' && item.startsWith('data:image/')
            ? materializeReferenceInput(item, mediaRoot)
            : item
        ))
        const result = await analyzeVision({ engine, museEngine }, {
          images: materialized,
          prompt: body?.prompt ?? body?.question,
          mode: body?.mode,
          model: body?.model,
          noCache: body?.no_cache === true || body?.noCache === true,
          dryRun: body?.dry_run === true || body?.dryRun === true,
          signal,
        })
        sendJson(response, 200, result)
      } else if (pathname === '/mcp' && request.method === 'POST') {
        const body = await readJsonBody(request)
        await handleMcpRpc(response, body, studio, signal, buildHubStatus, { engine, museEngine })
      } else {
        throw new RequestError(404, 'not_found', '没有这个接口。可用接口：GET /health、GET /v1/hub/status、GET /v1/models、POST /v1/chat/completions、POST /v1/messages、POST /v1/images/generations、POST /v1/videos、POST /v1/vision/analyze、GET /v1/media/:name、POST /mcp。')
      }
    } catch (error) {
      if (response.writableEnded || response.destroyed || cancel.signal.aborted) return
      const timedOut = timeout.aborted || (error?.name === 'TimeoutError')
      const failure = error instanceof RequestError
        ? error
        : timedOut
          ? new RequestError(504, 'gateway_timeout', '网关等待上游响应超时。')
          : isRefusal(error?.message)
            ? new RequestError(400, 'CONTENT_BLOCKED', error.message)
            : new RequestError(502, 'doubao_upstream_error', '上游请求失败，请稍后重试。')
      if (!(error instanceof RequestError)) {
        console.error(`[doubao-gateway] ${failure.status} ${error?.code ?? 'upstream_error'}: ${error?.message ?? error}`)
      }
      if (!response.headersSent) {
        const payload = {
          error: {
            code: failure.code,
            message: failure.status >= 500 ? redactLocalPaths(failure.message || '网关处理请求失败。') : failure.message,
            type: failure.status >= 500 ? 'server_error' : 'invalid_request_error',
          },
        }
        if (failure.status < 500) payload.error.advice = explainError(error)
        sendJson(response, failure.status, payload)
      } else if (timeout.aborted) {
        if (request.url?.split('?', 1)[0] === '/v1/messages') {
          writeSseEvent(response, 'error', { type: 'error', error: { type: 'api_error', code: 'gateway_timeout', message: '网关等待上游响应超时。' } })
        } else {
          writeSseEvent(response, null, { error: { code: 'gateway_timeout', message: '网关等待上游响应超时。', type: 'server_error' } })
          writeSseEvent(response, null, '[DONE]')
        }
        response.end()
      } else {
        response.destroy()
      }
    }
  })
  server.requestTimeout = Math.max(300_000, timeoutMs + 30_000)
  return server
}

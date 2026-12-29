/**
 * 豆包统一聊天引擎 —— 收口直连流式、客户端页面 fetch 实时流式、无痕（官方+自动清理）、
 * 15 模型路由、工具调用流式过滤、号池故障转移与风控熔断。
 *
 * 所有上层入口（DSH LLM adapter、`doubao_chat` 工具、本机 OpenAI/Anthropic 网关）
 * 均调用本引擎，彻底消除过去三条路径各自残缺的问题。
 *
 * @module src/doubao-engine.js
 */
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import { cleanMuseText } from './muse-engine.js'
import {
  CHAT_PATH,
  CREATIVE_MODELS,
  MODELS,
  buildChatBody,
  createSseLineSplitter,
  createToolCallStreamFilter,
  extractUpstreamErrorCode,
  flattenMessages,
  isSmartModel,
  parseSseLine,
  renderToolPrompt,
} from './protocol.js'
import {
  SAMANTHA_CHAT_PATH,
  buildEphemeralBody,
  parseEphemeralSseLine,
  supportsNativeEphemeral,
} from './ephemeral-chat.js'
import {
  ASYNC_STREAM_PATH,
  LATEST_MESSAGELIST_PATH,
  extractImageContentKey,
  extractMediaFromMessageList,
  formatMediaMarkdown,
  imageUrlQualityScore,
  isCreationClarifyingNotice,
  isCreationCompletedNotice,
  isGeneratingMediaNotice,
  isMediaCreationPrompt,
  isVideoCreationPrompt,
} from './media.js'
import { directChatStream, directPostJson, CHAT_AID } from './direct.js'
import { getEffectiveModels } from './discovery.js'
import { runToolLocalResponder } from './tool-local.js'
import { browserRelayAvailable, browserRelayChatStream } from './browser-relay.js'
import { resolveChatUsage } from './tokens.js'
import { resolveMediaSourceBytes, uploadFileAttachment, uploadImageAttachment } from './upload.js'
import {
  Circuit,
  Pacer,
  applyPromptBudget,
  classifyFailure,
  RISK_MESSAGE,
  cleanForWire,
  createRefusalTracker,
  createThinkingLoopGuard,
  defaultRiskStatePath,
  isDoubaoFallbackReply,
  isRefusal,
  thinkingGuardEnabled,
} from './hardening.js'
import { listEnabledAccounts, withAccountFailover } from './account-pool.js'
import { deleteDoubaoConversations, normalizeConversationIds } from './conversation-delete.js'
import { identityFromFingerprint } from './browser-fingerprint.js'
import { localSessionTitle } from './session-title.js'
import {
  deleteConversationId,
  extractConversationId,
  extractQuestionId,
  getConversationId,
  saveConversationId,
  sessionKey as makeSessionKey,
} from './conversation-store.js'
import { ensureSession } from './session.js'
import { selectSmartModel } from './smart-router.js'

/** 豆包停止服务端生成端点（取消/提前断流时及时止损，避免继续消耗额度）。 */
export const BREAK_STREAM_PATH = '/im/message/break_stream_msg'

const MODEL_ALIASES = {
  'doubao-pro-chat': 'doubao',
  'doubao-lite': 'doubao-2.1-lite',
  'doubao-work-auto': 'doubao-auto',
}

const UPSTREAM_ERROR_MESSAGES = {
  '710012001': '豆包登录已失效（710012001）。',
  '710020202': '豆包拒绝了本次请求参数（710020202）。',
  '710022002': '豆包上游访问频繁（710022002），请稍候再试。',
  '710022004': RISK_MESSAGE,
}

const FALLBACK_CANDIDATES = [
  '出了点问题，请稍后重试。',
  '出了点问题，请稍后重试！',
  '出了点问题，请稍后重试.',
  '出了点问题,请稍后重试。',
  '出了点问题,请稍后重试！',
  '出了点问题,请稍后重试.',
]

function upsertMediaItem(list, item) {
  if (!item?.url) return
  if (item.kind === 'image') {
    const contentKey = extractImageContentKey(item.url)
    const score = imageUrlQualityScore(item.url)
    const idx = list.findIndex(x => x?.kind === 'image' && extractImageContentKey(x.url) === contentKey)
    if (idx >= 0) {
      if (score > imageUrlQualityScore(list[idx].url)) list[idx] = item
      return
    }
  } else if (list.some(x => x?.kind === item.kind && x?.url === item.url)) {
    return
  }
  list.push(item)
}

/**
 * 判断前缀缓冲是否仍可能是豆包的“出了点问题，请稍后重试。”通用失败提示。
 * @param {string} text - 已缓冲的开头文本。
 * @returns {boolean} 仍可能匹配时为 true（继续暂存几字）。
 */
function couldBeFallbackPrefix(text) {
  const s = String(text ?? '').trimStart()
  if (!s) return true
  if (s.length > 24) return false
  const normalized = s.replace(/^出了点问题([，,])\s*/, '出了点问题$1')
  return FALLBACK_CANDIDATES.some(candidate => candidate.startsWith(normalized)) || isDoubaoFallbackReply(s)
}

/** 本地电脑操控模式指令：防止豆包抢跑云端沙箱下载链接，专注调用宿主传入的本机工具。 */
export const LOCAL_AGENT_PROMPT = [
  '[本地电脑执行模式（Local Agent）]',
  '当前会话运行在用户本机环境接入模式，你的职责是通过接入的本机工具直接操控用户电脑（读写本地文件、打开本机软件/浏览器、生成本地 Word/Excel/PPT/PDF/网页/代码、执行本机终端命令）。',
  '规则：',
  '1. 严禁使用豆包云端工作区/云端 Linux 沙箱替代本地操作，严禁声称自己在云电脑或 Linux 沙箱里，也绝不要回复“切换到豆包客户端本地电脑模式”。',
  '2. 需要操控电脑、启动本地应用、执行命令或创建/修改本地文件时，必须输出 `<tool_call>` 块调用下方可用工具列表中的本机工具，并完整填写必填(!)参数。',
  '3. 格式硬性要求：`<tool_call>` 标签后紧跟的第一个字符必须是 `{`（单行合法 JSON），且结尾必须有完整闭合标签 `</tool_call>`；严禁使用 `<invoke>`、`<parameter>`、DSML 等 XML 子标签（上游网关会剥离非 JSON 标签导致工具无法执行）。',
  '4. 若确实调用失败或缺少对应工具，必须附上实际工具报错详情，不要编造“工具未连通”。',
].join('\n')

function buildLocalAgentPrompt(options, fallbackWorkspace) {
  const plat = process.platform === 'win32'
    ? 'Windows (win32)'
    : process.platform === 'darwin'
      ? 'macOS (darwin)'
      : `${process.platform}`
  const cwd = options?.workspaceRoot ?? fallbackWorkspace ?? process.cwd()
  const home = os.homedir()
  const toolNames = new Set((options?.tools ?? []).map(t => (t?.function ?? t)?.name).filter(Boolean))
  const shellHint = toolNames.has('pwsh')
    ? '本机命令执行工具为 `pwsh`（PowerShell），调用格式：`<tool_call>{"name":"pwsh","arguments":{"description":"中文说明","command":"PowerShell命令"}}</tool_call>`（`command` 与 `description` 均为必填）；例如在 Windows 打开 Edge 请用 `Start-Process msedge`。'
    : toolNames.has('run_code')
      ? '当前请求为 PTC 编排模式（`run_code`），请直接调用 `<tool_call>{"name":"run_code","arguments":{"description":"中文说明","code":"..."}}</tool_call>` 在本机执行。'
      : toolNames.has('bash')
        ? '本机命令执行工具为 `bash`，请直接输出 `<tool_call>` 调用。'
        : ''
  return [
    LOCAL_AGENT_PROMPT,
    `当前用户本机真实环境：操作系统=${plat} | 用户目录=${home} | 工作目录=${cwd}`,
    ...(shellHint ? [shellHint] : []),
  ].join('\n')
}

/**
 * 解析模型名与运行模式（`doubao:local` / `doubao-local` -> `mode: 'local'`，其余为 `'cloud'`）。
 * @param {string} model - 请求模型 id。
 * @returns {{baseModel: string|undefined, mode: 'cloud'|'local'}} 模型解析结果。
 */
export function parseModelMode(model) {
  if (!model || typeof model !== 'string') return { baseModel: undefined, mode: 'cloud' }
  const catalog = getEffectiveModels()
  const trimmed = model.trim()
  let mode = 'cloud'
  let raw = trimmed
  if (raw.endsWith(':local')) {
    mode = 'local'
    raw = raw.slice(0, -':local'.length)
  } else if (raw.endsWith(':cloud')) {
    raw = raw.slice(0, -':cloud'.length)
  } else if (raw.endsWith('-local') && !catalog[raw] && !MODELS[raw]) {
    mode = 'local'
    raw = raw.slice(0, -'-local'.length)
  }
  const key = MODEL_ALIASES[raw] ?? raw
  return { baseModel: (catalog[key] || MODELS[key] || CREATIVE_MODELS[key]) ? key : undefined, mode }
}

/**
 * 解析模型名（支持历史别名与 `:local`/`:cloud` 后缀），未命中返回 undefined。
 * @param {string} model - 请求模型 id。
 * @returns {string|undefined} 规范模型 id。
 */
export function resolveDoubaoModel(model) {
  return parseModelMode(model).baseModel
}

/**
 * 规范化 OpenAI 风格消息数组（清洗宿主注入，并将 assistant.tool_calls 保留为文本上下文）。
 * @param {Array<object>} rawMessages - 原始消息列表。
 * @param {string} [system] - 顶层 system 文本。
 * @returns {Array<{role: string, content: string}>} 清洗后的消息数组。
 */
export function normalizeWireMessages(rawMessages, system) {
  const combined = system
    ? [{ role: 'system', content: system }, ...(rawMessages ?? [])]
    : [...(rawMessages ?? [])]
  const out = []
  for (const m of combined) {
    if (!m || typeof m !== 'object') continue
    const role = m.role === 'developer' ? 'system' : (m.role ?? 'user')
    let text = ''
    const inlineBlockCalls = []
    if (typeof m.content === 'string') {
      text = m.content
    } else if (Array.isArray(m.content)) {
      text = m.content
        .filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text'))
        .map(p => p.text ?? '')
        .join('')
      for (const p of m.content) {
        if (p && typeof p === 'object' && p.type === 'tool-call' && p.name) {
          inlineBlockCalls.push(p)
        }
      }
    } else if (m.content != null) {
      text = String(m.content)
    }
    const allCalls = [...(Array.isArray(m.tool_calls) ? m.tool_calls : []), ...inlineBlockCalls]
    if (role === 'assistant' && allCalls.length > 0) {
      const callsText = allCalls
        .map(c => {
          const name = c?.function?.name ?? c?.name
          if (!name) return ''
          let args = c?.function?.arguments ?? c?.arguments ?? {}
          if (typeof args === 'string') {
            try { args = JSON.parse(args) } catch { /* 保留 */ }
          }
          return `<tool_call>${JSON.stringify({ name, arguments: args })}</tool_call>`
        })
        .filter(Boolean)
        .join('\n')
      if (callsText) text = text ? `${text}\n${callsText}` : callsText
    }
    const cleaned = cleanForWire(text, role)
    if (!cleaned) continue
    out.push({
      role,
      content: cleaned,
      ...(m.name ? { name: m.name } : {}),
      ...(m.isError ? { isError: true } : {}),
    })
  }
  return out
}

/**
 * 从任意 SSE 原始帧里尽可能提取服务端数字 conversation_id。
 * @param {object|null} raw - 解析后的 JSON 帧。
 * @returns {string|undefined} 合法数字 ID。
 */
function extractCidFromRaw(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const cid = extractConversationId([{ raw }])
  const valid = normalizeConversationIds(cid ? [cid] : [])
  return valid[0]
}

/**
 * 构建结构化上游异常。
 * @param {string} message - 错误文案。
 * @param {string} [requestId] - 上游 logid。
 * @param {string} [code] - 错误码。
 * @returns {Error} 异常对象。
 */
function upstreamError(message, requestId, code = 'DOUBAO_UPSTREAM_ERROR') {
  const isNumeric = /^\d+$/.test(String(code))
  const errCode = isNumeric ? 'DOUBAO_UPSTREAM_ERROR' : String(code)
  const err = Object.assign(new Error(message), {
    code: errCode,
    failure: { code: errCode, message, ...(requestId ? { requestId } : {}) },
  })
  if (isNumeric) err.upstreamCode = String(code)
  return err
}

function makeEngineAbortError(reason) {
  const err = new Error(reason?.message || (typeof reason === 'string' ? reason : '') || '请求已取消')
  err.name = 'AbortError'
  err.code = 'ABORTED'
  err.failure = { code: 'ABORTED', message: err.message }
  return err
}

function makeEngineTimeoutError(message = '请求超时') {
  const err = new Error(message)
  err.name = 'TimeoutError'
  err.code = 'ETIMEDOUT'
  err.upstreamCode = 'TIMEOUT'
  return err
}

function combineSignals(parentSignal, timeoutMs) {
  const ms = Number(timeoutMs)
  if (!Number.isFinite(ms) || ms <= 0) return parentSignal
  const timeoutSig = AbortSignal.timeout(ms)
  if (!parentSignal) return timeoutSig
  try {
    return AbortSignal.any([parentSignal, timeoutSig])
  } catch {
    return parentSignal
  }
}

/** 可取消地等待 Pacer 锁；若取消后锁才到手，立即 release 防止死锁泄漏。 */
function beginPacerCancellable(pacer, signal) {
  if (!signal) return pacer.begin()
  if (signal.aborted) return Promise.reject(makeEngineAbortError(signal.reason))
  return new Promise((resolve, reject) => {
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      reject(makeEngineAbortError(signal.reason))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(pacer.begin()).then(rawRelease => {
      if (settled || signal.aborted) {
        settled = true
        try { rawRelease?.() } catch { /* 忽略 */ }
        if (!signal.aborted) return
        return
      }
      settled = true
      signal.removeEventListener('abort', onAbort)
      resolve(rawRelease)
    }, error => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      reject(error)
    })
  })
}

const HOST_LLM_CODES = new Set([
  'EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'MALFORMED_RESPONSE', 'QUOTA', 'RATE_LIMIT',
  'SERVER', 'STREAM_CLOSED', 'TIMEOUT', 'TRANSPORT', 'ABORTED', 'ACCOUNT_QUOTA',
  'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID', 'AUTH', 'CONTENT_REFUSED',
  'CONTEXT_WINDOW_EXCEEDED', 'INVALID_CREDENTIAL', 'INVALID_REQUEST', 'MISSING_CREDENTIAL',
])

/**
 * 把内部/上游错误归类为宿主 @deepseek-ai/dsh-llm 认识的 LLM_FAILURE_CODES 分类码。
 * @param {any} err - 原始错误。
 * @param {AbortSignal} [signal] - 调用方主动取消信号。
 * @returns {{code: string, message: string, status?: number, providerRetryAfterMs?: number}} 分类结果。
 */
export function classifyDoubaoLlmFailure(err, signal) {
  const rawCode = String(err?.code ?? '')
  const upstreamCode = String(err?.upstreamCode ?? '')
  const msg = String(err?.message ?? err ?? '')
  const haystack = `${rawCode} ${upstreamCode} ${msg}`
  const status = Number(err?.status ?? err?.statusCode ?? err?.failure?.status)
  const retryAfterMatch = /retry[-_ ]after[^0-9]*(\d+)/i.exec(msg)
  const providerRetryAfterMs = Number(err?.providerRetryAfterMs) > 0
    ? Number(err.providerRetryAfterMs)
    : (retryAfterMatch ? Number(retryAfterMatch[1]) * 1000 : undefined)
  const finish = (code, message = msg || code) => ({
    code,
    message,
    ...(Number.isFinite(status) && status > 0 ? { status } : {}),
    ...(providerRetryAfterMs ? { providerRetryAfterMs } : {}),
  })

  if (signal?.aborted) return finish('ABORTED', msg || '已取消')
  if (err?.name === 'TimeoutError' || rawCode === 'ETIMEDOUT' || upstreamCode === 'TIMEOUT' || /timed?\s*out|请求超时|读取超时/i.test(msg)) {
    return finish('TIMEOUT')
  }
  if (rawCode === 'ABORTED' || err?.name === 'AbortError') return finish('ABORTED')
  if (/710012001|710012002/.test(haystack) || (status === 401) || /登录.*(?:失效|过期|未登录)|未登录.*客户端|凭据.*失效/.test(msg)) {
    return finish('ACCOUNT_SIGN_IN_REQUIRED')
  }
  if (rawCode === 'DOUBAO_CIRCUIT_OPEN') {
    if (/710022002/.test(haystack)) return finish('RATE_LIMIT')
    // 宿主 LLM_FAILURE_CODES 没有 ACCOUNT_RATE_LIMIT，风控冷却统一用宿主标准 RATE_LIMIT；
    // 适配器的 retryableCodes 特意不含 RATE_LIMIT，因此不会被自动重试，原始原因保留在 engineCode。
    if (/710022004/.test(haystack) || /冷却|熔断/.test(msg)) return finish('RATE_LIMIT', msg)
    return finish('SERVER')
  }
  if (rawCode === 'DOUBAO_RISK_VERIFY' || /710022004|710010702/.test(haystack)) {
    return finish('RATE_LIMIT', RISK_MESSAGE)
  }
  if (/710022002/.test(haystack)) return finish('RATE_LIMIT')
  if (rawCode === 'DOUBAO_RISK' || (err?.kind === 'risk' && !/710022002/.test(haystack))) {
    return finish('RATE_LIMIT', msg)
  }
  if (/710020202|invalid param|common invalid param/i.test(haystack) || status === 400) {
    return finish('INVALID_REQUEST')
  }
  if (classifyFailure(msg).kind === 'moderated' || rawCode === 'CONTENT_REFUSED') {
    return finish('CONTENT_REFUSED')
  }
  if (rawCode === 'ECONNRESET' || rawCode === 'EPIPE' || rawCode === 'EAI_AGAIN' || rawCode === 'ENOTFOUND'
    || rawCode.startsWith('UND_ERR_') || /fetch failed|socket hang up|network error|connection reset/i.test(msg)) {
    return finish('TRANSPORT')
  }
  if (rawCode === 'EMPTY_RESPONSE' || /空响应|empty response/i.test(msg)) return finish('EMPTY_RESPONSE')
  if (rawCode === 'STREAM_CLOSED' || /stream closed|premature close|unexpected end of stream|流.*(?:中断|意外关闭)/i.test(msg)) {
    return finish('STREAM_CLOSED')
  }
  if (rawCode === 'RATE_LIMIT' || status === 429) return finish('RATE_LIMIT')
  if ((Number.isFinite(status) && status >= 500) || /HTTP 5\d\d/.test(msg) || rawCode === 'SERVER') return finish('SERVER')
  if (rawCode === 'DOUBAO_UPSTREAM_ERROR') {
    if (/出了点问题/.test(msg)) return finish('SERVER')
    return finish('SERVER')
  }
  if (HOST_LLM_CODES.has(rawCode)) return finish(rawCode)
  return finish(rawCode || 'UNKNOWN')
}

/**
 * 把任意错误包装成带 own `code` 与 `failure` 快照的 Error（符合宿主 normalizeLlmFailure 契约）。
 * @param {any} err - 原始错误。
 * @param {AbortSignal} [signal] - 调用方信号（区分主动取消与超时）。
 * @returns {Error} 归一化后的错误。
 */
export function toLlmFailureError(err, signal) {
  const info = classifyDoubaoLlmFailure(err, signal)
  if (err instanceof Error && err.code === info.code && err.failure?.code === info.code
    && Object.prototype.hasOwnProperty.call(err, 'code')
    && Object.prototype.hasOwnProperty.call(err, 'failure')) {
    return err
  }
  const originalCode = err?.engineCode ?? err?.code
  const wrapped = new Error(info.message)
  if (err?.stack) wrapped.stack = err.stack
  if (err?.cause !== undefined) wrapped.cause = err.cause
  wrapped.name = info.code === 'ABORTED' ? 'AbortError' : 'Error'
  if (originalCode !== undefined) wrapped.engineCode = String(originalCode)
  if (err?.upstreamCode !== undefined) wrapped.upstreamCode = String(err.upstreamCode)
  Object.defineProperty(wrapped, 'code', { value: info.code, enumerable: true, configurable: true, writable: true })
  const failure = { code: info.code, message: info.message }
  if (info.status) failure.status = info.status
  if (info.providerRetryAfterMs) failure.providerRetryAfterMs = info.providerRetryAfterMs
  Object.defineProperty(wrapped, 'failure', { value: failure, enumerable: true, configurable: true, writable: true })
  return wrapped
}

/**
 * 创建统一豆包聊天引擎。
 * @param {object} deps - 依赖项。
 * @returns {object} `{ streamChat, chatOnce, circuit, pacer }`。
 */
export function createDoubaoEngine(deps) {
  const {
    config = {},
    getIdentity = () => ({ found: false }),
    browserIdentity = identityFromFingerprint,
    cookieSource = async () => ({ header: '', source: 'none', ready: false }),
    ensureSigner,
    listAccounts = listEnabledAccounts,
    withFailover = withAccountFailover,
    renewSession = ensureSession,
    deleteConversations = deleteDoubaoConversations,
    canBrowserRelay = browserRelayAvailable,
    browserRelay = browserRelayChatStream,
    uploadImage = uploadImageAttachment,
    uploadFile = uploadFileAttachment,
    getRemainingCredits,
    workspaceRoot,
    fetchImpl = fetch,
    pacer = new Pacer({ minIntervalMs: config.minIntervalMs }),
    circuit = new Circuit({
      cooldownMs: config.riskCooldownMs,
      accountRiskTtlMs: config.accountRiskTtlMs,
      stateFile: deps.riskStateFile ?? (!process.env.NODE_TEST_CONTEXT && config.persistRiskState !== false ? defaultRiskStatePath() : ''),
    }),
    log = () => {},
  } = deps

  /**
   * 拿可用设备身份：客户端 Local State 优先，其次浏览器抓到的 fingerprint.json。
   * @returns {object|undefined} 身份对象。
   */
  function pickIdentity() {
    const probe = getIdentity()
    if (probe?.found && probe.identity) return probe.identity
    return browserIdentity()
  }

  function collectMessageImageSources(rawMessages) {
    const out = []
    const lastUser = [...(rawMessages ?? [])].reverse().find(m => m?.role === 'user')
    if (Array.isArray(lastUser?.content)) {
      for (const p of lastUser.content) {
        if (p?.type === 'image_url' && p?.image_url?.url) out.push(p.image_url.url)
        else if (p?.type === 'image' && typeof p?.source?.data === 'string') {
          out.push(`data:${p.source.media_type ?? 'image/png'};base64,${p.source.data}`)
        }
      }
    }
    return out
  }

  function applyCreativePromptPrefix(msgs, skill) {
    if (!skill || !Array.isArray(msgs) || msgs.length === 0) return msgs
    const copy = msgs.map(m => ({ ...m }))
    for (let i = copy.length - 1; i >= 0; i -= 1) {
      if (copy[i]?.role !== 'user') continue
      const text = String(copy[i].content ?? '').trim()
      if (skill === 'imageGen' && text && !/^\s*生成图片[:：]/.test(text)) {
        copy[i].content = `生成图片：${text}`
      } else if (skill === 'videoGen' && text && !/^\s*生成视频[:：]/.test(text)) {
        copy[i].content = `生成视频：${text}`
      }
      break
    }
    return copy
  }

  /**
   * 构造上游请求体与路径，并做 32K 预算截断。
   * @param {string} model - 已解析的模型 id。
   * @param {object} options - 调用参数。
   * @returns {{path: string, body: object, isNativeEphemeral: boolean, useEphemeral: boolean, budget: object, conversationId?: string}} 请求描述。
   */
  function isolateCreativeMessages(rawMessages) {
    const out = []
    let seenUser = false
    for (let i = (rawMessages?.length ?? 0) - 1; i >= 0; i -= 1) {
      const m = rawMessages[i]
      if (!m || typeof m !== 'object') continue
      if (m.role !== 'user') {
        if (seenUser) break
        continue
      }
      const blocks = typeof m.content === 'string'
        ? [m.content]
        : Array.isArray(m.content)
          ? m.content.filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text')).map(p => p.text ?? '')
          : []
      const cleaned = blocks.map(cleanMuseText).filter(Boolean).join('\n').trim()
      if (!cleaned) continue
      if (out[0]?.content !== cleaned) out.unshift({ role: 'user', content: cleaned })
      seenUser = true
    }
    return out
  }

  function promptBudgetLimit(modelProfile) {
    const explicit = Number(config.promptMaxChars)
    if (Number.isInteger(explicit) && explicit > 0) return explicit
    const ctxWindow = Number(modelProfile?.contextWindow ?? modelProfile?.context_window)
      || Number(optionsContextWindowFallback(config))
      || 128_000
    return Math.min(Math.max(ctxWindow * 3, 120_000), 600_000)
  }

  function optionsContextWindowFallback(cfg) {
    return Number(cfg?.contextWindowTokens ?? cfg?.contextWindow) || 0
  }

  function preparePayload(model, options) {
    const catalog = getEffectiveModels()
    const profile = catalog[model] ?? MODELS[model] ?? CREATIVE_MODELS[model]
    const effectiveSkill = options.skill ?? profile?.skill
    const executionMode = options.executionMode ?? parseModelMode(options.model).mode
    const isLocal = !effectiveSkill && executionMode === 'local'
    const isCreativeSkill = effectiveSkill === 'imageGen' || effectiveSkill === 'videoGen'
    const sourceMessages = isCreativeSkill
      ? isolateCreativeMessages(options.messages)
      : options.messages
    const msgs = applyCreativePromptPrefix(
      normalizeWireMessages(sourceMessages, isCreativeSkill || effectiveSkill ? undefined : options.system),
      effectiveSkill,
    )
    const toolPrompt = !effectiveSkill && options.tools?.length ? renderToolPrompt(options.tools) : ''
    const combinedToolPrompt = [isLocal ? buildLocalAgentPrompt(options, workspaceRoot) : '', toolPrompt].filter(Boolean).join('\n\n')
    const useEphemeral = config.ephemeral !== false && options.ephemeral !== false
    const hasMediaAttachments = Boolean(
      options.imageAttachments?.length
      || options.fileAttachments?.length
      || options.referenceImages?.length
      || options.referenceFiles?.length
      || collectMessageImageSources(options.messages).length,
    )
    const hasSkillOrAttachments = Boolean(effectiveSkill || hasMediaAttachments)
    const wantsVideo = !isLocal && (effectiveSkill === 'videoGen' || isVideoCreationPrompt(msgs))
    // 视频生成 / 技能 / 附件需要 /chat/completion（完结仍自动删会话）
    // 本地工具需要带工作模式选项的请求。
    const nativeEphemeral = useEphemeral && supportsNativeEphemeral(model)
      && !wantsVideo && !hasSkillOrAttachments && !isLocal

    if (nativeEphemeral) {
      let prompt = flattenMessages(msgs)
      if (combinedToolPrompt) prompt = `${combinedToolPrompt}\n\n${prompt}`
      const budget = applyPromptBudget(prompt, promptBudgetLimit(profile))
      const effort = options.reasoningEffort
      const deepThink = effort === 'low'
        ? false
        : (['high', 'xhigh', 'max'].includes(effort) ? true : (profile?.deepThink ?? 0) > 0)
      const body = buildEphemeralBody({
        text: budget.text || '你好',
        botId: profile?.botId,
        deepThink,
        autoCot: profile?.agentMode === 1,
      })
      return {
        path: SAMANTHA_CHAT_PATH,
        body,
        profile,
        effectiveSkill,
        wantsVideo,
        isNativeEphemeral: true,
        useEphemeral: true,
        executionMode,
        budget,
        promptText: budget.text || '你好',
        toolPromptText: combinedToolPrompt,
        hasConversation: false,
      }
    }

    // 工作模型无痕（用 /chat/completion + 完结自动删会话）或显式关闭无痕后的真多轮
    let conversationId
    if (!useEphemeral && !options.skipSavedConversation && config.statefulChat !== false) {
      try {
        const key = makeSessionKey(options)
        conversationId = getConversationId(key)
        if (conversationId) log(`复用豆包会话 ${conversationId}（key=${key.slice(0, 20)}）`)
      } catch (error) {
        log('会话查询失败，退回无状态: ' + error.message)
      }
    }

    const body = buildChatBody({
      model,
      modelProfile: profile,
      messages: msgs,
      toolPrompt: combinedToolPrompt,
      reasoningEffort: options.reasoningEffort,
      conversationId,
      skill: effectiveSkill,
      imageAttachments: options.imageAttachments,
      fileAttachments: options.fileAttachments,
    })
    const allBlocks = (body.messages ?? []).flatMap(m => (Array.isArray(m?.content_block) ? m.content_block : []))
    const textBlock = allBlocks.find(b => b?.block_type === 10000)?.content?.text_block
    const budget = applyPromptBudget(textBlock?.text ?? '', promptBudgetLimit(profile))
    if (budget.truncated && textBlock) textBlock.text = budget.text

    return {
      path: CHAT_PATH,
      body,
      profile,
      effectiveSkill,
      wantsVideo,
      hasMediaAttachments,
      isNativeEphemeral: false,
      useEphemeral,
      executionMode,
      budget,
      conversationId,
      promptText: textBlock?.text ?? '',
      toolPromptText: combinedToolPrompt,
      hasConversation: Boolean(conversationId),
    }
  }

  /**
   * 选路拿流：直连（含号池切换与静默续期）优先，失败按允许开关降级到 CDP 页面 fetch 流式。
   * @param {object} prepared - preparePayload 产物。
   * @param {object} options - 调用选项。
   * @returns {Promise<{stream: AsyncGenerator<string>, via: 'direct'|'cdp', getRequestId: () => string|undefined, activeCookie: string, identity?: object, signer?: object}>} 通道结果。
   */
  async function openUpstreamStream(prepared, options) {
    const identity = pickIdentity()
    let activeCookie = ''
    let lastDirectErr = null
    const pooled = config.directFirst !== false ? listAccounts() : []
    const usePool = config.accountFailover !== false && pooled.length > 1
    const cookiePre = usePool ? null : await cookieSource().catch(() => ({ header: '' }))
    if (cookiePre?.blocked) throw new Error('没有可用账号，请在登录页启用账号或重新扫码。')
    // 默认浏览器和桌面客户端可能登录了另一个账号，不能用它们代发账号池中的请求。
    const pooledRequest = usePool || cookiePre?.source === 'pool'
    const primaryAccountKey = usePool
      ? 'pool'
      : String(cookiePre?.account?.id ?? 'default')

    const relaySwitchAllowed = () => (
      !pooledRequest && config.allowBrowserRelay !== false
      && process.env.DSH_DOUBAO_BROWSER_RELAY !== '0'
      && canBrowserRelay()
      && Boolean(prepared.promptText)
      && !prepared.hasMediaAttachments
    )

    if (config.directFirst !== false && circuit.isAccountFlagged(primaryAccountKey) && relaySwitchAllowed()) {
      log(`账号(${primaryAccountKey})处于直连风控记忆期内，跳过直连直接走独立浏览器网页中转`)
      try {
        const relayRes = await browserRelay(prepared.promptText, {
          signal: options.signal,
          timeoutMs: options.timeoutMs ?? config.timeoutMs ?? 120_000,
        })
        return {
          stream: relayRes.stream,
          via: 'browser-relay',
          getRequestId: () => undefined,
          activeCookie: cookiePre?.header ?? '',
          identity,
        }
      } catch (relayErr) {
        log(`独立浏览器网页中转失败: ${relayErr.message}`)
        const isRiskPrompt = /710022004|人机验证|滑块/.test(relayErr.message)
        if (isRiskPrompt) {
          circuit.trip()
          log('独立浏览器触发人机验证，已进入风控熔断冷却')
        }
        throw upstreamError(
          relayErr.message,
          undefined,
          isRiskPrompt ? 'DOUBAO_RISK_VERIFY' : 'DOUBAO_RELAY_ERROR',
        )
      }
    }

    if (config.directFirst !== false) {
      const attemptDirect = async cookieHeader => {
        activeCookie = cookieHeader
        const timeoutMs = options.timeoutMs ?? config.timeoutMs ?? 180_000
        const sig = combineSignals(options.signal, timeoutMs)
        try {
          const r = await directChatStream({
            body: prepared.body,
            path: prepared.path,
            identity,
            getCookie: async () => cookieHeader,
            signal: sig,
            timeoutMs,
            fetchImpl,
          })
          if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
          if (sig?.aborted) throw makeEngineTimeoutError(`直连请求超时（${timeoutMs}ms）`)
          return r
        } catch (err) {
          if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
          if (sig?.aborted || err?.name === 'TimeoutError' || err?.code === 'ETIMEDOUT') {
            throw makeEngineTimeoutError(`直连请求超时（${timeoutMs}ms）`)
          }
          throw err
        }
      }

      let directRes
      try {
        if (usePool) {
          const failover = await withFailover({
            accounts: pooled,
            call: async (cookieHeader, account) => {
              const r = await attemptDirect(cookieHeader)
              if (r.ok) log(`直连成功（账号 ${account.label ?? account.id}）`)
              return r
            },
          })
          if (!failover.ok && !failover.result) {
            if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
            throw upstreamError(failover.message || '没有可用账号，请重新扫码。', undefined, failover.message ? 'DOUBAO_UPSTREAM_ERROR' : 'ACCOUNT_SIGN_IN_REQUIRED')
          }
          directRes = failover.ok
            ? failover.result
            : { ok: false, kind: failover.result?.kind ?? 'http', code: failover.result?.code, message: failover.message ?? '所有账号都失败了' }
        } else {
          directRes = await attemptDirect(cookiePre.header)
        }
      } catch (attemptErr) {
        if (options.signal?.aborted || attemptErr?.name === 'AbortError' || attemptErr?.code === 'ABORTED') {
          throw makeEngineAbortError(options.signal?.reason ?? attemptErr)
        }
        if (attemptErr?.upstreamCode === 'TIMEOUT' || attemptErr?.code === 'ETIMEDOUT' || attemptErr?.name === 'TimeoutError') {
          throw attemptErr
        }
        if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
        throw attemptErr
      }

      if (directRes.ok) {
        return {
          stream: directRes.stream,
          via: 'direct',
          getRequestId: () => directRes.requestId,
          activeCookie,
          identity,
        }
      }

      // 单号过期时尝试静默续期并重试一次直连
      if (directRes.kind === 'auth' && cookiePre?.source === 'pool') {
        throw new Error('所选账号的登录状态已失效，请在登录页重新扫码。')
      }
      if (directRes.kind === 'auth') {
        const renewed = await renewSession({ onProgress: m => log(`凭据续期: ${m}`) }).catch(e => ({ ok: false, message: e.message }))
        if (renewed.ok) {
          const freshCookie = await cookieSource().catch(() => ({ header: '' }))
          const retry = await attemptDirect(freshCookie.header)
          if (retry.ok) {
            return {
              stream: retry.stream,
              via: 'direct',
              getRequestId: () => retry.requestId,
              activeCookie,
              identity,
            }
          }
          directRes = retry
        } else if (config.allowBridgeFallback === false || typeof ensureSigner !== 'function') {
          throw new Error(
            `${directRes.message}。静默续期也失败：${renewed.message}。`
            + '跑一次 doubao_login 扫码登录即可。',
          )
        }
      }

      if (Number(directRes.code) === 710022002) {
        circuit.trip(710022002, 'direct')
        throw upstreamError(UPSTREAM_ERROR_MESSAGES['710022002'], directRes.requestId, '710022002')
      }
      // 只有上游明确返回了风控错误码才标记账号风险；本地 cookie 不齐没有 code，不应记成 710022004。
      if (directRes.kind === 'risk' && Number(directRes.code) > 0) {
        circuit.flagAccount(primaryAccountKey)
        log(`账号(${primaryAccountKey})直连触发 ${directRes.code}，已记入短时效直连避让标记`)
      } else if (directRes.kind === 'risk') {
        log(`本地会话 cookie 不完整（${directRes.message}），未向上游发请求，不标记风控`)
      }

      lastDirectErr = directRes
      const canTryBrowserRelay = directRes.kind === 'risk' && relaySwitchAllowed()

      // 续聊触发 710020202 参数拒绝时，直接抛给外层清掉失效 conversationId 后新建重试，不拿同一旧会话盲目降级 CDP
      if (directRes.code === 710020202 && !prepared.useEphemeral && prepared.conversationId) {
        throw upstreamError(directRes.message, directRes.requestId)
      }

      if (pooledRequest || config.allowBridgeFallback === false || typeof ensureSigner !== 'function') {
        if (canTryBrowserRelay) {
          log('直连触发 710022004，自动切独立浏览器网页中转（不依赖豆包桌面端）')
          try {
            const relayRes = await browserRelay(prepared.promptText, {
              signal: options.signal,
              timeoutMs: options.timeoutMs ?? config.timeoutMs ?? 120_000,
            })
            return {
              stream: relayRes.stream,
              via: 'browser-relay',
              getRequestId: () => undefined,
              activeCookie,
              identity,
            }
          } catch (relayErr) {
            log(`独立浏览器网页中转失败: ${relayErr.message}`)
            const isRiskPrompt = /710022004|人机验证|滑块/.test(relayErr.message)
            if (isRiskPrompt) {
              circuit.trip()
              log('独立浏览器触发人机验证，已进入风控熔断冷却')
            }
            throw upstreamError(
              relayErr.message,
              directRes.requestId,
              isRiskPrompt ? 'DOUBAO_RISK_VERIFY' : 'DOUBAO_RELAY_ERROR',
            )
          }
        }
        if (directRes.kind === 'risk' && Number(directRes.code) > 0) {
          circuit.trip(directRes.code, 'direct')
          log('直连触发 710022004 且未启用可用中转，已进入风控熔断冷却')
        }
        const msg = directRes.kind === 'risk' && Number(directRes.code) > 0 ? RISK_MESSAGE : directRes.message
        if (directRes.kind === 'auth') {
          throw upstreamError(directRes.message || msg, directRes.requestId, '710012001')
        }
        if (directRes.status >= 500 && Number.isFinite(Number(directRes.status))) {
          const httpErr = new Error(msg)
          httpErr.status = directRes.status
          throw httpErr
        }
        throw directRes.code ? upstreamError(msg, directRes.requestId, String(directRes.code)) : new Error(msg)
      }
      log(`直连失败(${directRes.kind})，降级 CDP 页面 fetch 通道: ${directRes.message}`)
    }

    if (typeof ensureSigner !== 'function') {
      throw new Error(lastDirectErr?.message ?? '没有可用的豆包通信通道')
    }

    let client
    try {
      client = await ensureSigner()
      if (typeof client.postChatStream === 'function') {
        const res = await client.postChatStream(prepared.body, {
          signal: options.signal,
          path: prepared.path,
          timeoutMs: options.timeoutMs ?? config.timeoutMs ?? 180_000,
        })
        return {
          stream: res.stream,
          via: 'cdp',
          getRequestId: res.getRequestId,
          activeCookie,
          identity,
          signer: client,
        }
      }
      const sse = await client.postChat(prepared.body, options.signal, prepared.path)
      return {
        stream: (async function* single() { if (sse) yield sse })(),
        via: 'cdp',
        getRequestId: () => undefined,
        activeCookie,
        identity,
        signer: client,
      }
    } catch (error) {
      if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
      if (lastDirectErr?.kind === 'risk' && relaySwitchAllowed()) {
        log(`桌面客户端通道不可用(${error.message})，改走独立浏览器网页中转`)
        const relayRes = await browserRelay(prepared.promptText, {
          signal: options.signal,
          timeoutMs: options.timeoutMs ?? config.timeoutMs ?? 120_000,
        })
        return {
          stream: relayRes.stream,
          via: 'browser-relay',
          getRequestId: () => undefined,
          activeCookie,
          identity,
        }
      }
      const fail = classifyFailure(error.message)
      if (fail.kind === 'risk') circuit.trip(fail.code, 'cdp')
      throw new Error(fail.message)
    }
  }

  /**
   * 一次流式对话：产出 `think` / `text` / `tool-calls` / `meta` / `done` 事件。
   * @param {object} options - { model, messages, system, tools, reasoningEffort, signal, timeoutMs, sessionId, ephemeral }。
   * @returns {AsyncGenerator<object>} 归一化事件流。
   */
  async function* streamChat(options = {}) {
    const localTitle = localSessionTitle(options)
    if (localTitle !== undefined) {
      log('标题请求本地生成（未发往豆包）: ' + localTitle.slice(0, 30))
      yield { type: 'text', text: localTitle }
      yield { type: 'meta', via: 'local', ephemeral: true, unknownFrames: 0, truncated: false, originalLength: 0, notes: ['标题本地生成'] }
      yield { type: 'done' }
      return
    }

    const checkCircuitOpen = () => {
      if (!circuit.open) return
      const remainSec = Math.ceil(circuit.remainingMs / 1000)
      log(`风控熔断冷却中（剩 ${remainSec}s），跳过本次上游请求`)
      const reason = circuit.reasonCode === 710022002
        ? '上次请求访问频繁（710022002）。请等待冷却结束。'
        : circuit.reasonCode === 710022004
          ? '上次插件请求被豆包拦截（710022004）。' + (circuit.noChallenge
            ? '已检查原窗口，未出现滑块，无需再发消息验证。'
            : '如有验证提示，请按页面指引操作。')
          : '「解除风控冷却」只影响本地计时。'
      throw upstreamError(
        `豆包处于风控熔断冷却中（还剩 ${remainSec}s，未向豆包发请求）。` + reason
        + '本插件的豆包模型共用冷却，:local 也需要联网。',
        undefined,
        'DOUBAO_CIRCUIT_OPEN',
      )
    }

    checkCircuitOpen()

    const parsedModel = parseModelMode(options.model)
    let smartRoute = null
    let resolvedModel = parsedModel.baseModel ?? resolveDoubaoModel(config.defaultModel) ?? 'doubao'
    if (isSmartModel(resolvedModel)) {
      const credits = typeof options.remainingCredits === 'number'
        ? options.remainingCredits
        : (typeof getRemainingCredits === 'function' ? getRemainingCredits() : undefined)
      smartRoute = selectSmartModel({
        messages: options.messages,
        tools: options.tools,
        remainingCredits: credits,
        minCreditsToKeep: config.minCreditsToKeep,
        conserveCredits: options.conserveCredits ?? config.conserveCredits,
      })
      resolvedModel = smartRoute.model
      log(`智能省流路由：doubao-smart -> ${smartRoute.model}（${smartRoute.estimatedRate} · ${smartRoute.reason}）`)
    }
    const executionMode = options.executionMode ?? parsedModel.mode
    const isLocalMode = executionMode === 'local'
    // 整轮流（含读取、SSE 解析、工具本地桥接）受统一超时约束；options.signal 主动取消与超时区分开
    const streamTimeoutMs = Number(options.timeoutMs ?? config.timeoutMs ?? 180_000)
    const runSignal = combineSignals(options.signal, streamTimeoutMs)
    let streamFinishedFlag = false

    const imgSources = [...(options.referenceImages ?? []), ...collectMessageImageSources(options.messages)]
    const fileSources = [...(options.referenceFiles ?? [])]
    let resolvedImages = Array.isArray(options.imageAttachments) ? [...options.imageAttachments] : []
    let resolvedFiles = Array.isArray(options.fileAttachments) ? [...options.fileAttachments] : []
    if (imgSources.length > 0 || fileSources.length > 0) {
      const cookieRes = await cookieSource().catch(() => ({ header: '' }))
      const identity = pickIdentity()
      for (const src of imgSources) {
        const { bytes, filename } = await resolveMediaSourceBytes(src, { fetchImpl, signal: options.signal, requireImage: true })
        resolvedImages.push(await uploadImage({ bytes, filename, cookieHeader: cookieRes.header, identity, fetchImpl, signal: options.signal }))
      }
      for (const src of fileSources) {
        const { bytes, filename } = await resolveMediaSourceBytes(src, { fetchImpl, signal: options.signal })
        resolvedFiles.push(await uploadFile({ bytes, filename, cookieHeader: cookieRes.header, identity, fetchImpl, signal: options.signal }))
      }
    }

    let prepared = preparePayload(resolvedModel, {
      ...options,
      executionMode,
      imageAttachments: resolvedImages,
      fileAttachments: resolvedFiles,
    })
    const isVideoTask = Boolean(
      prepared.wantsVideo
      || prepared.effectiveSkill === 'videoGen'
      || isVideoCreationPrompt(options.messages),
    )
    const rawRelease = await beginPacerCancellable(pacer, runSignal).catch(err => {
      if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
      if (runSignal.aborted) throw makeEngineTimeoutError(`请求在排队/执行中超过 ${streamTimeoutMs}ms`)
      throw err
    })
    let pacerReleased = false
    const release = () => {
      if (pacerReleased) return
      pacerReleased = true
      rawRelease()
    }
    let preserveCidForAsyncMedia = false

    let toolLocalStop = null
    let capturedCid
    let capturedQuestionId = ''
    let capturedAsyncTaskId = ''
    let streamFinished = false
    let pendingMedia = false
    let sawClarifying = false
    let sawCloudSandbox = false
    const emittedMedia = []
    let unknownFrames = 0
    let pendingErrorCode
    let channel
    let emittedText = ''
    let emittedThinking = ''
    const emittedToolCalls = []
    let retriedFreshConversation = false
    const thinkingGuard = (config.thinkingLoopGuard !== false && options.thinkingLoopGuard !== false && thinkingGuardEnabled())
      ? createThinkingLoopGuard(options.thinkingLoopGuardOptions ?? config.thinkingLoopGuardOptions)
      : null
    let thinkingSuppressed = false
    const refusalTracker = createRefusalTracker()
    const toolFilter = options.tools?.length ? createToolCallStreamFilter(options.tools) : null
    // 仅在开头缓冲极短一段（最多 7 字），用于拦截“出了点问题，请稍后重试”而不影响正常流式首字输出
    let fallbackHold = ''
    let fallbackResolved = false

    const releaseFallbackHold = () => {
      if (fallbackResolved) return ''
      if (couldBeFallbackPrefix(fallbackHold)) return ''
      fallbackResolved = true
      const out = fallbackHold
      fallbackHold = ''
      return out
    }

    const sleepAbortable = (ms, sig) => new Promise((resolve, reject) => {
      if (sig?.aborted) return reject(sig.reason ?? new Error('aborted'))
      const timer = setTimeout(() => {
        sig?.removeEventListener('abort', onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        reject(sig?.reason ?? new Error('aborted'))
      }
      sig?.addEventListener('abort', onAbort, { once: true })
    })

    const hasAnyOutput = () => Boolean(
      emittedText || emittedThinking || emittedMedia.length || emittedToolCalls.length || fallbackHold,
    )

    try {
      if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
      if (runSignal.aborted) throw makeEngineTimeoutError(`请求超时（${streamTimeoutMs}ms）`)
      checkCircuitOpen()
      let toolLocalOutcome = { calls: [], localRejected: false }
      let sseState = { thinkingIds: new Set(), seenMedia: new Set(), seenImageScores: new Map() }
      let processLine = () => []
      let emitTextPiece = () => []

      for (let attempt = 0; attempt < 2; attempt += 1) {
        streamFinished = false
        streamFinishedFlag = false
        toolLocalStop?.()
        toolLocalStop = null
        pendingErrorCode = undefined
        fallbackHold = ''
        fallbackResolved = false
        capturedAsyncTaskId = ''
        pendingMedia = false
        sawClarifying = false
        sawCloudSandbox = false
        unknownFrames = 0
        sseState = { thinkingIds: new Set(), seenMedia: new Set(), seenImageScores: new Map() }
        const startedWithContinuation = Boolean(!prepared.useEphemeral && prepared.conversationId)

        try {
          channel = await openUpstreamStream(prepared, options)
        } catch (openErr) {
          const isStale710020202 = attempt === 0
            && !retriedFreshConversation
            && startedWithContinuation
            && !options.signal?.aborted
            && !hasAnyOutput()
            && /710020202/.test(String(openErr?.message ?? ''))
          if (!isStale710020202) throw openErr
          const key = makeSessionKey(options)
          deleteConversationId(key)
          log(`续聊会话(${prepared.conversationId})被上游 710020202 拒绝，已清除失效绑定并按完整历史新建会话重试一次`)
          retriedFreshConversation = true
          prepared = preparePayload(resolvedModel, {
            ...options,
            executionMode,
            imageAttachments: resolvedImages,
            fileAttachments: resolvedFiles,
            skipSavedConversation: true,
          })
          continue
        }

        const shouldBridgeToolLocal = isLocalMode
          && !prepared.isNativeEphemeral
          && prepared.profile?.agentMode === 1
          && channel.via === 'direct'
          && Boolean(prepared.body?.option?.unique_key)
          && Boolean(channel.identity?.deviceId)
          && config.enableToolLocal !== false
          && options.enableToolLocal !== false
        const toolLocalCtrl = new AbortController()
        const bridgeSignal = combineSignals(toolLocalCtrl.signal, streamTimeoutMs)
        let bridgeDone = false
        toolLocalStop = () => {
          bridgeDone = true
          try { toolLocalCtrl.abort() } catch { /* 忽略 */ }
        }
        const toolLocalPromise = shouldBridgeToolLocal
          ? runToolLocalResponder({
              uniqueKey: prepared.body.option.unique_key,
              deviceId: channel.identity.deviceId,
              aid: CHAT_AID,
              declaredTools: options.tools ?? [],
              isStreamDone: () => streamFinished || bridgeDone || toolLocalCtrl.signal.aborted,
              signal: bridgeSignal,
              workspaceRoot: options.workspaceRoot ?? workspaceRoot,
              postJson: (p, b) => directPostJson({
                path: p,
                body: b,
                identity: channel.identity,
                getCookie: async () => channel.activeCookie || (await cookieSource().catch(() => ({ header: '' }))).header,
                signal: bridgeSignal,
                fetchImpl,
              }),
            }).catch(() => ({ calls: [], localRejected: false }))
          : Promise.resolve({ calls: [], localRejected: false })

        const splitter = createSseLineSplitter()

        const appendContent = (ev, events) => {
          const thinking = ev.kind === 'think' ? ev.text : ev.thinking
          if (thinking) {
            emittedThinking += thinking
            events.push({ type: 'think', text: thinking })
          }
          if (ev.kind === 'text' && ev.text) events.push({ type: 'text', text: ev.text })
          if (ev.media?.length) events.push({ type: 'media', items: ev.media })
        }

        processLine = (line, forceBoth = false) => {
          if (!line) return []
          const eventsOut = []

          if ((prepared.isNativeEphemeral && channel.via !== 'browser-relay') || forceBoth) {
            const ev = parseEphemeralSseLine(line, sseState)
            if (ev) {
              if (ev.conversationId && !capturedCid) capturedCid = ev.conversationId
              if (ev.asyncTaskId && !capturedAsyncTaskId) capturedAsyncTaskId = ev.asyncTaskId
              if (ev.pendingMedia) pendingMedia = true
              if (ev.kind === 'error') {
                const code = ev.errorCode
                const fail = classifyFailure(code || ev.errorMessage)
                if (fail.kind === 'risk') {
                  circuit.trip(fail.code || code, channel.via)
                  log(`上游返回风控错误(${code || fail.code || 'risk'})，已进入风控熔断冷却`)
                }
                throw upstreamError(
                  UPSTREAM_ERROR_MESSAGES[code] ?? fail.message,
                  channel.getRequestId?.(),
                  code ? String(code) : 'DOUBAO_UPSTREAM_ERROR',
                )
              }
              appendContent(ev, eventsOut)
              if (eventsOut.length) return eventsOut
              if (!forceBoth) {
                if (ev.kind === 'unknown') unknownFrames += 1
                return eventsOut
              }
            } else if (!forceBoth) {
              return []
            }
          }

          const ev = parseSseLine(line, sseState)
          if (!ev) return []
          const cid = extractCidFromRaw(ev.raw)
          if (cid && !capturedCid) capturedCid = cid
          const qid = extractQuestionId(ev.raw)
          if (qid && !capturedQuestionId) capturedQuestionId = qid
          if (ev.asyncTaskId && !capturedAsyncTaskId) capturedAsyncTaskId = ev.asyncTaskId
          if (ev.pendingMedia) pendingMedia = true
          if (ev.clarifying) sawClarifying = true
          if (Array.isArray(ev.raw?.patch_op)) {
            for (const op of ev.raw.patch_op) {
              const blocks = op?.patch_value?.content_block ?? []
              if (Array.isArray(blocks) && blocks.some(b => b?.block_type === 10019 || b?.content?.file_operation_block)) {
                sawCloudSandbox = true
              }
            }
          }

          const errCode = extractUpstreamErrorCode(ev.raw)
          if (errCode && !pendingErrorCode) {
            pendingErrorCode = errCode
            if (errCode === '710022004' || errCode === '710022002') {
              circuit.trip(errCode, channel.via)
              log(`SSE 流含风控码 ${errCode}（via=${channel.via}），已进入风控熔断冷却`)
            }
            // 登录失效等明确不可继续的错误立即抛出（不等 EOF），便于上层换号/续期
            if (errCode === '710012001' || errCode === '710012002') {
              throw upstreamError(
                UPSTREAM_ERROR_MESSAGES[errCode] ?? `豆包登录已失效（${errCode}）。`,
                channel.getRequestId?.(),
                errCode,
              )
            }
          }

          appendContent(ev, eventsOut)
          if (!eventsOut.length && ev.kind === 'unknown') unknownFrames += 1
          return eventsOut
        }

        emitTextPiece = piece => {
          const res = []
          if (!piece) return res
          const ref = refusalTracker.push(piece)
          if (ref.refusal === true) {
            throw upstreamError(classifyFailure(piece).message, channel.getRequestId?.())
          }
          if (ref.refusal === null || !ref.text) return res

          let ready = ref.text
          if (!fallbackResolved) {
            fallbackHold += ready
            if (couldBeFallbackPrefix(fallbackHold)) return res
            ready = releaseFallbackHold()
          }
          if (!ready) return res

          emittedText += ready
          if (toolFilter) {
            const filtered = toolFilter.push(ready)
            if (filtered.emitText) res.push({ type: 'text', text: filtered.emitText })
            if (filtered.calls.length) {
              emittedToolCalls.push(...filtered.calls)
              res.push({ type: 'tool-calls', calls: filtered.calls })
            }
          } else {
            res.push({ type: 'text', text: ready })
          }
          return res
        }

        const handleThinkEvent = ev => {
          if (!thinkingGuard) return ev
          if (thinkingSuppressed) return null
          if (thinkingGuard.observe(ev.text)) {
            thinkingSuppressed = true
            log('检测到持续重复思考循环，已停止转发冗余思考并等待最终正文/工具调用完成')
            return null
          }
          return ev
        }

        for await (const chunk of channel.stream) {
          if (options.signal?.aborted) throw makeEngineAbortError(options.signal.reason)
          if (runSignal.aborted) throw makeEngineTimeoutError(`请求超时（${streamTimeoutMs}ms）`)
          for (const line of splitter.push(chunk)) {
            for (const ev of processLine(line)) {
              if (ev.type === 'think') {
                const kept = handleThinkEvent(ev)
                if (kept) yield kept
              } else if (ev.type === 'text') {
                for (const out of emitTextPiece(ev.text)) yield out
              } else if (ev.type === 'media') {
                for (const item of ev.items) {
                  upsertMediaItem(emittedMedia, item)
                  yield { type: 'media', media: item }
                }
              }
            }
          }
        }
        for (const line of splitter.flush()) {
          for (const ev of processLine(line)) {
            if (ev.type === 'think') {
              const kept = handleThinkEvent(ev)
              if (kept) yield kept
            } else if (ev.type === 'text') {
              for (const out of emitTextPiece(ev.text)) yield out
            } else if (ev.type === 'media') {
              for (const item of ev.items) {
                upsertMediaItem(emittedMedia, item)
                yield { type: 'media', media: item }
              }
            }
          }
        }
        streamFinished = true
        streamFinishedFlag = true
        try { toolLocalCtrl.abort() } catch { /* 主流已结束，停止 responder 后台轮询 */ }
        toolLocalOutcome = await toolLocalPromise

        // 续聊被 710020202 拒绝且本轮未吐出任何正文/思考/媒体/工具调用时，清掉失效会话绑定并自动新建会话重试一次
        if (
          attempt === 0
          && !retriedFreshConversation
          && startedWithContinuation
          && pendingErrorCode === '710020202'
          && !options.signal?.aborted
          && !hasAnyOutput()
          && !(toolLocalOutcome?.calls?.length)
        ) {
          const key = makeSessionKey(options)
          deleteConversationId(key)
          log(`续聊会话(${prepared.conversationId})在 SSE 阶段被 710020202 拒绝，已清除失效绑定并按完整历史新建会话重试一次`)
          retriedFreshConversation = true
          capturedCid = undefined
          capturedQuestionId = ''
          prepared = preparePayload(resolvedModel, {
            ...options,
            executionMode,
            imageAttachments: resolvedImages,
            fileAttachments: resolvedFiles,
            skipSavedConversation: true,
          })
          continue
        }
        break
      }

      if (toolLocalOutcome?.calls?.length) {
        emittedToolCalls.push(...toolLocalOutcome.calls)
        yield { type: 'tool-calls', calls: toolLocalOutcome.calls }
      }

      // 流尾收尾：检查审核、通用失败兜底与未放行的尾部缓冲
      const refEnd = refusalTracker.done()
      if (refEnd.refusal) {
        throw upstreamError(classifyFailure('该内容涉嫌违反').message, channel.getRequestId?.())
      }
      const leftover = (refEnd.text || '') + fallbackHold
      fallbackHold = ''
      const fullCheck = (emittedText + leftover).trim()

      if (pendingErrorCode || isDoubaoFallbackReply(fullCheck)) {
        let message = pendingErrorCode
          ? (UPSTREAM_ERROR_MESSAGES[pendingErrorCode] ?? `豆包上游返回错误码 ${pendingErrorCode}。`)
          : classifyFailure(fullCheck).message
        if (!pendingErrorCode && MODELS[resolvedModel]?.agentMode === 1) {
          message += ' 这是「豆包工作」模型，通用失败有时与工作权益有关；'
            + '若你账号没开通工作权益，可改选「豆包」或「豆包 专家」（对话面）。'
        }
        throw upstreamError(message, channel.getRequestId?.(), pendingErrorCode ? String(pendingErrorCode) : 'DOUBAO_UPSTREAM_ERROR')
      }

      if (leftover) {
        if (isRefusal(leftover)) {
          throw upstreamError(classifyFailure(leftover).message, channel.getRequestId?.())
        }
        if (toolFilter) {
          const f1 = toolFilter.push(leftover)
          if (f1.emitText) yield { type: 'text', text: f1.emitText }
          if (f1.calls.length) {
            emittedToolCalls.push(...f1.calls)
            yield { type: 'tool-calls', calls: f1.calls }
          }
        } else {
          yield { type: 'text', text: leftover }
        }
      }
      if (toolFilter) {
        const fEnd = toolFilter.flush()
        if (fEnd.emitText) yield { type: 'text', text: fEnd.emitText }
        if (fEnd.calls.length) {
          emittedToolCalls.push(...fEnd.calls)
          yield { type: 'tool-calls', calls: fEnd.calls }
        }
      }
      if (isLocalMode && emittedToolCalls.length === 0 && options.tools?.length) {
        const finalTextForDiag = (emittedText + leftover).trim()
        const hasBrokenToolTag = /<tool_call>/i.test(finalTextForDiag)
        const hasCloudHijack = sawCloudSandbox || /(?:当前(?:会话|我)?运行在云(?:端|电脑)|切换到「?本地电脑」?模式|Linux\s*沙箱)/i.test(finalTextForDiag)
        if (hasBrokenToolTag || hasCloudHijack) {
          const reason = hasBrokenToolTag
            ? '豆包上游剥离或截断了模型输出的工具调用 JSON（仅保留 `<tool_call>` 后纯文本），导致宿主机未收到可执行指令。'
            : '当前办公模型上游（agentMode: 1）抢先切入了字节云端沙箱/云电脑提示，未通过 DSH 吐出本机 `<tool_call>`。'
          const hint = `\n\n> 💡 **本机调度诊断**：${reason}建议切换为无豆包云端沙箱干扰的 **「豆包 专家（本地）」**（\`doubao-expert:local\`）或 **「豆包（本地）」**（\`doubao:local\`）执行本机操控任务。`
          emittedText += hint
          yield { type: 'text', text: hint }
        }
      }

      // 异步视频 / 创作任务跟进：优先走 async_task SSE，再在需要时轮询会话最新消息列表
      const getFollowUpCookie = async () => channel.activeCookie || (await cookieSource().catch(() => ({ header: '' }))).header
      const openFollowUpStream = async (path, body) => {
        const followTimeoutMs = options.mediaPollTimeoutMs ?? config.mediaPollTimeoutMs ?? (isVideoTask ? 600_000 : 180_000)
        if (channel.via === 'cdp' && typeof channel.signer?.postChatStream === 'function') {
          return channel.signer.postChatStream(body, {
            path,
            signal: options.signal,
            timeoutMs: followTimeoutMs,
          })
        }
        const directRes = await directChatStream({
          path,
          body,
          identity: channel.identity,
          getCookie: getFollowUpCookie,
          signal: options.signal,
          fetchImpl,
        })
        if (directRes.ok) return directRes
        if (config.allowBridgeFallback !== false && typeof ensureSigner === 'function') {
          const signer = channel.signer ?? await ensureSigner().catch(() => null)
          if (typeof signer?.postChatStream === 'function') {
            return signer.postChatStream(body, {
              path,
              signal: options.signal,
              timeoutMs: followTimeoutMs,
            })
          }
        }
        return null
      }

      const postFollowUpJson = async (path, body) => {
        if (channel.via === 'cdp' && typeof channel.signer?.postJson === 'function') {
          return channel.signer.postJson(path, body, { signal: options.signal }).catch(() => null)
        }
        const directRes = await directPostJson({
          path,
          body,
          identity: channel.identity,
          getCookie: getFollowUpCookie,
          signal: options.signal,
          fetchImpl,
        })
        if (directRes.ok) return directRes.data
        if (config.allowBridgeFallback !== false && typeof ensureSigner === 'function') {
          const signer = channel.signer ?? await ensureSigner().catch(() => null)
          if (typeof signer?.postJson === 'function') {
            return signer.postJson(path, body, { signal: options.signal }).catch(() => null)
          }
        }
        return null
      }

      const drainStream = async (stream, { forceBoth = false } = {}) => {
        const outEvents = []
        const split = createSseLineSplitter()
        let collected = ''
        for await (const chunk of stream) {
          for (const line of split.push(chunk)) {
            for (const ev of processLine(line, forceBoth)) {
              if (ev.type === 'text') collected += ev.text
              outEvents.push(ev)
            }
          }
        }
        for (const line of split.flush()) {
          for (const ev of processLine(line, forceBoth)) {
            if (ev.type === 'text') collected += ev.text
            outEvents.push(ev)
          }
        }
        return { outEvents, collected }
      }

      let followUpText = ''
      let autoConfirmed = false
      if (
        !isLocalMode
        && options.autoConfirmCreation !== false
        && capturedCid
        && !pendingErrorCode
        && emittedMedia.length === 0
        && !capturedAsyncTaskId
        && (Boolean(prepared.effectiveSkill) || isMediaCreationPrompt(options.messages))
        && (sawClarifying || isCreationClarifyingNotice(fullCheck))
      ) {
        try {
          log(`检测到创作参数确认，自动在会话(${capturedCid})续发确认开始生成`)
          const confirmBody = buildChatBody({
            model: resolvedModel,
            modelProfile: prepared.profile,
            messages: [{ role: 'user', content: '确认，请严格按以上参数（如有上传参考图请作为首帧）立即开始生成' }],
            reasoningEffort: options.reasoningEffort,
            conversationId: capturedCid,
            skill: prepared.effectiveSkill,
          })
          const confirmCh = await openFollowUpStream(CHAT_PATH, confirmBody)
          if (confirmCh?.stream) {
            autoConfirmed = true
            pendingMedia = false
            if (fullCheck) yield { type: 'text', text: '\n\n' }
            const split2 = createSseLineSplitter()
            for await (const chunk of confirmCh.stream) {
              for (const line of split2.push(chunk)) {
                for (const ev of processLine(line, false)) {
                  if (ev.type === 'think') yield ev
                  else if (ev.type === 'text') {
                    followUpText += ev.text
                    yield ev
                  } else if (ev.type === 'media') {
                    for (const item of ev.items) {
                      emittedMedia.push(item)
                      yield { type: 'media', media: item }
                    }
                  }
                }
              }
            }
            for (const line of split2.flush()) {
              for (const ev of processLine(line, false)) {
                if (ev.type === 'think') yield ev
                else if (ev.type === 'text') {
                  followUpText += ev.text
                  yield ev
                } else if (ev.type === 'media') {
                  for (const item of ev.items) {
                    emittedMedia.push(item)
                    yield { type: 'media', media: item }
                  }
                }
              }
            }
          }
        } catch (err) {
          if (options.signal?.aborted) throw err
          log(`自动确认生成失败（cid=${capturedCid}）: ${err.message}`)
        }
      }

      // 发出主轮与自动确认后立即释放 pacer 速率锁，避免长耗时视频轮询阻塞标题/其他会话
      release()

      if (!isLocalMode && capturedAsyncTaskId) {
        try {
          const asyncCh = await openFollowUpStream(ASYNC_STREAM_PATH, {
            task_id: capturedAsyncTaskId,
            event_id: 0,
          })
          if (asyncCh?.stream) {
            const { outEvents, collected } = await drainStream(asyncCh.stream, { forceBoth: true })
            followUpText += collected
            for (const ev of outEvents) {
              if (ev.type === 'text') yield { type: 'text', text: ev.text }
              else if (ev.type === 'media') {
                for (const item of ev.items) {
                  emittedMedia.push(item)
                  yield { type: 'media', media: item }
                }
              }
            }
          }
        } catch (err) {
          if (options.signal?.aborted) throw err
          log(`异步任务流拉取失败（task=${capturedAsyncTaskId}）: ${err.message}`)
        }
      }

      const combinedReply = `${fullCheck}\n${followUpText}`.trim()
      const isImageOnlyProfile = prepared.profile?.skill === 'imageGen' && !isVideoTask
      const isVideoPollTask = isVideoTask || (!isImageOnlyProfile && /视频|Seedance|video/i.test(combinedReply))
      const effectiveNoticeText = autoConfirmed && followUpText.trim() ? followUpText : combinedReply
      const stillAwaitingConfirm = !autoConfirmed && (sawClarifying || isCreationClarifyingNotice(combinedReply))
      const hasVideo = emittedMedia.some(m => m.kind === 'video')
      const shouldPollMessages = !isLocalMode && Boolean(capturedCid) && !hasVideo && !stillAwaitingConfirm && (
        pendingMedia
        || (!emittedMedia.length && (
          isGeneratingMediaNotice(effectiveNoticeText)
          || (Boolean(prepared.effectiveSkill) && isCreationCompletedNotice(effectiveNoticeText))
        ))
      )

      if (shouldPollMessages) {
        const pollTimeoutMs = options.mediaPollTimeoutMs ?? config.mediaPollTimeoutMs ?? (isVideoPollTask ? 600_000 : 180_000)
        const pollIntervalMs = options.mediaPollIntervalMs ?? config.mediaPollIntervalMs ?? 3_500
        const pollStartedAt = Date.now()
        let lastHeartbeatAt = pollStartedAt
        const deadline = pollStartedAt + pollTimeoutMs
        log(`开始轮询会话(${capturedCid})等待异步媒体完成（上限 ${Math.round(pollTimeoutMs / 1000)}s）`)
        while (!options.signal?.aborted && Date.now() < deadline) {
          const listJson = await postFollowUpJson(LATEST_MESSAGELIST_PATH, {
            request_list: [{ conversation_id: String(capturedCid), message_index: 0, count: 20 }],
          })
          if (listJson) {
            const extracted = extractMediaFromMessageList(listJson, String(capturedCid), sseState)
            for (const item of extracted.media) {
              emittedMedia.push(item)
              yield { type: 'media', media: item }
            }
            const hasVideoNow = emittedMedia.some(m => m.kind === 'video')
            if (hasVideoNow || (emittedMedia.length > 0 && !extracted.pending)) {
              break
            }
          }
          const remain = deadline - Date.now()
          if (remain <= 0) break
          if (isVideoPollTask && Date.now() - lastHeartbeatAt >= 25_000) {
            lastHeartbeatAt = Date.now()
            const elapsedSec = Math.round((lastHeartbeatAt - pollStartedAt) / 1000)
            yield { type: 'think', text: `等待豆包云端生成视频中（已等待 ${elapsedSec}s / 上限 ${Math.round(pollTimeoutMs / 1000)}s）…\n` }
          }
          await sleepAbortable(Math.min(pollIntervalMs, remain), options.signal)
        }
        if (!options.signal?.aborted && isVideoPollTask && !emittedMedia.some(m => m.kind === 'video')) {
          preserveCidForAsyncMedia = true
          const waitedSec = Math.round((Date.now() - pollStartedAt) / 1000)
          log(`视频轮询(${capturedCid})在 ${waitedSec}s 内暂未出片，保留云端会话避免中断丢失`)
          const tip = `\n\n> ⏳ 视频在 ${waitedSec} 秒内仍在豆包云端渲染。已保留该豆包对话 \`${capturedCid}\`（本次未无痕删除），请稍候到豆包网页版/客户端对应对话中查看或下载成品。`
          followUpText += tip
          yield { type: 'text', text: tip }
        }
      }

      const requestId = channel.getRequestId?.()
      log(`[DSH→豆包] 模型=${resolvedModel} 通道=${channel.via} 无痕=${prepared.useEphemeral} requestId=${requestId ?? '-'} 媒体=${emittedMedia.length} 消息数=${(options.messages ?? []).length}`)

      // 显式关闭无痕时才保存真会话
      if (!prepared.useEphemeral && config.statefulChat !== false && capturedCid && !prepared.conversationId) {
        try {
          saveConversationId(makeSessionKey(options), capturedCid, resolvedModel)
        } catch (error) {
          log('会话保存失败: ' + error.message)
        }
      }

      const viaNote = channel.via === 'direct'
        ? '本轮走直连'
        : channel.via === 'browser-relay'
          ? '本轮由独立浏览器网页中转（不依赖豆包客户端）'
          : '本轮走客户端页面 fetch 实时流式通道'
      const notes = [
        isLocalMode ? '运行模式：本地操控（专注调用本机工具，不抢跑云端沙箱）' : '运行模式：豆包云端能力（支持生图/视频/云端文件）',
        viaNote,
        prepared.useEphemeral
          ? (prepared.isNativeEphemeral ? '无痕模式（官方 memory_type=2，零会话记录）' : '无痕模式（已启用会话用完自动清理）')
          : '真会话模式（云端保留上下文）',
      ]
      if (toolLocalOutcome?.calls?.length) notes.push(`tool_local 已转交 ${toolLocalOutcome.calls.length} 次本机工作区操作`)
      if (thinkingSuppressed) notes.push('已触发重复思考循环保护（已静音冗余推理，正文完整保留）')
      if (retriedFreshConversation) notes.push('续聊触发 710020202 后已自动新建会话恢复')
      if (emittedMedia.length > 0) notes.push(`已提取生成媒体 ${emittedMedia.length} 个`)
      if (options.tools?.length) notes.push('工具调用为 <tool_call> 文本仿真')
      if (unknownFrames > 0) notes.push(`${unknownFrames} 个未知 SSE 帧已跳过`)
      if (prepared.budget.truncated) notes.push(`prompt 超预算已保尾截断（原 ${prepared.budget.original} 字符）`)

      const usage = resolveChatUsage({
        messages: options.messages,
        system: options.system,
        tools: options.tools,
        toolPromptText: prepared.toolPromptText,
        hasConversation: prepared.hasConversation,
        answerText: emittedText + leftover + followUpText,
        thinkingText: emittedThinking,
        toolCalls: emittedToolCalls,
      })

      yield {
        type: 'meta',
        model: resolvedModel,
        ...(smartRoute ? { smartRoute } : {}),
        via: channel.via,
        ephemeral: prepared.useEphemeral,
        requestId,
        conversationId: capturedCid,
        mediaCount: emittedMedia.length,
        unknownFrames,
        usage,
        notes,
      }
      yield { type: 'done' }
    } catch (err) {
      let outErr = err
      if (options.signal?.aborted) outErr = makeEngineAbortError(options.signal.reason)
      else if (runSignal.aborted) outErr = makeEngineTimeoutError(`请求超时（${streamTimeoutMs}ms）`)
      else if (err?.name === 'AbortError' && err?.code !== 'ABORTED') outErr = toLlmFailureError(err)
      if (outErr?.code !== 'DOUBAO_CIRCUIT_OPEN' && outErr?.engineCode !== 'DOUBAO_CIRCUIT_OPEN') {
        const errMsg = err instanceof Error
          ? err.message
          : (typeof err === 'object' && err !== null ? JSON.stringify(err) : String(err))
        log(`请求失败(model=${resolvedModel}, via=${channel?.via ?? 'precheck'}): ${errMsg}`)
      }
      throw outErr
    } finally {
      toolLocalStop?.()
      release()
      // 取消/早停止损：若服务端已确认提问但流未正常完结，发送限时 3s 的 break_stream_msg 停止上游继续消耗额度
      if (!streamFinished && capturedCid && capturedQuestionId && config.stopUpstreamOnCancel !== false) {
        try {
          const stopBody = {
            cmd: 2240,
            uplink_body: {
              break_stream_msg_uplink_body: {
                reply_msg_id: String(capturedQuestionId),
                message_id: '',
                conversation_id: String(capturedCid),
                conversation_type: 3,
                break_reason: 7,
              },
            },
            sequence_id: randomUUID(),
            channel: 2,
            version: '1',
          }
          if (channel?.via === 'cdp' && typeof channel?.signer?.postJson === 'function') {
            await channel.signer.postJson(BREAK_STREAM_PATH, stopBody, { signal: AbortSignal.timeout(3_000) }).catch(() => {})
          } else {
            const cookieForStop = channel?.activeCookie
            if (cookieForStop) {
              await directPostJson({
                path: BREAK_STREAM_PATH,
                body: stopBody,
                identity: channel?.identity ?? pickIdentity(),
                getCookie: async () => cookieForStop,
                signal: AbortSignal.timeout(3_000),
                fetchImpl,
              }).catch(() => {})
            }
          }
        } catch {
          // 止损通知绝不覆盖原始取消/异常语义
        }
      }
      // 无痕兜底：只要创建了服务端数字会话 ID 且未处于视频渲染保留态，完结/取消后立即删掉
      if (prepared.useEphemeral && capturedCid && !preserveCidForAsyncMedia) {
        try {
          // 清理只能使用发起会话的身份，不能在用户切换账号后重新择号。
          const cookieForDel = channel?.via === 'direct' ? channel.activeCookie : undefined
          if (!cookieForDel && !channel?.signer) throw new Error('原账号不可用，已跳过会话清理')
          const delRes = await deleteConversations([capturedCid], {
            cookieHeader: cookieForDel,
            identity: channel?.identity ?? pickIdentity(),
            signer: channel?.signer,
            fetchImpl,
            signal: AbortSignal.timeout(8_000),
            log,
          })
          if (delRes && !delRes.ok) {
            log(`无痕自动清理未成功（${capturedCid}）: ${delRes.error ?? 'unknown'}`)
          }
        } catch (err) {
          log('无痕自动清理异常: ' + err.message)
        }
      }
    }
  }

  /**
   * 非流式一次调用：聚合流式输出（供 `doubao_chat` 工具和非流式网关调用）。
   * @param {object} options - 同 streamChat。
   * @returns {Promise<{text: string, thinking: string, toolCalls: Array<object>, media?: Array<object>, model: string, unknownFrames: number, notes: string[], requestId?: string}>} 汇总结果。
   */
  async function chatOnce(options = {}) {
    try {
    let text = ''
    let thinking = ''
    const toolCalls = []
    const media = []
    let meta = { model: resolveDoubaoModel(options.model) ?? 'doubao', unknownFrames: 0, notes: [] }

    for await (const ev of streamChat(options)) {
      if (ev.type === 'text') text += ev.text
      else if (ev.type === 'think') thinking += ev.text
      else if (ev.type === 'tool-calls') toolCalls.push(...ev.calls)
      else if (ev.type === 'media' && ev.media) upsertMediaItem(media, ev.media)
      else if (ev.type === 'meta') meta = { ...meta, ...ev }
    }

    const trimmedText = text.trim()
    const missingMedia = media.filter(m => m?.url && !trimmedText.includes(m.url))
    const mediaMarkdown = missingMedia.length
      ? formatMediaMarkdown(missingMedia, { hasLeadingText: Boolean(trimmedText) })
      : ''
    const finalText = trimmedText + mediaMarkdown

    return {
      text: finalText,
      thinking,
      toolCalls,
      ...(media.length ? { media } : {}),
      model: meta.model,
      unknownFrames: meta.unknownFrames ?? 0,
      ...(meta.usage ? { usage: meta.usage } : {}),
      ...(meta.smartRoute ? { smartRoute: meta.smartRoute } : {}),
      notes: meta.notes ?? [],
      ...(meta.requestId ? { requestId: meta.requestId } : {}),
    }
    } catch (err) {
      throw toLlmFailureError(err, options.signal)
    }
  }

  return {
    streamChat,
    chatOnce,
    circuit,
    pacer,
  }
}

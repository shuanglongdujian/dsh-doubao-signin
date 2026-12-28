/**
 * 无签名直连聊天（支持真逐字流式）。
 *
 * 逆向结论（2026-11 交叉实测）：
 * 1. 账号健康时，`/chat/completion` 不验 `a_bogus`——带着客户端自己的
 *    device_id/fp/web_id + 有效会话 cookie，纯 Node fetch 即可流式拿到回答。
 * 2. 风控比对「会话属于谁」与「请求自称是谁」，设备参数与 UA 必须整体自洽。
 * 3. `fp` 是字面量 `verify_` + device_id，不是 cookie 里的 `s_v_web_id`。
 *
 * @module src/direct.js
 */
import tls from 'node:tls'
import { CHAT_PATH, DEFAULT_BOT_ID } from './protocol.js'

let systemCaInstalled = false

/**
 * 加载操作系统根证书库（Node 22.15+/24+ 支持），避免本机安全软件或企业代理根证书触发 SELF_SIGNED_CERT_IN_CHAIN。
 * @returns {void}
 */
export function installSystemCaCertificates() {
  if (systemCaInstalled) return
  systemCaInstalled = true
  try {
    if (typeof tls.getCACertificates === 'function' && typeof tls.setDefaultCACertificates === 'function') {
      const def = tls.getCACertificates('default')
      const sys = tls.getCACertificates('system')
      if (sys.length > 0) tls.setDefaultCACertificates([...def, ...sys])
    }
  } catch {
    // 旧版 Node 或受限环境保持默认 CA
  }
}

/** 聊天车道的 aid。 */
export const CHAT_AID = '497858'

/** 默认对齐当前桌面端版本。 */
export const DEFAULT_PC_VERSION = '2.38.16'

function buildTimeoutSignal(parentSignal, timeoutMs) {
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

/** 必需的会话 cookie（缺任何一个都不能直连）。 */
export const REQUIRED_COOKIE_NAMES = [
  'sessionid',
  'sessionid_ss',
  'sid_tt',
  'sid_guard',
  'uid_tt',
  'ttwid',
  'odin_tt',
  'passport_csrf_token',
  's_v_web_id',
]

/** 核心 cookie：缺了就算未登录。 */
export const CORE_COOKIE_NAMES = ['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt']

/**
 * 判断 cookie 头是否具备直连条件。
 * @param {string} cookieHeader - `k=v; k2=v2` 形式。
 * @returns {{ok: boolean, missing: string[], hasCore: boolean}} 评估结果。
 */
export function cookieReadiness(cookieHeader) {
  const have = new Set(
    String(cookieHeader ?? '')
      .split(';')
      .map(part => part.trim().split('=')[0]?.trim())
      .filter(Boolean),
  )
  const missing = REQUIRED_COOKIE_NAMES.filter(n => !have.has(n))
  const hasCore = CORE_COOKIE_NAMES.every(n => have.has(n))
  return { ok: hasCore && missing.length === 0, missing, hasCore }
}

/**
 * 构造直连的 query。
 * @param {object} identity - toIdentity 或 identityFromFingerprint 的产物。
 * @param {object} [env] - 环境变量（测试可注入）。
 * @returns {string} query string。
 */
export function buildDirectQuery(identity, env = process.env) {
  void env
  const pcVersion = identity?.clientVersion ?? DEFAULT_PC_VERSION
  const params = new URLSearchParams({
    aid: CHAT_AID,
    version_code: '20800',
    language: 'zh',
    device_platform: 'web',
    doubao_device_platform: 'web',
    real_aid: CHAT_AID,
    pkg_type: 'release_version',
    pc_version: pcVersion,
    doubao_pc_version: pcVersion,
    samantha_web: '1',
    web_platform: identity?.webPlatform ?? 'desktop',
    'use-olympus-account': '1',
    web_tab_id: '0',
    region: 'CN',
    sys_region: 'CN',
    device_id: identity?.deviceId ?? '',
    fp: identity?.fp ?? '',
    web_id: identity?.webId ?? '',
    tea_uuid: identity?.deviceId ?? '',
  })
  return params.toString()
}

/** 直连用的桌面 UA——与 query 里的 desktop 平台参数配套（身份必须一致）。 */
export const DIRECT_UA =
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) DoubaoDesktop/${DEFAULT_PC_VERSION} Chrome/147.0.7727.149 Safari/537.36`

/**
 * 构造直连请求头。
 * @param {string} cookieHeader - 完整 cookie。
 * @param {object} [identity] - 可选浏览器指纹（含 userAgent/referer）。
 * @returns {object} headers。
 */
export function buildDirectHeaders(cookieHeader, identity) {
  return {
    'content-type': 'application/json',
    'user-agent': identity?.userAgent || DIRECT_UA,
    accept: 'text/event-stream, application/json;q=0.9, */*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9',
    origin: 'https://www.doubao.com',
    referer: identity?.referer || 'https://www.doubao.com/chat/',
    cookie: cookieHeader,
  }
}

/**
 * 识别一段原始 SSE 片段里的上游错误码。
 * @param {string} text - SSE 文本片段。
 * @param {number} [status] - HTTP 状态码。
 * @returns {{kind: 'risk'|'auth'|'http', code?: number, message: string, status?: number}|null} 错误描述。
 */
export function detectUpstreamChunkError(text, status = 200) {
  const s = String(text ?? '')
  if (s.includes('710022004')) {
    return { kind: 'risk', code: 710022004, message: '直连请求被豆包拦截（710022004）', status }
  }
  if (s.includes('710022002')) {
    return { kind: 'risk', code: 710022002, message: '直连触发频控拦截（710022002，请稍后重试或走客户端签名通道）', status }
  }
  if (s.includes('710012001')) {
    return { kind: 'auth', code: 710012001, message: '直连被上游判为未登录（710012001）——凭据过期，需要续期或重新扫码', status }
  }
  if (s.includes('710020202')) {
    return { kind: 'http', code: 710020202, message: '直连请求体被拒（710020202 common invalid param）——协议形状可能变了', status }
  }
  const errMatch = /"(?:error_code|code)"\s*:\s*([1-9]\d{4,9})/.exec(s)
  if (errMatch) {
    const code = Number(errMatch[1])
    return {
      kind: code === 710022004 || code === 710022002 ? 'risk' : code === 710012001 ? 'auth' : 'http',
      code,
      message: `上游返回错误 ${code}`,
      status,
    }
  }
  return null
}

/**
 * 判断一块 SSE 文本是否已经携带有效应答内容（遇到有效正文后不再把后续 JSON 误当首包失败）。
 * @param {string} text - 文本片段。
 * @returns {boolean} 是否含内容块。
 */
function hasContentPayload(text) {
  return /"text_block"|"patch_op"|"content_block"|"creation_block"|"creations"|"image_block"|"video_block"|"video_model"|"file_block"|"attachment_block"|"async_task"|"content_type"\s*:\s*(?:2001|2003|2008|2010|2020|2021|2074|10000|10020|10052)/.test(String(text ?? ''))
}

/**
 * 直连聊天（流式版）：校验首帧错误后边收边吐 chunk，支持无缝降级到 CDP 桥。
 *
 * @param {object} opts - 参数。
 * @param {object} opts.body - 请求体。
 * @param {string} [opts.path] - 端点路径，默认 `/chat/completion`。
 * @param {object} [opts.identity] - 设备身份。
 * @param {() => Promise<string>} opts.getCookie - 取 cookie 头回调。
 * @param {AbortSignal} [opts.signal] - 取消信号。
 * @param {object} [opts.env] - 环境变量。
 * @param {typeof fetch} [opts.fetchImpl] - fetch 注入（测试用）。
 * @returns {Promise<{ok: true, stream: AsyncGenerator<string>, requestId?: string}|{ok: false, kind: 'risk'|'auth'|'http', code?: number, message: string, status?: number}>} 结果。
 */
export async function directChatStream(opts) {
  installSystemCaCertificates()
  const { body, path = CHAT_PATH, identity, getCookie, env = process.env, fetchImpl = fetch } = opts
  const timeoutMs = opts.timeoutMs ?? opts.config?.timeoutMs
  const signal = buildTimeoutSignal(opts.signal, timeoutMs)
  const cookie = await getCookie()
  const ready = cookieReadiness(cookie)
  if (!ready.ok) {
    return {
      ok: false,
      kind: ready.hasCore ? 'risk' : 'auth',
      message: ready.hasCore
        ? `会话 cookie 缺辅助字段（${ready.missing.join(', ')}），直连风险高`
        : `会话 cookie 缺核心字段（${ready.missing.join(', ')}），客户端未登录或 cookie 未同步`,
    }
  }

  const query = buildDirectQuery(identity, env)
  const url = `https://www.doubao.com${path}?${query}`

  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: buildDirectHeaders(cookie, identity),
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    const detail = error?.cause?.code || error?.cause?.message
    if (opts.signal?.aborted) {
      const abortErr = new Error(opts.signal.reason?.message || error?.message || '已取消')
      abortErr.name = 'AbortError'
      abortErr.code = 'ABORTED'
      throw abortErr
    }
    if (signal?.aborted) {
      const timeoutErr = new Error(error?.message || '直连请求超时')
      timeoutErr.name = 'TimeoutError'
      timeoutErr.code = 'ETIMEDOUT'
      throw timeoutErr
    }
    return { ok: false, kind: 'http', message: `直连请求失败: ${error.message}${detail ? ` (${detail})` : ''}` }
  }

  const requestIdHeader = res.headers?.get?.('x-tt-logid')
  const requestId = /^[A-Za-z0-9._-]{12,128}$/.test(requestIdHeader ?? '') ? requestIdHeader : undefined

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    return { ok: false, kind: 'http', message: `直连 HTTP ${res.status}: ${text.slice(0, 200)}`, status: res.status }
  }

  // 非流式 Mock 响应兜底（测试里常只提供 res.text()）
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text().catch(() => '')
    const err = detectUpstreamChunkError(text, res.status)
    if (err) return { ok: false, ...err }
    return {
      ok: true,
      ...(requestId ? { requestId } : {}),
      stream: (async function* single() {
        if (text) yield text
      })(),
    }
  }

  // 预读前几块以捕获首包风控/认证错误（如 SSE_HEARTBEAT + STREAM_ERROR），避免还没吐字却错过降级时机
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const buffered = []
  let headText = ''
  let eof = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        const tail = decoder.decode()
        if (tail) {
          buffered.push(tail)
          headText += tail
        }
        eof = true
        break
      }
      const chunk = decoder.decode(value, { stream: true })
      if (!chunk) continue
      buffered.push(chunk)
      headText += chunk

      if (!hasContentPayload(headText)) {
        const err = detectUpstreamChunkError(headText, res.status)
        if (err) {
          await reader.cancel().catch(() => {})
          return { ok: false, ...err }
        }
      }
      if (hasContentPayload(headText) || headText.length >= 2048) {
        break
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (opts.signal?.aborted) {
      const abortErr = new Error(opts.signal.reason?.message || error?.message || '已取消')
      abortErr.name = 'AbortError'
      abortErr.code = 'ABORTED'
      throw abortErr
    }
    if (signal?.aborted) {
      const timeoutErr = new Error(error?.message || '直连流读取超时')
      timeoutErr.name = 'TimeoutError'
      timeoutErr.code = 'ETIMEDOUT'
      throw timeoutErr
    }
    return { ok: false, kind: 'http', message: `直连流读取失败: ${error.message}` }
  }

  const err = detectUpstreamChunkError(headText, res.status)
  if (err && !hasContentPayload(headText)) {
    return { ok: false, ...err }
  }

  async function* liveStream() {
    let completed = eof
    try {
      for (const c of buffered) yield c
      if (eof) return
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        if (chunk) yield chunk
      }
      const tail = decoder.decode()
      if (tail) yield tail
      completed = true
    } finally {
      if (!completed) await reader.cancel().catch(() => {})
      reader.releaseLock?.()
    }
  }

  return {
    ok: true,
    ...(requestId ? { requestId } : {}),
    stream: liveStream(),
  }
}

/**
 * 直连聊天（全文兼容版）：发一次 POST，收齐并返回 SSE 原文。
 * @param {object} opts - 同 directChatStream。
 * @returns {Promise<{ok: true, sse: string, requestId?: string}|{ok: false, kind: 'risk'|'auth'|'http', message: string, status?: number}>} 结果。
 */
export async function directChat(opts) {
  const res = await directChatStream(opts)
  if (!res.ok) return res
  let sse = ''
  for await (const chunk of res.stream) sse += chunk
  return { ok: true, sse, ...(res.requestId ? { requestId: res.requestId } : {}) }
}

/**
 * 直连发一次 JSON POST 请求并解析响应 JSON（供消息轮询等辅助端点使用）。
 * @param {object} opts - { path, body, identity, getCookie, signal, env, fetchImpl }。
 * @returns {Promise<{ok: true, data: object}|{ok: false, kind: string, message: string, status?: number}>} 解析结果。
 */
export async function directPostJson(opts) {
  installSystemCaCertificates()
  const { path, body, identity, getCookie, env = process.env, fetchImpl = fetch } = opts
  const signal = buildTimeoutSignal(opts.signal, opts.timeoutMs ?? opts.config?.timeoutMs)
  const cookie = await getCookie()
  const ready = cookieReadiness(cookie)
  if (!ready.ok) {
    return {
      ok: false,
      kind: ready.hasCore ? 'risk' : 'auth',
      message: ready.hasCore ? '会话 cookie 缺辅助字段' : '会话 cookie 缺核心字段',
    }
  }
  const url = `https://www.doubao.com${path}?${buildDirectQuery(identity, env)}`
  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        ...buildDirectHeaders(cookie, identity),
        accept: 'application/json, text/plain, */*',
      },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    const detail = error?.cause?.code || error?.cause?.message
    if (opts.signal?.aborted) {
      const abortErr = new Error(opts.signal.reason?.message || error?.message || '已取消')
      abortErr.name = 'AbortError'
      abortErr.code = 'ABORTED'
      throw abortErr
    }
    if (signal?.aborted) {
      const timeoutErr = new Error(error?.message || '直连 JSON 请求超时')
      timeoutErr.name = 'TimeoutError'
      timeoutErr.code = 'ETIMEDOUT'
      throw timeoutErr
    }
    return { ok: false, kind: 'http', message: `直连 JSON 请求失败: ${error.message}${detail ? ` (${detail})` : ''}` }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    return { ok: false, kind: 'http', message: `直连 HTTP ${res.status}: ${text.slice(0, 200)}`, status: res.status }
  }
  const data = await res.json().catch(() => null)
  return data ? { ok: true, data } : { ok: false, kind: 'http', message: '直连 JSON 解析失败' }
}

/** 与 protocol.js 的 bot id 对齐导出。 */
export { DEFAULT_BOT_ID }

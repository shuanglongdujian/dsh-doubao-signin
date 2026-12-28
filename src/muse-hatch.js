/**
 * 纯 Node.js Muse（muse.ai）Hatch 原生协议引擎（HTTP Bootstrap + Noise XX WebSocket + Protobuf RPC）。
 *
 * 完整替代无头浏览器 DOM 等待骨架，直接与 Muse 云端 VM 对话并取回原始图片/视频字节：
 * - Bootstrap: `GET /api/session?vm_state=live` -> `POST /api/hatch/vm/wake` -> `POST /api/hatch/token` -> `POST /api/hatch/noise-notary-token`
 * - Channel: `wss://hatch.metaaivm.com/v1/noise` + `Noise_XX_25519_AESGCM_SHA256`
 * - RPC: `POST /chat/stream` + `GET /chat/history` + `GET /approvals` + `GET /media/raw/*` & `/fs/raw/*`
 *
 * @module src/muse-hatch.js
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultMediaDir, detectMediaExtension } from './media.js'
import { assertRealImageBytes, assertSafeRemoteUrl, fetchRemoteBytesSafe } from './upload.js'
import { museRequest, openWebSocket } from './muse-net.js'
import {
  decodeServiceResponse,
  encodeClientNoncePayload,
  encodeServiceFrame,
  encodeServiceRequest,
  HATCH_SERVICE,
  looksLikeRVChallenge,
  NoiseReassembler,
  NoiseXXHandshake,
  splitNoiseChunks,
} from './muse-noise.js'
import {
  MUSE_ORIGIN,
  MUSE_USER_AGENT,
  MuseSessionAuthError,
} from './muse-store.js'

export const HATCH_GATEWAY_URL = 'wss://hatch.metaaivm.com/v1/noise'
export const HATCH_APP_ID = 'hatch-web'
const DEFAULT_TIMEZONE = 'Asia/Shanghai'
const DEFAULT_CAPABILITIES = [
  'chat_cancel',
  'delta_stream',
  'custom_reactions',
  'custom_reactions_facebook_thumbs_up_v1',
]
const MAX_MEDIA_BYTES = 512 * 1024 * 1024

const REFUSAL_RE = /(could ?n.?t|can.?t|cannot|unable to|not able to|won.?t|will not|fail(?:ed)? to)\s+(?:generate|create|make|depict|fulfill)|content policy|safety (?:policy|guidelines)|community (?:standards|guidelines)|real (?:people|individuals)|not available (?:for your account|in your)|country or region|out of credits|limit reached|tool is (?:currently )?unavailable|无法生成|生成失败|没生成成|未生成成功|不支持/i
const WORKING_RE = /search|looking|checking|finding|generating|creating|drawing|rendering|wait|working on|正在|生成中/i
const QUOTA_RE = /out of credits|usage limit|limit reached|token limit|weekly limit reached|额度不足|积分不足|达到上限|用量已达/i
const RATE_LIMIT_RE = /rate limit|too many requests|请求过于频繁|频率限制/i
const SANDBOX_RE = /sandbox:\/\/[^\s)"'\]]+/g
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)(\?|$)/i
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(\?|$)/i

function abortErrorFromSignal(signal) {
  const r = signal?.reason
  if (r instanceof Error) return r
  if (typeof r === 'string' && r.trim()) return new Error(r)
  return new Error('任务已取消')
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortErrorFromSignal(signal))
      return
    }
    const timer = setTimeout(done, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortErrorFromSignal(signal))
    }
    function done() {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function formatCookieHeader(cookies) {
  return Object.entries(cookies || {})
    .filter(([k, v]) => k && v)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

function mergeResponseCookies(headers, jar, expJar) {
  const lines = headers?.getSetCookie ? headers.getSetCookie() : []
  let changed = false
  for (const line of lines) {
    const parts = String(line).split(';')
    const kv = parts.shift() || ''
    const eq = kv.indexOf('=')
    if (eq <= 0) continue
    const name = kv.slice(0, eq).trim()
    const value = kv.slice(eq + 1).trim()
    if (!name || !value) continue
    if (jar[name] !== value) {
      jar[name] = value
      changed = true
    }
    for (const attr of parts) {
      const [ak, ...av] = attr.split('=')
      const key = String(ak ?? '').trim().toLowerCase()
      const val = av.join('=').trim()
      if (key === 'max-age') {
        const sec = Number(val)
        if (Number.isFinite(sec) && sec > 0) expJar[name] = Math.trunc(Date.now() / 1000 + sec)
      } else if (key === 'expires') {
        const ts = Date.parse(val)
        if (Number.isFinite(ts) && ts > 0) expJar[name] = Math.trunc(ts / 1000)
      }
    }
  }
  return changed
}

function classifyHttpFailure(endpoint, status, bodyText) {
  const snippet = String(bodyText ?? '').trim().slice(0, 260)
  if (status === 401) {
    return new MuseSessionAuthError(`Muse 会话已失效 (${endpoint} HTTP 401)，请重新登录或导入最新 Cookie`)
  }
  if (status === 429) {
    return new Error(`Muse 上游触发频率限制 (${endpoint} HTTP 429)${snippet ? `: ${snippet}` : ''}`)
  }
  if (status === 403) {
    return new Error(`Muse 接口访问被拒绝 (${endpoint} HTTP 403)，请检查出口 IP/地区或代理节点`)
  }
  return new Error(`Muse 上游异常 (${endpoint} HTTP ${status})${snippet ? `: ${snippet}` : ''}`)
}

function asText(val) {
  if (typeof val === 'string') return val
  if (Array.isArray(val)) return val.map(asText).join('')
  if (val && typeof val === 'object') {
    for (const k of ['text', 'display_text', 'content']) {
      if (val[k] !== undefined) return asText(val[k])
    }
  }
  return ''
}

function eventName(ev) {
  return String(ev?.event_name || ev?.event || '')
}

function eventText(ev) {
  for (const k of ['display_text', 'text']) {
    const t = asText(ev?.[k])
    if (t) return t
  }
  const p = ev?.payload
  if (p && typeof p === 'object') {
    for (const k of ['display_text', 'text', 'content', 'delta']) {
      const t = asText(p[k])
      if (t) return t
    }
  }
  return ''
}

function extractHistoryEvents(data) {
  if (!data || typeof data !== 'object') return []
  const root = (data.result && typeof data.result === 'object') ? data.result : data
  for (const k of ['chat_events', 'events', 'history']) {
    if (Array.isArray(root[k])) {
      return root[k].filter(item => item && typeof item === 'object')
    }
  }
  return []
}

function mediaLifecycle(payload) {
  if (!payload || typeof payload !== 'object') return { active: false, completed: false }
  if (payload.metadata?.streaming === true) return { active: true, completed: false }
  const st = String(payload.status || payload.state || '').toLowerCase()
  if (['pending', 'queued', 'running', 'in_progress', 'streaming'].includes(st)) {
    return { active: true, completed: false }
  }
  if (['completed', 'done', 'failed', 'cancelled', 'canceled', 'error', 'success', 'succeeded'].includes(st)) {
    return { active: false, completed: true }
  }
  return { active: false, completed: false }
}

function assistantFinished(payload) {
  if (!payload || typeof payload !== 'object') return false
  if (payload.metadata?.streaming === true) return false
  const st = String(payload.status || '').toLowerCase()
  return Boolean(st) && !['streaming', 'pending', 'in_progress'].includes(st)
}

function assistantInProgress(payload) {
  if (!payload || typeof payload !== 'object') return false
  if (payload.metadata?.streaming === true) return true
  return ['streaming', 'pending', 'in_progress'].includes(String(payload.status || '').toLowerCase())
}

function mediaHistoryInProgress(events) {
  const active = new Set()
  for (const ev of events) {
    const name = eventName(ev)
    if (name === 'turn.completed') {
      active.clear()
      continue
    }
    const p = ev?.payload && typeof ev.payload === 'object' ? ev.payload : {}
    const lc = mediaLifecycle(p)
    if (name === 'message.assistant') {
      const txt = eventText(ev)
      const isReply = Boolean(ev?.reply_to_message_id || p?.reply_to_message_id)
      if (lc.completed && !lc.active && txt && !isReply && (REFUSAL_RE.test(txt) || !WORKING_RE.test(txt))) {
        active.clear()
      }
      continue
    }
    if (name === 'message.done' || name === 'delta.message_done') continue

    let key = `type:${name}`
    for (const field of ['tool_call_id', 'call_id', 'message_id', 'id']) {
      const id = ev?.[field] || p?.[field]
      if (id) {
        key = `id:${field}:${id}`
        break
      }
    }
    if (lc.active) active.add(key)
    else if (lc.completed) active.delete(key)
  }
  return active.size > 0
}

function normalizeSandboxPath(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^sandbox:\/\//i, '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+/, '')
}

/**
 * 从 `/chat/history` 事件列表中递归提取生成出的图片/视频媒体引用。
 * 兼容 `delta.presentation`、`payload.images`/`videos`、`resources`、`variants.original`、`media_handle` 与 `sandbox://` 文本链接。
 * @param {Array<object>} events - 本轮用户消息之后的历史事件。
 * @returns {Array<{ kind: 'image'|'video', path: string, url: string, handle: string, mime: string }>} 媒体引用列表。
 */
export function extractMediaRefs(events) {
  const seen = new Set()
  const out = []
  const add = ref => {
    const id = ref.path || ref.url || ref.handle
    if (!id || seen.has(id)) return
    seen.add(id)
    out.push(ref)
  }

  const walk = (val, hint = '') => {
    if (!val) return
    if (typeof val === 'string') {
      const matches = val.match(SANDBOX_RE)
      if (matches) {
        for (const m of matches) walk({ path: m }, hint)
      }
      return
    }
    if (Array.isArray(val)) {
      for (const item of val) walk(item, hint)
      return
    }
    if (typeof val !== 'object') return

    let kind = hint
    if (val.kind === 'image' || val.kind === 'video') kind = val.kind

    const rawPath = String(val.path || val.image_path || val.video_path || '')
    const normPath = rawPath ? normalizeSandboxPath(rawPath) : ''
    const url = String(val.variants?.original || val.url || '')
    const handle = String(val.media_handle || val.handle || '')
    const mime = String(val.mime || val.mime_type || val.mimeType || '')

    let mediaKind = kind
    if (/^video\//i.test(mime)) mediaKind = 'video'
    else if (/^image\//i.test(mime)) mediaKind = 'image'
    if (!mediaKind) {
      if ((normPath && VIDEO_EXT_RE.test(normPath)) || (url && VIDEO_EXT_RE.test(url))) mediaKind = 'video'
      else if ((normPath && IMAGE_EXT_RE.test(normPath)) || (url && IMAGE_EXT_RE.test(url))) mediaKind = 'image'
    }

    if ((normPath || url || handle) && (mediaKind === 'image' || mediaKind === 'video')) {
      add({ kind: mediaKind, path: normPath, url, handle, mime })
    }

    const skip = new Set(['path', 'image_path', 'video_path', 'url', 'variants', 'mime', 'mime_type', 'mimeType', 'media_handle', 'handle'])
    for (const [k, child] of Object.entries(val)) {
      if (!skip.has(k)) walk(child, kind)
    }
  }

  for (const ev of events || []) {
    const p = ev?.payload && typeof ev.payload === 'object' ? ev.payload : {}
    const hint = (p.kind === 'image' || p.kind === 'video') ? p.kind : ''
    const name = eventName(ev)
    if (name === 'delta.presentation' || p.images !== undefined || p.videos !== undefined) {
      walk(p, hint)
    }
    if (ev.resources !== undefined) {
      walk(ev.resources, hint)
    }
    if (name === 'message.assistant') {
      walk(eventText(ev), hint)
    }
  }
  return out
}

function classifyTurnTextError(text) {
  const s = String(text ?? '').trim()
  if (!s || s.length >= 400) return null
  if (RATE_LIMIT_RE.test(s)) return new Error('Muse 上游触发频率限制，请稍后重试')
  if (QUOTA_RE.test(s)) return new Error('Muse 账号额度不足或已达到用量上限')
  return null
}

function mediaTextOnlySettled({ text, done, assistantActive, historyActive, turnCompleted, quietMs }) {
  if (!text || !done || assistantActive || historyActive || quietMs < 1800) return false
  if (turnCompleted || REFUSAL_RE.test(text)) return true
  return !WORKING_RE.test(text) && quietMs > 2_500
}

function pickApprovalDecision(rec) {
  const opts = rec?.decision_options
  const offered = new Set()
  if (Array.isArray(opts)) {
    for (const o of opts) {
      if (typeof o === 'string') offered.add(o)
      else if (o && typeof o === 'object') {
        const v = o.id || o.decision || o.value
        if (v) offered.add(String(v))
      }
    }
  }
  if (offered.size === 0) return 'allow_once'
  for (const cand of ['allow_once', 'allow', 'approve', 'approved', 'allow_always', 'accept']) {
    if (offered.has(cand)) return cand
  }
  return offered.values().next().value || ''
}

function inferImageMimeFromBytes(buf, _fallbackExt = '') {
  return assertRealImageBytes(buf).mime
}

const MUSE_TRUSTED_COOKIE_DOMAINS = ['muse.ai', 'meta.ai', 'meta.com', 'metaaivm.com']

/**
 * 仅允许向 Muse 官方域或账号 API host（HTTPS）发送 Cookie。
 * @param {string} targetUrl - 下载地址。
 * @param {string} [siteUrl] - 账号站点地址。
 * @param {string} [extraBaseUrl] - 可选额外 API baseUrl。
 * @returns {boolean} 是否可信。
 */
export function isTrustedMuseCookieUrl(targetUrl, siteUrl = MUSE_ORIGIN, extraBaseUrl = '') {
  try {
    const u = new URL(String(targetUrl))
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase().replace(/\.$/, '')
    if (MUSE_TRUSTED_COOKIE_DOMAINS.some(d => host === d || host.endsWith(`.${d}`))) return true
    for (const base of [siteUrl, extraBaseUrl].filter(Boolean)) {
      const b = new URL(base)
      if (b.protocol !== 'https:') continue
      const bh = b.hostname.toLowerCase()
      if (host === bh || host.endsWith(`.${bh}`)) return true
    }
    return false
  } catch {
    return false
  }
}

function cookieHeaderForMuseUrl(url, cookies, siteUrl, extraBaseUrl) {
  if (!isTrustedMuseCookieUrl(url, siteUrl, extraBaseUrl)) return ''
  return formatCookieHeader(cookies)
}

/**
 * 将参考图参数列表（本地路径、`file://`、`data:`、HTTPS URL 或 `{ buffer, mimeType }`）编码为 Muse `chat/stream` items。
 * @param {Array<string|object>} refs - 参考图列表。
 * @param {{ proxy?: string, signal?: AbortSignal }} [opts] - 选项。
 * @returns {Promise<Array<object>>} Muse 图片 item 列表。
 */
export async function prepareMuseImageItems(refs = [], { proxy = '', signal, allowPrivateHosts = false, fetchImpl } = {}) {
  const list = Array.isArray(refs) ? refs.filter(Boolean) : [refs].filter(Boolean)
  const items = []
  let idx = 0
  for (const ref of list) {
    idx += 1
    let buffer
    let mime = ''
    let filename = `reference_${idx}.png`

    if (Buffer.isBuffer(ref)) {
      buffer = ref
      mime = inferImageMimeFromBytes(buffer)
    } else if (ref && typeof ref === 'object' && Buffer.isBuffer(ref.buffer)) {
      buffer = ref.buffer
      mime = assertRealImageBytes(buffer, '参考图 buffer').mime
      if (ref.filename) filename = ref.filename
    } else if (typeof ref === 'string') {
      const s = ref.trim()
      if (/^data:/i.test(s)) {
        const m = s.match(/^data:([^;]+);base64,(.+)$/i)
        if (!m) throw new Error('参考图片 data URL 格式无效')
        buffer = Buffer.from(m[2], 'base64')
        mime = assertRealImageBytes(buffer, '参考图 data URL').mime
      } else if (/^https?:\/\//i.test(s)) {
        if (fetchImpl) {
          const out = await fetchRemoteBytesSafe(s, { maxBytes: 16 * 1024 * 1024, allowPrivateHosts, fetchImpl, signal, label: '参考图片' })
          buffer = out.bytes
        } else {
          let target = s
          let res = null
          for (let hop = 0; hop <= 3; hop += 1) {
            await assertSafeRemoteUrl(target, { allowPrivateHosts })
            res = await museRequest(target, { proxy, timeoutMs: 30_000, signal, maxBytes: 16 * 1024 * 1024 })
            if (res.status >= 300 && res.status < 400) {
              const loc = res.headers.get('location')
              if (!loc) throw new Error(`下载参考图片返回 ${res.status} 但缺少 Location`)
              if (hop === 3) throw new Error('下载参考图片重定向次数超过 3 次')
              target = new URL(loc, target).href
              continue
            }
            break
          }
          if (res.status !== 200) throw new Error(`下载参考图片失败 (HTTP ${res.status})`)
          buffer = res.body
        }
        mime = assertRealImageBytes(buffer, '下载的参考图片').mime
      } else {
        const localPath = /^file:\/\//i.test(s) ? fileURLToPath(s) : s
        if (!existsSync(localPath)) throw new Error(`参考图片不存在: ${localPath}`)
        buffer = readFileSync(localPath)
        const ext = extname(localPath)
        mime = assertRealImageBytes(buffer, `参考图 ${localPath}`).mime
        filename = `reference_${idx}${ext || '.png'}`
      }
    } else {
      continue
    }

    if (!buffer?.length) throw new Error('参考图片内容为空')
    if (buffer.length > 10 * 1024 * 1024) {
      throw new Error(`参考图片体积过大 (${Math.round(buffer.length / 1024 / 1024)} MiB > 10 MiB)，请压缩后重试`)
    }
    mime = assertRealImageBytes(buffer, '参考图片').mime
    const ext = mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    items.push({
      type: 'image',
      mime_type: mime,
      data_base64: buffer.toString('base64'),
      filename: filename.includes('.') ? filename : `reference_${idx}.${ext}`,
    })
  }
  return items
}

function cutJsonFromBuffer(buf) {
  let working = buf
  while (working.length > 0) {
    let start = 0
    while (start < working.length && (working[start] === 0x20 || working[start] === 0x09 || working[start] === 0x0d || working[start] === 0x0a)) {
      start += 1
    }
    if (start > 0) working = working.subarray(start)
    if (!working.length) return { json: null, rest: working }

    const first = working[0]
    if (first === 0x7b /* { */ || first === 0x5b /* [ */) {
      let depth = 0
      let inStr = false
      let esc = false
      let endIdx = -1
      for (let i = 0; i < working.length; i++) {
        const c = working[i]
        if (inStr) {
          if (esc) esc = false
          else if (c === 0x5c /* \ */) esc = true
          else if (c === 0x22 /* " */) inStr = false
        } else if (c === 0x22) {
          inStr = true
        } else if (c === 0x7b || c === 0x5b) {
          depth += 1
        } else if (c === 0x7d || c === 0x5d) {
          depth -= 1
          if (depth === 0) {
            endIdx = i + 1
            break
          }
        }
      }
      if (endIdx === -1) return { json: null, rest: working }
      const raw = working.subarray(0, endIdx).toString('utf8')
      try {
        const parsed = JSON.parse(raw)
        return { json: parsed, rest: working.subarray(endIdx) }
      } catch {
        // 畸形 JSON 行：丢弃至下一行
      }
    }

    const nl = working.indexOf(0x0a)
    if (nl === -1) return { json: null, rest: working }
    working = working.subarray(nl + 1)
  }
  return { json: null, rest: Buffer.alloc(0) }
}

/**
 * 通过 HTTPS Bootstrap 获取当前账号 VM 分配信息并签发 Hatch WebSocket 令牌。
 * @param {object} opts - `{ cookies, cookiesExp, proxy, siteUrl, timeoutMs, signal }`。
 * @returns {Promise<object>} `{ vmId, vmState, endpointUrl, authToken, notaryToken, cookies, cookiesExp, sessionInfo }`。
 */
export async function bootstrapMuseVm(opts = {}) {
  const {
    cookies = {},
    cookiesExp = {},
    proxy = '',
    siteUrl = MUSE_ORIGIN,
    timeoutMs = 20_000,
    signal,
  } = opts

  const site = String(siteUrl).replace(/\/+$/, '')
  const jar = { ...cookies }
  const expJar = { ...cookiesExp }
  let changed = false

  const callApi = async (method, path, bodyObj) => {
    const reqHeaders = {
      'user-agent': MUSE_USER_AGENT,
      accept: 'application/json, */*',
      'accept-language': 'en-US,en;q=0.9',
      origin: site,
      referer: `${site}/thread/new`,
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      'sec-fetch-dest': 'empty',
      ...(cookieHeaderForMuseUrl(`${site}${path}`, jar, siteUrl) ? { cookie: cookieHeaderForMuseUrl(`${site}${path}`, jar, siteUrl) } : {}),
    }
    let bodyStr
    if (bodyObj !== undefined) {
      reqHeaders['content-type'] = 'application/json'
      bodyStr = JSON.stringify(bodyObj)
    }
    const res = await museRequest(`${site}${path}`, {
      method,
      headers: reqHeaders,
      body: bodyStr,
      proxy,
      timeoutMs,
      signal,
    })
    if (mergeResponseCookies(res.headers, jar, expJar)) changed = true
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    return { status: res.status, text, data }
  }

  let sessRes = await callApi('GET', '/api/session?vm_state=live')
  if (sessRes.status >= 400) throw classifyHttpFailure('/api/session', sessRes.status, sessRes.text)
  if (!sessRes.data || typeof sessRes.data !== 'object') {
    throw new Error('/api/session 未返回有效 JSON')
  }

  let status = String(sessRes.data.status || '')
  let vmId = String(sessRes.data.vm_id || '')
  let vmState = String(sessRes.data.vm_state || '')
  let endpointUrl = String(sessRes.data.endpoint_url || '')

  if (!vmId) {
    if (!status || /unauth|anonymous/i.test(status)) {
      throw new MuseSessionAuthError(`Muse 会话未登录 (status=${status || 'unknown'})`)
    }
    throw new Error(`Muse 尚未分配云端 VM (status=${status})`)
  }

  const upperState = vmState.toUpperCase()
  if (upperState !== 'RUNNING') {
    const wakePromise = callApi('POST', '/api/hatch/vm/wake', {
      vm_id: vmId,
      retry_count: 0,
      connect_attempt_id: randomUUID(),
    }).catch(() => ({ status: 0, text: '' }))

    const waitExplicitStop = ['STOPPED', 'SUSPENDED', 'PAUSED', 'STARTING', 'CREATING', 'PROVISIONING'].includes(upperState)
    if (waitExplicitStop) {
      const wakeRes = await wakePromise
      if (wakeRes.status === 401) throw classifyHttpFailure('/api/hatch/vm/wake', 401, wakeRes.text)
      const wakeDeadline = Date.now() + 45_000
      while (vmState.toUpperCase() !== 'RUNNING' && Date.now() < wakeDeadline) {
        await sleep(1500, signal)
        const next = await callApi('GET', '/api/session?vm_state=live')
        if (next.status === 401) throw classifyHttpFailure('/api/session', 401, next.text)
        if (next.status < 400 && next.data) {
          status = String(next.data.status || status)
          vmState = String(next.data.vm_state || vmState)
          if (next.data.endpoint_url) endpointUrl = String(next.data.endpoint_url)
        }
      }
      if (vmState.toUpperCase() === 'RUNNING') {
        await sleep(1000, signal)
      } else {
        throw new Error(`Muse 云端 VM 唤醒超时 (vm_state=${vmState || 'UNKNOWN'})`)
      }
    } else {
      // vm_state='UNKNOWN' 时实例通常已在线或异步唤醒，短等 wake 回包即直接换票，节省无效重询耗时
      const wakeRes = await Promise.race([wakePromise, sleep(2500, signal).then(() => null)])
      if (wakeRes?.status === 401) throw classifyHttpFailure('/api/hatch/vm/wake', 401, wakeRes.text)
    }
  }

  const tokenPayload = { vmAddress: endpointUrl, vmName: vmId }
  let tokenRes = await callApi('POST', '/api/hatch/token', tokenPayload)
  if (tokenRes.status === 401 || tokenRes.status === 403) {
    // 若 hatch_vml 过期，刷新一次 /api/session 后再重试换票
    const ref = await callApi('GET', '/api/session?vm_state=live')
    if (ref.status === 401) throw classifyHttpFailure('/api/session', 401, ref.text)
    tokenRes = await callApi('POST', '/api/hatch/token', tokenPayload)
  }
  if (tokenRes.status >= 400) throw classifyHttpFailure('/api/hatch/token', tokenRes.status, tokenRes.text)
  const authToken = String(tokenRes.data?.token || '')
  if (!authToken) throw new Error('/api/hatch/token 未返回 auth_token')

  let notaryToken = ''
  try {
    const notaryRes = await callApi('POST', '/api/hatch/noise-notary-token', { vmName: vmId })
    if (notaryRes.status < 400 && notaryRes.data) {
      notaryToken = String(notaryRes.data.notaryToken || notaryRes.data.notary_token || notaryRes.data.token || '').trim()
    }
  } catch {
    // 非 CVM 标准实例下 notary token 为可选项
  }

  return {
    vmId,
    vmState,
    endpointUrl,
    authToken,
    notaryToken,
    cookies: jar,
    cookiesExp: expJar,
    cookiesChanged: changed,
    sessionInfo: {
      ok: status === 'assigned',
      status,
      vmId,
      vmState,
    },
  }
}

class HatchStream {
  constructor(conn, id, service) {
    this.conn = conn
    this.id = id
    this.service = service
    this.status = 0
    this.headers = []
    this.chunks = []
    this.chunkBytes = 0
    this.done = false
    this.err = null
    this.waiters = []
  }

  _wake() {
    const list = this.waiters.splice(0, this.waiters.length)
    for (const w of list) w()
  }

  _feed(frame) {
    if (this.done) return
    let data = null
    if (frame.response) {
      this.status = frame.response.status
      this.headers = frame.response.headers
      if (frame.response.body?.length) data = frame.response.body
      if (frame.response.endBody) this.done = true
    } else if (frame.isChunk) {
      if (frame.chunk?.length) data = frame.chunk
      if (frame.chunkEnd) this.done = true
    } else if (frame.reset) {
      this.done = true
      this.err = new Error(`Hatch 流被服务端重置 (code=${frame.reset.code}): ${frame.reset.reason || ''}`.trim())
    }

    if (data?.length) {
      if (this.chunkBytes + data.length > MAX_MEDIA_BYTES) {
        this.done = true
        this.err = new Error('Hatch 响应体超过 512 MiB 上限')
      } else {
        this.chunks.push(data)
        this.chunkBytes += data.length
      }
    }
    if (this.done) this.conn._dropStream(this.id)
    this._wake()
  }

  _finish(err) {
    if (!this.done) {
      this.done = true
      if (!this.err && err) this.err = err
    }
    this._wake()
  }

  _waitNotify(timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortErrorFromSignal(signal))
        return
      }
      let settled = false
      let timer = null
      const done = err => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        const idx = this.waiters.indexOf(onNotify)
        if (idx !== -1) this.waiters.splice(idx, 1)
        if (err) reject(err)
        else resolve()
      }
      const onNotify = () => done(null)
      const onAbort = () => done(abortErrorFromSignal(signal))
      this.waiters.push(onNotify)
      signal?.addEventListener('abort', onAbort, { once: true })
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        timer = setTimeout(() => done(new Error('等待 Hatch 流响应超时')), timeoutMs)
      }
    })
  }

  async waitAll(timeoutMs = 20_000, signal) {
    const deadline = Date.now() + timeoutMs
    while (!this.done) {
      const rem = Math.max(1, deadline - Date.now())
      await this._waitNotify(rem, signal)
      if (!this.done && Date.now() >= deadline) {
        throw new Error('等待 Hatch 响应超时')
      }
    }
    if (this.err) throw this.err
    return {
      status: this.status,
      headers: this.headers,
      body: Buffer.concat(this.chunks, this.chunkBytes),
    }
  }

  async nextChunk(timeoutMs = 30_000, signal) {
    const deadline = Date.now() + timeoutMs
    while (true) {
      if (this.chunks.length > 0) {
        const buf = Buffer.concat(this.chunks, this.chunkBytes)
        this.chunks = []
        this.chunkBytes = 0
        return buf
      }
      if (this.done) {
        if (this.err) throw this.err
        return null
      }
      const rem = Math.max(1, deadline - Date.now())
      await this._waitNotify(rem, signal)
      if (this.chunks.length === 0 && !this.done && Date.now() >= deadline) {
        throw new Error('读取 Hatch 流数据块超时')
      }
    }
  }

  async nextJson(timeoutMs = 25_000, signal) {
    const deadline = Date.now() + timeoutMs
    let pending = Buffer.alloc(0)
    while (true) {
      if (this.chunks.length > 0) {
        const piece = Buffer.concat(this.chunks, this.chunkBytes)
        this.chunks = []
        this.chunkBytes = 0
        pending = pending.length ? Buffer.concat([pending, piece]) : piece
      }
      if (pending.length > 0) {
        const { json, rest } = cutJsonFromBuffer(pending)
        pending = rest
        if (json !== null) {
          if (pending.length > 0) {
            this.chunks.unshift(pending)
            this.chunkBytes += pending.length
          }
          return json
        }
      }
      if (this.done) {
        if (this.err) throw this.err
        return null
      }
      const rem = Math.max(1, deadline - Date.now())
      await this._waitNotify(rem, signal)
      if (!this.done && this.chunks.length === 0 && Date.now() >= deadline) {
        throw new Error('等待 Hatch JSON 事件超时')
      }
    }
  }

  close() {
    const wasOpen = !this.done
    this.done = true
    this.conn._dropStream(this.id)
    this._wake()
    if (wasOpen && this.conn.alive) {
      this.conn._sendFrame(this.service, {
        streamId: this.id,
        reset: { code: 1, reason: 'client done' },
      }).catch(() => {})
    }
  }
}

/**
 * 单条 Hatch 加密多路复用连接（WebSocket + Noise_XX + Protobuf RPC）。
 */
export class HatchConnection {
  constructor(ws, tx, rx, opts = {}) {
    this.ws = ws
    this.tx = tx
    this.rx = rx
    this.appID = opts.appID || HATCH_APP_ID
    this.locale = opts.locale || 'en-US'
    this.streams = new Map()
    this.nextStreamId = 1n
    this.reassembler = new NoiseReassembler()
    this.sendQueue = Promise.resolve()
    this.closed = false
    this.fatalErr = null
    this.lastActive = Date.now()

    this.pingTimer = setInterval(() => {
      if (!this.alive) return
      this.ws.ping()
    }, 20_000)
    this.pingTimer.unref?.()

    this.ws.on('message', raw => this._onWsMessage(raw))
    this.ws.on('error', err => this._shutdown(err))
    this.ws.on('close', info => {
      this._shutdown(new Error(`hatch 连接已关闭 (${info?.code ?? 1006})`))
    })
  }

  get alive() {
    return !this.closed && this.ws.alive
  }

  _dropStream(id) {
    this.streams.delete(id)
  }

  _onWsMessage(raw) {
    if (this.closed) return
    this.lastActive = Date.now()
    let plain
    try {
      plain = this.rx.decrypt(Buffer.alloc(0), raw)
    } catch (err) {
      this._shutdown(err)
      return
    }
    let assembled
    try {
      assembled = this.reassembler.feed(plain)
    } catch {
      return
    }
    if (!assembled) return

    let frame
    try {
      frame = decodeServiceResponse(assembled)
    } catch {
      return
    }
    const stream = this.streams.get(frame.streamId)
    if (stream) stream._feed(frame)
  }

  _sendFrame(service, frame) {
    // 严格串行化发送并递增 tx AES-GCM 计数器，避免并发分片乱序导致密钥流错位
    const task = this.sendQueue.then(() => {
      if (!this.alive) throw this.fatalErr || new Error('Hatch 连接已关闭')
      const env = encodeServiceRequest(service, frame)
      const chunks = splitNoiseChunks(env)
      for (const chunk of chunks) {
        const cipher = this.tx.encrypt(Buffer.alloc(0), chunk)
        this.ws.sendBinary(cipher)
      }
      this.lastActive = Date.now()
    })
    this.sendQueue = task.catch(() => {})
    return task
  }

  async openStream({ method = 'GET', path = '/', body, service = HATCH_SERVICE.DAEMON, headers = [] } = {}) {
    if (!this.alive) throw this.fatalErr || new Error('Hatch 连接已关闭')
    const id = this.nextStreamId
    this.nextStreamId += 1n
    const stream = new HatchStream(this, id, service)
    this.streams.set(id, stream)

    const bodyBuf = body === undefined || body === null
      ? Buffer.alloc(0)
      : Buffer.isBuffer(body)
        ? body
        : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')

    const hdrs = [
      ...(bodyBuf.length > 0 ? [{ key: 'Content-Type', value: 'application/json' }] : []),
      { key: 'x-request-id', value: randomUUID() },
      { key: 'x-app-id', value: this.appID },
      { key: 'Accept-Language', value: this.locale },
      ...headers,
    ]

    try {
      await this._sendFrame(service, {
        streamId: id,
        request: { verb: method.toUpperCase(), path, headers: hdrs, body: bodyBuf, endBody: true },
      })
      return stream
    } catch (err) {
      stream._finish(err)
      this.streams.delete(id)
      throw err
    }
  }

  async request({ method = 'GET', path = '/', body, service = HATCH_SERVICE.DAEMON, headers = [], timeoutMs = 20_000, signal } = {}) {
    const stream = await this.openStream({ method, path, body, service, headers })
    try {
      return await stream.waitAll(timeoutMs, signal)
    } finally {
      stream.close()
    }
  }

  _shutdown(err) {
    if (this.closed) return
    this.closed = true
    this.fatalErr = err || new Error('Hatch 连接已关闭')
    clearInterval(this.pingTimer)
    const pending = [...this.streams.values()]
    this.streams.clear()
    try { this.ws.close() } catch { /* ignore */ }
    for (const s of pending) s._finish(this.fatalErr)
  }

  close() {
    this._shutdown(new Error('Hatch 连接主动关闭'))
  }
}

/**
 * 与 Hatch 网关建立 WebSocket 并完成 Noise_XX_25519_AESGCM_SHA256 握手。
 * @param {object} session - `bootstrapMuseVm` 返回的 `{ vmId, authToken, notaryToken }`。
 * @param {object} [opts] - `{ gatewayUrl, origin, proxy, timeoutMs, signal }`。
 * @returns {Promise<HatchConnection>} 已鉴权的 Hatch 多路复用连接。
 */
export async function connectHatch(session, opts = {}) {
  const {
    gatewayUrl = HATCH_GATEWAY_URL,
    origin = MUSE_ORIGIN,
    proxy = '',
    timeoutMs = 20_000,
    signal,
  } = opts
  if (!session?.vmId || !session?.authToken) {
    throw new Error('Hatch 建连缺少 vm_id 或 auth_token')
  }

  const u = new URL(gatewayUrl)
  u.searchParams.set('vm_id', session.vmId)
  u.searchParams.set('auth_token', session.authToken)
  u.searchParams.set('app_id', HATCH_APP_ID)
  u.searchParams.set('request_id', randomUUID())
  if (session.notaryToken) u.searchParams.set('notary_token', session.notaryToken)

  const ws = await openWebSocket(u.toString(), {
    headers: {
      Origin: origin,
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      'User-Agent': MUSE_USER_AGENT,
    },
    proxy,
    timeoutMs,
    signal,
  })

  try {
    const hs = new NoiseXXHandshake({ initiator: true })
    const m1 = hs.writeMessage(encodeClientNoncePayload(randomBytes(32)))

    const m2Promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => cleanup(new Error('Noise Message 2 握手超时')), timeoutMs)
      const onAbort = () => cleanup(abortErrorFromSignal(signal))
      signal?.addEventListener('abort', onAbort, { once: true })

      function cleanup(err, data) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        ws.removeListener('message', onMsg)
        ws.removeListener('error', onErr)
        ws.removeListener('close', onClose)
        if (err) reject(err)
        else resolve(data)
      }
      function onMsg(buf) { cleanup(null, buf) }
      function onErr(err) { cleanup(err) }
      function onClose(info) { cleanup(new Error(`Noise 握手期间连接关闭 (${info?.code ?? 1006})`)) }

      ws.once('message', onMsg)
      ws.once('error', onErr)
      ws.once('close', onClose)
    })

    ws.sendBinary(m1)
    const m2 = await m2Promise
    const payload2 = hs.readMessage(m2)
    if (looksLikeRVChallenge(payload2)) {
      throw new Error('该 Muse 账号为机密 VM（需要 RV 密钥认证），暂不支持当前直连协议')
    }
    const m3 = hs.writeMessage(Buffer.alloc(0))
    ws.sendBinary(m3)

    const { tx, rx } = hs.split()
    return new HatchConnection(ws, tx, rx)
  } catch (err) {
    try { ws.close() } catch { /* ignore */ }
    throw err
  }
}

async function handlePendingApprovals(conn, sessionId, signal) {
  if (conn._approvalsUnsupported) return
  try {
    const resp = await conn.request({
      method: 'GET',
      path: '/approvals',
      service: HATCH_SERVICE.SENTINEL,
      timeoutMs: 8_000,
      signal,
    })
    if (resp.status === 404 || resp.status === 403 || resp.status === 501) {
      conn._approvalsUnsupported = true
      return
    }
    if (resp.status >= 400 || !resp.body.length) return
    const data = JSON.parse(resp.body.toString('utf8'))
    const list = Array.isArray(data)
      ? data
      : (data?.approvals || data?.items || data?.pending || data?.result || [])
    if (!Array.isArray(list)) return

    for (const rec of list) {
      if (!rec || typeof rec !== 'object') continue
      if (rec.status && rec.status !== 'pending') continue
      const scope = rec.scope && typeof rec.scope === 'object' ? rec.scope : rec
      if (scope.thread_id !== sessionId && scope.session_scope_id !== sessionId) continue
      const id = rec.approval_id || rec.id
      const decision = pickApprovalDecision(rec)
      if (!id || !decision) continue
      await conn.request({
        method: 'POST',
        path: `/approvals/${encodeURIComponent(id)}/decide`,
        service: HATCH_SERVICE.SENTINEL,
        body: { approval_id: id, decision },
        timeoutMs: 10_000,
        signal,
      }).catch(() => {})
    }
  } catch {
    // 忽略瞬时审批轮询异常
  }
}

async function copyGatewayPath(conn, rpcPath, timeoutMs, signal) {
  const stream = await conn.openStream({ method: 'GET', path: rpcPath, service: HATCH_SERVICE.DAEMON })
  const parts = []
  let total = 0
  let ct = ''
  try {
    while (true) {
      const chunk = await stream.nextChunk(timeoutMs, signal)
      if (stream.status >= 300) {
        throw new Error(`${rpcPath} -> HTTP ${stream.status}`)
      }
      if (!chunk) break
      total += chunk.length
      if (total > MAX_MEDIA_BYTES) throw new Error('媒体文件超过 512 MiB 上限')
      parts.push(chunk)
    }
    for (const h of stream.headers) {
      if (h.key.toLowerCase() === 'content-type') ct = h.value
    }
    return { buffer: Buffer.concat(parts, total), mime: ct }
  } finally {
    stream.close()
  }
}

function pickSavedExtension(mime, urlOrPath, buffer, expectKind) {
  const m = String(mime || '').toLowerCase()
  const u = String(urlOrPath || '').toLowerCase()
  let fallback = expectKind === 'video' ? 'mp4' : 'png'
  if (m.includes('webp') || /\.webp(\?|$)/.test(u)) fallback = 'webp'
  else if (m.includes('jpeg') || m.includes('jpg') || /\.jpe?g(\?|$)/.test(u)) fallback = 'jpg'
  else if (m.includes('png') || /\.png(\?|$)/.test(u)) fallback = 'png'
  else if (m.includes('gif') || /\.gif(\?|$)/.test(u)) fallback = 'gif'
  else if (m.includes('webm') || /\.webm(\?|$)/.test(u)) fallback = 'webm'
  else if (m.includes('quicktime') || /\.mov(\?|$)/.test(u)) fallback = 'mov'
  const det = detectMediaExtension(buffer, fallback)
  return det && det !== 'bin' ? det : fallback
}

/**
 * 按 Hatch 协议取回媒体产物二进制并校验格式（依次尝试 `/media/raw/`、`/fs/raw/`、直接 URL、`/api/idea-cards/media/`）。
 * @param {object} opts - `{ conn, ref, cookies, proxy, siteUrl, expectKind, signal }`。
 * @returns {Promise<{ buffer: Buffer, mime: string, ext: string, via: string }>} 媒体二进制与元数据。
 */
export async function downloadMuseMediaAsset({
  conn,
  ref,
  cookies = {},
  proxy = '',
  siteUrl = MUSE_ORIGIN,
  expectKind = 'image',
  signal,
}) {
  let lastErr = null

  if (ref.path && conn?.alive) {
    const encodedPath = ref.path.split('/').filter(Boolean).map(encodeURIComponent).join('/')
    const rpcTimeout = expectKind === 'video' ? 180_000 : 45_000
    for (const prefix of ['/media/raw/', '/fs/raw/']) {
      try {
        const res = await copyGatewayPath(conn, `${prefix}${encodedPath}`, rpcTimeout, signal)
        if (res.buffer?.length > 0) {
          const headText = res.buffer.subarray(0, 64).toString('utf8').trimStart()
          if (!headText.startsWith('<!') && !headText.startsWith('<html') && !headText.startsWith('{')) {
            const ext = pickSavedExtension(res.mime || ref.mime, ref.path, res.buffer, expectKind)
            return { buffer: res.buffer, mime: res.mime || ref.mime, ext, via: `hatch:${prefix.slice(1, -1)}` }
          }
        }
      } catch (err) {
        lastErr = err
      }
    }
  }

  if (ref.url && /^https?:\/\//i.test(ref.url)) {
    try {
      const res = await museRequest(ref.url, {
        method: 'GET',
        headers: {
          'user-agent': MUSE_USER_AGENT,
          ...(isTrustedMuseCookieUrl(ref.url, siteUrl) ? { origin: siteUrl, referer: `${siteUrl.replace(/\/+$/, '')}/` } : {}),
          ...(cookieHeaderForMuseUrl(ref.url, cookies, siteUrl) ? { cookie: cookieHeaderForMuseUrl(ref.url, cookies, siteUrl) } : {}),
        },
        proxy,
        timeoutMs: 180_000,
        signal,
      })
      if (res.status === 200 && res.body?.length > 0) {
        const ct = String(res.headers.get('content-type') || '')
        if (!/text\/html|application\/json/i.test(ct)) {
          const ext = pickSavedExtension(ct || ref.mime, ref.url, res.body, expectKind)
          return { buffer: res.body, mime: ct || ref.mime, ext, via: 'hatch:url' }
        }
      }
      lastErr = new Error(`URL 下载 HTTP ${res.status}`)
    } catch (err) {
      lastErr = err
    }
  }

  if (ref.handle) {
    try {
      const handleUrl = `${siteUrl.replace(/\/+$/, '')}/api/idea-cards/media/${encodeURIComponent(ref.handle)}`
      const res = await museRequest(handleUrl, {
        method: 'GET',
        headers: {
          'user-agent': MUSE_USER_AGENT,
          origin: siteUrl,
          referer: `${siteUrl}/`,
          ...(cookieHeaderForMuseUrl(handleUrl, cookies, siteUrl) ? { cookie: cookieHeaderForMuseUrl(handleUrl, cookies, siteUrl) } : {}),
        },
        proxy,
        timeoutMs: 180_000,
        signal,
      })
      if (res.status === 200 && res.body?.length > 0) {
        const ct = String(res.headers.get('content-type') || '')
        if (!/text\/html|application\/json/i.test(ct)) {
          const ext = pickSavedExtension(ct || ref.mime, handleUrl, res.body, expectKind)
          return { buffer: res.body, mime: ct || ref.mime, ext, via: 'hatch:idea-card' }
        }
      }
      lastErr = new Error(`idea-cards/media HTTP ${res.status}`)
    } catch (err) {
      lastErr = err
    }
  }

  throw lastErr || new Error('Muse 未返回可下载的媒体资源路径')
}

/**
 * Hatch DAEMON 侧会话清理候选路由（按「彻底删除 → 归档隐藏」优先级排列）。
 * 命中首个 2xx 路由后会缓存在连接上，后续每轮无痕清理只需 1 次 RPC。
 */
export const MUSE_SESSION_CLEANUP_ROUTES = Object.freeze([
  Object.freeze({ name: 'session-delete-post', method: 'POST', path: () => '/api/session/delete', body: id => ({ session_id: id }) }),
  Object.freeze({ name: 'session-delete-rest', method: 'DELETE', path: id => `/api/session/${encodeURIComponent(id)}`, body: () => undefined }),
  Object.freeze({ name: 'sessions-delete-rest', method: 'DELETE', path: id => `/api/sessions/${encodeURIComponent(id)}`, body: () => undefined }),
  Object.freeze({ name: 'chat-sessions-delete', method: 'DELETE', path: id => `/chat/sessions/${encodeURIComponent(id)}`, body: () => undefined }),
  Object.freeze({ name: 'session-archive-post', method: 'POST', path: () => '/api/session/archive', body: id => ({ session_id: id }) }),
])

/**
 * 中断进行中的 Muse 会话生成（限时 3 秒，不阻塞取消路径）。
 * @param {HatchConnection} conn - 活跃 Hatch 连接。
 * @param {string} sessionId - 目标 session_id。
 * @param {object} [opts] - `{ timeoutMs }`。
 * @returns {Promise<boolean>} 是否成功送达取消请求。
 */
export async function cancelMuseSession(conn, sessionId, opts = {}) {
  const sid = String(sessionId ?? '').trim()
  if (!sid || !conn?.alive) return false
  const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 3_000)
  try {
    const resp = await conn.request({
      method: 'POST',
      path: '/chat/cancel',
      service: HATCH_SERVICE.DAEMON,
      body: { session_id: sid },
      timeoutMs,
    })
    return resp.status >= 200 && resp.status < 300
  } catch {
    return false
  }
}

/**
 * 列出当前 Muse 账号云端 VM 的所有会话/副对话（`GET /api/session/list`）。
 * @param {HatchConnection} conn - 活跃 Hatch 连接。
 * @param {object} [opts] - `{ timeoutMs, signal }`。
 * @returns {Promise<{ ok: boolean, sessions: Array<object>, status?: number }>} 会话清单。
 */
export async function listMuseSessions(conn, opts = {}) {
  if (!conn?.alive) return { ok: false, sessions: [] }
  const timeoutMs = Math.max(3000, Number(opts.timeoutMs) || 12_000)
  try {
    const resp = await conn.request({
      method: 'GET',
      path: '/api/session/list',
      service: HATCH_SERVICE.DAEMON,
      timeoutMs,
      signal: opts.signal,
    })
    if (resp.status < 200 || resp.status >= 300) {
      return { ok: false, sessions: [], status: resp.status }
    }
    const parsed = JSON.parse(resp.body.toString('utf8') || '{}')
    const rawList = Array.isArray(parsed)
      ? parsed
      : (parsed?.sessions || parsed?.items || parsed?.threads || parsed?.result?.sessions || parsed?.result || [])
    const sessions = (Array.isArray(rawList) ? rawList : [])
      .filter(s => s && typeof s === 'object' && typeof (s.session_id || s.id) === 'string')
      .map(s => ({
        session_id: String(s.session_id || s.id),
        title: typeof s.title === 'string' ? s.title : '',
        is_primary: s.is_primary === true,
        is_thread: s.is_thread !== false && s.is_primary !== true,
        status: typeof s.status === 'string' ? s.status : '',
        created_at: Number(s.created_at) || 0,
        updated_at: Number(s.updated_at) || 0,
      }))
    return { ok: true, sessions, status: resp.status }
  } catch {
    return { ok: false, sessions: [] }
  }
}

/**
 * 清理反代产生的临时 Muse 会话（优先彻底删除，若 VM 仅支持归档则自动归档隐藏），
 * 让 Muse 账号侧边栏不残留「对话框」。命中首个 2xx 路由后会缓存于连接实例上。
 * @param {HatchConnection} conn - 活跃 Hatch 连接。
 * @param {string} sessionId - 待清理的 session_id。
 * @param {object} [opts] - `{ timeoutMs, signal }`。
 * @returns {Promise<{ ok: boolean, via?: string, unsupported?: boolean, status?: number }>} 清理结果。
 */
export async function cleanupMuseSession(conn, sessionId, opts = {}) {
  const sid = String(sessionId ?? '').trim()
  if (!sid || !conn?.alive) return { ok: false }
  const timeoutMs = Math.max(1500, Number(opts.timeoutMs) || 6_000)
  const cached = conn._sessionCleanupRoute
  const candidates = cached
    ? [cached, ...MUSE_SESSION_CLEANUP_ROUTES.filter(r => r.name !== cached.name)]
    : MUSE_SESSION_CLEANUP_ROUTES

  let sawUnsupportedCount = 0
  let lastStatus
  for (const route of candidates) {
    if (!conn.alive) break
    try {
      const resp = await conn.request({
        method: route.method,
        path: route.path(sid),
        service: HATCH_SERVICE.DAEMON,
        body: route.body(sid),
        timeoutMs,
        signal: opts.signal,
      })
      lastStatus = resp.status
      if (resp.status >= 200 && resp.status < 300) {
        conn._sessionCleanupRoute = route
        return { ok: true, via: route.name, status: resp.status }
      }
      if (resp.status === 404 || resp.status === 405 || resp.status === 501) {
        sawUnsupportedCount += 1
        continue
      }
      // 409 通常表示尝试删除主对话，绝不强删
      if (resp.status === 409) {
        return { ok: false, status: 409 }
      }
    } catch {
      // 网络抖动不判定为协议不支持，继续尝试下一个候选
    }
  }
  return {
    ok: false,
    ...(lastStatus !== undefined ? { status: lastStatus } : {}),
    ...(sawUnsupportedCount === candidates.length ? { unsupported: true } : {}),
  }
}

/**
 * 创建纯 Hatch 协议客户端池，按账号复用 Noise/WebSocket 连接，执行生图/生视频/文本对话。
 * @param {object} opts - `{ store, mediaOutputDir, siteUrl, gatewayUrl, imageTimeoutMs, videoTimeoutMs, chatTimeoutMs, timezone, ephemeral }`。
 * @returns {object} Hatch 客户端接口。
 */
export function createMuseHatchClient(opts = {}) {
  const {
    store,
    mediaOutputDir,
    siteUrl = MUSE_ORIGIN,
    gatewayUrl = HATCH_GATEWAY_URL,
    imageTimeoutMs = 240_000,
    videoTimeoutMs = 600_000,
    chatTimeoutMs = 240_000,
    timezone = DEFAULT_TIMEZONE,
    ephemeral = true,
    bootstrapFn = bootstrapMuseVm,
    connectFn = connectHatch,
  } = opts

  const pool = new Map() // accountId -> { gate, conn, sess, sessAt, nodeId, fp }
  const scratchState = new Map() // accountId -> { sessionId: string, cleanupUnsupported: boolean }（跨空闲清理持久化）
  let closed = false

  function getScratch(accountId) {
    let st = scratchState.get(accountId)
    if (!st) {
      st = { sessionId: '', cleanupUnsupported: false }
      scratchState.set(accountId, st)
    }
    return st
  }

  const janitor = setInterval(() => {
    const now = Date.now()
    for (const [id, entry] of pool.entries()) {
      if (entry.active === 0 && now - entry.lastUsed > 180_000) {
        entry.conn?.close()
        pool.delete(id)
      }
    }
  }, 60_000)
  janitor.unref?.()

  function cookieFingerprint(acc) {
    return `${acc?.cookies?.hatch_sess || ''}|${acc?.proxy || ''}`
  }

  async function acquireLease(acc, signal) {
    if (closed) throw new Error('Muse Hatch 引擎已关闭')
    if (!acc?.id || !acc?.cookies?.hatch_sess) {
      throw new MuseSessionAuthError('账号缺少 hatch_sess Cookie')
    }
    const fp = cookieFingerprint(acc)
    let entry = pool.get(acc.id)
    if (entry && entry.fp !== fp && entry.active === 0) {
      entry.conn?.close()
      entry = null
      pool.delete(acc.id)
    }
    if (!entry) {
      entry = {
        accountId: acc.id,
        gate: Promise.resolve(),
        conn: null,
        sess: null,
        sessAt: 0,
        nodeId: randomUUID(),
        fp,
        active: 0,
        lastUsed: Date.now(),
      }
      pool.set(acc.id, entry)
    }

    entry.active += 1
    entry.lastUsed = Date.now()

    const release = () => {
      entry.active = Math.max(0, entry.active - 1)
      entry.lastUsed = Date.now()
    }

    try {
      const waitGate = entry.gate
      let resolveGate
      entry.gate = new Promise(r => { resolveGate = r })
      await waitGate

      try {
        if (entry.conn?.alive) {
          return { entry, conn: entry.conn, release }
        }
        let lastErr = null
        for (let attempt = 0; attempt < 2; attempt++) {
          if (!entry.sess || attempt > 0 || Date.now() - entry.sessAt > 180_000) {
            const boot = await bootstrapFn({
              cookies: acc.cookies,
              cookiesExp: acc.cookiesExp,
              proxy: acc.proxy || '',
              siteUrl,
              timeoutMs: 25_000,
              signal,
            })
            if (boot.cookiesChanged) {
              store?.updateAccountCookies?.(acc.id, boot.cookies, boot.cookiesExp)
              acc.cookies = boot.cookies
              acc.cookiesExp = boot.cookiesExp
            }
            store?.markAccountStatus?.(acc.id, {
              ok: true,
              vmId: boot.vmId,
              vmState: boot.vmState,
              keepalive: true,
              note: `VM=${boot.vmState} (Hatch)`,
            })
            entry.sess = boot
            entry.sessAt = Date.now()
          }

          try {
            const conn = await connectFn(entry.sess, {
              gatewayUrl,
              origin: siteUrl,
              proxy: acc.proxy || '',
              timeoutMs: 20_000,
              signal,
            })
            entry.conn = conn
            // 节点注册（非关键路径）
            conn.request({
              method: 'POST',
              path: '/api/nodes/register',
              body: {
                node_id: entry.nodeId,
                display_name: 'Web',
                platform: 'web',
                commands_v2: { ping: { description: 'Connection liveness check' } },
              },
              timeoutMs: 10_000,
              signal,
            }).catch(() => {})
            return { entry, conn, release }
          } catch (err) {
            lastErr = err
            if (signal?.aborted) throw err
          }
        }
        throw lastErr || new Error('无法建立 Muse Hatch 加密通道')
      } finally {
        resolveGate()
      }
    } catch (err) {
      release()
      if (err instanceof MuseSessionAuthError) {
        store?.markAccountStatus?.(acc.id, { ok: false, note: err.message })
      }
      throw err
    }
  }

  async function runTurn(lease, { prompt, attachments = [], wantKind = '', timeoutMs, onDelta, onProgress, onSessionCreated, sessionId: explicitSessionId, useEphemeral = ephemeral, signal }) {
    const conn = lease.conn
    const items = await prepareMuseImageItems(attachments, { proxy: lease.entry.sess?.proxy || '', signal })
    items.push({ type: 'text', text: prompt })

    const scratch = getScratch(lease.entry.accountId)
    const reusedScratch = Boolean(useEphemeral && !explicitSessionId && scratch.cleanupUnsupported && scratch.sessionId)
    const sessionId = explicitSessionId || (reusedScratch ? scratch.sessionId : randomUUID())
    onSessionCreated?.(sessionId, { reusedScratch })
    const stream = await conn.openStream({
      method: 'POST',
      path: '/chat/stream',
      service: HATCH_SERVICE.DAEMON,
      body: {
        items,
        message: prompt,
        node_id: lease.entry.nodeId,
        capabilities: DEFAULT_CAPABILITIES,
        session_id: sessionId,
        timezone,
        metadata: { thread_is_dictation_used: false },
      },
    })

    let messageId = ''
    let streamLastEventAt = 0
    let streamEnded = false
    let streamErr = null

    try {
      // 后台非阻塞消费 stream 获取 ack(message_id) 并持续唤醒轮询，避免无首包流挂死 25 秒
      ;(async () => {
        try {
          while (!signal?.aborted) {
            const ev = await stream.nextJson(timeoutMs, signal).catch(() => null)
            if (stream.status >= 400 && !streamErr) {
              const rawErr = ev ? JSON.stringify(ev) : ''
              streamErr = classifyHttpFailure('/chat/stream', stream.status, rawErr)
              break
            }
            if (!ev) break
            streamLastEventAt = Date.now()
            if (!messageId && typeof ev === 'object') {
              messageId = String(ev.message_id || ev.id || '')
            }
          }
        } finally {
          streamEnded = true
          stream.close()
        }
      })()

      onProgress?.(20, '已发送创作指令')

      const start = Date.now()
      const deadline = start + timeoutMs
      const needle = Array.from(String(prompt ?? '').trim()).slice(0, 80).join('')

      let found = false
      let lastBodyRaw = ''
      let activitySig = ''
      let lastActivityAt = start
      let textStableAt = start
      let mediaSig = ''
      let mediaStableAt = start
      let lastCur = ''
      let sentText = ''
      let nextApprovalAt = 0
      let consecutiveErr = 0

      const inspectAfterEvents = eventsAfter => {
        let cur = ''
        let done = false
        let inProgress = false
        let turnCompleted = false
        const historyInProgress = mediaHistoryInProgress(eventsAfter)

        for (const ev of eventsAfter) {
          const name = eventName(ev)
          if (name === 'message.assistant') {
            const p = ev?.payload && typeof ev.payload === 'object' ? ev.payload : {}
            if (ev.reply_to_message_id || p.reply_to_message_id) continue
            const t = eventText(ev)
            if (wantKind) {
              cur = t
              turnCompleted = false
              const lc = mediaLifecycle(p)
              inProgress = lc.active
              done = lc.completed
            } else if (t) {
              cur = t
              turnCompleted = false
              done = assistantFinished(p)
              inProgress = assistantInProgress(p)
            }
          } else if (name === 'turn.completed') {
            done = true
            inProgress = false
            turnCompleted = true
          } else if (!wantKind && (name === 'delta.message_done' || name === 'message.done')) {
            done = true
            inProgress = false
          }
        }

        const allMedia = extractMediaRefs(eventsAfter)
        const matched = wantKind ? allMedia.filter(m => m.kind === wantKind) : allMedia
        // 生图模式下若模型已明确完结并返回了动态视频而非静图，不丢弃并继续死等，直接回落采纳成品
        const allowAnyFinishedMedia = wantKind === 'image' && (done || turnCompleted) && !inProgress && !historyInProgress
        const media = matched.length > 0 ? matched : (allowAnyFinishedMedia ? allMedia : [])
        return { cur, done, inProgress, turnCompleted, historyInProgress, media }
      }

      while (Date.now() < deadline) {
        if (signal?.aborted) throw abortErrorFromSignal(signal)
        if (streamErr) throw streamErr
        const now = Date.now()
        if (now >= nextApprovalAt) {
          nextApprovalAt = now + 4000
          await handlePendingApprovals(conn, sessionId, signal)
        }

        let resp
        try {
          resp = await conn.request({
            method: 'GET',
            path: `/chat/history?limit=60&session_id=${encodeURIComponent(sessionId)}`,
            service: HATCH_SERVICE.DAEMON,
            timeoutMs: 20_000,
            signal,
          })
          consecutiveErr = 0
        } catch (err) {
          if (streamErr) throw streamErr
          if (!conn.alive) throw new Error(`Muse Hatch 连接中断: ${err?.message ?? err}`)
          consecutiveErr += 1
          if (consecutiveErr > 10) throw new Error(`读取 Muse 对话历史失败: ${err?.message ?? err}`)
          await sleep(1000, signal)
          continue
        }

        if (resp.status >= 400) {
          throw classifyHttpFailure('/chat/history', resp.status, resp.body.toString('utf8'))
        }

        const rawText = resp.body.toString('utf8')
        let state
        let eventsAfter = []

        if (!found || rawText !== lastBodyRaw) {
          let parsed = null
          try { parsed = JSON.parse(rawText) } catch { parsed = null }
          const events = extractHistoryEvents(parsed)

          let userIdx = -1
          if (messageId) {
            userIdx = events.findIndex(ev => String(ev?.message_id || '') === messageId)
          }
          if (userIdx < 0) {
            for (let i = events.length - 1; i >= 0; i--) {
              if (eventName(events[i]) === 'message.user' && eventText(events[i]).includes(needle)) {
                userIdx = i
                break
              }
            }
          }

          if (userIdx < 0) {
            if (!found && Date.now() - start > 60_000) {
              throw new Error('Muse 未确认接收指令，消息未出现在云端会话历史中')
            }
            await sleep(250, signal)
            continue
          }

          if (!found) {
            found = true
            onProgress?.(30, '云端已接收，正在生成中')
          }
          lastBodyRaw = rawText
          eventsAfter = events.slice(userIdx + 1)

          const fp = createHash('sha256').update(JSON.stringify(eventsAfter)).digest('hex')
          const sig = `${eventsAfter.length}|${fp}`
          if (sig !== activitySig) {
            activitySig = sig
            lastActivityAt = Date.now()
          }

          state = inspectAfterEvents(eventsAfter)
          if (state.media.length > 0) onProgress?.(72, '已生成作品，准备下载')
          else if (state.cur) onProgress?.(48, '模型正在处理创作工具')

          if (state.cur) {
            if (onDelta && state.cur.startsWith(sentText) && state.cur.length > sentText.length) {
              onDelta(state.cur.slice(sentText.length))
              sentText = state.cur
            }
            if (state.cur !== lastCur) {
              lastCur = state.cur
              textStableAt = Date.now()
            }
          }
        } else {
          let parsed = null
          try { parsed = JSON.parse(lastBodyRaw) } catch { parsed = null }
          const events = extractHistoryEvents(parsed)
          const userIdx = messageId
            ? events.findIndex(ev => String(ev?.message_id || '') === messageId)
            : events.findIndex(ev => eventName(ev) === 'message.user' && eventText(ev).includes(needle))
          eventsAfter = userIdx >= 0 ? events.slice(userIdx + 1) : []
          state = inspectAfterEvents(eventsAfter)
          if (!state.cur && lastCur) state.cur = lastCur
        }

        const { cur, done, inProgress, turnCompleted, historyInProgress, media } = state
        const elapsedProgress = Math.min(68, Math.round(32 + ((Date.now() - start) / 1000) * (wantKind === 'video' ? 0.5 : 1.1)))
        if (found && !media.length) onProgress?.(elapsedProgress, 'Muse 云端绘制中')

        const textSettled = Boolean(cur) && (done || (!inProgress && Date.now() - textStableAt > 2000))
        if (!wantKind) {
          if (textSettled) {
            return { sessionId, messageId, text: cur, media, events: eventsAfter }
          }
        } else {
          const quietSince = Math.max(lastActivityAt, streamLastEventAt || 0)
          const quietMs = Date.now() - quietSince
          if (media.length === 0 && mediaTextOnlySettled({
            text: cur,
            done,
            assistantActive: inProgress,
            historyActive: historyInProgress,
            turnCompleted,
            quietMs,
          })) {
            return { sessionId, messageId, text: cur, media, events: eventsAfter }
          }
          const mKey = media.map(m => m.path || m.url || m.handle).join(';')
          if (mKey) {
            if (mKey !== mediaSig) {
              mediaSig = mKey
              mediaStableAt = Date.now()
            }
            if (textSettled || Date.now() - mediaStableAt > 25_000) {
              return { sessionId, messageId, text: cur, media, events: eventsAfter }
            }
          }
        }

        const idle = Date.now() - lastActivityAt
        const interval = !streamEnded && streamLastEventAt > 0 && Date.now() - streamLastEventAt >= 1000
          ? 1500
          : idle < 10_000
            ? 300
            : Math.min(2000, 300 + (idle - 10_000) / 10)
        await sleep(interval, signal)
      }

      throw new Error(`Muse 等待${wantKind === 'video' ? '视频' : wantKind === 'image' ? '图片' : '对话'}生成超时（${Math.round(timeoutMs / 1000)}s）`)
    } finally {
      if (signal?.aborted) {
        await cancelMuseSession(conn, sessionId, { timeoutMs: 3_000 }).catch(() => {})
      }
      stream.close()
    }
  }

  async function finalizeEphemeralSession(lease, sessionId, { reusedScratch = false, useEphemeral = ephemeral } = {}) {
    if (!useEphemeral || !sessionId || reusedScratch || !lease?.conn?.alive) return { ok: false, skipped: true }
    const res = await cleanupMuseSession(lease.conn, sessionId, { timeoutMs: 6_000 }).catch(() => ({ ok: false }))
    if (res?.unsupported) {
      // 若当前 VM 版本暂未开放删除/归档接口，退回复用单一隐藏工作槽，避免账号侧边栏被无限对话框刷屏
      const scratch = getScratch(lease.entry.accountId)
      scratch.cleanupUnsupported = true
      if (!scratch.sessionId) scratch.sessionId = sessionId
    }
    return res
  }

  async function runWithAccountFailover(taskFn) {
    if (!store || typeof store.pickAccount !== 'function') {
      throw new Error('Muse 账号池未初始化')
    }
    const tried = new Set()
    let lastErr = null
    while (true) {
      const acc = store.pickAccount({ excludeIds: tried })
      if (!acc) {
        if (tried.size === 0) {
          throw new Error('当前没有可用的 Muse 账号。请在 DSH 设置页 ->「Muse 引擎」一键登录或导入 Cookie。')
        }
        throw lastErr ?? new Error('所有 Muse 账号均暂不可用')
      }
      tried.add(acc.id)
      try {
        return await taskFn(acc)
      } catch (err) {
        lastErr = err
        const msg = String(err?.message ?? err)
        const retryNext = err instanceof MuseSessionAuthError || /额度不足|积分不足|频率限制|未登录|未分配 VM|HTTP 401/i.test(msg)
        if (!retryNext) throw err
      }
    }
  }

  return {
    async generateMedia({ kind = 'image', prompt, referenceImage, referenceImages, outputDir, onProgress, signal, timeoutMs, ephemeral: callEphemeral } = {}) {
      const expect = kind === 'video' ? 'video' : 'image'
      const budget = timeoutMs ?? (expect === 'video' ? videoTimeoutMs : imageTimeoutMs)
      const refs = referenceImages?.length ? referenceImages : (referenceImage ? [referenceImage] : [])
      const useEphemeral = callEphemeral !== undefined ? callEphemeral !== false : ephemeral !== false

      return await runWithAccountFailover(async acc => {
        onProgress?.(10, '正在连接/唤醒 Muse 云端实例')
        const lease = await acquireLease(acc, signal)
        let createdSessionId = ''
        let reusedScratch = false
        try {
          onProgress?.(15, '通道已就绪，提交指令中')
          const turn = await runTurn(lease, {
            prompt,
            attachments: refs,
            wantKind: expect,
            timeoutMs: budget,
            onProgress,
            useEphemeral,
            onSessionCreated: (sid, meta) => {
              createdSessionId = sid
              reusedScratch = Boolean(meta?.reusedScratch)
            },
            signal,
          })

          if (!turn.media.length) {
            const classified = classifyTurnTextError(turn.text)
            if (classified) throw classified
            if (turn.text) {
              throw new Error(`Muse 未生成${expect === 'video' ? '视频' : '图片'}，模型回复: ${turn.text.slice(0, 180)}`)
            }
            throw new Error(`Muse 未产出可下载的${expect === 'video' ? '视频' : '图片'}附件`)
          }

          onProgress?.(85, '正在从云端拉取原文件')
          const selected = turn.media[turn.media.length - 1]
          const downloaded = await downloadMuseMediaAsset({
            conn: lease.conn,
            ref: selected,
            cookies: acc.cookies,
            proxy: acc.proxy || '',
            siteUrl,
            expectKind: selected.kind || expect,
            signal,
          })

          const isVidExt = ['mp4', 'webm', 'mov'].includes(downloaded.ext)
          if (expect === 'video' && !isVidExt) {
            throw new Error(`Muse 期望生成视频，但取回产物为图片 (.${downloaded.ext})，已拦截交付`)
          }
          const actualKind = isVidExt ? 'video' : expect

          const dir = outputDir || mediaOutputDir || defaultMediaDir()
          mkdirSync(dir, { recursive: true })
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const hash = createHash('sha256').update(downloaded.buffer).digest('hex').slice(0, 8)
          const filename = `muse-${actualKind === 'video' ? 'vid' : 'img'}-${stamp}-${hash}.${downloaded.ext}`
          const localPath = join(dir, filename)
          writeFileSync(localPath, downloaded.buffer)

          onProgress?.(100, 'completed')
          const fileUrl = `file://${localPath.replace(/\\/g, '/')}`
          const item = {
            kind: actualKind,
            url: fileUrl,
            localPath,
            bytes: downloaded.buffer.length,
            ext: downloaded.ext,
          }
          return {
            ok: true,
            kind: actualKind,
            via: downloaded.via,
            model: actualKind === 'video' ? 'muse-video' : 'muse-image',
            items: [item],
            localPaths: [localPath],
            urls: [fileUrl],
            localPath,
            url: fileUrl,
            bytes: downloaded.buffer.length,
            ext: downloaded.ext,
            mime: downloaded.mime,
            summary: `${actualKind === 'video' ? 'Muse 视频' : 'Muse 图片'}已保存: "${localPath}"`,
          }
        } finally {
          // 必须等媒体文件落盘后再清理临时会话，确保账号侧边栏不残留对话框
          await finalizeEphemeralSession(lease, createdSessionId, { reusedScratch, useEphemeral }).catch(() => {})
          lease.release()
        }
      })
    },

    async *streamChat({ prompt, attachments = [], signal, timeoutMs, ephemeral: callEphemeral } = {}) {
      const useEphemeral = callEphemeral !== undefined ? callEphemeral !== false : ephemeral !== false
      const queue = []
      let finished = false
      let turnErr = null
      let wake = null
      const push = ev => {
        queue.push(ev)
        if (wake) {
          const w = wake
          wake = null
          w()
        }
      }

      const task = runWithAccountFailover(async acc => {
        const lease = await acquireLease(acc, signal)
        let createdSessionId = ''
        let reusedScratch = false
        try {
          const turn = await runTurn(lease, {
            prompt,
            attachments,
            wantKind: '',
            timeoutMs: timeoutMs ?? chatTimeoutMs,
            onDelta: delta => push({ type: 'text', text: delta }),
            useEphemeral,
            onSessionCreated: (sid, meta) => {
              createdSessionId = sid
              reusedScratch = Boolean(meta?.reusedScratch)
            },
            signal,
          })
          const textErr = classifyTurnTextError(turn.text)
          if (textErr) throw textErr

          if (turn.media?.length) {
            const dir = mediaOutputDir || defaultMediaDir()
            for (const ref of turn.media) {
              try {
                const downloaded = await downloadMuseMediaAsset({
                  conn: lease.conn,
                  ref,
                  cookies: acc.cookies,
                  proxy: acc.proxy || '',
                  siteUrl,
                  expectKind: ref.kind,
                  signal,
                })
                mkdirSync(dir, { recursive: true })
                const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
                const hash = createHash('sha256').update(downloaded.buffer).digest('hex').slice(0, 8)
                const filename = `muse-${ref.kind === 'video' ? 'vid' : 'img'}-${stamp}-${hash}.${downloaded.ext}`
                const localPath = join(dir, filename)
                writeFileSync(localPath, downloaded.buffer)
                const fileUrl = `file://${localPath.replace(/\\/g, '/')}`
                push({
                  type: 'media',
                  media: { kind: ref.kind, url: fileUrl, localPath, bytes: downloaded.buffer.length, ext: downloaded.ext },
                })
              } catch {
                // 单张对话插图下载失败不阻断文本返回
              }
            }
          }
          push({ type: 'finish', reason: 'stop', text: turn.text || '' })
        } finally {
          await finalizeEphemeralSession(lease, createdSessionId, { reusedScratch, useEphemeral }).catch(() => {})
          lease.release()
        }
      }).catch(err => {
        turnErr = err
      }).finally(() => {
        finished = true
        if (wake) {
          const w = wake
          wake = null
          w()
        }
      })

      while (!finished || queue.length > 0) {
        if (queue.length > 0) {
          yield queue.shift()
          continue
        }
        await new Promise(resolve => { wake = resolve })
      }
      await task
      if (turnErr) throw turnErr
    },

    /**
     * 一键清理指定 Muse 账号残留的副对话线程（严格跳过 `is_primary === true` 主对话）。
     * @param {string} accountId - Muse 账号 ID（不传则使用当前选中账号）。
     * @param {object} [opts] - `{ signal }`。
     * @returns {Promise<{ ok: boolean, total: number, cleaned: number, failed: number, via?: string, message: string }>} 清理汇总。
     */
    async cleanupAccountThreads(accountId, opts = {}) {
      const acc = accountId
        ? store?.getAccount?.(accountId)
        : store?.pickAccount?.()
      if (!acc) {
        return { ok: false, total: 0, cleaned: 0, failed: 0, message: '未找到可用的 Muse 账号' }
      }
      const lease = await acquireLease(acc, opts.signal)
      try {
        const listed = await listMuseSessions(lease.conn, { signal: opts.signal })
        if (!listed.ok) {
          return { ok: false, total: 0, cleaned: 0, failed: 0, message: `无法读取 Muse 会话列表（HTTP ${listed.status ?? 'unknown'}）` }
        }
        const sideThreads = listed.sessions.filter(s => s.is_primary !== true && s.session_id)
        if (!sideThreads.length) {
          return { ok: true, total: 0, cleaned: 0, failed: 0, message: '账号当前没有残留的副对话线程。' }
        }
        let cleaned = 0
        let failed = 0
        let via = ''
        for (const row of sideThreads) {
          const r = await cleanupMuseSession(lease.conn, row.session_id, { signal: opts.signal })
          if (r.ok) {
            cleaned += 1
            if (r.via) via = r.via
          } else {
            failed += 1
            if (r.unsupported) break
          }
        }
        if (cleaned === 0 && failed > 0) {
          const scratch = getScratch(lease.entry.accountId)
          scratch.cleanupUnsupported = true
          if (!scratch.sessionId && sideThreads[0]?.session_id) {
            scratch.sessionId = sideThreads[0].session_id
          }
          return {
            ok: false,
            total: sideThreads.length,
            cleaned: 0,
            failed: sideThreads.length,
            message: `当前 Muse VM 未开放删除/归档接口，后续反代将自动复用单个隐藏槽位，不再新增对话框。`,
          }
        }
        return {
          ok: failed === 0,
          total: sideThreads.length,
          cleaned,
          failed,
          ...(via ? { via } : {}),
          message: `已清理 ${cleaned} / ${sideThreads.length} 条副对话线程（已保护主对话${via ? ` · ${via}` : ''}）。`,
        }
      } finally {
        lease.release()
      }
    },

    /**
     * 清理指定账号的单个临时会话（供 CDP 降级通道或外部工具在落盘后按需调用）。
     * @param {string} accountId - Muse 账号 ID。
     * @param {string} sessionId - 目标 session_id。
     * @param {object} [opts] - `{ signal }`。
     */
    async cleanupAccountSession(accountId, sessionId, opts = {}) {
      const sid = String(sessionId ?? '').trim()
      if (!sid) return { ok: false, skipped: true }
      const acc = accountId ? store?.getAccount?.(accountId) : store?.pickAccount?.()
      if (!acc) return { ok: false, skipped: true }
      const lease = await acquireLease(acc, opts.signal)
      try {
        return await finalizeEphemeralSession(lease, sid, { reusedScratch: false, useEphemeral: true })
      } finally {
        lease.release()
      }
    },

    async close() {
      closed = true
      clearInterval(janitor)
      for (const entry of pool.values()) {
        entry.conn?.close()
      }
      pool.clear()
    },
  }
}

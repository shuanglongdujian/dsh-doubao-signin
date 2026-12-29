/**
 * 豆包图片与视频响应解析、异步任务/消息列表提取、魔数校验落盘与通用客户端格式渲染。
 *
 * 统一覆盖两类上游形态：
 * 1. 流内直接返回的 `creation_block` / `creations[]` / `image_block` / `video_block` / `content_type=2074|2021`；
 * 2. 异步视频/图像生成：`fin_reason.async_task.id`（`/samantha/chat/async/stream`）与
 *    `/alice/conversation/latest_messagelist`（`video_model.video_list.*.main_url` 等）。
 *
 * @module src/media.js
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { isIP } from 'node:net'
import { assertSafeRemoteUrl } from './upload.js'

/** 豆包/字节跳动官方媒体与 CDN 可信根域（仅这些 HTTPS 域才允许携带会话 Cookie 与 Referer）。 */
export const TRUSTED_MEDIA_COOKIE_DOMAINS = Object.freeze([
  'doubao.com',
  'bytecdn.cn',
  'bytedance.net',
  'douyinpic.com',
  'douyinvod.com',
  'byteimg.com',
  'imagex.livedcdn.com',
  'bytefcdn.com',
  'bdurl.net',
  'snssdk.com',
  'pstatp.com',
  'toutiaoimg.com',
  'toutiaoimg.cn',
  'ixigua.com',
  'douyinstatic.com',
  'zijieapi.com',
  'volces.com',
  'volcimagex.com',
  'vodupload.com',
  'bytedtos.com',
])

/**
 * 判断 URL 是否属于可携带豆包 Cookie/Referer 的官方 HTTPS 域。
 * @param {string|URL} url - 目标 URL。
 * @returns {boolean} 是否可信。
 */
export function isTrustedMediaCookieUrl(url) {
  try {
    const u = url instanceof URL ? url : new URL(String(url))
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase().replace(/\.$/, '')
    return TRUSTED_MEDIA_COOKIE_DOMAINS.some(d => host === d || host.endsWith(`.${d}`))
  } catch {
    return false
  }
}

function parseContentLength(headers) {
  const raw = headers?.get ? headers.get('content-length') : headers?.['content-length']
  const n = Number(raw || 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

async function readStreamWithCap(res, maxBytes, signal) {
  const len = parseContentLength(res.headers)
  if (len > maxBytes) {
    try { await res.body?.cancel?.() } catch { /* ignore */ }
    throw new Error(`媒体下载体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MiB）`)
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const ab = await res.arrayBuffer()
    const buf = Buffer.from(ab)
    if (buf.length > maxBytes) throw new Error(`媒体下载体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MiB）`)
    return buf
  }
  const reader = res.body.getReader()
  const chunks = []
  let total = 0
  try {
    for (;;) {
      if (signal?.aborted) {
        try { await reader.cancel('aborted') } catch { /* ignore */ }
        throw new Error('媒体下载已取消')
      }
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      total += value.byteLength
      if (total > maxBytes) {
        try { await reader.cancel('size-limit') } catch { /* ignore */ }
        throw new Error(`媒体下载体积超过上限（${Math.round(maxBytes / 1024 / 1024)} MiB）`)
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    try { reader.releaseLock?.() } catch { /* ignore */ }
  }
  return Buffer.concat(chunks, total)
}

/** 异步生成流式等待端点（接收 `{ task_id, event_id }`）。 */
export const ASYNC_STREAM_PATH = '/samantha/chat/async/stream'

/** 会话最新消息列表拉取端点（接收 `{ request_list: [{ conversation_id, message_index, count }] }`）。 */
export const LATEST_MESSAGELIST_PATH = '/alice/conversation/latest_messagelist'

const IMAGE_KEY_ORDER = [
  'image_ori_raw',
  'image_raw',
  'ori_raw',
  'image_ori',
  'ori',
  'original',
  'raw',
  'full_size_url',
  'url',
  'src',
  'uri',
  'image_preview',
  'preview',
  'image_thumb',
  'thumb_url',
  'thumb',
]

const VIDEO_KEY_ORDER = [
  'video_ori_raw',
  'video_raw',
  'video_url',
  'main_url',
  'play_url',
  'mp4_url',
  'download_url',
  'backup_url',
  'url',
  'src',
]

const POSTER_KEY_ORDER = [
  'poster_url',
  'cover_url',
  'cover',
  'thumb_url',
  'first_frame_url',
  'poster',
  'image_ori_raw',
  'image_raw',
  'image_ori',
  'image_preview',
]

const FILE_KEY_ORDER = [
  'url',
  'download_url',
  'file_url',
  'doc_url',
  'ppt_url',
  'audio_url',
  'main_url',
  'src',
]

/**
 * 尝试把原始 URL 字符串（或 Base64 编码 URL）解码为可访问的 `http(s)://` 地址。
 * @param {unknown} value - 原始字段值或包含 url/main_url 的对象。
 * @returns {string} 规范化 URL；无效返回空串。
 */
export function decodeMediaUrl(value) {
  if (!value) return ''
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = decodeMediaUrl(item)
      if (url) return url
    }
    return ''
  }
  if (typeof value === 'object') {
    return decodeMediaUrl(
      value.main_url ?? value.url ?? value.backup_url ?? value.play_url ?? value.download_url ?? value.src,
    )
  }
  const s = String(value).trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('//') && s.length > 4) return `https:${s}`

  if (/^[A-Za-z0-9+/=_-]{16,}$/.test(s)) {
    try {
      const normalized = s.replace(/-/g, '+').replace(/_/g, '/')
      const decoded = Buffer.from(normalized, 'base64').toString('utf8').trim()
      if (/^https?:\/\//i.test(decoded) && !/[\x00-\x1f\s]/.test(decoded)) {
        return decoded
      }
    } catch {
      // 非合法 Base64 URL 忽略
    }
  }
  return ''
}

function pickFromKeys(obj, keys) {
  if (!obj || typeof obj !== 'object') return ''
  for (const key of keys) {
    if (obj[key] == null) continue
    const url = decodeMediaUrl(obj[key])
    if (url) return url
  }
  return ''
}

function maybeParseJson(val) {
  if (typeof val !== 'string') return val
  const trimmed = val.trim()
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return val
  try {
    return JSON.parse(trimmed)
  } catch {
    return val
  }
}

/**
 * 提取豆包生成图 URL 的内容去重键（例如 `/rc_gen_image/<hash>`），
 * 用于把同一张图的带水印版（`cgen_lwm3`）与无水印原图版（`cgen_wm0`）归并去重。
 * @param {string} src - 图片 URL。
 * @returns {string} 去重键。
 */
export function extractImageContentKey(src) {
  if (typeof src !== 'string') return ''
  const m = /\/rc_gen_image\/([^.~/?#]+)/i.exec(src)
  if (m && m[1]) return `rc_gen_image:${m[1]}`
  return src.split('?')[0]
}

/**
 * 过滤豆包页面缩略图与 UI 杂图（渐进模糊 `-cthumb`、技能图标、头像、二维码、favicon、SVG）。
 * @param {string} url - 候选图片 URL。
 * @returns {boolean} 是否应排除。
 */
export function isIgnoredUiImageUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return true
  const lower = url.trim().toLowerCase()
  return (
    lower.includes('-cthumb')
    || lower.includes('/rc/icon/')
    || lower.includes('/static/image/')
    || lower.includes('avatar')
    || lower.includes('qrcode')
    || lower.includes('favicon')
    || /\.svg(?:$|[?#])/.test(lower)
  )
}

/**
 * 评估豆包图片 URL 的画质与去水印优先级分数（越高越优先）。
 * `cgen_wm0.png` > `wm0` 无水印版 > 普通原图 > 带水印 `lwm`。
 * @param {string} url - 图片 URL。
 * @returns {number} 评分。
 */
export function imageUrlQualityScore(url) {
  const lower = String(url ?? '').toLowerCase()
  if (!lower) return 0
  if (lower.includes('wm0.png')) return 4
  if (lower.includes('wm0')) return 3
  if (lower.includes('lwm') || lower.includes('watermark') || lower.includes('downsize')) return 1
  return 2
}

/**
 * 从图片对象里按「无水印原图优先」提取图片信息（自动排除 `-cthumb` 与图标杂图，并优先 `cgen_wm0`）。
 * @param {unknown} raw - 图片对象或 URL。
 * @returns {{kind: 'image', url: string, watermarkFree?: boolean, width?: number, height?: number}|null} 图片条目。
 */
export function pickImageUrl(raw) {
  if (!raw) return null
  if (typeof raw === 'string') {
    const url = decodeMediaUrl(raw)
    if (!url || isIgnoredUiImageUrl(url)) return null
    const watermarkFree = url.toLowerCase().includes('wm0')
    return { kind: 'image', url, ...(watermarkFree ? { watermarkFree: true } : {}) }
  }
  if (typeof raw !== 'object') return null

  const candidates = []
  for (const key of IMAGE_KEY_ORDER) {
    if (raw[key] == null) continue
    const candidate = decodeMediaUrl(raw[key])
    if (!candidate || isIgnoredUiImageUrl(candidate)) continue
    candidates.push({ url: candidate, key, score: imageUrlQualityScore(candidate) })
  }
  if (!candidates.length) return null
  // 同位置优先无水印高分 `wm0`，分数相同时保持 IMAGE_KEY_ORDER 顺序（image_ori_raw 优先）
  candidates.sort((a, b) => b.score - a.score)
  const url = candidates[0].url

  const meta = raw.image_ori_raw ?? raw.image_raw ?? raw.image_ori ?? raw.image_preview ?? raw
  const width = Number(meta?.width ?? raw.width) || undefined
  const height = Number(meta?.height ?? raw.height) || undefined
  const watermarkFree = url.toLowerCase().includes('wm0') || Boolean(raw.image_ori_raw)
  return {
    kind: 'image',
    url,
    ...(watermarkFree ? { watermarkFree: true } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
  }
}

/**
 * 从视频对象或 `video_model.video_list` 里按清晰度优先提取视频链接。
 * @param {unknown} raw - 视频结构。
 * @returns {{kind: 'video', url: string, posterUrl?: string, width?: number, height?: number, durationMs?: number}|null} 视频条目。
 */
export function pickVideoInfo(raw) {
  if (!raw) return null
  if (typeof raw === 'string') {
    const url = decodeMediaUrl(raw)
    return url ? { kind: 'video', url } : null
  }
  if (typeof raw !== 'object') return null

  let url = ''
  let chosen = raw

  const parsedModel = maybeParseJson(raw.video_model ?? raw.videoModel)
  const videoList = maybeParseJson(parsedModel?.video_list ?? parsedModel?.videoList ?? raw.video_list ?? raw.videoList)
  if (videoList && typeof videoList === 'object') {
    const entries = Array.isArray(videoList)
      ? videoList
      : Object.entries(videoList)
        .sort(([ak, av], [bk, bv]) => {
          const prio = k => (k === 'video_2' ? 2 : (k === 'video_1' || k === 'main' ? 1 : 0))
          if (prio(bk) !== prio(ak)) return prio(bk) - prio(ak)
          const ba = Number(av?.bitrate ?? av?.vwidth ?? 0)
          const bb = Number(bv?.bitrate ?? bv?.vwidth ?? 0)
          return bb - ba
        })
        .map(([, v]) => v)

    for (const v of entries) {
      const candidate = pickFromKeys(v, VIDEO_KEY_ORDER)
      if (candidate) {
        url = candidate
        chosen = v
        break
      }
    }
  }

  const playInfo = maybeParseJson(raw.play_info)
  if (!url && playInfo && typeof playInfo === 'object') {
    url = pickFromKeys(playInfo, VIDEO_KEY_ORDER)
  }
  if (!url) {
    url = pickFromKeys(raw, VIDEO_KEY_ORDER)
  }
  if (!url) return null

  const posterUrl = pickFromKeys(raw, POSTER_KEY_ORDER)
    || pickFromKeys(chosen, POSTER_KEY_ORDER)
    || pickImageUrl(raw.cover)?.url
    || undefined
  const width = Number(chosen?.vwidth ?? chosen?.width ?? raw.width) || undefined
  const height = Number(chosen?.vheight ?? chosen?.height ?? raw.height) || undefined
  const durationSec = Number(chosen?.duration ?? raw.duration)
  const durationMs = Number(chosen?.duration_ms ?? raw.duration_ms)
    || (Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : undefined)

  const vid = String(raw.vid ?? raw.video_id ?? parsedModel?.vid ?? parsedModel?.video_id ?? '').trim() || undefined
  return {
    kind: 'video',
    url,
    ...(vid ? { vid } : {}),
    ...(posterUrl ? { posterUrl } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(durationMs ? { durationMs } : {}),
  }
}

/** 豆包视频/图片去水印官方接口路径（视频必须传 `{ vid: [vid] }`）。 */
export const NOWM_RESOURCE_PATH = '/creativity/resource/get_without_watermark'

/**
 * 调用豆包 `/creativity/resource/get_without_watermark`（`{ vid: [vid] }`）换取真正无水印 MP4 下载直链。
 * 失败或不可用时静默返回 `null`，由调用方回落原流，绝不中断已出片视频的交付。
 * @param {string} vid - 豆包视频 ID。
 * @param {object} [opts] - `{ cookieHeader, fetchImpl, signal, timeoutMs, origin }`。
 * @returns {Promise<{url: string, duration?: number, videoModel?: object}|null>} 无水印直链信息或 null。
 */
export async function fetchVideoNoWatermarkUrl(vid, opts = {}) {
  const cleanVid = String(vid ?? '').trim()
  if (!cleanVid) return null
  const {
    cookieHeader = '',
    fetchImpl = fetch,
    signal,
    timeoutMs = 20_000,
    origin = 'https://www.doubao.com',
  } = opts
  if (!cookieHeader) return null
  try {
    const res = await fetchImpl(`${origin.replace(/\/+$/, '')}${NOWM_RESOURCE_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/plain, */*',
        origin,
        referer: `${origin}/chat`,
        cookie: cookieHeader,
        'agw-js-conv': 'str',
      },
      body: JSON.stringify({ vid: [cleanVid] }),
      signal: signal ?? AbortSignal.timeout(timeoutMs),
    })
    if (!res?.ok) return null
    const json = await res.json().catch(() => null)
    const entry = json?.data?.download_video?.[cleanVid]
    const url = typeof entry?.download_url === 'string' ? entry.download_url.trim() : ''
    if (!url) return null
    let videoModel
    try { videoModel = entry.video_model ? JSON.parse(entry.video_model) : undefined } catch { /* ignore */ }
    return {
      url,
      ...(typeof entry.duration === 'number' ? { duration: entry.duration } : {}),
      ...(videoModel ? { videoModel } : {}),
    }
  } catch {
    return null
  }
}

function isCreationPendingStatus(status, entry) {
  if (status === 0 || status === 1 || status === '0' || status === '1') return true
  const s = String(status ?? '').toLowerCase()
  if (s === 'pending' || s === 'generating' || s === 'running' || s === 'processing' || s === 'queued') return true
  if (entry?.is_generating === true || entry?.generating === true) return true
  return false
}

/**
 * 从文件 / 文档 / PPT / 音频块中提取下载链接与文件名等元信息。
 * @param {unknown} raw - `file_block` / `attachment` 等对象。
 * @param {'file'|'audio'} [defaultKind] - 默认媒体类型。
 * @returns {{kind: 'file'|'audio', url: string, name?: string, fileType?: string, size?: number}|null} 文件条目。
 */
export function pickFileInfo(raw, defaultKind = 'file') {
  if (!raw || typeof raw !== 'object') return null
  const nested = raw.file && typeof raw.file === 'object' ? raw.file : null
  const url = pickFromKeys(raw, FILE_KEY_ORDER) || (nested ? pickFromKeys(nested, FILE_KEY_ORDER) : '')
  if (!url) return null

  const nameRaw = raw.name ?? raw.file_name ?? raw.filename ?? raw.title ?? nested?.name ?? nested?.file_name
  const name = typeof nameRaw === 'string' && nameRaw.trim() ? nameRaw.trim() : undefined
  const typeRaw = raw.type ?? raw.file_type ?? raw.ext ?? raw.mime_type ?? nested?.type ?? nested?.file_type
  const fileType = typeof typeRaw === 'string' && typeRaw.trim() ? typeRaw.trim().toLowerCase() : undefined
  const rawSize = Number(raw.size ?? raw.file_size ?? nested?.size)
  const size = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : undefined
  const isAudio = defaultKind === 'audio'
    || /^(mp3|wav|ogg|m4a|aac|flac|opus)$/i.test(fileType ?? '')
    || /^audio\//i.test(fileType ?? '')

  return {
    kind: isAudio ? 'audio' : 'file',
    url,
    ...(name ? { name } : {}),
    ...(fileType ? { fileType } : {}),
    ...(size ? { size } : {}),
  }
}

function extractFromCreationEntry(entry) {
  if (!entry || typeof entry !== 'object') return { items: [], pending: false }
  const items = []
  let pending = false

  const rawVideo = entry.video && typeof entry.video === 'object' ? entry.video : null
  const videoCandidate = rawVideo
    ?? (entry.video_model || entry.video_list || entry.video_url || entry.mp4_url || entry.play_info || entry.play_url ? entry : null)
  const video = videoCandidate ? pickVideoInfo(videoCandidate) : null
  const image = entry.image ? pickImageUrl(entry.image) : (!video ? pickImageUrl(entry) : null)

  if (video) {
    if (!video.posterUrl && image?.url) video.posterUrl = image.url
    items.push(video)
  } else if (image) {
    const isVideoCreation = String(entry.type ?? entry.media_type ?? entry.creation_type ?? '').toLowerCase().includes('video')
      || rawVideo !== null
    if (isVideoCreation) pending = true
    else items.push(image)
  }

  const status = entry.status ?? rawVideo?.status ?? entry.image?.status
  if (isCreationPendingStatus(status, entry) && !video) {
    if (!items.length || String(entry.type ?? entry.media_type ?? '').toLowerCase().includes('video')) {
      pending = true
    }
  }
  if (!items.length && status !== 3 && status !== 4 && status !== 'failed' && status !== 'error') {
    if (rawVideo !== null || entry.image !== undefined || isCreationPendingStatus(status, entry)) {
      pending = true
    }
  }

  return { items, pending }
}

function pushDeduped(out, item, seenSet, imageScoreByKey) {
  if (!item?.url) return
  if (item.kind === 'image') {
    if (isIgnoredUiImageUrl(item.url)) return
    const contentKey = extractImageContentKey(item.url)
    const key = `image:${contentKey}`
    const score = imageUrlQualityScore(item.url)
    const prevScore = imageScoreByKey?.get(key)
    if (prevScore !== undefined) {
      if (score <= prevScore) return
      imageScoreByKey.set(key, score)
      const idx = out.findIndex(x => x.kind === 'image' && extractImageContentKey(x.url) === contentKey)
      if (idx >= 0) {
        out[idx] = item
        return
      }
    } else if (seenSet?.has(key)) {
      return
    }
    seenSet?.add(key)
    imageScoreByKey?.set(key, score)
    out.push(item)
    return
  }
  const key = `${item.kind}:${item.url}`
  if (seenSet) {
    if (seenSet.has(key)) return
    seenSet.add(key)
  }
  out.push(item)
}

/**
 * 从任意响应对象或内容载荷中递归提取图片、视频与未完成生成标记。
 * @param {unknown} root - 待扫描对象（允许 JSON 字符串嵌套）。
 * @param {{seenMedia?: Set<string>, seenImageScores?: Map<string, number>}} [state] - 流级去重状态。
 * @returns {{media: Array<object>, pending: boolean}} 提取结果。
 */
export function extractMediaFromObject(root, state) {
  const media = []
  let pending = false
  let matchedAnyCount = 0
  const localSeen = state?.seenMedia instanceof Set ? state.seenMedia : new Set()
  const localImageScores = state?.seenImageScores instanceof Map
    ? state.seenImageScores
    : (state && typeof state === 'object' ? (state.seenImageScores = new Map()) : new Map())
  const visited = new WeakSet()

  const recordItem = item => {
    if (!item?.url) return
    matchedAnyCount += 1
    pushDeduped(media, item, localSeen, localImageScores)
  }

  function walk(node, depth) {
    const parsed = maybeParseJson(node)
    if (!parsed || typeof parsed !== 'object' || depth > 6) return
    if (visited.has(parsed)) return
    visited.add(parsed)

    if (Array.isArray(parsed)) {
      for (const el of parsed) walk(el, depth + 1)
      return
    }

    const beforeMatched = matchedAnyCount
    const blockType = Number(parsed.block_type ?? parsed.blockType ?? parsed.content_type ?? 0)
    // 10019 (file_operation_block) 是云端沙箱内部操作日志，不是交付给用户的产出文件
    if (blockType === 10019 || parsed.file_operation_block || parsed.fileOperationBlock) return

    const cb = maybeParseJson(parsed.creation_block ?? parsed.creationBlock)
    if (cb && typeof cb === 'object') {
      if (isCreationPendingStatus(cb.status, cb)) pending = true
      const creations = Array.isArray(cb.creations) ? cb.creations : []
      if (creations.length === 0 && cb.status !== 2 && cb.status !== 3 && cb.status !== 4) {
        pending = true
      }
      for (const c of creations) {
        const res = extractFromCreationEntry(c)
        if (res.pending) pending = true
        for (const item of res.items) recordItem(item)
      }
    }

    if (Array.isArray(parsed.creations)) {
      for (const c of parsed.creations) {
        const res = extractFromCreationEntry(c)
        if (res.pending) pending = true
        for (const item of res.items) recordItem(item)
      }
    }

    // 新版（2026-12）结构：content_block 10084 的 content JSON 里是
    // {"media":[{"creation":{"id":"...","image":{...}}}]}；图片字段同样可能出现在单数 creation 对象里。
    const singleCreation = maybeParseJson(parsed.creation ?? parsed.creationInfo)
    if (singleCreation && typeof singleCreation === 'object') {
      const res = extractFromCreationEntry(singleCreation)
      if (res.pending) pending = true
      for (const item of res.items) recordItem(item)
    }

    for (const key of ['video_block', 'videoBlock', 'video', 'video_model', 'play_info']) {
      if (parsed[key] != null) {
        const sub = maybeParseJson(parsed[key])
        if (sub && typeof sub === 'object') {
          const v = pickVideoInfo(sub)
          if (v) recordItem(v)
          else if (isCreationPendingStatus(sub.status, sub)) pending = true
        }
      }
    }

    if (parsed.video_url || parsed.main_url || parsed.mp4_url || parsed.video_list) {
      const v = pickVideoInfo(parsed)
      if (v) recordItem(v)
    }

    for (const key of ['image_block', 'imageBlock', 'image']) {
      if (parsed[key] != null) {
        const sub = maybeParseJson(parsed[key])
        if (sub && typeof sub === 'object') {
          const img = pickImageUrl(sub)
          if (img) recordItem(img)
          else if (isCreationPendingStatus(sub.status, sub)) pending = true
        }
      }
    }

    for (const key of ['file_block', 'fileBlock', 'doc_block', 'docBlock', 'ppt_block', 'pptBlock', 'audio_block', 'audioBlock', 'file', 'audio']) {
      if (parsed[key] != null) {
        const sub = maybeParseJson(parsed[key])
        if (sub && typeof sub === 'object') {
          const f = pickFileInfo(sub, key.startsWith('audio') ? 'audio' : 'file')
          if (f) recordItem(f)
          else if (isCreationPendingStatus(sub.status, sub)) pending = true
        }
      }
    }

    const attBlock = maybeParseJson(parsed.attachment_block ?? parsed.attachmentBlock)
    if (attBlock && typeof attBlock === 'object' && Array.isArray(attBlock.attachments)) {
      for (const att of attBlock.attachments) {
        const f = pickFileInfo(att)
        if (f) recordItem(f)
      }
    }
    for (const arrKey of ['attachments', 'files', 'docs']) {
      if (Array.isArray(parsed[arrKey])) {
        for (const el of parsed[arrKey]) {
          const f = pickFileInfo(el)
          if (f) recordItem(f)
        }
      }
    }

    if (blockType === 10020 || blockType === 10052) {
      const inner = maybeParseJson(parsed.content)
      if (inner && typeof inner === 'object') {
        const f = pickFileInfo(inner)
        if (f) recordItem(f)
      }
      const directF = pickFileInfo(parsed)
      if (directF) recordItem(directF)
    }

    if (Array.isArray(parsed.images)) {
      for (const el of parsed.images) {
        const img = pickImageUrl(el)
        if (img) recordItem(img)
      }
    }
    if (Array.isArray(parsed.videos)) {
      for (const el of parsed.videos) {
        const v = pickVideoInfo(el)
        if (v) recordItem(v)
      }
    }

    if (parsed.image_ori_raw || parsed.image_raw || parsed.image_ori || parsed.image_url) {
      const img = pickImageUrl(parsed)
      if (img) recordItem(img)
    }

    for (const childKey of [
      'content', 'patch_value', 'patchValue', 'media_block', 'mediaBlock', 'media',
      // rich_media_layout_block 是新版最终交付块（10084，含 image_ori_raw 无水印原图）；
      // gen_image_block 只是 10010 的带水印预览，不单独提取，避免先输出一张带水印图再输出原图。
      'rich_media_layout_block', 'richMediaLayoutBlock', 'output', 'result', 'data',
    ]) {
      if (parsed[childKey] != null) walk(parsed[childKey], depth + 1)
    }
    if (Array.isArray(parsed.content_block)) walk(parsed.content_block, depth + 1)
    if (Array.isArray(parsed.contentBlock)) walk(parsed.contentBlock, depth + 1)

    if ((blockType === 2074 || blockType === 2020 || blockType === 2021) && matchedAnyCount === beforeMatched) {
      const bStatus = parsed.status
      if (parsed.is_finish !== true && bStatus !== 2 && bStatus !== 3 && bStatus !== 4) {
        pending = true
      }
    }
    if (parsed.finish_title === '视频生成已提交' || parsed.streaming_title === '视频生成中') {
      pending = true
    }
  }

  walk(root, 0)
  return { media, pending }
}

/**
 * 从 `content_block` 数组中提取媒体条目。
 * @param {Array<object>} blocks - content_block 数组。
 * @param {{seenMedia?: Set<string>}} [state] - 流级去重状态。
 * @returns {{media: Array<object>, pending: boolean}} 提取结果。
 */
export function extractMediaFromBlocks(blocks, state) {
  const list = Array.isArray(blocks) ? blocks : (blocks ? [blocks] : [])
  return extractMediaFromObject(list, state)
}

/**
 * 从结构化帧里提取异步任务 ID（如 `fin_reason.async_task.id`）。
 * @param {unknown} obj - 帧对象或 JSON 字符串。
 * @returns {string} taskId（无则返回空串）。
 */
export function extractAsyncTaskId(obj) {
  const visited = new WeakSet()

  function walk(node, depth) {
    const parsed = maybeParseJson(node)
    if (!parsed || typeof parsed !== 'object' || depth > 5) return ''
    if (visited.has(parsed)) return ''
    visited.add(parsed)

    if (Array.isArray(parsed)) {
      for (const el of parsed) {
        const hit = walk(el, depth + 1)
        if (hit) return hit
      }
      return ''
    }

    const direct =
      parsed.fin_reason?.async_task?.id
      ?? parsed.fin_reason?.async_task?.task_id
      ?? parsed.async_task?.id
      ?? parsed.async_task?.task_id
      ?? parsed.async_task_id
      ?? parsed.ext?.async_task_id
      ?? parsed.task_id
    if (direct !== undefined && direct !== null) {
      const s = String(direct).trim()
      if (s && s !== '0') return s
    }

    for (const key of ['event_data', 'eventData', 'data', 'message', 'content', 'fin_reason', 'async_task']) {
      if (parsed[key] != null) {
        const hit = walk(parsed[key], depth + 1)
        if (hit) return hit
      }
    }
    return ''
  }

  return walk(obj, 0)
}

/**
 * 从 `/alice/conversation/latest_messagelist` 返回结构中提取助手回复的媒体条目。
 * @param {object} payload - latest_messagelist JSON 响应。
 * @param {string} [cid] - 目标会话 ID。
 * @param {{seenMedia?: Set<string>}} [state] - 流级去重状态。
 * @returns {{media: Array<object>, pending: boolean}} 提取结果。
 */
export function extractMediaFromMessageList(payload, cid, state) {
  const map = payload?.data?.message_map ?? payload?.message_map
  let messages = []
  if (map && typeof map === 'object') {
    if (cid && Array.isArray(map[cid])) {
      messages = map[cid]
    } else {
      messages = Object.values(map).flatMap(v => (Array.isArray(v) ? v : []))
    }
  } else if (Array.isArray(payload?.data?.message_list)) {
    messages = payload.data.message_list
  } else if (Array.isArray(payload?.message_list)) {
    messages = payload.message_list
  } else if (Array.isArray(payload?.messages)) {
    messages = payload.messages
  }

  const assistantMsgs = messages.filter(m => {
    if (!m || typeof m !== 'object') return false
    const role = String(m.role ?? m.sender_type ?? '').toLowerCase()
    if (role === 'user' || role === '1') return false
    if (m.user_type === 1 || m.user_type === '1') return false
    return true
  })

  const media = []
  let pending = false
  for (const m of assistantMsgs) {
    const res = extractMediaFromObject(m, state)
    if (res.pending) pending = true
    media.push(...res.media)
  }
  return { media, pending }
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return ` (${(bytes / (1024 * 1024)).toFixed(1)} MB)`
  if (bytes >= 1024) return ` (${(bytes / 1024).toFixed(1)} KB)`
  return ` (${bytes} B)`
}

/**
 * 把提取到的图片、视频与云端生成文件渲染成所有 Markdown / OpenAI / Anthropic 客户端通用的输出文案。
 * @param {Array<object>} items - 媒体与文件条目列表。
 * @param {object} [opts] - { hasLeadingText?: boolean }。
 * @returns {string} Markdown 片段；空数组返回空串。
 */
export function formatMediaMarkdown(items, { hasLeadingText = false } = {}) {
  const list = Array.isArray(items) ? items.filter(m => m?.url) : []
  if (list.length === 0) return ''

  const blocks = []
  for (const item of list) {
    const savedLine = item.localPath ? `\n本机保存："${item.localPath}"` : ''
    const isLocalOnly = Boolean(item.localPath && !/^https?:\/\//i.test(String(item.url ?? '')))
    const displayUrl = isLocalOnly
      ? `/plugins/dsh-doubao-signin/media?path=${encodeURIComponent(item.localPath)}`
      : item.url
    if (item.kind === 'video') {
      blocks.push(`🎬 **生成视频**：[点击观看 / 下载视频](${displayUrl})${isLocalOnly ? '' : `\n视频直链：${displayUrl}`}${savedLine}`)
    } else if (item.kind === 'audio') {
      blocks.push(`🎵 **生成音频**：[${item.name || '点击播放 / 下载音频'}](${displayUrl})${formatFileSize(item.size)}${isLocalOnly ? '' : `\n音频直链：${displayUrl}`}${savedLine}`)
    } else if (item.kind === 'file') {
      const label = item.name || (item.fileType ? `生成文件.${item.fileType}` : '点击下载文件')
      blocks.push(`📎 **生成文件**：[${label}](${displayUrl})${formatFileSize(item.size)}${isLocalOnly ? '' : `\n下载直链：${displayUrl}`}${savedLine}`)
    } else if (isLocalOnly) {
      blocks.push(`🖼️ **生成图片**：[点击查看原图](${displayUrl})${savedLine}`)
    } else {
      blocks.push(`![生成图片](${displayUrl})${savedLine}`)
    }
  }
  const joined = blocks.join('\n\n')
  return hasLeadingText ? `\n\n${joined}` : joined
}

function extractLastUserText(messagesOrPrompt) {
  if (typeof messagesOrPrompt === 'string') return messagesOrPrompt
  if (!Array.isArray(messagesOrPrompt)) return ''
  const lastUser = [...messagesOrPrompt].reverse().find(m => m?.role === 'user')
  if (!lastUser) return ''
  if (typeof lastUser.content === 'string') return lastUser.content
  if (Array.isArray(lastUser.content)) {
    return lastUser.content
      .filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text'))
      .map(p => p.text ?? '')
      .join('')
  }
  return ''
}

/**
 * 判断用户最后一条指令是否在请求生成视频（用于在无痕模式下改走「会话创建 + 完结后自动删除」保证异步任务可追踪）。
 * @param {Array<object>|string} messagesOrPrompt - 消息数组或文本。
 * @returns {boolean} 是否为视频生成意图。
 */
export function isVideoCreationPrompt(messagesOrPrompt) {
  const text = extractLastUserText(messagesOrPrompt)
  if (!text) return false
  return /(生成|制作|做|创作|拍|合成|输出|画).{0,12}(视频|短片|动画|mv|video|clip)|(文生视频|图生视频|ai视频|text[- ]?to[- ]?video|make a video|generate (?:a )?video)/i.test(text)
}

/**
 * 判断用户指令是否在请求生成图片或视频等富媒体内容。
 * @param {Array<object>|string} messagesOrPrompt - 消息数组或文本。
 * @returns {boolean} 是否为多媒体生成意图。
 */
export function isMediaCreationPrompt(messagesOrPrompt) {
  if (isVideoCreationPrompt(messagesOrPrompt)) return true
  const text = extractLastUserText(messagesOrPrompt)
  if (!text) return false
  return /(生成|画|创作|绘制|设计).{0,12}(图片|图像|插画|海报|头像|壁纸|配图|照片|image|picture|photo)|(文生图|图生图|text[- ]?to[- ]?image|generate (?:an? )?image)/i.test(text)
}

/**
 * 判断模型首轮文本回复是否提示「正在生成媒体、请稍候」。
 * @param {string} text - 首轮累计回复文本。
 * @returns {boolean} 是否属于生成中提示。
 */
export function isGeneratingMediaNotice(text) {
  const s = String(text ?? '')
  if (!s || isCreationClarifyingNotice(s)) return false
  return /(?:(?:正|将)在?为你?(?:生成|制作|创作|渲染)|开始为你?(?:生成|制作)|视频生成(?:已提交|中|好后)|生成需要|大约需要.{0,16}(?:分钟|秒)|预计(?:需要|等待).{0,16}(?:分钟|秒)|请稍[候等]|generating (?:your )?(?:video|image))/i.test(s)
}

/**
 * 判断模型首轮回复是否处于「等待参数确认」卡点（如视频参数确认后才开始生成）。
 * @param {string} text - 首轮累计回复文本。
 * @returns {boolean} 是否为参数确认询问。
 */
export function isCreationClarifyingNotice(text) {
  const s = String(text ?? '')
  if (!s) return false
  return /(?:视频生成参数确认|确认后我再开始生成|请先确认(?:以下)?参数|回复.?确认.?后.{0,8}开始生成)/.test(s)
}

/**
 * 判断模型首轮文本回复是否已经声称「媒体已生成完成」。
 * 豆包生图/生视频是异步任务：SSE 首轮往往只回文字（"已生成……"），
 * 真正的图片/视频稍后才出现在会话消息列表里 —— 需要据此触发轮询补抓。
 * @param {string} text - 首轮累计回复文本。
 * @returns {boolean} 是否为生成完成话术。
 */
export function isCreationCompletedNotice(text) {
  const s = String(text ?? '')
  if (!s || isCreationClarifyingNotice(s)) return false
  return (
    /已(?:经)?(?:为你|帮你)?(?:成功)?(?:生成|制作|创作|绘制|画)(?:好|完|成)?/
    || /生成(?:完成|好了|成功)|(?:已)?画(?:好|完)了|(?:image|picture|photo|video)\s+(?:is\s+)?(?:ready|generated|done)/i
  ).test(s)
}

/** 支持本地预览与 Range 流播放的媒体扩展名分类表。 */
export const MEDIA_KIND_BY_EXT = {
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.avif': 'image',
  '.bmp': 'image',
  '.mp4': 'video',
  '.mov': 'video',
  '.m4v': 'video',
  '.webm': 'video',
  '.mkv': 'video',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.m4a': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
  '.opus': 'audio',
  '.aac': 'audio',
}

/**
 * 按文件路径后缀返回媒体类别（`'image'` / `'video'` / `'audio'`），不支持返回 undefined。
 * @param {string} filePath - 文件路径。
 * @returns {'image'|'video'|'audio'|undefined} 媒体类别。
 */
export function mediaKindForPath(filePath) {
  const ext = extname(String(filePath ?? '').split(/[?#]/)[0]).toLowerCase()
  return MEDIA_KIND_BY_EXT[ext]
}

/**
 * 默认媒体缓存根目录（`<DSH_HOME>/doubao-signin/media`）。
 * @returns {string} 绝对路径。
 */
export function defaultMediaDir() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'media')
}

/**
 * 按字节魔数探测真实媒体扩展名（修正豆包 `.jpeg` URL 实际返回 PNG 字节的问题）。
 * @param {Buffer|Uint8Array} buf - 文件字节。
 * @param {string} [fallbackExt] - 未命中魔数时的回退扩展名。
 * @returns {string} 小写扩展名（不带点），如 `'png'` / `'mp4'`。
 */
export function detectMediaExtension(buf, fallbackExt = 'bin') {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? [])
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  if (b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WAVE') return 'wav'
  if (b.length >= 6 && (b.subarray(0, 6).toString('ascii') === 'GIF87a' || b.subarray(0, 6).toString('ascii') === 'GIF89a')) return 'gif'
  if (b.length >= 12 && b.subarray(4, 8).toString('ascii') === 'ftyp') return 'mp4'
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm'
  if (b.length >= 3 && b.subarray(0, 3).toString('ascii') === 'ID3') return 'mp3'
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3'
  if (b.length >= 4 && b.subarray(0, 4).toString('ascii') === '%PDF') return 'pdf'
  return String(fallbackExt ?? 'bin').replace(/^\./, '').toLowerCase() || 'bin'
}

/**
 * 把远端图片/视频/文件下载落盘，并依据魔数修正文件扩展名。
 * @param {string} url - 远端下载链接。
 * @param {object} [opts] - `{ outputDir, prefix, expectedKind, cookieHeader, userAgent, fetchImpl, signal }`。
 * @returns {Promise<{path: string, bytes: number, ext: string, kind: string}>} 落盘信息。
 */
export async function downloadMediaToLocal(url, opts = {}) {
  const {
    outputDir = defaultMediaDir(),
    prefix = 'doubao',
    expectedKind = 'image',
    cookieHeader,
    userAgent,
    fetchImpl = fetch,
    signal,
    allowPrivateHosts = false,
  } = opts
  const maxBytes = Number(opts.maxBytes) > 0
    ? Number(opts.maxBytes)
    : (expectedKind === 'video' ? 500 : 50) * 1024 * 1024
  const userAgentStr = userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
  const baseHeaders = { 'user-agent': userAgentStr }
  const headersForUrl = targetUrl => {
    if (!isTrustedMediaCookieUrl(targetUrl)) return { ...baseHeaders }
    return {
      ...baseHeaders,
      referer: 'https://www.doubao.com/',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    }
  }

  let currentUrl = String(url)
  let buf = null
  for (let hop = 0; hop <= 3; hop += 1) {
    // 每一跳均做内网/私网地址校验（SSRF 防护），同时按白名单决定是否附带 Cookie。
    // 字面 IP 始终检查；域名在真实 fetch 或显式 checkSsrf 时做 DNS 解析检查（避免 mock 假域名触发真实 DNS 失败）
    const hostname = (() => { try { return new URL(currentUrl).hostname } catch { return '' } })()
    if (isIP(hostname) || fetchImpl === fetch || opts.checkSsrf === true) {
      await assertSafeRemoteUrl(currentUrl, { allowPrivateHosts, lookupFn: opts.lookupFn })
    } else {
      assertSafeUrlProtocol(currentUrl)
    }
    const res = await fetchImpl(currentUrl, { headers: headersForUrl(currentUrl), signal, redirect: 'manual' })
    const status = Number(res?.status ?? (res?.ok ? 200 : 0))
    if (status >= 300 && status < 400) {
      try { await res.body?.cancel?.() } catch { /* ignore */ }
      if (hop === 3) throw new Error('媒体下载重定向次数超过 3 次')
      const loc = res.headers?.get ? res.headers.get('location') : res.headers?.location
      if (!loc) throw new Error(`媒体下载返回 ${status} 但缺少 Location`)
      currentUrl = new URL(loc, currentUrl).href
      continue
    }
    if (!(res?.ok ?? (status >= 200 && status < 300))) {
      try { await res.body?.cancel?.() } catch { /* ignore */ }
      throw new Error(`媒体下载失败（HTTP ${status}）`)
    }
    buf = await readStreamWithCap(res, maxBytes, signal)
    break
  }
  if (!buf || buf.length === 0) throw new Error('媒体下载返回空文件')

  let urlExt = ''
  try {
    urlExt = extname(new URL(currentUrl).pathname).replace(/^\./, '').toLowerCase()
  } catch { /* ignore */ }
  const defaultByKind = expectedKind === 'video' ? 'mp4' : expectedKind === 'audio' ? 'mp3' : 'png'
  const ext = detectMediaExtension(buf, urlExt || defaultByKind)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8)
  const cleanPrefix = String(prefix).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'doubao'
  mkdirSync(outputDir, { recursive: true })
  const filePath = join(outputDir, `${cleanPrefix}-${stamp}-${hash}.${ext}`)
  writeFileSync(filePath, buf)
  return {
    path: filePath,
    bytes: buf.length,
    ext,
    kind: MEDIA_KIND_BY_EXT[`.${ext}`] ?? expectedKind,
  }
}

function assertSafeUrlProtocol(urlString) {
  let u
  try { u = new URL(urlString) } catch { throw new Error(`无效媒体下载地址: ${urlString}`) }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`不允许的媒体下载协议: ${u.protocol}`)
}

/**
 * 豆包图片与文件上传协议（供参考图生图、图生视频首帧及多模态文档分析使用）。
 *
 * - 图片两步链路：`POST /samantha/pages/upload_image` → `POST /alice/message/get_file_url`
 * - 通用文件四步链路（ByteDance ImageX / TOS）：
 *   `POST /alice/resource/prepare_upload` → `GET /top/v1?Action=ApplyImageUpload`
 *   → `POST https://<tos_host>/upload/v1/<store_uri>` → `POST /top/v1?Action=CommitImageUpload`
 *
 * @module src/upload.js
 */
import { createHash, createHmac } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { basename, extname } from 'node:path'

/** 单次参考图/文件上传体积上限（20 MiB，先 stat 再读盘，防大文件撑爆内存）。 */
export const MAX_UPLOAD_MEDIA_BYTES = 20 * 1024 * 1024

/**
 * 通过文件头字节魔数校验真实图片格式（不信文件扩展名，防止把私钥/.env 等文本文件上传至云端）。
 * @param {Buffer} buf - 字节流。
 * @returns {string} 命中的图片格式（png/jpg/gif/webp/bmp/avif）或空串。
 */
export function sniffImageMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return ''
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47
    && buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) return 'png'
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg'
  if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')) return 'gif'
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  if (buf[0] === 0x42 && buf[1] === 0x4D) return 'bmp'
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp' && /(?:avif|avis|heic|mif1)/.test(buf.subarray(8, 12).toString('ascii'))) return 'avif'
  return ''
}
import { crc32 } from 'node:zlib'
import { buildDirectHeaders, buildDirectQuery, installSystemCaCertificates } from './direct.js'

const DOUBAO_ORIGIN = 'https://www.doubao.com'

const IMAGE_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function hmacSha256(key, msg) {
  return createHmac('sha256', key).update(msg).digest()
}

function csrfFromCookie(cookieHeader) {
  const m = /(?:^|;\s*)(?:passport_csrf_token|passport_csrf_token_default)=([^;]+)/.exec(String(cookieHeader ?? ''))
  return m ? decodeURIComponent(m[1]) : ''
}

/**
 * 从 PNG / JPEG / GIF / WEBP 原始字节流头部读取实际像素宽高，避免图片附件全部退化为 64x64。
 * @param {Buffer|Uint8Array} bytes - 图片二进制内容。
 * @returns {{width: number, height: number}|null} 宽高像素，无法识别返回 null。
 */
export function readImageDimensions(bytes) {
  try {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
    if (buf.length < 10) return null
    // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 && buf.length >= 24) {
      const w = buf.readUInt32BE(16)
      const h = buf.readUInt32BE(20)
      return w > 0 && h > 0 ? { width: w, height: h } : null
    }
    // GIF: GIF87a / GIF89a
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf.length >= 10) {
      const w = buf.readUInt16LE(6)
      const h = buf.readUInt16LE(8)
      return w > 0 && h > 0 ? { width: w, height: h } : null
    }
    // WEBP: RIFF....WEBP
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP' && buf.length >= 30) {
      const chunk = buf.subarray(12, 16).toString('ascii')
      if (chunk === 'VP8X') {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
        return w > 0 && h > 0 ? { width: w, height: h } : null
      }
      if (chunk === 'VP8L') {
        const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24]
        const w = 1 + (((b1 & 0x3F) << 8) | b0)
        const h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
        return w > 0 && h > 0 ? { width: w, height: h } : null
      }
      if (chunk === 'VP8 ') {
        const w = buf.readUInt16LE(26) & 0x3FFF
        const h = buf.readUInt16LE(28) & 0x3FFF
        return w > 0 && h > 0 ? { width: w, height: h } : null
      }
    }
    // JPEG: FF D8 ... SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11
    if (buf[0] === 0xFF && buf[1] === 0xD8) {
      let off = 2
      while (off + 9 < buf.length) {
        if (buf[off] !== 0xFF) { off += 1; continue }
        const marker = buf[off + 1]
        if (marker === 0xD8 || marker === 0xD9 || marker === 0x00 || (marker >= 0xD0 && marker <= 0xD7)) {
          off += 2
          continue
        }
        if (off + 4 > buf.length) break
        const segLen = buf.readUInt16BE(off + 2)
        const isSof = (marker >= 0xC0 && marker <= 0xC3)
          || (marker >= 0xC5 && marker <= 0xC7)
          || (marker >= 0xC9 && marker <= 0xCB)
          || (marker >= 0xCD && marker <= 0xCF)
        if (isSof && off + 8 < buf.length) {
          const h = buf.readUInt16BE(off + 5)
          const w = buf.readUInt16BE(off + 7)
          return w > 0 && h > 0 ? { width: w, height: h } : null
        }
        if (segLen < 2) break
        off += 2 + segLen
      }
    }
  } catch { /* ignore */ }
  return null
}

/**
 * 为 ByteDance ImageX `/top/v1` 代理接口生成 AWS Signature V4 请求头。
 * @param {object} opts - `{ method, url, body, accessKey, secretKey, sessionToken, region, service, now }`。
 * @returns {Record<string, string>} 包含 `Authorization`、`x-amz-date` 等签名头。
 */
export function awsSignV4({
  method,
  url,
  body = '',
  accessKey,
  secretKey,
  sessionToken = '',
  region = 'cn-north-1',
  service = 'imagex',
  now = new Date(),
}) {
  const u = new URL(url)
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const sortedParams = [...u.searchParams.entries()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  const canonicalQs = sortedParams
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&')

  const headersToSign = { host: u.hostname, 'x-amz-date': amzDate }
  if (sessionToken) headersToSign['x-amz-security-token'] = sessionToken
  const headerKeys = Object.keys(headersToSign).sort()
  const signedHeaders = headerKeys.join(';')
  const canonicalHeaders = headerKeys.map(k => `${k}:${headersToSign[k]}\n`).join('')

  const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8')
  const payloadHash = sha256Hex(bodyBuf)
  const canonicalRequest = `${method.toUpperCase()}\n${u.pathname}\n${canonicalQs}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`
  const scope = `${dateStamp}/${region}/${service}/aws4_request`
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(Buffer.from(canonicalRequest, 'utf8'))}`

  const kDate = hmacSha256(Buffer.from(`AWS4${secretKey}`, 'utf8'), dateStamp)
  const kRegion = hmacSha256(kDate, region)
  const kService = hmacSha256(kRegion, service)
  const kSigning = hmacSha256(kService, 'aws4_request')
  const signature = hmacSha256(kSigning, stringToSign).toString('hex')

  return {
    'x-amz-date': amzDate,
    ...(sessionToken ? { 'x-amz-security-token': sessionToken } : {}),
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  }
}

/**
 * 从本地文件路径、`data:image/...;base64,...` 或 `http(s)://...` 读取图片字节与文件名。
 * @param {string} source - 本地路径、Data URI 或 URL。
 * @param {object} [opts] - `{ fetchImpl, signal }`。
 * @returns {Promise<{bytes: Buffer, filename: string, format: string}>} 规范化字节结果。
 */
export async function resolveMediaSourceBytes(source, opts = {}) {
  const { fetchImpl = fetch, signal, maxBytes = MAX_UPLOAD_MEDIA_BYTES, requireImage = false } = opts
  const raw = String(source ?? '').trim()
  if (!raw) throw new Error('媒体来源不能为空')

  const enforceImageMagic = (buf, label) => {
    if (buf.length === 0) throw new Error(`媒体文件为空: ${label}`)
    if (buf.length > maxBytes) {
      throw new Error(`媒体文件体积 (${Math.round(buf.length / 1024 / 1024 * 10) / 10} MiB) 超过上限 ${Math.round(maxBytes / 1024 / 1024)} MiB`)
    }
    const detected = sniffImageMagic(buf)
    if (requireImage && !detected) {
      throw new Error(`安全拦截：${label} 不是受支持的真实图片文件（魔数校验未通过，仅允许 PNG/JPEG/WEBP/GIF/BMP/AVIF）`)
    }
    return detected
  }

  if (raw.startsWith('data:')) {
    const m = /^data:([^;,]+)?(?:;base64)?,([\s\S]+)$/i.exec(raw)
    if (!m) throw new Error('无效的 data: URL')
    const mime = (m[1] ?? 'image/png').toLowerCase()
    const bytes = Buffer.from(m[2], 'base64')
    const detected = enforceImageMagic(bytes, 'data URL')
    const ext = detected || mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    return {
      bytes,
      filename: `image.${ext}`,
      format: ext,
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    const res = await fetchImpl(raw, { signal })
    if (!res.ok) throw new Error(`下载参考文件失败（HTTP ${res.status}）`)
    const bytes = Buffer.from(await res.arrayBuffer())
    const detected = enforceImageMagic(bytes, raw)
    let cleanName = 'media.png'
    try { cleanName = basename(new URL(raw).pathname) || cleanName } catch { /* ignore */ }
    const ext = detected || extname(cleanName).replace(/^\./, '').toLowerCase() || 'png'
    return { bytes, filename: cleanName, format: ext }
  }

  const st = statSync(raw)
  if (!st.isFile()) throw new Error(`参考路径不是普通文件: ${raw}`)
  if (st.size > maxBytes) {
    throw new Error(`参考文件体积 (${Math.round(st.size / 1024 / 1024 * 10) / 10} MiB) 超过上限 ${Math.round(maxBytes / 1024 / 1024)} MiB`)
  }
  const bytes = readFileSync(raw)
  const detected = enforceImageMagic(bytes, basename(raw))
  const name = basename(raw)
  const ext = detected || extname(name).replace(/^\./, '').toLowerCase() || 'bin'
  return { bytes, filename: name, format: ext }
}

async function fetchUploadedImageUrl({ uri, ext, cookieHeader, identity, fetchImpl, signal }) {
  const query = buildDirectQuery(identity)
  const baseHeaders = buildDirectHeaders(cookieHeader, identity)
  const urlRes = await fetchImpl(`${DOUBAO_ORIGIN}/alice/message/get_file_url?${query}`, {
    method: 'POST',
    headers: { ...baseHeaders, accept: 'application/json' },
    body: JSON.stringify({
      uris: [uri],
      type: 'image',
      format: ext,
      expire_second: 3600,
    }),
    signal,
  })
  if (!urlRes.ok) throw new Error(`获取上传图片访问链接失败（HTTP ${urlRes.status}）`)
  const urlJson = await urlRes.json()
  const info = urlJson?.data?.file_urls?.[0]
  if (urlJson?.code !== 0 || !info?.main_url) {
    throw new Error(`获取上传图片链接失败: ${urlJson?.msg ?? JSON.stringify(urlJson)}`)
  }
  return info
}

/**
 * 通过 ByteDance ImageX 四步链路上传二进制资源（`resourceType=1` 文档，`resourceType=2` 图片）。
 * @param {object} opts - `{ bytes, filename, cookieHeader, identity, resourceType, fetchImpl, signal }`。
 * @returns {Promise<{storeUri: string, size: number, ext: string, meta?: object}>} 上传确认结果。
 */
async function uploadViaImageX(opts) {
  installSystemCaCertificates()
  const {
    bytes,
    filename = 'file.txt',
    cookieHeader,
    identity,
    resourceType = 1,
    fetchImpl = fetch,
    signal,
  } = opts ?? {}
  if (!cookieHeader) throw new Error('缺少豆包会话 Cookie，无法上传附件')
  const ext = extname(filename).replace(/^\./, '').toLowerCase()
  const fileExt = ext ? `.${ext}` : ''
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const fileSize = buf.length
  const hexCrc = (crc32(buf) >>> 0).toString(16).padStart(8, '0')
  const query = buildDirectQuery(identity)
  const baseHeaders = buildDirectHeaders(cookieHeader, identity)

  // 1) prepare_upload
  const prepRes = await fetchImpl(`${DOUBAO_ORIGIN}/alice/resource/prepare_upload?${query}`, {
    method: 'POST',
    headers: { ...baseHeaders, accept: 'application/json' },
    body: JSON.stringify({ tenant_id: '5', scene_id: '5', resource_type: resourceType }),
    signal,
  })
  if (!prepRes.ok) throw new Error(`prepare_upload 失败（HTTP ${prepRes.status}）`)
  const prepJson = await prepRes.json()
  if (prepJson?.code !== 0 || !prepJson?.data?.upload_auth_token) {
    throw new Error(`prepare_upload 失败: ${prepJson?.msg ?? JSON.stringify(prepJson)}`)
  }
  const { service_id: serviceId, upload_auth_token: tok } = prepJson.data

  // 2) ApplyImageUpload（不可附加多余 query 参数如 &s=...，否则代理校验会返回 SignatureDoesNotMatch）
  const applyUrl = `${DOUBAO_ORIGIN}/top/v1?Action=ApplyImageUpload&Version=2018-08-01&ServiceId=${encodeURIComponent(serviceId)}&NeedFallback=true&FileSize=${fileSize}&FileExtension=${encodeURIComponent(fileExt)}`
  const sign1 = awsSignV4({
    method: 'GET',
    url: applyUrl,
    accessKey: tok.access_key,
    secretKey: tok.secret_key,
    sessionToken: tok.session_token,
  })
  const applyRes = await fetchImpl(applyUrl, {
    method: 'GET',
    headers: { ...sign1, cookie: cookieHeader, 'user-agent': baseHeaders['user-agent'] },
    signal,
  })
  if (!applyRes.ok) throw new Error(`ApplyImageUpload 失败（HTTP ${applyRes.status}）`)
  const applyJson = await applyRes.json()
  const uploadAddr = applyJson?.Result?.UploadAddress
  const storeInfo = uploadAddr?.StoreInfos?.[0]
  if (!storeInfo?.StoreUri || !storeInfo?.Auth) {
    throw new Error(`ApplyImageUpload 响应缺失 UploadAddress: ${JSON.stringify(applyJson)}`)
  }
  const tosHost = uploadAddr.UploadHosts?.[0] || 'tos-mya2lf.vodupload.com'
  const storeUri = storeInfo.StoreUri
  const sessionKey = uploadAddr.SessionKey

  // 3) Upload binary to TOS
  const tosRes = await fetchImpl(`https://${tosHost}/upload/v1/${storeUri}`, {
    method: 'POST',
    headers: { Authorization: storeInfo.Auth, 'Content-CRC32': hexCrc },
    body: buf,
    signal,
  })
  if (!tosRes.ok) throw new Error(`TOS 上传失败（HTTP ${tosRes.status}）`)
  const tosJson = await tosRes.json()
  if (tosJson?.code !== 2000) throw new Error(`TOS 返回异常: ${JSON.stringify(tosJson)}`)

  // 4) CommitImageUpload
  const commitUrl = `${DOUBAO_ORIGIN}/top/v1?Action=CommitImageUpload&Version=2018-08-01&ServiceId=${encodeURIComponent(serviceId)}`
  const commitBody = JSON.stringify({ SessionKey: sessionKey })
  const sign2 = awsSignV4({
    method: 'POST',
    url: commitUrl,
    body: commitBody,
    accessKey: tok.access_key,
    secretKey: tok.secret_key,
    sessionToken: tok.session_token,
  })
  const commitRes = await fetchImpl(commitUrl, {
    method: 'POST',
    headers: { ...sign2, 'content-type': 'application/json', cookie: cookieHeader, 'user-agent': baseHeaders['user-agent'] },
    body: commitBody,
    signal,
  })
  if (!commitRes.ok) throw new Error(`CommitImageUpload 失败（HTTP ${commitRes.status}）`)
  const commitJson = await commitRes.json()
  const committed = commitJson?.Result?.Results?.[0]
  if (!committed || committed.UriStatus !== 2000) {
    throw new Error(`CommitImageUpload 未确认: ${JSON.stringify(commitJson)}`)
  }

  return {
    storeUri,
    size: fileSize,
    ext,
    meta: commitJson?.Result?.PluginResult?.[0],
  }
}

/**
 * 上传图片到豆包，用于图生图、图生视频首帧或视觉识图上下文。
 * 优先走 `/samantha/pages/upload_image`；触发审核拦截(671020000)给出明确提示；非审核故障自动回退 ImageX 官方链路。
 * @param {object} opts - `{ bytes, filename, cookieHeader, identity, fetchImpl, signal }`。
 * @returns {Promise<{kind: 'image', uri: string, cdnUrl: string, name: string, format: string, width: string, height: string}>} 附件描述。
 */
export async function uploadImageAttachment(opts) {
  installSystemCaCertificates()
  const {
    bytes,
    filename = 'image.png',
    cookieHeader,
    identity,
    fetchImpl = fetch,
    signal,
  } = opts ?? {}
  if (!cookieHeader) throw new Error('缺少豆包会话 Cookie，无法上传参考图')
  const ext = (extname(filename).replace(/^\./, '') || 'png').toLowerCase()
  const mime = IMAGE_MIME[ext] ?? 'image/png'
  const dims = readImageDimensions(bytes)
  const query = buildDirectQuery(identity)
  const csrf = csrfFromCookie(cookieHeader)
  const baseHeaders = buildDirectHeaders(cookieHeader, identity)

  const form = new FormData()
  form.append('data', new Blob([bytes], { type: mime }), filename)
  form.append('file_type', ext)

  const upHeaders = {
    'user-agent': baseHeaders['user-agent'],
    origin: DOUBAO_ORIGIN,
    referer: baseHeaders.referer,
    cookie: cookieHeader,
    ...(csrf ? { 'x-tt-passport-csrf-token': csrf } : {}),
  }
  const upRes = await fetchImpl(`${DOUBAO_ORIGIN}/samantha/pages/upload_image?${query}`, {
    method: 'POST',
    headers: upHeaders,
    body: form,
    signal,
  })
  const upJson = await upRes.json().catch(() => null)
  if (upJson?.code === 671020000 || /review\s*failed/i.test(String(upJson?.message ?? upJson?.msg ?? ''))) {
    throw new Error('豆包官方内容审核拒绝了该参考图（671020000: review failed，通常为图片含敏感或泳装裸露内容）。请更换合规参考图、在画布中关闭「参考图像 LoadImage」旁路开关改为纯文生图/文生视频，或切换 Muse 引擎生成。')
  }

  let primaryErr = null
  if (upRes.ok && upJson?.code === 0 && upJson?.data?.uri) {
    const info = await fetchUploadedImageUrl({ uri: upJson.data.uri, ext, cookieHeader, identity, fetchImpl, signal })
    return {
      kind: 'image',
      uri: info.uri ?? upJson.data.uri,
      cdnUrl: info.main_url,
      name: filename,
      format: ext,
      width: String(upJson.data.width ?? dims?.width ?? 64),
      height: String(upJson.data.height ?? dims?.height ?? 64),
    }
  } else {
    primaryErr = !upRes.ok
      ? new Error(`上传图片失败（HTTP ${upRes.status}）`)
      : new Error(`上传图片失败: ${upJson?.msg ?? JSON.stringify(upJson)}`)
  }

  try {
    const uploaded = await uploadViaImageX({ bytes, filename, cookieHeader, identity, resourceType: 2, fetchImpl, signal })
    const info = await fetchUploadedImageUrl({ uri: uploaded.storeUri, ext, cookieHeader, identity, fetchImpl, signal })
    return {
      kind: 'image',
      uri: info.uri ?? uploaded.storeUri,
      cdnUrl: info.main_url,
      name: filename,
      format: ext,
      width: String(uploaded.meta?.ImageWidth ?? dims?.width ?? 64),
      height: String(uploaded.meta?.ImageHeight ?? dims?.height ?? 64),
    }
  } catch (fallbackErr) {
    throw primaryErr ?? fallbackErr
  }
}

/**
 * 通过 ByteDance ImageX 四步链路上传通用文档/文件附件。
 * @param {object} opts - `{ bytes, filename, cookieHeader, identity, fetchImpl, signal }`。
 * @returns {Promise<{kind: 'file', uri: string, name: string, size: number, fileType: string}>} 文件附件描述。
 */
export async function uploadFileAttachment(opts) {
  const filename = opts?.filename ?? 'file.txt'
  const uploaded = await uploadViaImageX({ ...opts, filename, resourceType: 1 })
  return {
    kind: 'file',
    uri: uploaded.storeUri,
    name: filename,
    size: uploaded.size,
    fileType: uploaded.ext || 'bin',
  }
}

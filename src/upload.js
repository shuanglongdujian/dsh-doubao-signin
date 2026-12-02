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
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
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
  const { fetchImpl = fetch, signal } = opts
  const raw = String(source ?? '').trim()
  if (!raw) throw new Error('媒体来源不能为空')

  if (raw.startsWith('data:')) {
    const m = /^data:([^;,]+)?(?:;base64)?,([\s\S]+)$/i.exec(raw)
    if (!m) throw new Error('无效的 data: URL')
    const mime = (m[1] ?? 'image/png').toLowerCase()
    const ext = mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    return {
      bytes: Buffer.from(m[2], 'base64'),
      filename: `image.${ext}`,
      format: ext,
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    const res = await fetchImpl(raw, { signal })
    if (!res.ok) throw new Error(`下载参考文件失败（HTTP ${res.status}）`)
    const bytes = Buffer.from(await res.arrayBuffer())
    let cleanName = 'media.png'
    try { cleanName = basename(new URL(raw).pathname) || cleanName } catch { /* ignore */ }
    const ext = extname(cleanName).replace(/^\./, '').toLowerCase() || 'png'
    return { bytes, filename: cleanName, format: ext }
  }

  const bytes = readFileSync(raw)
  const name = basename(raw)
  const ext = extname(name).replace(/^\./, '').toLowerCase() || 'bin'
  return { bytes, filename: name, format: ext }
}

/**
 * 上传图片到豆包，用于图生图、图生视频首帧或视觉识图上下文。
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
  if (!upRes.ok) throw new Error(`上传图片失败（HTTP ${upRes.status}）`)
  const upJson = await upRes.json()
  if (upJson?.code !== 0 || !upJson?.data?.uri) {
    throw new Error(`上传图片失败: ${upJson?.msg ?? JSON.stringify(upJson)}`)
  }

  const urlRes = await fetchImpl(`${DOUBAO_ORIGIN}/alice/message/get_file_url?${query}`, {
    method: 'POST',
    headers: { ...baseHeaders, accept: 'application/json' },
    body: JSON.stringify({
      uris: [upJson.data.uri],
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

  return {
    kind: 'image',
    uri: info.uri ?? upJson.data.uri,
    cdnUrl: info.main_url,
    name: filename,
    format: ext,
    width: String(upJson.data.width ?? 64),
    height: String(upJson.data.height ?? 64),
  }
}

/**
 * 通过 ByteDance ImageX 四步链路上传通用文档/文件附件。
 * @param {object} opts - `{ bytes, filename, cookieHeader, identity, fetchImpl, signal }`。
 * @returns {Promise<{kind: 'file', uri: string, name: string, size: number, fileType: string}>} 文件附件描述。
 */
export async function uploadFileAttachment(opts) {
  installSystemCaCertificates()
  const {
    bytes,
    filename = 'file.txt',
    cookieHeader,
    identity,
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
    body: JSON.stringify({ tenant_id: '5', scene_id: '5', resource_type: 1 }),
    signal,
  })
  if (!prepRes.ok) throw new Error(`prepare_upload 失败（HTTP ${prepRes.status}）`)
  const prepJson = await prepRes.json()
  if (prepJson?.code !== 0 || !prepJson?.data?.upload_auth_token) {
    throw new Error(`prepare_upload 失败: ${prepJson?.msg ?? JSON.stringify(prepJson)}`)
  }
  const { service_id: serviceId, upload_auth_token: tok } = prepJson.data

  // 2) ApplyImageUpload
  const applyUrl = `${DOUBAO_ORIGIN}/top/v1?Action=ApplyImageUpload&Version=2018-08-01&ServiceId=${encodeURIComponent(serviceId)}&NeedFallback=true&FileSize=${fileSize}&FileExtension=${encodeURIComponent(fileExt)}&s=jdnfglwfkl`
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
    kind: 'file',
    uri: storeUri,
    name: filename,
    size: fileSize,
    fileType: ext || 'bin',
  }
}

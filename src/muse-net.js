/**
 * 纯 Node.js Muse 网络层：支持显式代理、环境变量代理、Windows 系统代理降级，
 * 并自动合并 Node 默认与系统信任根证书，提供 HTTP(S) 请求与 RFC 6455 WebSocket 客户端。
 *
 * @module src/muse-net.js
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import {
  brotliDecompressSync,
  createBrotliDecompress,
  createGunzip,
  createInflate,
  gunzipSync,
  inflateSync,
} from 'node:zlib'

let cachedCa
let winProxyCache = { at: 0, info: null }

/**
 * 返回合并且去重后的 CA 证书数组（默认 CA + 系统根证书）。
 * 当主机开启 HTTPS 杀毒扫描或企业代理根证书时，可在保持严格校验证书的前提下正常建连。
 * @returns {string[]|undefined} 证书列表；不支持时返回 `undefined`。
 */
export function getCombinedCa() {
  if (cachedCa !== undefined) return cachedCa ?? undefined
  try {
    if (typeof tls.getCACertificates === 'function') {
      const def = tls.getCACertificates('default') || []
      const sys = tls.getCACertificates('system') || []
      const merged = [...new Set([...def, ...sys])]
      cachedCa = merged.length ? merged : null
      return cachedCa ?? undefined
    }
  } catch {
    // 忽略平台差异
  }
  cachedCa = null
  return undefined
}

/**
 * 解析并校验代理地址（支持 `'direct'`、`host:port`、`http://`、`https://`、`socks5://`、`socks5h://`）。
 * @param {string} raw - 原始代理字符串。
 * @returns {{ direct: boolean, url: URL|null, normalized: string }} 解析结果。
 */
export function parseProxyUrl(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return { direct: false, url: null, normalized: '' }
  if (/^direct(?::\/\/)?$/i.test(s)) return { direct: true, url: null, normalized: 'direct' }

  let candidate = s
  if (!candidate.includes('://')) {
    const parts = candidate.startsWith('[') ? [] : candidate.split(':')
    if (parts.length === 4) {
      candidate = `http://${encodeURIComponent(parts[2])}:${encodeURIComponent(parts[3])}@${parts[0]}:${parts[1]}`
    } else {
      candidate = `http://${candidate}`
    }
  }
  const u = new URL(candidate)
  const proto = u.protocol.toLowerCase()
  if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(proto)) {
    throw new Error(`不支持的代理协议: ${proto}`)
  }
  if (!u.hostname) throw new Error('代理地址缺少主机名')
  if (!u.port) {
    u.port = proto === 'https:' ? '443' : proto === 'http:' ? '80' : '1080'
  }
  return { direct: false, url: u, normalized: u.toString() }
}

function pickRegistryProxyServer(rawServer) {
  const s = String(rawServer ?? '').trim()
  if (!s) return ''
  if (!s.includes('=')) return s
  const map = new Map()
  for (const part of s.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    map.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim())
  }
  if (map.has('https')) return map.get('https')
  if (map.has('http')) return map.get('http')
  if (map.has('socks')) return `socks5h://${map.get('socks')}`
  return ''
}

function readWindowsProxyInfo() {
  if (process.platform !== 'win32') return { enabled: false, url: null }
  const now = Date.now()
  if (winProxyCache.info && now - winProxyCache.at < 15_000) return winProxyCache.info
  let info = { enabled: false, url: null }
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', timeout: 800, windowsHide: true },
    )
    const enableMatch = out.match(/ProxyEnable\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/i)
    const enabled = enableMatch ? Number(enableMatch[1]) === 1 : false
    const srvMatch = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i)
    const overrideMatch = out.match(/ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i)
    const picked = srvMatch ? pickRegistryProxyServer(srvMatch[1]) : ''
    if (picked) {
      const parsed = parseProxyUrl(picked)
      info = { enabled, url: parsed.url, bypass: overrideMatch?.[1]?.trim() || '' }
    }
  } catch {
    // 忽略注册表读取失败
  }
  winProxyCache = { at: now, info }
  return info
}

function shouldBypassNoProxy(hostname, port, noProxyRaw) {
  const host = String(hostname ?? '').replace(/\.$/, '').toLowerCase()
  if (!host) return true
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true
  if (!noProxyRaw) return false
  for (const rawEntry of String(noProxyRaw).split(/[;,]/)) {
    let entry = rawEntry.trim().toLowerCase()
    if (!entry) continue
    if (entry === '*' || entry === '<local>') return entry === '*'
    const colon = entry.lastIndexOf(':')
    if (colon > 0 && !entry.includes(']')) {
      const ePort = entry.slice(colon + 1)
      if (ePort && ePort !== String(port)) continue
      entry = entry.slice(0, colon)
    }
    entry = entry.replace(/^\[|\]$/g, '')
    const subOnly = entry.startsWith('.') || entry.startsWith('*.')
    entry = entry.replace(/^\*?\.+/, '')
    if ((!subOnly && host === entry) || (entry && host.endsWith(`.${entry}`))) return true
  }
  return false
}

function getEnvProxyRaw(scheme) {
  const pick = (...keys) => {
    for (const k of keys) {
      if (process.env[k]) return process.env[k]
    }
    return ''
  }
  if (scheme === 'https' || scheme === 'wss') {
    return pick('HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy')
  }
  return pick('HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy')
}

/**
 * 为目标 URL 解析代理路线：主路线 + 可选系统代理降级路线。
 * @param {string} targetUrl - 目标 URL。
 * @param {string} [explicitProxy] - 显式代理（传 `'direct'` 表示强制直连）。
 * @returns {{ primary: URL|null, fallback: URL|null }} 主代理与降级代理。
 */
export function resolveProxyRoute(targetUrl, explicitProxy = '') {
  const explicit = parseProxyUrl(explicitProxy)
  if (explicit.direct) return { primary: null, fallback: null }
  if (explicit.url) return { primary: explicit.url, fallback: null }

  const u = new URL(targetUrl)
  const scheme = u.protocol.replace(/:$/, '').toLowerCase()
  const port = u.port || (scheme === 'https' || scheme === 'wss' ? '443' : '80')
  const noProxy = process.env.NO_PROXY || process.env.no_proxy || ''
  if (shouldBypassNoProxy(u.hostname, port, noProxy)) {
    return { primary: null, fallback: null }
  }

  const envRaw = getEnvProxyRaw(scheme)
  if (envRaw) {
    const parsed = parseProxyUrl(envRaw)
    return { primary: parsed.direct ? null : parsed.url, fallback: null }
  }

  const win = readWindowsProxyInfo()
  if (win.url && !shouldBypassNoProxy(u.hostname, port, win.bypass)) {
    if (win.enabled) return { primary: win.url, fallback: null }
    return { primary: null, fallback: win.url }
  }
  return { primary: null, fallback: null }
}

function makeAbortError(signal) {
  const r = signal?.reason
  if (r instanceof Error) return r
  if (typeof r === 'string' && r.trim()) return new Error(r)
  return new Error('请求已取消')
}

function probeTcpReachable(host, port, timeoutMs = 400) {
  return new Promise(resolve => {
    const s = net.connect({ host, port })
    let settled = false
    const finish = ok => {
      if (settled) return
      settled = true
      s.removeAllListeners()
      try { s.destroy() } catch { /* ignore */ }
      resolve(ok)
    }
    s.setTimeout(timeoutMs, () => finish(false))
    s.once('connect', () => finish(true))
    s.once('error', () => finish(false))
  })
}

function connectRawTcp(host, port, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError(signal))
      return
    }
    const sock = net.connect({ host, port })
    let done = false
    const timer = setTimeout(() => {
      finish(new Error(`TCP 连接超时 (${host}:${port})`))
    }, timeoutMs)
    const onAbort = () => finish(makeAbortError(signal))
    signal?.addEventListener('abort', onAbort, { once: true })

    function cleanup() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      sock.removeListener('connect', onConnect)
      sock.removeListener('error', onError)
    }
    function finish(err) {
      if (done) return
      done = true
      cleanup()
      if (err) {
        try { sock.destroy() } catch { /* ignore */ }
        reject(err)
      } else {
        resolve(sock)
      }
    }
    function onConnect() { finish(null) }
    function onError(err) { finish(err) }

    sock.once('connect', onConnect)
    sock.once('error', onError)
  })
}

async function openProxyTunnel(targetHost, targetPort, proxyUrl, timeoutMs, signal) {
  const pHost = proxyUrl.hostname
  const pPort = Number(proxyUrl.port)
  const proto = proxyUrl.protocol.toLowerCase()
  const baseSock = await connectRawTcp(pHost, pPort, timeoutMs, signal)

  const sock = proto === 'https:'
    ? await new Promise((resolve, reject) => {
      const ts = tls.connect({
        socket: baseSock,
        servername: pHost,
        ca: getCombinedCa(),
        ALPNProtocols: ['http/1.1'],
      })
      const timer = setTimeout(() => {
        ts.destroy()
        reject(new Error(`HTTPS 代理握手超时 (${pHost}:${pPort})`))
      }, timeoutMs)
      ts.once('secureConnect', () => { clearTimeout(timer); resolve(ts) })
      ts.once('error', err => { clearTimeout(timer); reject(err) })
    })
    : baseSock

  if (proto === 'http:' || proto === 'https:') {
    await new Promise((resolve, reject) => {
      let headerBuf = Buffer.alloc(0)
      const onAbort = () => cleanup(makeAbortError(signal))
      const timer = setTimeout(() => cleanup(new Error('HTTP 代理 CONNECT 超时')), timeoutMs)
      signal?.addEventListener('abort', onAbort, { once: true })

      function cleanup(err) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        sock.removeListener('data', onData)
        sock.removeListener('error', onErr)
        sock.removeListener('close', onClose)
        if (err) {
          try { sock.destroy() } catch { /* ignore */ }
          reject(err)
        } else {
          resolve()
        }
      }
      function onErr(err) { cleanup(err) }
      function onClose() { cleanup(new Error('HTTP 代理在 CONNECT 完成前关闭连接')) }
      function onData(chunk) {
        headerBuf = headerBuf.length ? Buffer.concat([headerBuf, chunk]) : Buffer.from(chunk)
        const idx = headerBuf.indexOf('\r\n\r\n')
        if (idx === -1) {
          if (headerBuf.length > 32_768) cleanup(new Error('HTTP 代理响应头过大'))
          return
        }
        const statusLine = headerBuf.subarray(0, idx).toString('latin1').split('\r\n')[0] || ''
        if (!/^HTTP\/\d\.\d\s+200\b/i.test(statusLine)) {
          cleanup(new Error(`代理 CONNECT 失败: ${statusLine.trim()}`))
          return
        }
        const leftover = headerBuf.subarray(idx + 4)
        if (leftover.length > 0) sock.unshift(leftover)
        cleanup(null)
      }

      sock.on('data', onData)
      sock.once('error', onErr)
      sock.once('close', onClose)

      const authHeaders = []
      if (proxyUrl.username || proxyUrl.password) {
        const user = decodeURIComponent(proxyUrl.username || '')
        const pass = decodeURIComponent(proxyUrl.password || '')
        const token = Buffer.from(`${user}:${pass}`).toString('base64')
        authHeaders.push(`Proxy-Authorization: Basic ${token}`)
      }
      const reqLines = [
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1`,
        `Host: ${targetHost}:${targetPort}`,
        'Proxy-Connection: Keep-Alive',
        ...authHeaders,
        '\r\n',
      ]
      sock.write(reqLines.join('\r\n'))
    })
    return sock
  }

  // SOCKS5 / SOCKS5H (RFC 1928 + RFC 1929)
  await runSocks5Handshake(sock, targetHost, Number(targetPort), proxyUrl, timeoutMs, signal)
  return sock
}

function readExactBytes(sock, count, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    const timer = setTimeout(() => cleanup(new Error('SOCKS5 读取超时')), timeoutMs)
    const onAbort = () => cleanup(makeAbortError(signal))
    signal?.addEventListener('abort', onAbort, { once: true })

    function cleanup(err, buf) {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      sock.removeListener('data', onData)
      sock.removeListener('error', onErr)
      sock.removeListener('close', onClose)
      if (err) reject(err)
      else resolve(buf)
    }
    function onErr(err) { cleanup(err) }
    function onClose() { cleanup(new Error('SOCKS5 连接提前断开')) }
    function onData(chunk) {
      chunks.push(chunk)
      total += chunk.length
      if (total < count) return
      const joined = Buffer.concat(chunks, total)
      const head = joined.subarray(0, count)
      const rest = joined.subarray(count)
      if (rest.length > 0) sock.unshift(rest)
      cleanup(null, head)
    }
    sock.on('data', onData)
    sock.once('error', onErr)
    sock.once('close', onClose)
  })
}

async function runSocks5Handshake(sock, host, port, proxyUrl, timeoutMs, signal) {
  const hasAuth = Boolean(proxyUrl.username || proxyUrl.password)
  sock.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]))
  const greet = await readExactBytes(sock, 2, timeoutMs, signal)
  if (greet[0] !== 0x05 || greet[1] === 0xff) {
    sock.destroy()
    throw new Error('SOCKS5 代理拒绝认证协商')
  }
  if (greet[1] === 0x02) {
    const u = Buffer.from(decodeURIComponent(proxyUrl.username || ''), 'utf8')
    const p = Buffer.from(decodeURIComponent(proxyUrl.password || ''), 'utf8')
    if (u.length > 255 || p.length > 255) throw new Error('SOCKS5 用户名或密码过长')
    sock.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]))
    const authRes = await readExactBytes(sock, 2, timeoutMs, signal)
    if (authRes[1] !== 0x00) {
      sock.destroy()
      throw new Error('SOCKS5 代理账号密码校验失败')
    }
  }

  let addrBuf
  if (net.isIPv4(host)) {
    addrBuf = Buffer.from([0x01, ...host.split('.').map(Number)])
  } else {
    const h = Buffer.from(host, 'utf8')
    if (h.length > 255) throw new Error('目标主机名过长')
    addrBuf = Buffer.concat([Buffer.from([0x03, h.length]), h])
  }
  const portBuf = Buffer.allocUnsafe(2)
  portBuf.writeUInt16BE(port, 0)
  sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrBuf, portBuf]))

  const head = await readExactBytes(sock, 4, timeoutMs, signal)
  if (head[1] !== 0x00) {
    sock.destroy()
    throw new Error(`SOCKS5 CONNECT 失败 (rep=${head[1]})`)
  }
  if (head[3] === 0x01) {
    await readExactBytes(sock, 6, timeoutMs, signal)
  } else if (head[3] === 0x03) {
    const lenB = await readExactBytes(sock, 1, timeoutMs, signal)
    await readExactBytes(sock, lenB[0] + 2, timeoutMs, signal)
  } else if (head[3] === 0x04) {
    await readExactBytes(sock, 18, timeoutMs, signal)
  }
}

async function connectSocket({ host, port, useTls, proxyUrl, servername, alpn = ['http/1.1'], timeoutMs = 20_000, signal }) {
  const baseSock = proxyUrl
    ? await openProxyTunnel(host, port, proxyUrl, timeoutMs, signal)
    : await connectRawTcp(host, port, timeoutMs, signal)

  if (!useTls) return baseSock

  return await new Promise((resolve, reject) => {
    if (signal?.aborted) {
      try { baseSock.destroy() } catch { /* ignore */ }
      reject(makeAbortError(signal))
      return
    }
    const ts = tls.connect({
      socket: baseSock,
      servername: servername || host,
      ca: getCombinedCa(),
      ALPNProtocols: alpn,
    })
    let done = false
    const timer = setTimeout(() => finish(new Error(`TLS 握手超时 (${host}:${port})`)), timeoutMs)
    const onAbort = () => finish(makeAbortError(signal))
    signal?.addEventListener('abort', onAbort, { once: true })

    function finish(err) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      ts.removeListener('secureConnect', onSecure)
      ts.removeListener('error', onErr)
      if (err) {
        try { ts.destroy() } catch { /* ignore */ }
        reject(err)
      } else {
        resolve(ts)
      }
    }
    function onSecure() { finish(null) }
    function onErr(err) { finish(err) }

    ts.once('secureConnect', onSecure)
    ts.once('error', onErr)
  })
}

const preferredFallbackCache = new Map() // origin -> { at, url }

async function withProxyFallback(targetUrl, explicitProxy, timeoutMs, fn) {
  const route = resolveProxyRoute(targetUrl, explicitProxy)
  const originKey = new URL(targetUrl).origin
  const cached = preferredFallbackCache.get(originKey)
  if (!route.primary && route.fallback && cached && Date.now() - cached.at < 300_000) {
    try {
      return await fn(cached.url)
    } catch (err) {
      preferredFallbackCache.delete(originKey)
      if (err?.name === 'AbortError' || /已取消/.test(err?.message ?? '')) throw err
    }
  }
  try {
    return await fn(route.primary)
  } catch (err) {
    if (err?.name === 'AbortError' || /已取消/.test(err?.message ?? '')) throw err
    if (!route.primary && route.fallback) {
      const ok = await probeTcpReachable(route.fallback.hostname, Number(route.fallback.port), Math.min(600, timeoutMs))
      if (ok) {
        const res = await fn(route.fallback)
        preferredFallbackCache.set(originKey, { at: Date.now(), url: route.fallback })
        return res
      }
    }
    throw err
  }
}

function decompressBody(buf, encoding, maxBytes = 64 * 1024 * 1024) {
  const enc = String(encoding ?? '').trim().toLowerCase()
  if (!buf.length || !enc || enc === 'identity') return buf
  // 使用调用方声明的响应体积上限作为解压后最大字节数（不超过 64 MiB），拦截高压缩比解压炸弹
  const maxOutputLength = Math.min(64 * 1024 * 1024, Math.max(1, Number(maxBytes) || 64 * 1024 * 1024))
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return gunzipSync(buf, { maxOutputLength })
    if (enc === 'deflate') return inflateSync(buf, { maxOutputLength })
    if (enc === 'br') return brotliDecompressSync(buf, { maxOutputLength })
  } catch (err) {
    if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
      throw new Error(`响应解压后体积超过上限 ${maxOutputLength} 字节，已拦截解压炸弹（${enc}）`)
    }
    throw err
  }
  return buf
}

function normalizeSetCookiesHeader(rawSetCookie) {
  if (!rawSetCookie) return []
  return Array.isArray(rawSetCookie) ? rawSetCookie : [String(rawSetCookie)]
}

/**
 * 执行一次支持代理与系统 CA 的 HTTP(S) 请求。
 * @param {string} targetUrl - 请求 URL。
 * @param {object} [opts] - `{ method, headers, body, proxy, timeoutMs, signal, maxBytes }`。
 * @returns {Promise<{ status: number, headers: object, getSetCookie: Function, body: Buffer, text: Function, json: Function }>} 响应对象。
 */
export async function museRequest(targetUrl, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    proxy = '',
    timeoutMs = 20_000,
    signal,
    maxBytes = 512 * 1024 * 1024,
  } = opts

  return await withProxyFallback(targetUrl, proxy, timeoutMs, proxyUrl => new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError(signal))
      return
    }
    const u = new URL(targetUrl)
    const isTls = u.protocol === 'https:'
    const port = Number(u.port || (isTls ? 443 : 80))
    const mod = isTls ? https : http

    let socket = null
    let settled = false
    const timer = setTimeout(() => finishErr(new Error(`HTTP 请求超时: ${method} ${u.pathname}`)), timeoutMs)
    const onAbort = () => finishErr(makeAbortError(signal))
    signal?.addEventListener('abort', onAbort, { once: true })

    function cleanup() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    function finishErr(err) {
      if (settled) return
      settled = true
      cleanup()
      if (socket && !socket.destroyed) {
        try { socket.destroy() } catch { /* ignore */ }
      }
      reject(err)
    }

    const reqHeaders = { 'accept-encoding': 'gzip, deflate, br', ...headers }
    const req = mod.request({
      hostname: u.hostname,
      port,
      path: `${u.pathname}${u.search}`,
      method: method.toUpperCase(),
      headers: reqHeaders,
      createConnection: (_reqOpts, onConn) => {
        connectSocket({
          host: u.hostname,
          port,
          useTls: isTls,
          proxyUrl,
          servername: u.hostname,
          timeoutMs,
          signal,
        })
          .then(sock => {
            socket = sock
            onConn(null, sock)
          })
          .catch(err => onConn(err))
      },
    }, res => {
      const chunks = []
      let total = 0
      res.on('data', chunk => {
        total += chunk.length
        if (total > maxBytes) {
          finishErr(new Error(`响应体超过限制 (${maxBytes} bytes)`))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        if (settled) return
        settled = true
        cleanup()
        try {
          const raw = Buffer.concat(chunks, total)
          const buf = decompressBody(raw, res.headers['content-encoding'], opts.maxDecompressedBytes ?? maxBytes)
          const setCookies = normalizeSetCookiesHeader(res.headers['set-cookie'])
          const headerGet = name => {
            const val = res.headers[String(name).toLowerCase()]
            return Array.isArray(val) ? val.join(', ') : (val ?? null)
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: {
              ...res.headers,
              get: headerGet,
              getSetCookie: () => setCookies,
            },
            body: buf,
            text: () => Promise.resolve(buf.toString('utf8')),
            json: () => Promise.resolve(JSON.parse(buf.toString('utf8'))),
          })
        } catch (err) {
          reject(err)
        }
      })
      res.on('error', finishErr)
    })

    req.on('error', finishErr)
    if (body !== undefined && body !== null) {
      req.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
    }
    req.end()
  }))
}

/**
 * 发起支持代理与系统 CA 的流式 HTTP(S) 请求（首包响应头到达即 resolve，适合 SSE 逐字流式反代）。
 * @param {string} targetUrl - 请求 URL。
 * @param {object} [opts] - `{ method, headers, body, proxy, timeoutMs, signal }`。
 * @returns {Promise<{ status: number, headers: object, stream: import('node:stream').Readable, close: () => void }>} 流式响应对象。
 */
export async function museRequestStream(targetUrl, opts = {}) {
  const {
    method = 'POST',
    headers = {},
    body,
    proxy = '',
    timeoutMs = 30_000,
    signal,
  } = opts

  return await withProxyFallback(targetUrl, proxy, timeoutMs, proxyUrl => new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError(signal))
      return
    }
    const u = new URL(targetUrl)
    const isTls = u.protocol === 'https:'
    const port = Number(u.port || (isTls ? 443 : 80))
    const mod = isTls ? https : http

    let socket = null
    let settled = false
    const timer = setTimeout(() => finishErr(new Error(`HTTP 响应头超时: ${method} ${u.pathname}`)), timeoutMs)
    const onAbortBeforeRes = () => finishErr(makeAbortError(signal))
    signal?.addEventListener('abort', onAbortBeforeRes, { once: true })

    function cleanupWait() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbortBeforeRes)
    }
    function finishErr(err) {
      if (settled) return
      settled = true
      cleanupWait()
      try { req.destroy() } catch { /* ignore */ }
      if (socket && !socket.destroyed) {
        try { socket.destroy() } catch { /* ignore */ }
      }
      reject(err)
    }

    const reqHeaders = { 'accept-encoding': 'identity', ...headers }
    const req = mod.request({
      hostname: u.hostname,
      port,
      path: `${u.pathname}${u.search}`,
      method: method.toUpperCase(),
      headers: reqHeaders,
      createConnection: (_reqOpts, onConn) => {
        connectSocket({
          host: u.hostname,
          port,
          useTls: isTls,
          proxyUrl,
          servername: u.hostname,
          timeoutMs,
          signal,
        })
          .then(sock => {
            socket = sock
            onConn(null, sock)
          })
          .catch(err => onConn(err))
      },
    }, res => {
      if (settled) return
      settled = true
      cleanupWait()

      const enc = String(res.headers['content-encoding'] ?? '').trim().toLowerCase()
      let outStream = res
      if (enc === 'gzip' || enc === 'x-gzip') outStream = res.pipe(createGunzip())
      else if (enc === 'deflate') outStream = res.pipe(createInflate())
      else if (enc === 'br') outStream = res.pipe(createBrotliDecompress())

      const close = () => {
        try { req.destroy() } catch { /* ignore */ }
        try { res.destroy() } catch { /* ignore */ }
        if (outStream !== res) {
          try { outStream.destroy() } catch { /* ignore */ }
        }
        if (socket && !socket.destroyed) {
          try { socket.destroy() } catch { /* ignore */ }
        }
      }
      if (signal) {
        if (signal.aborted) close()
        else signal.addEventListener('abort', close, { once: true })
      }

      const headerGet = name => {
        const val = res.headers[String(name).toLowerCase()]
        return Array.isArray(val) ? val.join(', ') : (val ?? null)
      }
      resolve({
        status: res.statusCode ?? 0,
        headers: {
          ...res.headers,
          get: headerGet,
        },
        stream: outStream,
        close,
      })
    })

    req.on('error', finishErr)
    if (body !== undefined && body !== null) {
      req.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
    }
    req.end()
  }))
}

/**
 * 供 `renewMuseSessionHttp` 使用的 `fetch` 兼容适配器（自动经由 `museRequest` 支持代理与系统 CA）。
 * @param {string} url - 请求地址。
 * @param {object} [init] - 标准 fetch init。
 * @returns {Promise<object>} fetch 风格响应。
 */
export function museFetch(url, init = {}) {
  return museRequest(url, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    body: init.body,
    proxy: init.proxy ?? '',
    timeoutMs: init.timeoutMs ?? 20_000,
    signal: init.signal,
  })
}

/**
 * WebSocket HTTP 升级错误，保留服务端返回状态码。
 */
export class WebSocketHandshakeError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'WebSocketHandshakeError'
    this.status = status
  }
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function encodeWsFrame(opcode, payloadBuf, masked = true) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '')
  const len = payload.length
  let headerLen = 2
  if (len >= 126 && len <= 65535) headerLen += 2
  else if (len > 65535) headerLen += 8
  if (masked) headerLen += 4

  const frame = Buffer.allocUnsafe(headerLen + len)
  frame[0] = 0x80 | (opcode & 0x0f)
  let offset = 2
  if (len < 126) {
    frame[1] = (masked ? 0x80 : 0x00) | len
  } else if (len <= 65535) {
    frame[1] = (masked ? 0x80 : 0x00) | 126
    frame.writeUInt16BE(len, 2)
    offset = 4
  } else {
    frame[1] = (masked ? 0x80 : 0x00) | 127
    frame.writeBigUInt64BE(BigInt(len), 2)
    offset = 10
  }

  if (masked) {
    const mask = randomBytes(4)
    mask.copy(frame, offset)
    offset += 4
    for (let i = 0; i < len; i++) {
      frame[offset + i] = payload[i] ^ mask[i & 3]
    }
  } else {
    payload.copy(frame, offset)
  }
  return frame
}

class MuseWebSocketClient extends EventEmitter {
  constructor(sock, initialBytes = Buffer.alloc(0), maxFrameBytes = 16 * 1024 * 1024) {
    super()
    this.sock = sock
    this.maxFrameBytes = maxFrameBytes
    this.closed = false
    this.rxBuf = Buffer.alloc(0)
    this.fragOpcode = 0
    this.fragParts = null
    this.fragSize = 0

    sock.on('data', chunk => this._onData(chunk))
    sock.on('error', err => {
      if (!this.closed) this.emit('error', err)
    })
    sock.on('close', () => {
      if (!this.closed) {
        this.closed = true
        this.emit('close', { code: 1006, reason: '' })
      }
    })
    if (initialBytes.length > 0) this._onData(initialBytes)
  }

  get alive() {
    return !this.closed && !this.sock.destroyed
  }

  sendBinary(buf) {
    if (!this.alive) throw new Error('WebSocket 连接已关闭')
    this.sock.write(encodeWsFrame(0x02, buf, true))
  }

  ping(buf = Buffer.alloc(0)) {
    if (!this.alive) return false
    this.sock.write(encodeWsFrame(0x09, buf, true))
    return true
  }

  close(code = 1000, reason = '') {
    if (this.closed) return
    this.closed = true
    try {
      const rBuf = Buffer.from(reason, 'utf8')
      const body = Buffer.allocUnsafe(2 + rBuf.length)
      body.writeUInt16BE(code, 0)
      rBuf.copy(body, 2)
      if (!this.sock.destroyed) {
        this.sock.end(encodeWsFrame(0x08, body, true))
        const t = setTimeout(() => {
          try { if (!this.sock.destroyed) this.sock.destroy() } catch { /* ignore */ }
        }, 80)
        t.unref?.()
      }
    } catch {
      try { this.sock.destroy() } catch { /* ignore */ }
    }
    this.emit('close', { code, reason })
  }

  _fail(err) {
    if (this.closed) return
    this.closed = true
    try { this.sock.destroy() } catch { /* ignore */ }
    this.emit('error', err)
    this.emit('close', { code: 1006, reason: err?.message ?? '' })
  }

  _onData(chunk) {
    if (this.closed || !chunk?.length) return
    this.rxBuf = this.rxBuf.length ? Buffer.concat([this.rxBuf, chunk]) : Buffer.from(chunk)
    try {
      while (this.rxBuf.length >= 2) {
        const b0 = this.rxBuf[0]
        const b1 = this.rxBuf[1]
        const fin = Boolean(b0 & 0x80)
        const opcode = b0 & 0x0f
        const masked = Boolean(b1 & 0x80)
        let len = b1 & 0x7f
        let offset = 2
        if (len === 126) {
          if (this.rxBuf.length < 4) return
          len = this.rxBuf.readUInt16BE(2)
          offset = 4
        } else if (len === 127) {
          if (this.rxBuf.length < 10) return
          const bigLen = this.rxBuf.readBigUInt64BE(2)
          if (bigLen > BigInt(this.maxFrameBytes)) {
            this._fail(new Error('WebSocket 帧过大'))
            return
          }
          len = Number(bigLen)
          offset = 10
        }
        if (len > this.maxFrameBytes) {
          this._fail(new Error('WebSocket 帧超过大小上限'))
          return
        }
        if (masked) offset += 4
        if (this.rxBuf.length < offset + len) return

        const payload = Buffer.from(this.rxBuf.subarray(offset, offset + len))
        if (masked) {
          const maskStart = offset - 4
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= this.rxBuf[maskStart + (i & 3)]
          }
        }
        this.rxBuf = this.rxBuf.subarray(offset + len)

        if (opcode >= 0x08) {
          this._handleControlFrame(opcode, payload)
          if (this.closed) return
          continue
        }

        if (opcode !== 0x00) {
          if (fin) {
            this._emitDataFrame(opcode, payload)
          } else {
            this.fragOpcode = opcode
            this.fragParts = [payload]
            this.fragSize = payload.length
          }
        } else if (this.fragParts) {
          this.fragSize += payload.length
          if (this.fragSize > this.maxFrameBytes) {
            this._fail(new Error('WebSocket 分片消息过大'))
            return
          }
          this.fragParts.push(payload)
          if (fin) {
            const full = Buffer.concat(this.fragParts, this.fragSize)
            const op = this.fragOpcode
            this.fragOpcode = 0
            this.fragParts = null
            this.fragSize = 0
            this._emitDataFrame(op, full)
          }
        }
      }
    } catch (err) {
      this._fail(err)
    }
  }

  _emitDataFrame(opcode, payload) {
    if (opcode === 0x02) {
      this.emit('message', payload)
    } else if (opcode === 0x01) {
      this.emit('text', payload.toString('utf8'))
    }
  }

  _handleControlFrame(opcode, payload) {
    if (opcode === 0x09) {
      if (this.alive) this.sock.write(encodeWsFrame(0x0a, payload, true))
    } else if (opcode === 0x08) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005
      const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : ''
      if (!this.closed) {
        this.closed = true
        try {
          if (!this.sock.destroyed) this.sock.end(encodeWsFrame(0x08, payload.subarray(0, 2), true))
        } catch {
          try { this.sock.destroy() } catch { /* ignore */ }
        }
        this.emit('close', { code, reason })
      }
    }
  }
}

/**
 * 打开支持代理与自定义头的 RFC 6455 WebSocket 连接。
 * @param {string} wsUrl - `wss://` 或本地 `ws://` 地址。
 * @param {object} [opts] - `{ headers, proxy, timeoutMs, signal }`。
 * @returns {Promise<MuseWebSocketClient>} 已完成升级握手的 WebSocket 客户端。
 */
export async function openWebSocket(wsUrl, opts = {}) {
  const { headers = {}, proxy = '', timeoutMs = 20_000, signal } = opts
  const u = new URL(wsUrl)
  const useTls = u.protocol === 'wss:'
  if (u.protocol !== 'wss:' && u.protocol !== 'ws:') {
    throw new Error(`不支持的 WebSocket 协议: ${u.protocol}`)
  }
  const port = Number(u.port || (useTls ? 443 : 80))

  return await withProxyFallback(wsUrl, proxy, timeoutMs, async proxyUrl => {
    const sock = await connectSocket({
      host: u.hostname,
      port,
      useTls,
      proxyUrl,
      servername: u.hostname,
      alpn: ['http/1.1'],
      timeoutMs,
      signal,
    })

    const wsKey = randomBytes(16).toString('base64')
    const expectedAccept = createHash('sha1').update(wsKey + WS_GUID).digest('base64')

    const initialBytes = await new Promise((resolve, reject) => {
      let headerBuf = Buffer.alloc(0)
      const timer = setTimeout(() => cleanup(new Error('WebSocket 升级握手超时')), timeoutMs)
      const onAbort = () => cleanup(makeAbortError(signal))
      signal?.addEventListener('abort', onAbort, { once: true })

      function cleanup(err, extra) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        sock.removeListener('data', onData)
        sock.removeListener('error', onErr)
        sock.removeListener('close', onClose)
        if (err) {
          try { sock.destroy() } catch { /* ignore */ }
          reject(err)
        } else {
          resolve(extra)
        }
      }
      function onErr(err) { cleanup(err) }
      function onClose() { cleanup(new Error('WebSocket 升级前连接已断开')) }
      function onData(chunk) {
        headerBuf = headerBuf.length ? Buffer.concat([headerBuf, chunk]) : Buffer.from(chunk)
        const sep = headerBuf.indexOf('\r\n\r\n')
        if (sep === -1) {
          if (headerBuf.length > 65_536) cleanup(new Error('WebSocket 响应头过大'))
          return
        }
        const headText = headerBuf.subarray(0, sep).toString('latin1')
        const extra = Buffer.from(headerBuf.subarray(sep + 4))
        const lines = headText.split('\r\n')
        const statusLine = lines.shift() || ''
        const statusMatch = statusLine.match(/^HTTP\/\d\.\d\s+(\d+)/i)
        const status = statusMatch ? Number(statusMatch[1]) : 0
        if (status !== 101) {
          cleanup(new WebSocketHandshakeError(status, `WebSocket 拒绝升级 (HTTP ${status})`))
          return
        }
        const respHeaders = new Map()
        for (const line of lines) {
          const col = line.indexOf(':')
          if (col <= 0) continue
          respHeaders.set(line.slice(0, col).trim().toLowerCase(), line.slice(col + 1).trim())
        }
        if (respHeaders.get('sec-websocket-accept') !== expectedAccept) {
          cleanup(new Error('WebSocket 服务端 Sec-WebSocket-Accept 校验失败'))
          return
        }
        cleanup(null, extra)
      }

      sock.on('data', onData)
      sock.once('error', onErr)
      sock.once('close', onClose)

      const hostHdr = u.port ? `${u.hostname}:${u.port}` : u.hostname
      const reqLines = [
        `GET ${u.pathname}${u.search} HTTP/1.1`,
        `Host: ${hostHdr}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${wsKey}`,
        'Sec-WebSocket-Version: 13',
      ]
      for (const [k, v] of Object.entries(headers)) {
        if (v !== undefined && v !== null && v !== '') {
          reqLines.push(`${k}: ${v}`)
        }
      }
      reqLines.push('\r\n')
      sock.write(reqLines.join('\r\n'))
    })

    return new MuseWebSocketClient(sock, initialBytes)
  })
}

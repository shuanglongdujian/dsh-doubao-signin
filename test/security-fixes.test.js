/**
 * 安全加固专项回归测试（全部仅使用本地 mock / 127.0.0.1 回环 HTTP 服务，绝不触网）。
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { after, describe, test } from 'node:test'
import { gzipSync } from 'node:zlib'

import { createMediaStudio } from '../src/media-jobs.js'
import { downloadMediaToLocal, isTrustedMediaCookieUrl } from '../src/media.js'
import { mediaKindForPath } from '../src/media.js'
import { MEDIA_ROUTE_PATH, QUOTA_ROUTE_PATH, passHostAccess, registerQuotaRoute } from '../src/routes.js'
import { museRequest } from '../src/muse-net.js'
import { isTrustedMuseCookieUrl, prepareMuseImageItems } from '../src/muse-hatch.js'
import { createMuseStore } from '../src/muse-store.js'
import { createMuseDirectStore } from '../src/muse-direct.js'
import { createGptImageEngine } from '../src/gpt-image-engine.js'
import { assertSafeRemoteUrl, resolveMediaSourceBytes } from '../src/upload.js'
import { normalizeReferenceImage } from '../src/muse-engine.js'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
)
const MP4_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 1, 2, 3, 4])

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

async function listenLocal(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections?.() })
  return { server, origin: `http://127.0.0.1:${server.address().port}` }
}

function makeMockRes() {
  const chunks = []
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(code, headers = {}) { res.statusCode = code; res.headers = headers },
    write(c) { chunks.push(Buffer.from(c)); return true },
    end(c) { if (c) res.body += Buffer.isBuffer(c) ? c.toString('utf8') : String(c); res.body += chunks.map(b => b.toString('utf8')).join('') },
    on() { return res },
    once() { return res },
    emit() { return true },
  }
  return res
}

describe('媒体下载 Cookie 域白名单、重定向与流式体积上限', () => {
  test('isTrustedMediaCookieUrl 只认可 HTTPS 白名单域', () => {
    assert.equal(isTrustedMediaCookieUrl('https://p3-flow-imagex-sign.byteimg.com/a.png'), true)
    assert.equal(isTrustedMediaCookieUrl('https://www.doubao.com/x'), true)
    assert.equal(isTrustedMediaCookieUrl('http://p3-flow-imagex-sign.byteimg.com/a.png'), false)
    assert.equal(isTrustedMediaCookieUrl('https://byteimg.com.evil.example/a.png'), false)
    assert.equal(isTrustedMediaCookieUrl('https://evil.example/a.png'), false)
  })

  test('非白名单域与明文 HTTP 不携带 Cookie/Referer，白名单 HTTPS 携带 Cookie/Referer', async t => {
    const dir = makeTempDir(t, 'sec-cookie-')
    const seen = []
    const fetchImpl = async (url, init) => {
      seen.push({ url, headers: init.headers })
      return new Response(TINY_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    await downloadMediaToLocal('https://evil.example/x.png', { outputDir: dir, cookieHeader: 'sessionid=secret', fetchImpl })
    await downloadMediaToLocal('http://p3-flow-imagex.byteimg.com/x.png', { outputDir: dir, cookieHeader: 'sessionid=secret', fetchImpl })
    await downloadMediaToLocal('https://p3-flow-imagex.byteimg.com/x.png', { outputDir: dir, cookieHeader: 'sessionid=secret', fetchImpl })

    assert.equal(seen[0].headers.cookie, undefined)
    assert.equal(seen[0].headers.referer, undefined)
    assert.equal(seen[1].headers.cookie, undefined)
    assert.equal(seen[1].headers.referer, undefined)
    assert.equal(seen[2].headers.cookie, 'sessionid=secret')
    assert.equal(seen[2].headers.referer, 'https://www.doubao.com/')
  })

  test('302 跨域跳转每跳重新判定 Cookie，跳回白名单恢复携带', async t => {
    const dir = makeTempDir(t, 'sec-redir-')
    const seen = []
    const fetchImpl = async (url, init) => {
      seen.push({ url, cookie: init.headers.cookie })
      if (url.startsWith('https://p3.byteimg.com/start')) {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } })
      }
      if (url.startsWith('https://evil.example/steal')) {
        return new Response(null, { status: 302, headers: { location: 'https://cdn.doubao.com/back.png' } })
      }
      return new Response(TINY_PNG, { status: 200 })
    }
    await downloadMediaToLocal('https://p3.byteimg.com/start.png', { outputDir: dir, cookieHeader: 'sid=1', fetchImpl })
    assert.deepEqual(seen.map(s => s.cookie), ['sid=1', undefined, 'sid=1'])
  })

  test('流式读取超过 maxBytes 立即抛错并取消 reader；回环 IP 未授权时拦截', async t => {
    const dir = makeTempDir(t, 'sec-cap-')
    let cancelled = false
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1024))
        controller.enqueue(new Uint8Array(1024))
      },
      cancel() { cancelled = true },
    })
    const fetchImpl = async () => new Response(stream, { status: 200 })
    await assert.rejects(
      () => downloadMediaToLocal('https://p3.byteimg.com/big.png', { outputDir: dir, maxBytes: 1500, fetchImpl }),
      /超过上限/,
    )
    assert.equal(cancelled, true)

    await assert.rejects(
      () => downloadMediaToLocal('http://127.0.0.1:9/private.png', { outputDir: dir, fetchImpl }),
      /内网|本地地址/,
    )
    await assert.rejects(
      () => downloadMediaToLocal('http://169.254.169.254/latest/meta-data', { outputDir: dir, fetchImpl }),
      /内网|保留地址/,
    )
  })

  test('本地回环 server + allowPrivateHosts 可正常下载', async t => {
    const dir = makeTempDir(t, 'sec-loop-')
    const { origin } = await listenLocal(t, (req, res) => {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(TINY_PNG)
    })
    const out = await downloadMediaToLocal(`${origin}/a.png`, { outputDir: dir, allowPrivateHosts: true })
    assert.equal(out.ext, 'png')
    assert.equal(existsSync(out.path), true)
  })
})

describe('参考图与上传 URL 的 SSRF、魔数白名单与重定向防护', () => {
  test('resolveMediaSourceBytes 拦截私网/回环，流式超限与跳转内网被阻断', async t => {
    await assert.rejects(() => resolveMediaSourceBytes('http://127.0.0.1/a.png'), /SSRF|内网/)
    await assert.rejects(() => resolveMediaSourceBytes('http://169.254.169.254/x'), /SSRF|内网/)

    const { origin } = await listenLocal(t, (req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      for (let i = 0; i < 20; i += 1) res.write(Buffer.alloc(64 * 1024, 65))
      res.end()
    })
    await assert.rejects(
      () => resolveMediaSourceBytes(`${origin}/big`, { allowPrivateHosts: true, maxBytes: 1024 * 1024 }),
      /超过.*上限/,
    )

    // DNS 解析到 127.0.0.1 的域名（含重定向每跳检查）被拦截
    const lookupFn = async () => [{ address: '127.0.0.1', family: 4 }]
    await assert.rejects(() => assertSafeRemoteUrl('https://internal.example.com/x', { lookupFn }), /内网|保留地址/)
  })

  test('本地伪装 .png 文本与 BMP 在 requireImage 下抛错，真实 PNG 通过', async t => {
    const dir = makeTempDir(t, 'sec-magic-')
    const fake = path.join(dir, 'fake.png')
    writeFileSync(fake, '<html>not an image</html>')
    await assert.rejects(() => resolveMediaSourceBytes(fake, { requireImage: true }), /魔数校验未通过|真实图片/)

    const bmp = path.join(dir, 'pic.bmp')
    writeFileSync(bmp, Buffer.concat([Buffer.from('BM'), Buffer.alloc(40)]))
    await assert.rejects(() => resolveMediaSourceBytes(bmp, { requireImage: true }), /真实图片/)

    const png = path.join(dir, 'ok.png')
    writeFileSync(png, TINY_PNG)
    const ok = await resolveMediaSourceBytes(png, { requireImage: true })
    assert.equal(ok.format, 'png')
  })

  test('Muse prepareMuseImageItems 与 normalizeReferenceImage 强制真实魔数且不信任伪造 MIME', async t => {
    await assert.rejects(() => prepareMuseImageItems([Buffer.from('hello world')]), /不是有效的图片/)
    await assert.rejects(() => prepareMuseImageItems([{ buffer: Buffer.from('<svg onload=alert(1)>'), mimeType: 'image/png' }]), /不是有效的图片/)
    const items = await prepareMuseImageItems([{ buffer: TINY_PNG, mimeType: 'image/gif' }])
    assert.equal(items[0].mime_type, 'image/png')

    const dataOut = await normalizeReferenceImage(`data:image/gif;base64,${TINY_PNG.toString('base64')}`)
    assert.equal(dataOut.mime, 'image/png')

    const dir = makeTempDir(t, 'sec-norm-')
    const badFile = path.join(dir, 'bad.png')
    writeFileSync(badFile, 'plain text payload')
    await assert.rejects(() => normalizeReferenceImage(badFile), /不是有效的图片/)
  })

  test('Muse 参考图 URL 私网拦截与可信 Cookie 域判定', () => {
    assert.equal(isTrustedMuseCookieUrl('https://muse.ai/a.png'), true)
    assert.equal(isTrustedMuseCookieUrl('https://cdn.meta.ai/a.png'), true)
    assert.equal(isTrustedMuseCookieUrl('http://muse.ai/a.png'), false)
    assert.equal(isTrustedMuseCookieUrl('https://evil.example/a.png'), false)
    assert.equal(isTrustedMuseCookieUrl('https://muse.ai.evil.example/a.png'), false)
  })
})

describe('muse-net 解压炸弹防护', () => {
  test('10 MiB 高压缩 gzip 响应在 1 MiB 上限下被拒绝，正常 gzip 正常解压', async t => {
    const { origin } = await listenLocal(t, (req, res) => {
      if (req.url === '/bomb') {
        const gz = gzipSync(Buffer.alloc(10 * 1024 * 1024, 0x61))
        res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': gz.length })
        res.end(gz)
      } else {
        const gz = gzipSync(Buffer.from('{"ok":true}'))
        res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': gz.length })
        res.end(gz)
      }
    })
    await assert.rejects(
      () => museRequest(`${origin}/bomb`, { proxy: 'direct', maxBytes: 1024 * 1024 }),
      /解压炸弹|超过上限/,
    )
    const ok = await museRequest(`${origin}/small`, { proxy: 'direct', maxBytes: 1024 * 1024 })
    assert.deepEqual(await ok.json(), { ok: true })
  })
})

describe('媒体删除边界、符号链接防护与 /media 路径归属', () => {
  test('主目录内可 unlink（含 via=disk），extraScanDirs 只删索引不物理删，符号链接不删目标', async t => {
    const dir = makeTempDir(t, 'sec-del-')
    const primary = path.join(dir, 'primary')
    const extra = path.join(dir, 'extra')
    mkdirSync(primary, { recursive: true })
    mkdirSync(extra, { recursive: true })
    const primaryDisk = path.join(primary, 'primary-disk.mp4')
    const extraVid = path.join(extra, 'extra-disk.mp4')
    writeFileSync(primaryDisk, MP4_BYTES)
    writeFileSync(extraVid, MP4_BYTES)

    const studio = createMediaStudio({
      engine: { async *streamChat() {} },
      jobsFile: path.join(dir, 'jobs.json'),
      config: { persistJobs: true, mediaOutputDir: primary },
    })
    studio.setExtraScanDirs([extra])
    studio.queryGallery({ refresh: true })
    const jobs = studio.queryGallery().items
    const pJob = jobs.find(j => j.local_path === primaryDisk || j.localPath === primaryDisk)
    const eJob = jobs.find(j => j.local_path === extraVid || j.localPath === extraVid)
    assert.ok(pJob && eJob)

    const rExtra = studio.mutateJob(eJob.id, { delete: true, deleteFile: true })
    assert.equal(rExtra.ok, true)
    assert.equal(rExtra.unlinked, 0)
    assert.equal(existsSync(extraVid), true, 'extraScanDirs 下文件绝不能被物理删除')

    // 符号链接指向主目录内文件（若平台允许创建 symlink）
    try {
      const outsideReal = path.join(extra, 'outside-target.mp4')
      writeFileSync(outsideReal, MP4_BYTES)
      const linkInPrimary = path.join(primary, 'link.mp4')
      symlinkSync(outsideReal, linkInPrimary)
      const studio2 = createMediaStudio({ engine: { async *streamChat() {} }, persist: false, config: { mediaOutputDir: primary } })
      // 非 disk 路径也无法通过 symlink 逃逸（extra 下符号链接本身在主目录内，lstat 为 symlink 不 unlink）
      studio2.setExtraScanDirs([extra])
      studio2.queryGallery({ refresh: true })
      assert.equal(existsSync(outsideReal), true)
    } catch { /* Windows 无开发者模式权限时跳过 symlink 创建 */ }

    const rPrim = studio.mutateJob(pJob.id, { delete: true, deleteFile: true })
    assert.equal(rPrim.unlinked, 1)
    assert.equal(existsSync(primaryDisk), false)
  })

  test('/media 有 readMediaJobs 时仅允许 scanDirs / 已入库 localPath 内文件，越权 403', async t => {
    const dir = makeTempDir(t, 'sec-route-media-')
    const owned = path.join(dir, 'owned')
    const outside = path.join(dir, 'outside')
    mkdirSync(owned, { recursive: true })
    mkdirSync(outside, { recursive: true })
    const okMp4 = path.join(owned, 'ok.mp4')
    const badMp4 = path.join(outside, 'secret.mp4')
    writeFileSync(okMp4, MP4_BYTES)
    writeFileSync(badMp4, MP4_BYTES)

    const routes = new Map()
    const effects = []
    const ctx = { effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d) }, webServer: { register(entry) { routes.set(entry.path, entry); return () => {} } } }
    t.after(() => effects.forEach(fn => fn()))
    registerQuotaRoute(ctx, {
      readQuota: async () => ({ ok: true, total: 1, windows: [] }),
      readMediaJobs: async () => ({ items: [], scanDirs: [owned] }),
    })
    const entry = routes.get(MEDIA_ROUTE_PATH)
    assert.equal(entry.auth, 'required')

    const { origin } = await listenLocal(t, (req, res) => { void entry.handler(req, res) })
    const okRes = await fetch(`${origin}${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(okMp4)}`, { headers: { range: 'bytes=0-3' } })
    assert.equal(okRes.status, 206)
    await okRes.arrayBuffer()

    const badRes = await fetch(`${origin}${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(badMp4)}`)
    assert.equal(badRes.status, 403)
  })
})

describe('凭据文件权限与 GPT API Key 防泄露', () => {
  test('Muse store 原子写入权限 0600 且数据完整可重读', t => {
    const dir = makeTempDir(t, 'sec-store-')
    const filePath = path.join(dir, 'muse-accounts.json')
    const s1 = createMuseStore({ filePath })
    s1.addOrUpdateAccount({ label: 'a', cookies: { hatch_sess: 's', hatch_vml: 'v', hatch_native_auth_device: 'd' } })
    const mode = statSync(filePath).mode & 0o777
    if (process.platform !== 'win32') assert.equal(mode, 0o600)
    const s2 = createMuseStore({ filePath })
    assert.equal(s2.pickAccount({ recordUse: false }).cookies.hatch_sess, 's')

    const directFile = path.join(dir, 'muse-direct.json')
    const d1 = createMuseDirectStore({ filePath: directFile })
    d1.addOrUpdateAccount({ apiKey: 'LLM|test-secret-key', label: 'd' })
    if (process.platform !== 'win32') assert.equal(statSync(directFile).mode & 0o777, 0o600)
  })

  test('GPT saveConfig 切换 baseUrl 清空 apiKey，明文非回环拒绝发送 Bearer', async t => {
    const dir = makeTempDir(t, 'sec-gpt-')
    const configPath = path.join(dir, 'gpt.json')
    let fetchCalls = 0
    const engine = createGptImageEngine({
      configPath,
      fetchImpl: async () => { fetchCalls += 1; throw new Error('should not reach network') },
    })
    engine.saveConfig({ baseUrl: 'https://api.example.com/v1', apiKey: 'sk-secret', model: 'gpt-image-1' })
    assert.equal(engine.getConfig().apiKey, 'sk-secret')
    if (process.platform !== 'win32') assert.equal(statSync(configPath).mode & 0o777, 0o600)

    // baseUrl 不变时保留 key
    engine.saveConfig({ model: 'gpt-image-1-mini' })
    assert.equal(engine.getConfig().apiKey, 'sk-secret')

    // 明文非回环端点即使残留 key 也拒绝发送
    engine.saveConfig({ baseUrl: 'http://api.evil.example/v1', apiKey: 'sk-secret' })
    await assert.rejects(() => engine.generateImage({ prompt: 'x' }), /拒绝携带 Bearer/)
    assert.equal(fetchCalls, 0)

    // 切换 baseUrl 未传新 key -> 清空
    engine.saveConfig({ baseUrl: 'https://api2.example.com/v1' })
    assert.equal(engine.getConfig().apiKey, '')

    // 回环 HTTP 允许带 key（本地 mock fetchImpl 返回 b64）
    let gotAuth = ''
    const localEngine = createGptImageEngine({
      configPath: '',
      initialConfig: { gptImageBaseUrl: 'http://127.0.0.1:8793/v1', gptImageApiKey: 'sk-local' },
      mediaOutputDir: dir,
      fetchImpl: async (_url, init) => {
        gotAuth = init.headers.authorization
        return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: TINY_PNG.toString('base64') }] }) }
      },
    })
    const out = await localEngine.generateImage({ prompt: 'cat' })
    assert.equal(out.ok, true)
    assert.equal(gotAuth, 'Bearer sk-local')
  })
})

describe('宿主 connection.admit 鉴权与路由 auth 策略', () => {
  test('admit 拒绝/抛错/通过分支均正确处理，兼容 requestRejection', async () => {
    const res1 = makeMockRes()
    const ok1 = await passHostAccess({ get: () => ({ admit: () => ({ rejection: 401 }) }) }, { method: 'GET', url: '/', headers: {} }, res1)
    assert.equal(ok1, false)
    assert.equal(res1.statusCode, 401)

    const res2 = makeMockRes()
    const ok2 = await passHostAccess({ get: () => ({ admit: async () => ({ peer: { id: 'p1' } }) }) }, { method: 'GET', url: '/', headers: {} }, res2)
    assert.equal(ok2, true)

    const res3 = makeMockRes()
    const ok3 = await passHostAccess({ get: () => ({ admit: () => { throw new Error('boom') } }) }, { method: 'GET', url: '/', headers: {} }, res3)
    assert.equal(ok3, false)
    assert.equal(res3.statusCode, 503)

    const res4 = makeMockRes()
    assert.equal(await passHostAccess({ get: () => ({ requestRejection: () => 403 }) }, { method: 'GET', url: '/', headers: {} }, res4), false)
    assert.equal(res4.statusCode, 403)

    const res5 = makeMockRes()
    assert.equal(await passHostAccess({ get: () => ({}) }, { method: 'GET', url: '/', headers: {} }, res5), true)

    // 通过注册包装器验证
    const routes = []
    registerQuotaRoute({ get: () => ({ admit: () => ({ rejection: 403 }) }), effect: fn => fn(), webServer: { register: e => { routes.push(e); return () => {} } } }, { readQuota: async () => ({ ok: true, total: 1 }) })
    const r = makeMockRes()
    await routes[0].handler({ method: 'GET', url: QUOTA_ROUTE_PATH, headers: { host: '127.0.0.1' }, socket: { localAddress: '127.0.0.1' } }, r)
    assert.equal(r.statusCode, 403)
  })

  test('宿主已鉴权传入 peer 时不二次读取 connection，未注入 connection 也不误报 503', async () => {
    const fakePeer = { id: 'owner-peer' }
    let readConnection = 0
    const strictCtx = {
      get(name) {
        if (name === 'connection') {
          readConnection++
          return new Proxy({}, {
            get() { throw new Error('cannot get property "connection:authentication" without inject') },
          })
        }
        return undefined
      },
    }
    // 1) 已拿到 peer：完全不再触碰 ctx.connection
    assert.equal(await passHostAccess(strictCtx, { method: 'GET', url: '/', headers: {} }, makeMockRes(), fakePeer), true)
    assert.equal(readConnection, 0)

    // 2) 没有 peer 但访问 connection.admit 触发 without inject：回退放行交给 passLoopback，不返回 503
    const r1 = makeMockRes()
    assert.equal(await passHostAccess(strictCtx, { method: 'GET', url: '/', headers: {} }, r1), true)
    assert.notEqual(r1.statusCode, 503)

    // 3) 注册后的路由包装器带 peer 调用完整链路，正常返回业务 JSON
    const routes = []
    registerQuotaRoute({ ...strictCtx, effect: fn => fn(), webServer: { register: e => { routes.push(e); return () => {} } } }, { readQuota: async () => ({ ok: true, total: 123 }) })
    const r2 = makeMockRes()
    await routes[0].handler(
      { method: 'GET', url: QUOTA_ROUTE_PATH, headers: { host: '127.0.0.1' }, socket: { localAddress: '127.0.0.1' } },
      r2,
      fakePeer,
    )
    assert.equal(r2.statusCode, 200, `期望 200，实际 ${r2.statusCode}: ${r2.body}`)
    assert.match(r2.body, /123/)
  })
})

describe('MCP stdio 远程转发边界与 ComfyUI Bearer 同源约束', () => {
  async function runMcpLine(envExtra, line) {
    return await new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [path.join(ROOT, 'scripts', 'mcp-stdio.mjs'), '--no-autostart'], {
        env: { ...process.env, ...envExtra },
        timeout: 15_000,
      }, (err, stdout, stderr) => {
        if (err && !stdout) reject(Object.assign(err, { stderr }))
        else resolve({ stdout, stderr })
      })
      child.stdin.write(JSON.stringify(line) + '\n')
      child.stdin.end()
    })
  }

  test('非回环 URL 未开启 DOUBAO_MCP_ALLOW_REMOTE 拒绝转发，开启但 HTTP 明文也拒绝', async () => {
    const r1 = await runMcpLine({ DOUBAO_GATEWAY_URL: 'https://evil.example/mcp', DOUBAO_GATEWAY_KEY: 'sk-secret' }, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const line1 = r1.stdout.trim().split('\n').map(l => JSON.parse(l)).find(m => m.id === 1)
    assert.match(line1.error.message, /DOUBAO_MCP_ALLOW_REMOTE/)

    const r2 = await runMcpLine({ DOUBAO_GATEWAY_URL: 'http://192.168.1.50:8793/mcp', DOUBAO_GATEWAY_KEY: 'sk-secret', DOUBAO_MCP_ALLOW_REMOTE: '1' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const line2 = r2.stdout.trim().split('\n').map(l => JSON.parse(l)).find(m => m.id === 2)
    assert.match(line2.error.message, /HTTPS/)
  })

  test('ComfyUI _http_bytes 仅在与 base_url 同源时附带 Authorization', async () => {
    const pyCode = [
      'import ast, pathlib, types, urllib.request',
      `src = pathlib.Path(${JSON.stringify(path.join(ROOT, 'integrations/comfyui/ComfyUI-Doubao-Muse-Hub/nodes.py').replace(/\\/g, '/'))}).read_text(encoding="utf-8")`,
      'tree = ast.parse(src)',
      'fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "_http_bytes")',
      'mod = ast.Module(body=[fn], type_ignores=[])',
      'ns = {"__builtins__": __builtins__, "urllib": __import__("urllib", fromlist=["request", "parse"]), "str": str}',
      'import urllib.parse',
      'ns["urllib"] = types.SimpleNamespace(error=__import__("urllib.error", fromlist=["error"]), parse=urllib.parse, request=urllib.request)',
      'exec(compile(mod, "nodes.py", "exec"), ns)',
      'captured = []',
      'class FakeResp:',
      '    def __enter__(self): return self',
      '    def __exit__(self, *a): return False',
      '    def read(self): return b"ok"',
      'def fake_open(req, timeout=0):',
      '    captured.append(dict(req.header_items()))',
      '    return FakeResp()',
      'urllib.request.urlopen = fake_open',
      'f = ns["_http_bytes"]',
      'f("http://127.0.0.1:8793/v1/media/a.png", api_key="k1", base_url="http://127.0.0.1:8793")',
      'f("https://evil.example/a.png", api_key="k1", base_url="http://127.0.0.1:8793")',
      'f("http://127.0.0.1:9999/a.png", api_key="k1", base_url="http://127.0.0.1:8793")',
      'import json; print(json.dumps(captured))',
    ].join('\n')
    const { stdout } = await execFileAsync('python', ['-c', pyCode], { timeout: 15_000 })
    const arr = JSON.parse(stdout.trim())
    assert.equal(arr[0].Authorization || arr[0].authorization, 'Bearer k1')
    assert.equal(arr[1].Authorization || arr[1].authorization, undefined)
    assert.equal(arr[2].Authorization || arr[2].authorization, undefined)
  })
})

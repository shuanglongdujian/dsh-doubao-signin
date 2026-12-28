/**
 * v1.7.5 深度复审补丁回归测试：
 * - 登录浏览器残留 DevToolsActivePort 时仍能探测到页面；
 * - 扫码登录结束会按进程树结束本插件拉起的浏览器；
 * - 本地 cookie 缺辅助字段不会被误标记为账号风控；
 * - 登录成功后的通知钩子抛错不会把成功状态覆盖成失败；
 * - mcp-stdio 自动复用 gateway-local-token，并返回合法 JSON-RPC 错误。
 *
 * 全部使用本地 mock / 127.0.0.1 回环服务，绝不启动真实浏览器或访问外网。
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { createDoubaoEngine } from '../src/doubao-engine.js'
import { createLoginSession } from '../src/account-pool.js'
import {
  CORE_COOKIE_NAMES,
  FULL_COOKIE_NAMES,
  browserProfileDir,
  loginWithBrowser,
} from '../src/login.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function withTempHome(fn) {
  return async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-audit-v175-'))
    const prev = process.env.DSH_HOME
    process.env.DSH_HOME = home
    try {
      return await fn(home)
    } finally {
      if (prev === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prev
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

class FakeChild extends EventEmitter {
  constructor(pid = 43210) {
    super()
    this.pid = pid
    this.exitCode = null
    this.killed = false
    this.unrefCalls = 0
  }
  unref() { this.unrefCalls += 1 }
}

function fakeCookies(names) {
  return names.map(name => ({ name, value: `v-${name}`, domain: '.doubao.com' }))
}

function makeFakeBrowser({ cookiesForCall }) {
  const calls = { probed: [], spawned: [], killed: [], cdpUrls: [] }
  return {
    calls,
    spawnImpl: (bin, args, options) => {
      const child = new FakeChild()
      calls.spawned.push({ bin, args, options, child })
      return child
    },
    listTargetsImpl: async port => {
      calls.probed.push(port)
      return [{ type: 'page', url: 'https://www.doubao.com/chat/', webSocketDebuggerUrl: `ws://mock/page-${port}` }]
    },
    CdpClientImpl: class {
      constructor(url) { calls.cdpUrls.push(url) }
      async connect() {}
      async call(method) {
        if (method === 'Network.enable') return {}
        if (method === 'Network.getCookies') return { result: { cookies: cookiesForCall() } }
        throw new Error(`unexpected CDP method ${method}`)
      }
      close() {}
    },
    killTreeImpl: (pid, platform) => {
      calls.killed.push([pid, platform])
      return true
    },
  }
}

test('loginWithBrowser：残留 DevToolsActivePort 端口复用时也探测页面，并在结束时结束进程树', withTempHome(async home => {
  const profile = browserProfileDir()
  fs.mkdirSync(profile, { recursive: true })
  fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), '9333\n/devtools/browser/stale', 'utf8')

  const fake = makeFakeBrowser({ cookiesForCall: () => fakeCookies(FULL_COOKIE_NAMES) })
  const result = await loginWithBrowser({
    browserPath: path.join(home, 'mock-edge.exe'),
    platform: 'win32',
    timeoutMs: 3000,
    pagePollMs: 5,
    cookiePollMs: 5,
    auxCookieGraceMs: 0,
    persist: cookies => ({ path: 'mock-credentials.json', savedCount: cookies.length }),
    spawnImpl: fake.spawnImpl,
    listTargetsImpl: fake.listTargetsImpl,
    CdpClientImpl: fake.CdpClientImpl,
    killTreeImpl: fake.killTreeImpl,
  })

  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(fake.calls.probed.slice(0, 1), [9333], '复用的旧端口也必须探测，而不是空等到超时')
  assert.equal(fake.calls.spawned[0].options.detached, true)
  assert.deepEqual(fake.calls.killed[0], [43210, 'win32'], '结束时必须按进程树结束本次拉起的浏览器')
}))

test('loginWithBrowser：核心 cookie 齐后若辅助 cookie 长期缺失，宽限期结束仍正常保存登录', withTempHome(async home => {
  const profile = browserProfileDir()
  fs.mkdirSync(profile, { recursive: true })
  fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), '9444\n/devtools/browser/fresh', 'utf8')
  const fake = makeFakeBrowser({ cookiesForCall: () => fakeCookies(CORE_COOKIE_NAMES) })
  const started = Date.now()
  const result = await loginWithBrowser({
    browserPath: path.join(home, 'mock-edge.exe'),
    platform: 'linux',
    timeoutMs: 3000,
    pagePollMs: 5,
    cookiePollMs: 5,
    auxCookieGraceMs: 30,
    persist: cookies => ({ path: 'mock-credentials.json', savedCount: cookies.length }),
    spawnImpl: fake.spawnImpl,
    listTargetsImpl: fake.listTargetsImpl,
    CdpClientImpl: fake.CdpClientImpl,
    killTreeImpl: fake.killTreeImpl,
  })

  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.savedCount, CORE_COOKIE_NAMES.length)
  assert.ok(Date.now() - started >= 25, '应等待辅助 cookie 宽限期而不是立刻关窗')
  assert.equal(fake.calls.killed.length, 1)
}))

test('engine：本地 cookie 缺辅助字段未请求上游时，不标记账号风控也不熔断', async () => {
  let fetchCalls = 0
  const coreHeader = CORE_COOKIE_NAMES.map(n => `${n}=ok`).join('; ')
  const engine = createDoubaoEngine({
    config: {
      ephemeral: false,
      directFirst: true,
      allowBridgeFallback: false,
      allowBrowserRelay: false,
      minIntervalMs: 0,
    },
    listAccounts: () => [],
    cookieSource: async () => ({ header: coreHeader, source: 'saved', ready: true }),
    getIdentity: () => ({
      found: true,
      identity: { deviceId: '7000000000000000001', fp: 'verify_7000000000000000001', webId: '7000000000000000001' },
    }),
    ensureSigner: async () => { throw new Error('测试禁止启动 CDP 签名') },
    fetchImpl: async () => { fetchCalls += 1; throw new Error('must not fetch') },
    log: () => {},
  })

  await assert.rejects(
    () => engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }] }),
    /缺辅助字段/,
  )
  assert.equal(fetchCalls, 0, '本地缺字段不应发出上游请求')
  assert.equal(engine.circuit.open, false, '本地缺字段不应触发全局熔断')
  assert.equal(engine.circuit.isAccountFlagged('default'), false, '本地缺字段不应记入账号风控记忆')
})

test('createLoginSession：onResult 抛错不覆盖已经成功的登录状态', async () => {
  const session = createLoginSession({
    login: async () => ({ ok: true, message: '登录成功' }),
    onResult: () => { throw new Error('日志钩子失败') },
  })
  const started = session.start({})
  assert.equal(started.ok, true)
  await new Promise(resolve => setTimeout(resolve, 10))
  const state = session.poll()
  assert.equal(state.phase, 'success')
  assert.equal(state.ok, true)
})

function startFakeGateway(expectedToken) {
  return new Promise(resolve => {
    const seen = []
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, service: 'dsh-doubao-signin', role: 'free-media-hub' }))
        return
      }
      if (req.method === 'POST' && req.url === '/mcp') {
        let body = ''
        req.on('data', chunk => { body += chunk })
        req.on('end', () => {
          seen.push(String(req.headers.authorization ?? ''))
          if (req.headers.authorization !== `Bearer ${expectedToken}`) {
            res.writeHead(401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: { message: 'invalid api key', code: 'invalid_api_key' } }))
            return
          }
          let payload = {}
          try { payload = JSON.parse(body || '{}') } catch { /* ignore */ }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: { ok: true, method: payload.method } }))
        })
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, seen }))
  })
}

function runMcp(url, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'mcp-stdio.mjs'), '--url', url, '--no-autostart'], {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      reject(new Error('mcp-stdio 测试超时: ' + stderr))
    }, 15_000)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n')
    child.stdin.end()
  })
}

test('mcp-stdio：无显式 Key 时自动读取 gateway-local-token，401 返回合法 JSON-RPC 错误', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-mcp-token-'))
  const tokenDir = path.join(home, 'doubao-signin')
  fs.mkdirSync(tokenDir, { recursive: true })
  const tokenFile = path.join(tokenDir, 'gateway-local-token')
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }))

  // 1. 网关期望本机 token：mcp-stdio 自动读取并携带
  const good = await startFakeGateway('local-secret-token')
  fs.writeFileSync(tokenFile, 'local-secret-token\n', 'utf8')
  const okRun = await runMcp(`http://127.0.0.1:${good.port}/mcp`, {
    DSH_HOME: home,
    DOUBAO_GATEWAY_KEY: '',
    DOUBAO_GATEWAY_URL: '',
  })
  good.server.close()
  assert.equal(okRun.code, 0, okRun.stderr)
  const okReply = JSON.parse(okRun.stdout.trim().split(/\r?\n/)[0])
  assert.equal(okReply.id, 1)
  assert.equal(okReply.result?.ok, true)
  assert.deepEqual(good.seen, ['Bearer local-secret-token'])

  // 2. token 不匹配时网关返回 OpenAI 风格 401：必须包装成合法 JSON-RPC error，而不是裸透传
  const bad = await startFakeGateway('server-expected-token')
  fs.writeFileSync(tokenFile, 'wrong-token\n', 'utf8')
  const badRun = await runMcp(`http://127.0.0.1:${bad.port}/mcp`, {
    DSH_HOME: home,
    DOUBAO_GATEWAY_KEY: '',
    DOUBAO_GATEWAY_URL: '',
  })
  bad.server.close()
  assert.equal(badRun.code, 0, badRun.stderr)
  const badReply = JSON.parse(badRun.stdout.trim().split(/\r?\n/)[0])
  assert.equal(badReply.jsonrpc, '2.0')
  assert.equal(badReply.id, 1)
  assert.ok(badReply.error, '必须是 JSON-RPC error 结构')
  assert.match(badReply.error.message, /HTTP 401/)
  assert.match(badReply.error.message, /gateway-local-token/)
  assert.deepEqual(bad.seen, ['Bearer wrong-token'])
})

test('index.js：网关端口被占用导致监听失败后清空指纹并退避重试，端口释放后自动恢复', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-gw-retry-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const blocker = net.createServer()
  await new Promise((resolve, reject) => {
    blocker.once('error', reject)
    blocker.listen(0, '127.0.0.1', resolve)
  })
  const port = blocker.address().port
  const disposers = []
  const ctx = {
    tools: { register: () => () => {} },
    llm: { registerAdapter: () => () => {} },
    logger: { info() {}, warn() {}, error() {} },
    effect: fn => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  const config = {
    exePath: path.join(home, 'missing.exe'),
    autoCheckin: false,
    openaiGatewayEnabled: true,
    openaiGatewayPort: port,
  }
  try {
    const mod = await import(pathToFileURL(path.join(ROOT, 'index.js')).href + `?audit-gw-retry=${Date.now()}`)
    await mod.apply(ctx, config)
    // 给首次 listen 的 EADDRINUSE 留出触发时间
    await new Promise(resolve => setTimeout(resolve, 500))
    await new Promise(resolve => blocker.close(resolve))

    let status = 0
    for (let i = 0; i < 50 && status !== 200; i++) {
      await new Promise(resolve => setTimeout(resolve, 200))
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) })
        status = res.status
      } catch {
        status = 0
      }
    }
    assert.equal(status, 200, '监听失败后不能永久停摆；端口释放后应自动重试并恢复监听')
  } finally {
    try { blocker.close() } catch { /* ignore */ }
    for (const fn of disposers.splice(0).reverse()) {
      try { fn() } catch { /* ignore */ }
    }
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('index.js Hub 面板已挂载共享扫码登录会话，且 Hub 前端识别 success 阶段', () => {
  const index = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')
  assert.match(index, /hubActions:\s*\{[\s\S]{0,400}startLogin:/)
  assert.match(index, /pollLogin:\s*\(\) => sharedLogin/)
  assert.match(index, /cancelLogin:\s*\(\) =>/)
  assert.match(index, /sharedLogin = login/)
  const hub = fs.readFileSync(path.join(ROOT, 'src', 'hub-dashboard.js'), 'utf8')
  assert.match(hub, /phase === 'success'/)
})

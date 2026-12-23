/**
 * login.js 的离线测试：cookie 判定、凭据存取、浏览器发现、路径。
 *
 * @module test/login.test.js
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  CORE_COOKIE_NAMES,
  FULL_COOKIE_NAMES,
  LOGIN_URL,
  browserProfileDir,
  clearCredentials,
  cookieHeaderOf,
  credentialsPath,
  findBrowser,
  loadCredentials,
  resolveCookieHeader,
  saveCredentials,
  sessionReadiness,
  stateDir,
} from '../src/login.js'

/** 把登录态目录指到临时目录（避免污染真实 ~/.dsh）。 */
function withTempHome(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'doubao-login-'))
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  try {
    return fn(dir)
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

const fullCookies = FULL_COOKIE_NAMES.map(name => ({ name, value: `v-${name}` }))

test('LOGIN_URL 是豆包会话页', () => {
  assert.equal(LOGIN_URL, 'https://www.doubao.com/chat/')
})

test('sessionReadiness：全套齐 = 已登录', () => {
  const r = sessionReadiness(fullCookies)
  assert.equal(r.ok, true)
  assert.equal(r.missingCore.length, 0)
})

test('sessionReadiness：缺核心 = 未登录', () => {
  const r = sessionReadiness([{ name: 'ttwid' }])
  assert.equal(r.ok, false)
  assert.deepEqual(r.missingCore.sort(), [...CORE_COOKIE_NAMES].sort())
})

test('sessionReadiness：有核心缺辅助仍算已登录（辅助项不阻塞）', () => {
  const only = CORE_COOKIE_NAMES.map(name => ({ name, value: 'x' }))
  const r = sessionReadiness(only)
  assert.equal(r.ok, true)
  assert.ok(r.missingAux.includes('ttwid'))
})

test('sessionReadiness：空列表/undefined 安全', () => {
  assert.equal(sessionReadiness([]).ok, false)
  assert.equal(sessionReadiness(undefined).ok, false)
  assert.equal(sessionReadiness(fullCookies.map(c => c.name === 'sessionid' ? { ...c, value: '' } : c)).ok, false)
})

test('cookieHeaderOf 拼成请求头', () => {
  assert.equal(cookieHeaderOf([{ name: 'a', value: '1' }, { name: 'b', value: '2' }]), 'a=1; b=2')
  assert.equal(cookieHeaderOf([]), '')
})

test('stateDir / credentialsPath / browserProfileDir 都在 DSH_HOME 下', () => {
  withTempHome(dir => {
    assert.equal(stateDir(), path.join(dir, 'doubao-signin'))
    assert.equal(credentialsPath(), path.join(dir, 'doubao-signin', 'credentials.json'))
    assert.equal(browserProfileDir(), path.join(dir, 'doubao-signin', 'browser-profile'))
  })
})

test('saveCredentials → loadCredentials 往返', () => {
  withTempHome(() => {
    assert.equal(loadCredentials(), undefined)
    const file = saveCredentials(fullCookies)
    assert.ok(existsSync(file))
    const back = loadCredentials()
    assert.equal(back.cookies.length, fullCookies.length)
    assert.equal(back.cookies[0].name, 'sessionid')
    assert.ok(back.savedAt)
  })
})

test('loadCredentials：文件损坏返回 undefined 而不是抛', () => {
  withTempHome(() => {
    saveCredentials(fullCookies)
    writeFileSync(credentialsPath(), '{not json')
    assert.equal(loadCredentials(), undefined)
  })
})

test('clearCredentials 删掉凭据，不删浏览器目录', () => {
  withTempHome(() => {
    saveCredentials(fullCookies)
    assert.equal(clearCredentials(), true)
    assert.equal(loadCredentials(), undefined)
    assert.equal(clearCredentials(), false) // 已删
  })
})

test('findBrowser：win32 找到 Edge/Chrome（用真实环境变量）', () => {
  const r = findBrowser(process.env, 'win32')
  if (process.platform === 'win32') {
    assert.ok(r, 'Windows 上应能发现 Edge 或 Chrome')
    assert.ok(existsSync(r), `发现的浏览器路径应存在: ${r}`)
  } else {
    assert.equal(r, undefined)
  }
})

test('findBrowser：环境变量缺失时靠兜底路径仍能找到 Edge/Chrome', () => {
  // 空 env：roots 全空，只剩直查兜底路径能命中
  const r = findBrowser({}, 'win32')
  if (process.platform === 'win32') {
    assert.ok(r, '兜底路径应能命中已安装的浏览器')
    assert.ok(existsSync(r), `发现的浏览器路径应存在: ${r}`)
  } else {
    assert.equal(r, undefined)
  }
})

test('findBrowser：linux 平台按本机真实安装情况返回浏览器路径或 undefined', () => {
  const r = findBrowser({}, 'linux')
  if (process.platform === 'linux') {
    if (r !== undefined) assert.ok(existsSync(r), `发现的 linux 浏览器路径应存在: ${r}`)
  } else {
    assert.equal(r, undefined)
  }
})

test('resolveCookieHeader：优先已保存凭据', async () => {
  await withTempHome(async () => {
    saveCredentials(fullCookies)
    let clientCalled = false
    const r = await resolveCookieHeader({
      fromClient: async () => { clientCalled = true; return 'sessionid=from-client' },
    })
    assert.equal(r.source, 'saved')
    assert.equal(r.ready, true)
    assert.ok(r.header.includes('sessionid=v-sessionid'))
    assert.equal(clientCalled, false, '有保存凭据就不该碰客户端')
  })
})

test('resolveCookieHeader：没保存时退回客户端', async () => {
  await withTempHome(async () => {
    const r = await resolveCookieHeader({
      fromClient: async () => 'sessionid=x; sessionid_ss=x; sid_tt=x; uid_tt=x',
    })
    assert.equal(r.source, 'client')
    assert.equal(r.ready, true)
  })
})

test('resolveCookieHeader：都没有时 ready=false 不抛', async () => {
  await withTempHome(async () => {
    const r = await resolveCookieHeader({})
    assert.equal(r.ready, false)
    assert.equal(r.header, '')
  })
})

test('人工验证中换号或取消时不覆盖原登录信息', async t => {
  const { openVerifyBrowser } = await import('../src/login.js')
  const dir = mkdtempSync(path.join(tmpdir(), 'doubao-verify-test-'))
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(() => {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const controller = new AbortController()
  saveCredentials(fullCookies)
  const alternate = fullCookies.map(c => ({ ...c, value: c.value + '-other' }))
  const result = await openVerifyBrowser({ signal: controller.signal }, async opts => {
    assert.equal(opts.port, 0)
    assert.equal(opts.persist(alternate).ok, false)
    controller.abort()
    return opts.persist(fullCookies.map(c => c.name === 'sessionid' ? { ...c, value: 'late' } : c))
  })
  assert.equal(result.ok, false)
  assert.deepEqual(loadCredentials().cookies, fullCookies)
})

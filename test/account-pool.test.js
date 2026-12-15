/**
 * 账号池与自动签到的离线测试。
 *
 * 形态对齐 dsh-connect-workbuddy / dsh-our-free-model：
 * - 凭据失效才换号（网络错、参数错不该换）；
 * - 今天跑过就不重复跑；
 * - 「已处理」按 UTC+8 日历日算（豆包的签到日界）。
 *
 * @module test/account-pool.test.js
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

// 用临时 HOME 隔离文档
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-pool-'))
process.env.DSH_HOME = TMP

const {
  addAccount, loadPool, savePool, listEnabledAccounts, markAccountFailed,
  markAccountOk, pickAccount, withAccountFailover, poolDir, setAccountEnabled,
  createLoginSession, loginAccount, listPoolAccounts, preferAccount, resolvePoolCookie, SAVED_ACCOUNT_ID,
} = await import('../src/account-pool.js')
const {
  CORE_COOKIE_NAMES, accountCredentialsPath, loadCredentials, readAccountCookies, resolveCookieHeader, saveCredentials,
} = await import('../src/login.js')
const {
  beijingDayKey, alreadyRanToday, loadAutoCheckinState, runAutoCheckin,
  saveAutoCheckinState, autoCheckinStatePath,
} = await import('../src/auto-checkin.js')

/**
 * 造一个带凭据的账号。
 * @param {string} label - 标签。
 * @param {string} id - 目录名。
 * @returns {object} 账号条目。
 */
function seed(label, id) {
  return addAccount({
    label,
    dirName: id,
    cookies: [
      { name: 'sessionid', value: 'v-' + id },
      { name: 'sessionid_ss', value: 'v-' + id },
      { name: 'sid_tt', value: 'v-' + id },
      { name: 'uid_tt', value: 'v-' + id },
    ],
  })
}

test('addAccount 把凭据写进账号自己的目录', async () => {
  seed('账号A', 'a')
  const p = path.join(poolDir(), 'a', 'credentials.json')
  assert.ok(fs.existsSync(p), '凭据应落在该账号目录')
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'))
  const { unsealCredentialPayload } = await import('../src/dpapi.js')
  const parsed = unsealCredentialPayload(raw)
  assert.equal(parsed.cookies.length, 4)
  assert.equal(parsed.cookies[0].value, 'v-a')
})

test('loadPool / savePool 往返', () => {
  const pool = loadPool()
  assert.ok(pool.accounts.length >= 1)
  pool.accounts[0].label = '改过的名字'
  savePool(pool)
  assert.equal(loadPool().accounts[0].label, '改过的名字')
})

test('listEnabledAccounts 排除停用的', () => {
  seed('账号B', 'b')
  const before = listEnabledAccounts().length
  const pool = loadPool()
  const b = pool.accounts.find(x => x.id === 'b')
  b.enabled = false
  savePool(pool)
  assert.equal(listEnabledAccounts().length, before - 1)
})

test('markAccountFailed 记原因但默认不永久停用', () => {
  seed('账号C', 'c')
  const a = markAccountFailed('c', '登录过期')
  assert.equal(a.lastError, '登录过期')
  assert.equal(a.enabled, true, '默认只是临时跳过')
  const b = markAccountFailed('c', '封禁', true)
  assert.equal(b.enabled, false)
  assert.equal(b.disabledReason, '封禁')
})

test('markAccountOk 清错并恢复启用', () => {
  const a = markAccountOk('c', { total: 100, windows: 1 })
  assert.equal(a.lastError, null)
  assert.equal(a.enabled, true)
  assert.equal(a.quota.total, 100)
})

test('pickAccount 优先选剩余额度多的', () => {
  setAccountEnabled('b', true)
  markAccountOk('a', { total: 100 })
  markAccountOk('b', { total: 900 })
  const picked = pickAccount(listEnabledAccounts())
  assert.equal(picked.id, 'b')
})

test('pickAccount 没有额度信息时选没用过的', () => {
  seed('账号D', 'd')
  const pool = loadPool()
  pool.accounts.forEach(a => { a.quota = null })
  savePool(pool)
  const picked = pickAccount(listEnabledAccounts())
  assert.ok(picked, '应能选出一个')
  assert.equal(picked.lastUsedAt, null, '没用过的优先')
})

test('withAccountFailover：凭据失效才换号', async () => {
  seed('账号E', 'e')
  seed('账号F', 'f')
  const tried = []
  const r = await withAccountFailover({
    accounts: listEnabledAccounts(),
    call: async (cookie, account) => {
      tried.push(account.id)
      // 任意账号第一次都失败（模拟凭据失效），后面的成功
      if (tried.length === 1) return { ok: false, kind: 'auth', message: '登录过期' }
      return { ok: true, sse: 'ok' }
    },
  })
  assert.equal(r.ok, true)
  assert.equal(tried.length, 2, '失效后应换下一个账号')
  assert.ok(tried[0] !== tried[1], '应是不同的两个账号')
})

test('withAccountFailover：非凭据错误不换号', async () => {
  seed('账号G', 'g')
  seed('账号H', 'h')
  const tried = []
  const r = await withAccountFailover({
    accounts: listEnabledAccounts(),
    call: async (cookie, account) => {
      tried.push(account.id)
      return { ok: false, kind: 'http', message: '请求体被拒' }
    },
  })
  assert.equal(r.ok, false)
  assert.equal(tried.length, 1, '参数类错误不该换号（换了也一样错）')
  assert.match(r.message, /请求体被拒/)
})

test('withAccountFailover：池空时给出可行动提示', async () => {
  const r = await withAccountFailover({ accounts: [], call: async () => ({ ok: true }) })
  assert.equal(r.ok, false)
  assert.match(r.message, /doubao_login/)
})

function isolatedPool(t) {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = fs.mkdtempSync(path.join(TMP, 'login-'))
  t.after(() => { process.env.DSH_HOME = previous })
}

function scan(uid, label, token = uid) {
  const cookies = CORE_COOKIE_NAMES.map(name => ({ name, value: name === 'uid_tt' ? uid : token }))
  return loginAccount({ label }, async opts => ({ ok: true, ...opts.persist(cookies) }))
}

test('连续无备注扫码、新增同名账号和重复扫码均按实际身份隔离', async t => {
  isolatedPool(t)
  const first = await scan('first')
  const second = await scan('second')
  const third = await scan('third', '备用1')
  const fourth = await scan('fourth', '备用1')
  const fifth = await scan('fifth', '..')
  assert.equal(first.accountId, SAVED_ACCOUNT_ID)
  assert.notEqual(second.accountId, first.accountId)
  assert.notEqual(third.accountId, fourth.accountId)
  assert.equal(path.dirname(path.dirname(fifth.path)), poolDir())
  assert.equal(loadCredentials().cookies[0].value, 'first')
  assert.equal(readAccountCookies(third.accountId)[0].value, 'third')
  assert.equal(listPoolAccounts().totalCount, 5)
  assert.equal(listPoolAccounts().enabledCount, 5)
  assert.equal(new Set(listPoolAccounts().accounts.map(a => a.label)).size, 5)
  preferAccount(second.accountId)
  const refreshed = await scan('second', '新备注', 'refreshed-secret')
  assert.equal(refreshed.accountId, second.accountId)
  assert.equal(listPoolAccounts().totalCount, 5)
  assert.equal(resolvePoolCookie().account.id, second.accountId)
  assert.equal(readAccountCookies(second.accountId)[0].value, 'refreshed-secret')
  assert.ok(!JSON.stringify(listPoolAccounts()).includes('refreshed-secret'))
  assert.ok(!fs.readFileSync(path.join(poolDir(), 'pool.json'), 'utf8').includes('refreshed-secret'))
})

test('旧默认凭据可独立启用和选用，已停用账号不会被迟到的结果或兜底重新启用', async t => {
  isolatedPool(t)
  seed('已有号', 'old')
  saveCredentials(CORE_COOKIE_NAMES.map(name => ({ name, value: 'legacy' })))
  assert.equal(listPoolAccounts().totalCount, 2)
  assert.equal(resolvePoolCookie().account.id, 'old')
  setAccountEnabled(SAVED_ACCOUNT_ID, true)
  preferAccount(SAVED_ACCOUNT_ID)
  assert.equal(resolvePoolCookie().source, 'saved')
  assert.equal(listPoolAccounts().accounts.find(a => a.selected).id, SAVED_ACCOUNT_ID)
  setAccountEnabled(SAVED_ACCOUNT_ID, false)
  markAccountOk(SAVED_ACCOUNT_ID, { total: 999 })
  assert.equal(resolvePoolCookie().account.id, 'old')
  setAccountEnabled('old', false)
  const result = await resolveCookieHeader({ fromPool: resolvePoolCookie, fromClient: () => assert.fail('不应借用客户端') })
  assert.equal(result.ready, false)
  assert.equal(result.header, '')
  assert.equal(listPoolAccounts().enabledCount, 0)
})

test('首选账号损坏时可选用另一账号，旧版明文凭据仍能读取', t => {
  isolatedPool(t)
  seed('主号', 'main')
  seed('副号', 'other')
  preferAccount('main')
  fs.writeFileSync(accountCredentialsPath('main'), '{')
  const cookies = CORE_COOKIE_NAMES.map(name => ({ name, value: 'legacy-value' }))
  fs.writeFileSync(accountCredentialsPath('other'), JSON.stringify({ cookies }))
  assert.equal(resolvePoolCookie().account.id, 'other')
  assert.equal(preferAccount('main').ok, false)
  assert.equal(listPoolAccounts().accounts.find(a => a.selected).id, 'other')
})

test('取消后旧扫码无法落盘或覆盖下一次状态，控制台正确显示失败', async t => {
  isolatedPool(t)
  const launches = []
  const session = createLoginSession({
    successPhase: 'done',
    login: opts => loginAccount(opts, options => new Promise(resolve => launches.push({ options, resolve }))),
  })
  session.start({ label: '已取消' })
  session.cancel()
  session.start({ label: '新扫码' })
  const [old, next] = launches
  assert.equal(old.options.signal.aborted, true)
  const late = old.options.persist(CORE_COOKIE_NAMES.map(name => ({ name, value: 'test' })))
  assert.equal(late.ok, false)
  old.resolve({ ok: true, message: '旧结果' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(session.poll().phase, 'starting')
  assert.equal(loadPool().accounts.length, 0)
  next.resolve({ ok: false, message: '窗口已关闭' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(session.poll(), { phase: 'error', ok: false, message: '窗口已关闭' })
})

/* ===== 自动签到 ===== */

test('beijingDayKey 用 UTC+8 日历日', () => {
  // 2026-11-25T16:30Z = 2026-11-26 00:30 北京时间 → 属于 11-26
  assert.equal(beijingDayKey(new Date('2026-11-25T16:30:00Z')), '2026-11-26')
  assert.equal(beijingDayKey(new Date('2026-11-25T15:30:00Z')), '2026-11-25')
})

test('状态文档独立存在且默认开关为开', () => {
  const s = loadAutoCheckinState()
  assert.equal(s.enabled, true)
  assert.equal(s.lastDate, null)
  assert.ok(autoCheckinStatePath().includes('auto-checkin.json'))
})

test('alreadyRanToday 按今天判断', () => {
  saveAutoCheckinState({ schema: 'x', enabled: true, lastDate: beijingDayKey(), lastResults: [] })
  assert.equal(alreadyRanToday(), true)
  saveAutoCheckinState({ schema: 'x', enabled: true, lastDate: '2000-01-01', lastResults: [] })
  assert.equal(alreadyRanToday(), false)
})

test('runAutoCheckin 跑一遍并记下今天', async () => {
  saveAutoCheckinState({ schema: 'x', enabled: true, lastDate: null, lastResults: [] })
  const seen = []
  const r = await runAutoCheckin({
    delayMs: 0,
    accounts: () => [{ id: 'x', label: 'X' }],
    runOne: async account => {
      seen.push(account.id)
      return { ok: true, state: 'signed', message: '签到成功 +200' }
    },
  })
  assert.equal(r.ran, true)
  assert.deepEqual(seen, ['x'])
  assert.equal(alreadyRanToday(), true, '跑完应记今天')
})

test('runAutoCheckin 今天跑过就跳过', async () => {
  saveAutoCheckinState({ schema: 'x', enabled: true, lastDate: beijingDayKey(), lastResults: [] })
  let called = false
  const r = await runAutoCheckin({
    delayMs: 0,
    accounts: () => [{ id: 'x' }],
    runOne: async () => { called = true; return { ok: true } },
  })
  assert.equal(r.ran, false)
  assert.equal(called, false)
})

test('runAutoCheckin 开关关闭时不跑', async () => {
  saveAutoCheckinState({ schema: 'x', enabled: false, lastDate: null, lastResults: [] })
  let called = false
  const r = await runAutoCheckin({
    delayMs: 0,
    accounts: () => [{ id: 'x' }],
    runOne: async () => { called = true; return { ok: true } },
  })
  assert.equal(r.ran, false)
  assert.equal(called, false)
})

test('runAutoCheckin 池空时记今天（避免每次启动都刷）', async () => {
  saveAutoCheckinState({ schema: 'x', enabled: true, lastDate: null, lastResults: [] })
  const r = await runAutoCheckin({ delayMs: 0, accounts: () => [], runOne: async () => ({ ok: true }) })
  assert.equal(r.ran, false)
  assert.equal(alreadyRanToday(), true)
})

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true })
})

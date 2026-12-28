/**
 * 豆包账号池 —— 多账号、失效自动换号、按额度择号。
 *
 * 形态对齐 dsh-connect-workbuddy / dsh-our-free-model 的成熟做法：
 * - 账号存一份本机文档（每个账号一份 cookie + 元信息）；
 * - 请求失败且判定为「凭据失效」时，换下一个账号重试；
 * - 「额度择号」：选剩余额度最多的账号（额度端点能读到窗口剩余量）；
 * - 单账号时行为不变（不引入额外复杂度）。
 *
 * 凭据怎么来：每个账号 = 一次浏览器扫码（doubao_login），存各自的 profile。
 * 这样多账号互不影响（各自独立登录态）。
 *
 * @module src/account-pool.js
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  accountCredentialsPath, accountStateDir, browserProfileDir, clearCredentials, cookieHeaderOf, credentialsPath,
  loadCredentials, loginWithBrowser, readAccountCookies, saveCredentials, sessionReadiness,
} from './login.js'
import { readJsonSafeWithBackup } from './hardening.js'

/** 账号池文档版本。 */
export const POOL_SCHEMA = 'doubao-signin/accounts/v1'
export const SAVED_ACCOUNT_ID = '@saved'

/** 内存级账号冷却（不写入 cookie 文件或 pool.json，避免污染持久化状态）。 */
const accountCooldowns = new Map()
const DEFAULT_FAILURE_COOLDOWN_MS = 120_000
const PERMANENT_FAILURE_COOLDOWN_MS = 30 * 60_000

function isInCooldown(id, now = Date.now()) {
  const until = accountCooldowns.get(id)
  return typeof until === 'number' && until > now
}

function cooldownUntilOf(id) {
  return accountCooldowns.get(id) ?? 0
}

/** 清除所有内存冷却（测试或重置用）。 */
export function clearAccountCooldowns() {
  accountCooldowns.clear()
}

function userId(cookies) {
  return cookies?.find(c => c?.name === 'uid_tt')?.value
}

/**
 * 账号池目录（每个账号一个子目录：credentials.json + browser-profile/）。
 * @returns {string} 目录路径。
 */
export function poolDir() {
  return path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'doubao-signin', 'accounts')
}

/**
 * 读账号池。
 * @returns {{schema: string, accounts: Array<object>}} 账号池文档（没有时返回空池）。
 */
export function loadPool() {
  const p = path.join(poolDir(), 'pool.json')
  const { value: parsed } = readJsonSafeWithBackup(p, null)
  const pool = Array.isArray(parsed?.accounts) ? parsed : { schema: POOL_SCHEMA, accounts: [] }
  // 单号版的凭据仍在原处，管理列表只挂载一条引用。旧号池已有账号时保留原来的使用顺序。
  const saved = loadCredentials()
  const uid = userId(saved?.cookies)
  if (uid && !pool.accounts.some(a => userId(readAccountCookies(a.dir)) === uid)) {
    pool.accounts.push({
      label: '默认账号', addedAt: saved.savedAt, enabled: !pool.accounts.length,
      ...pool.savedAccount, id: SAVED_ACCOUNT_ID, dir: null,
    })
  }
  return pool
}

/**
 * 写账号池。
 * @param {{schema: string, accounts: Array<object>}} pool - 账号池文档。
 * @returns {string} 落盘路径。
 */
export function savePool(pool) {
  const dir = poolDir()
  fs.mkdirSync(dir, { recursive: true })
  const p = path.join(dir, 'pool.json')
  const savedAccount = pool.accounts.find(a => a.id === SAVED_ACCOUNT_ID)
  const accounts = pool.accounts.filter(a => a.id !== SAVED_ACCOUNT_ID)
  const temp = p + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temp, JSON.stringify({ ...pool, accounts, savedAccount }, null, 2), { mode: 0o600, flag: 'wx' })
    fs.renameSync(temp, p)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return p
}

/**
 * 往池里加一个账号（用它自己的 cookie 目录）。
 * @param {object} opts - 参数。
 * @param {string} opts.label - 账号标签（显示用）。
 * @param {Array<{name: string, value: string}>} opts.cookies - cookie 列表。
 * @param {string} [opts.dirName] - 该账号的独立目录名，默认随机生成。
 * @returns {object} 写入的账号条目。
 */
export function addAccount({ label, cookies, dirName }) {
  const pool = loadPool()
  const dir = dirName || 'acct-' + randomUUID()
  saveCredentials(cookies, dir)
  const entry = {
    id: dir,
    label,
    dir,
    enabled: true,
    addedAt: new Date().toISOString(),
    lastUsedAt: null,
    lastError: null,
    disabledReason: null,
    quota: null,
  }
  pool.accounts = pool.accounts.filter(a => a.id !== dir)
  pool.accounts.push(entry)
  savePool(pool)
  return entry
}

/** 先用独立窗口扫码，再按实际账号去重。用户输入的标签只用于显示。 */
export async function loginAccount(opts = {}, launch = loginWithBrowser) {
  const label = String(opts.label ?? '').trim().slice(0, 40)
  const useDefault = !label && !fs.existsSync(credentialsPath()) && !fs.existsSync(browserProfileDir()) && !loadPool().accounts.length
  const accountId = useDefault ? undefined : 'acct-' + randomUUID()
  let keepProfile = false
  try {
    return await launch({
      ...opts, accountId,
      persist(cookies) {
        if (opts.signal?.aborted) return { ok: false, message: '已取消扫码登录。' }
        const pool = loadPool()
        const uid = userId(cookies)
        if (!uid || !sessionReadiness(cookies).ok) throw new Error('登录信息不完整，请重新扫码。')
        const existing = pool.accounts.find(a => userId(readAccountCookies(a.dir)) === uid)
        if (existing) {
          const file = saveCredentials(cookies, existing.dir)
          existing.lastError = null
          if (existing.disabledReason && existing.disabledReason !== '用户停用') {
            existing.disabledReason = null
            existing.enabled = true
          }
          savePool(pool)
          const note = existing.enabled === false ? '该账号处于停用状态，可在列表中启用。' : ''
          return { path: file, accountId: existing.id, message: '已更新已有账号「' + existing.label + '」的登录状态。' + note }
        }
        if (useDefault) {
          if (fs.existsSync(credentialsPath())) throw new Error('默认账号已变更，请重新扫码添加。')
          return { path: saveCredentials(cookies), accountId: SAVED_ACCOUNT_ID, message: '默认账号登录成功。' }
        }
        const base = label || '账号 ' + (pool.accounts.length + 1)
        const labels = new Set(pool.accounts.map(a => a.label))
        let name = base
        for (let i = 2; labels.has(name); i++) name = base + ' (' + i + ')'
        addAccount({ label: name, cookies, dirName: accountId })
        keepProfile = true
        return { path: accountCredentialsPath(accountId), accountId, message: '已添加账号「' + name + '」。可在账号列表中设为主力。' }
      },
    })
  } finally {
    // 只清理这次登录新建且未入池的临时目录。
    if (accountId && !keepProfile) {
      const dir = path.resolve(accountStateDir(accountId))
      if (path.dirname(dir) === path.resolve(poolDir()) && path.basename(dir) === accountId) {
        try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch { /* 窗口退出时可能短暂占用 */ }
      }
    }
  }
}

/** 设置页与独立控制台共用的扫码任务。取消后旧任务无法更新新任务的进度。 */
export function createLoginSession({ login = loginAccount, successPhase = 'success', onResult, purpose } = {}) {
  const verify = purpose === 'verify'
  let current
  let state = { phase: 'idle' }
  return {
    start({ label } = {}) {
      if (current) return { ...state, ok: true, message: verify ? state.message : '已有扫码窗口，请完成或取消本次登录。' }
      const controller = new AbortController()
      current = controller
      state = { phase: 'starting', message: verify ? '正在检查豆包验证状态…' : '正在打开扫码窗口…' }
      const onProgress = message => {
        if (current === controller) state = { phase: 'waiting', message }
      }
      void login({ label, signal: controller.signal, onProgress }).then(result => {
        if (current !== controller) return
        const phase = verify && result.noChallenge ? 'no_challenge' : result.ok ? successPhase : 'error'
        state = { phase, ok: result.ok, message: result.message }
        // 后置通知（活动日志/额度刷新等）失败不能反过来覆盖已经成功的登录结果。
        try {
          const notified = onResult?.(result)
          if (notified && typeof notified.catch === 'function') notified.catch(() => {})
        } catch { /* 通知失败不影响登录结果 */ }
      }).catch(error => {
        if (current === controller) state = { phase: 'error', ok: false, message: error.message }
      }).finally(() => {
        if (current === controller) current = null
      })
      return { ok: true, ...state }
    },
    poll: () => ({ ...state }),
    cancel() {
      current?.abort()
      current = null
      state = { phase: 'idle', message: verify ? '已结束检查。' : '已取消扫码登录。' }
    },
  }
}

/**
 * 列出可用账号（enabled 且没被标记失效）。
 * @returns {Array<object>} 账号条目。
 */
export function listEnabledAccounts() {
  return loadPool().accounts.filter(a => a.enabled !== false && !a.disabledReason)
}

/**
 * 读某账号的 cookie 头。
 * @param {object} account - 账号条目。
 * @returns {string} cookie 头；没有则空串。
 */
export function accountCookieHeader(account) {
  if (!account?.dir && account?.id !== SAVED_ACCOUNT_ID) return ''
  const cookies = readAccountCookies(account.dir)
  return sessionReadiness(cookies).ok ? cookieHeaderOf(cookies) : ''
}

export function resolvePoolCookie() {
  const { accounts } = loadPool()
  if (!accounts.length) return undefined
  let candidates = accounts
  let account
  while ((account = pickAccount(candidates))) {
    const header = accountCookieHeader(account)
    if (header) return { header, account, source: account.id === SAVED_ACCOUNT_ID ? 'saved' : 'pool', ready: true }
    candidates = candidates.filter(a => a !== account)
  }
  return { header: '', source: 'pool', ready: false, blocked: true }
}

/**
 * 标记账号失效（凭据过期 / 被风控）。
 * @param {string} id - 账号 id。
 * @param {string} reason - 原因（会显示给用户）。
 * @param {boolean} [permanent] - 是否永久停用（false = 临时跳过本轮）。
 * @returns {object|null} 更新后的账号条目。
 */
export function markAccountFailed(id, reason, permanent = false) {
  const pool = loadPool()
  const a = pool.accounts.find(x => x.id === id)
  if (!a) return null
  a.lastError = reason
  a.lastUsedAt = new Date().toISOString()
  const text = String(reason ?? '')
  const ms = permanent
    ? PERMANENT_FAILURE_COOLDOWN_MS
    : (/710022004|风控|频控|710022002|timeout|超时/i.test(text) ? 5 * 60_000 : DEFAULT_FAILURE_COOLDOWN_MS)
  accountCooldowns.set(id, Date.now() + ms)
  if (permanent) {
    a.disabledReason = reason
    a.enabled = false
  }
  savePool(pool)
  return a
}

/**
 * 记录账号本轮成功，并记下它的额度。
 * @param {string} id - 账号 id。
 * @param {object} [quota] - 额度信息。
 * @returns {object|null} 更新后的账号条目。
 */
export function markAccountOk(id, quota) {
  accountCooldowns.delete(id)
  const pool = loadPool()
  const a = pool.accounts.find(x => x.id === id)
  if (!a) return null
  if (a.enabled === false && (!a.disabledReason || a.disabledReason === '用户停用')) return a
  a.lastError = null
  a.disabledReason = null
  a.enabled = true
  a.lastUsedAt = new Date().toISOString()
  if (quota) a.quota = quota
  savePool(pool)
  return a
}

/**
 * 选一个账号来用：优先剩余额度多的、其次最近没用过的。
 * @param {Array<object>} accounts - 候选账号。
 * @returns {object|undefined} 选中的账号。
 */
export function pickAccount(accounts) {
  const usable = accounts.filter(a => a.enabled !== false && !a.disabledReason)
  if (!usable.length) return undefined
  const now = Date.now()
  const active = usable.filter(a => !isInCooldown(a.id, now))
  // 只有所有可用账号都在冷却中时才兜底选冷却最早结束的；preferred 冷却中同样跳过。
  const pool = active.length
    ? active
    : [...usable].sort((x, y) => cooldownUntilOf(x.id) - cooldownUntilOf(y.id))
  if (!active.length) return pool[0]
  const preferred = pool.find(a => a.preferred === true)
  if (preferred) return preferred
  const withQuota = pool.filter(a => typeof a.quota?.total === 'number')
  if (withQuota.length) {
    return withQuota.sort((x, y) => (y.quota.total - x.quota.total) || 0)[0]
  }
  const never = pool.filter(a => !a.lastUsedAt)
  if (never.length) return never[0]
  return pool.sort((x, y) => String(x.lastUsedAt).localeCompare(String(y.lastUsedAt)))[0]
}

/**
 * 返回脱敏后的多账号池可视化清单（绝不返回 Cookie 明文）。
 * @returns {{ ok: boolean, totalCount: number, enabledCount: number, accounts: Array<object> }} 清单摘要。
 */
export function listPoolAccounts() {
  const pool = loadPool()
  const accounts = pool.accounts.map(a => ({
    id: a.id,
    label: a.label || a.id,
    enabled: a.enabled !== false,
    preferred: a.preferred === true,
    hasCookie: Boolean(accountCookieHeader(a)),
    quotaTotal: typeof a.quota?.total === 'number' ? a.quota.total : null,
    lastUsedAt: a.lastUsedAt ?? null,
    addedAt: a.addedAt ?? null,
    lastError: a.lastError ?? null,
    disabledReason: a.disabledReason ?? null,
  }))
  const ready = pool.accounts.filter((_, index) => accounts[index].hasCookie)
  const active = pickAccount(ready)
  for (const row of accounts) row.selected = row.id === active?.id
  const enabledCount = accounts.filter(a => a.enabled && !a.disabledReason && a.hasCookie).length
  return { ok: true, totalCount: accounts.length, enabledCount, accounts }
}

/** 启用或停用指定账号。 */
export function setAccountEnabled(id, enabled) {
  if (enabled) accountCooldowns.delete(id)
  const pool = loadPool()
  const a = pool.accounts.find(x => x.id === id)
  if (!a) return { ok: false, error: `未找到账号：${id}` }
  a.enabled = Boolean(enabled)
  if (enabled) {
    a.disabledReason = null
    a.lastError = null
  }
  savePool(pool)
  return { ok: true, account: a, ...listPoolAccounts() }
}

/** 将指定账号设为首选主力账号（同时清错并启用）。 */
export function preferAccount(id) {
  const pool = loadPool()
  const target = pool.accounts.find(x => x.id === id)
  if (!target) return { ok: false, error: `未找到账号：${id}` }
  if (!accountCookieHeader(target)) return { ok: false, error: '该账号凭据缺失或损坏，请重新扫码。' }
  for (const a of pool.accounts) a.preferred = a.id === id
  target.enabled = true
  target.disabledReason = null
  target.lastError = null
  savePool(pool)
  return { ok: true, account: target, ...listPoolAccounts() }
}

/** 清除账号异常状态并重新启用。 */
export function clearAccountError(id) {
  return setAccountEnabled(id, true)
}

/** 重命名账号标签。 */
export function renameAccount(id, label) {
  const clean = String(label ?? '').trim().slice(0, 40)
  if (!clean) return { ok: false, error: '账号标签不能为空' }
  const pool = loadPool()
  const a = pool.accounts.find(x => x.id === id)
  if (!a) return { ok: false, error: `未找到账号：${id}` }
  a.label = clean
  savePool(pool)
  return { ok: true, account: a, ...listPoolAccounts() }
}

/** 从账号池移除账号并安全清理其独立凭据目录。 */
export function removeAccount(id) {
  accountCooldowns.delete(id)
  const pool = loadPool()
  const target = pool.accounts.find(x => x.id === id)
  if (!target) return { ok: false, error: `未找到账号：${id}` }
  if (id === SAVED_ACCOUNT_ID) clearCredentials()
  pool.accounts = pool.accounts.filter(x => x.id !== id)
  savePool(pool)
  if (target.dir) {
    const root = path.resolve(poolDir())
    const full = path.resolve(root, String(target.dir))
    if (full.startsWith(root + path.sep)) {
      try { fs.rmSync(full, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  }
  return { ok: true, removedId: id, ...listPoolAccounts() }
}

/**
 * 一次请求的账号选择器：按池顺序试，每个账号最多试一次。
 *
 * 成熟插件（workbuddy/our-free-model）的做法是「失败即换号」，
 * 判定为凭据失效的错误（登录无效 / 额度耗尽）才换号；
 * 其它错误（网络、参数）不该换号——换了也一样错。
 *
 * @param {object} deps - 依赖。
 * @param {(cookie: string, account: object) => Promise<{ok: boolean, kind?: string, message?: string}>} deps.call - 用某账号发一次请求。
 * @param {Array<object>} [deps.accounts] - 候选账号（缺省用池里可用账号）。
 * @returns {Promise<{ok: boolean, account?: object, result?: object, tried: string[], message?: string}>} 结果。
 */
export async function withAccountFailover({ call, accounts } = {}) {
  const list = accounts ?? listEnabledAccounts()
  const picked = pickAccount(list)
  if (!picked) {
    return { ok: false, tried: [], message: '账号池是空的。先跑 doubao_login 扫码登录一个账号。' }
  }

  const tried = []
  const seen = new Set()
  const ordered = []
  const pushUnique = a => {
    if (!a || seen.has(a.id)) return
    seen.add(a.id)
    ordered.push(a)
  }
  pushUnique(picked)
  // 剩余候选按 pickAccount 顺序/额度排序（非冷却优先），且不重复尝试刚失败的号
  const rest = list.filter(a => a.id !== picked.id && a.enabled !== false && !a.disabledReason)
  while (rest.length) {
    const next = pickAccount(rest)
    if (!next) break
    pushUnique(next)
    const idx = rest.indexOf(next)
    if (idx >= 0) rest.splice(idx, 1)
    else rest.shift()
  }
  let lastMessage = ''
  for (const account of ordered) {
    if (tried.some(t => t === account.id)) continue
    const cookie = accountCookieHeader(account)
    if (!cookie) {
      tried.push(account.id + '(无凭据)')
      continue
    }
    tried.push(account.id)
    const r = await call(cookie, account)
    if (r.ok) {
      markAccountOk(account.id, r.quota)
      return { ok: true, account, result: r, tried }
    }
    lastMessage = r.message ?? '未知错误'
    // 只有凭据类错误才换号
    if (r.kind === 'auth') {
      markAccountFailed(account.id, lastMessage, false)
      continue
    }
    return { ok: false, account, result: r, tried, message: lastMessage }
  }
  return { ok: false, tried, message: lastMessage || '所有账号都失败了' }
}

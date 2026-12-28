/**
 * 浏览器扫码登录 —— 不依赖豆包桌面客户端。
 *
 * 背景：本插件原先的凭据全部来自「已登录的豆包桌面客户端」（CDP 借它的会话）。
 * 这要求客户端装着、登录过、还开着调试端口。没有客户端就完全没有凭据来源，
 * 也就没有扫码入口。
 *
 * 这里的做法（同类插件实测可行的路线）：
 * 1. 拉起一个**独立 Chromium 用户目录**（`~/.dsh/doubao-signin/browser-profile`），
 *    不影响你日常浏览器；
 * 2. 打开 `https://www.doubao.com/chat/`，你用抖音 App 扫码（或手机号）登录；
 * 3. 通过 CDP 读页面 cookie（`Network.getCookies`），挑出豆包域下的会话 cookie；
 * 4. 按实际登录的账号保存到默认位置或其独立凭据目录；
 * 5. 关闭浏览器。
 *
 * 安全边界：cookie 是用户的实时会话，只写本机用户目录，权限 0600；不写日志、不进命令行。
 *
 * @module src/login.js
 */
import { waitForManualCheck, VERIFY_HINTS } from './manual-verification.js'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { CdpClient, listTargets } from './checkin.js'
import { clearDpapiCache, sealCredentialPayload, unsealCredentialPayload } from './dpapi.js'

/** 登录页（客户端真正签发会话的页面）。 */
export const LOGIN_URL = 'https://www.doubao.com/chat/'

/** 核心会话 cookie：缺任何一项都算未登录。 */
export const CORE_COOKIE_NAMES = ['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt']

/** 完整会话集合（辅助项，缺了不一定失败，但齐了最稳）。 */
export const FULL_COOKIE_NAMES = [
  'sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'uid_tt',
  'ttwid', 'odin_tt', 'passport_csrf_token', 's_v_web_id',
]

/** 登录态根目录。 */
export function stateDir() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin')
}

/** 凭据落盘路径。 */
export function credentialsPath() {
  return join(stateDir(), 'credentials.json')
}

/** 独立浏览器用户目录（持久化：第二次登录通常不用扫码）。 */
export function browserProfileDir() {
  return join(stateDir(), 'browser-profile')
}

/**
 * 某账号的独立目录（多账号各一份登录态，互不影响）。
 * @param {string} [accountId] - 账号 id；缺省用「默认账号」。
 * @returns {string} 目录路径。
 */
export function accountStateDir(accountId) {
  const base = join(stateDir(), 'accounts')
  if (accountId && (!/^[\w.-]+$/.test(accountId) || /^\.+$/.test(accountId))) {
    throw new Error('账号目录无效')
  }
  return accountId ? join(base, accountId) : stateDir()
}

/**
 * 某账号的凭据路径。
 * @param {string} [accountId] - 账号 id。
 * @returns {string} 文件路径。
 */
export function accountCredentialsPath(accountId) {
  return join(accountStateDir(accountId), 'credentials.json')
}

/**
 * 某账号的浏览器 profile 路径。
 * @param {string} [accountId] - 账号 id。
 * @returns {string} 目录路径。
 */
export function accountBrowserProfileDir(accountId) {
  return join(accountStateDir(accountId), 'browser-profile')
}

/**
 * 读已保存的凭据。
 * @returns {{cookies: Array<{name: string, value: string}>, savedAt: string}|undefined} 凭据或 undefined。
 */
export function loadCredentials() {
  try {
    const raw = readFileSync(credentialsPath(), 'utf8')
    const parsed = JSON.parse(raw)
    const unsealed = unsealCredentialPayload(parsed)
    if (!Array.isArray(unsealed?.cookies) || unsealed.cookies.length === 0) return undefined
    return unsealed
  } catch {
    return undefined
  }
}

/**
 * 保存凭据（Windows 下使用 DPAPI 密封存储，权限 0600）。
 * @param {Array<{name: string, value: string}>} cookies - cookie 列表。
 * @param {string} [accountId] - 指定账号目录，留空使用旧版默认位置。
 * @returns {string} 落盘路径。
 */
export function saveCredentials(cookies, accountId) {
  const file = accountCredentialsPath(accountId)
  mkdirSync(dirname(file), { recursive: true })
  const payload = sealCredentialPayload({ savedAt: new Date().toISOString(), cookies })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, JSON.stringify(payload, null, 2), { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
  return file
}

/**
 * 清空登录态（只删凭据，不删浏览器目录——那是下次免扫码的关键）。
 * @returns {boolean} 是否删掉了东西。
 */
export function clearCredentials() {
  clearDpapiCache()
  const file = credentialsPath()
  if (!existsSync(file)) return false
  rmSync(file, { force: true })
  return true
}

/**
 * 判断 cookie 列表是否含核心会话。
 * @param {Array<{name: string, value: string}>} cookies - cookie 列表。
 * @returns {{ok: boolean, missingCore: string[], missingAux: string[]}} 评估。
 */
export function sessionReadiness(cookies) {
  const have = new Set((cookies ?? []).filter(c => typeof c?.value === 'string' && c.value.trim()).map(c => c.name))
  const missingCore = CORE_COOKIE_NAMES.filter(n => !have.has(n))
  const missingAux = FULL_COOKIE_NAMES.filter(n => !have.has(n))
  return { ok: missingCore.length === 0, missingCore, missingAux }
}

/**
 * 把 cookie 列表拼成请求头。
 * @param {Array<{name: string, value: string}>} cookies - cookie 列表。
 * @returns {string} `k=v; k2=v2` 形式。
 */
export function cookieHeaderOf(cookies) {
  return (cookies ?? []).map(c => `${c.name}=${c.value}`).join('; ')
}

/**
 * 找本机 Chromium 系浏览器（Edge 优先：Windows 必装）。
 * @param {object} [env] - 环境变量。
 * @param {string} [platform] - 平台。
 * @returns {string|undefined} 可执行文件路径。
 */
export function findBrowser(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    // 键名带括号，必须用方括号取；'ProgramFiles(x86)' 和 'ProgramFiles' 都要试
    const roots = [
      env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA,
    ].filter(Boolean)
    const rels = [
      ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['Google', 'Chrome', 'Application', 'chrome.exe'],
      ['Chromium', 'Application', 'chrome.exe'],
    ]
    for (const root of roots) {
      for (const rel of rels) {
        const p = join(root, ...rel)
        if (existsSync(p)) return p
      }
    }
    // 直查常见安装位置（环境变量缺失或装在别处时兜底）
    for (const p of [
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    ]) {
      if (existsSync(p)) return p
    }
    return undefined
  }
  if (platform === 'darwin') {
    for (const p of [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]) if (existsSync(p)) return p
    return undefined
  }
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/microsoft-edge', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (existsSync(p)) return p
  }
  return undefined
}

/**
 * 解析 Chromium 的 DevToolsActivePort 文件内容（第一行是调试端口，第二行是浏览器 ws 路径）。
 * @param {string} text - 文件内容。
 * @returns {number} 合法端口；无效返回 0。
 */
export function parseDevToolsPort(text) {
  const first = String(text ?? '').split(/\r?\n/, 1)[0]?.trim() ?? ''
  const port = Number(first)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 0
}

/**
 * 结束本插件拉起的独立浏览器进程树（Windows 用 taskkill /T /F，类 Unix 杀进程组）。
 * 只应传入本插件 spawn 出来的 pid，绝不能对用户日常浏览器使用。
 * @param {number} pid - 子进程 pid。
 * @param {string} [platform] - 平台（测试可注入）。
 * @returns {boolean} 是否发出了结束请求。
 */
export function killBrowserTree(pid, platform = process.platform) {
  const id = Number(pid)
  if (!Number.isInteger(id) || id <= 0) return false
  try {
    if (platform === 'win32') {
      const result = spawnSync('taskkill', ['/PID', String(id), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 5000,
      })
      // 0 = 已结束；128 = 进程已不存在（同样视为清理完成）。
      return !result.error && (result.status === 0 || result.status === 128)
    }
    try {
      process.kill(-id, 'SIGTERM')
      return true
    } catch {
      try { process.kill(id, 'SIGTERM'); return true } catch { return false }
    }
  } catch {
    return false
  }
}

/**
 * 用浏览器扫码登录并抓回会话 cookie。
 *
 * 流程：拉起独立浏览器 → 打开登录页 → 轮询 cookie 直到核心会话齐备（用户完成扫码）
 * → 落盘 → 关闭浏览器。超时则关闭并报错。
 *
 * @param {object} [opts] - 配置。
 * @param {string} [opts.browserPath] - 浏览器路径（缺省自动发现）。
 * @param {number} [opts.port] - 默认为本次浏览器分配独立端口。
 * @param {AbortSignal} [opts.signal] - 用户取消扫码。
 * @param {Function} [opts.persist] - 登录成功后同步保存账号。
 * @param {number} [opts.timeoutMs] - 等待扫码的总时长，默认 180000（3 分钟）。
 * @param {(msg: string) => void} [opts.onProgress] - 进度回调（给人看的）。
 * @param {string} [opts.accountId] - 账号 id：多账号时各用各的 profile 与凭据。
 * @param {object} [opts.env] - 环境变量。
 * @param {string} [opts.platform] - 平台。
 * @returns {Promise<{ok: boolean, message: string, path?: string, cookieCount?: number, missingCore?: string[]}>} 结果。
 */
export async function loginWithBrowser(opts = {}) {
  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  const spawnImpl = opts.spawnImpl ?? spawn
  const listTargetsImpl = opts.listTargetsImpl ?? listTargets
  const CdpClientCtor = opts.CdpClientImpl ?? CdpClient
  const killTree = opts.killTreeImpl ?? killBrowserTree
  const port = opts.port ?? 0
  const verifying = opts.verifyUid != null
  const cancelled = { ok: false, message: verifying ? '已取消验证。' : '已取消扫码登录。' }
  if (opts.signal?.aborted) return cancelled
  const timeoutMs = opts.timeoutMs ?? 180_000
  const say = opts.onProgress ?? (() => {})
  const accountId = opts.accountId

  const browserPath = opts.browserPath || findBrowser(env, platform)
  if (!browserPath) {
    return { ok: false, message: '没找到 Chrome 或 Edge。装一个再用扫码登录，或改用已登录的豆包客户端。' }
  }

  const profile = accountId ? accountBrowserProfileDir(accountId) : browserProfileDir()
  mkdirSync(profile, { recursive: true })
  const endpoint = join(profile, 'DevToolsActivePort')
  const previousEndpoint = !port && existsSync(endpoint) ? readFileSync(endpoint, 'utf8') : ''
  const pagePollMs = Number.isFinite(opts.pagePollMs) && opts.pagePollMs >= 0 ? opts.pagePollMs : 1000
  const cookiePollMs = Number.isFinite(opts.cookiePollMs) && opts.cookiePollMs >= 0 ? opts.cookiePollMs : 2000
  const auxGraceMs = Number.isFinite(opts.auxCookieGraceMs) ? Math.max(0, opts.auxCookieGraceMs) : 6000

  say(`启动浏览器: ${browserPath}`)
  const child = spawnImpl(browserPath, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    LOGIN_URL,
  ], { detached: true, stdio: 'ignore' })
  child.unref()

  const deadline = Date.now() + timeoutMs
  let conn = null
  let stopped = false
  let keepWindow = false
  let stopCalled = false
  const stop = () => {
    if (stopCalled) return
    stopCalled = true
    stopped = true
    conn?.close()
    // Windows 下 Edge/Chrome 启动器会派生渲染/GPU 子进程，普通 child.kill() 只杀启动器；
    // 必须按进程树结束，否则残留窗口会锁住 profile 目录导致下次扫码秒退。只结束本次 spawn 的子进程树。
    if (!keepWindow && child.exitCode === null && child.pid) killTree(child.pid, platform)
  }
  child.once('error', () => { stopped = true })
  child.once('exit', () => { stopped = true; conn?.close() })
  opts.signal?.addEventListener('abort', stop, { once: true })
  const interrupted = () => opts.signal?.aborted ? cancelled : verifying ? { ok: false, message: VERIFY_HINTS.closed } : { ok: false, message: '登录窗口已关闭或启动失败，请重新扫码。' }
  try {
    // 等页面起来
    let page
    let coreReadySince = 0
    while (!stopped && Date.now() < deadline) {
      try {
        const current = port ? '' : (existsSync(endpoint) ? readFileSync(endpoint, 'utf8') : '')
        // 始终尝试读取当前端口；即使内容与上次相同（复用残留浏览器进程），也要探测其 CDP 是否可用。
        const activePort = port || parseDevToolsPort(current) || parseDevToolsPort(previousEndpoint)
        const targets = activePort ? await listTargetsImpl(activePort) : []
        page = targets.find(t => t.type === 'page' && /^https:\/\/(?:[\w-]+\.)*doubao\.com\//i.test(t.url ?? ''))
        if (page) break
      } catch {
        // 浏览器还没开调试口
      }
      await sleep(pagePollMs)
    }
    if (stopped) return interrupted()
    if (!page) {
      return { ok: false, message: `浏览器起来了但没找到豆包页面（${timeoutMs}ms 内）。可能被安全软件拦了调试端口。` }
    }

    conn = new CdpClientCtor(page.webSocketDebuggerUrl)
    await conn.connect()
    // Network.getCookies 是 browser-level 命令，通常不需要 enable；
    // 但部分 Chromium 版本要求先开启 Network domain，否则返回空列表。
    try { await conn.call('Network.enable') } catch { /* 不影响 getCookies */ }
    if (verifying) {
      const status = await waitForManualCheck(conn, { ...opts, deadline })
      keepWindow = status.noChallenge === true
      if (!status.ok || stopped) return stopped ? interrupted() : status
    } else {
      say('已连上页面，请在弹出的浏览器窗口里扫码登录。')
    }

    let cookies = []
    while (!stopped && Date.now() < deadline) {
      try {
        const res = await conn.call('Network.getCookies', { urls: ['https://www.doubao.com', LOGIN_URL] })
        // 核心会话 cookie 可能在 .doubao.com / www.doubao.com / passport.doubao.com
        // 等任意子域，统一收进来（豆包域下才收，绝不收第三方 cookie）。
        const isDoubao = domain => /(^|\.)doubao\.com$/i.test(String(domain ?? '').replace(/^\./, ''))
        cookies = (res?.result?.cookies ?? res?.cookies ?? []).filter(c => isDoubao(c?.domain))
      } catch {
        // 页面导航中会短暂失败
        cookies = []
      }
      if (stopped) return interrupted()
      const ready = sessionReadiness(cookies)
      if (ready.ok) {
        // 核心 cookie 齐了先给页面一个短暂宽限期补齐辅助 cookie，避免直连模式刚登录就因缺 ttwid/s_v_web_id 等被判风控；
        // 宽限期内仍不齐也照常保存核心登录态（不阻塞扫码成功）。
        if (!coreReadySince) coreReadySince = Date.now()
        if (ready.missingAux.length === 0 || Date.now() - coreReadySince >= auxGraceMs) {
          const pairs = cookies.map(({ name, value }) => ({ name, value }))
          const saved = opts.persist ? opts.persist(pairs) : { path: saveCredentials(pairs, accountId) }
          return { ok: true, message: '扫码登录成功，凭据已保存。', cookieCount: pairs.length, ...saved }
        }
      }
      await sleep(cookiePollMs)
    }

    if (stopped) return interrupted()
    if (verifying) return { ok: false, message: '未确认人工验证完成，原登录状态保持不变。' }
    const ready = sessionReadiness(cookies)
    return {
      ok: false,
      message: `等待扫码超时（${Math.round(timeoutMs / 1000)}s）。${ready.missingCore.length ? '缺核心会话 cookie: ' + ready.missingCore.join(', ') : ''}`,
      missingCore: ready.missingCore,
    }
  } finally {
    opts.signal?.removeEventListener('abort', stop)
    stop()
  }
}

/** 人工验证与扫码共用独立窗口。只允许更新本次选中的同一账号。 */
export async function openVerifyBrowser(opts = {}, launch = loginWithBrowser) {
  if (opts.signal?.aborted) return { ok: false, message: '已取消验证。' }
  const uid = cookies => cookies.find(c => c.name === 'uid_tt')?.value
  const current = () => uid(readAccountCookies(opts.accountId))
  const verifyUid = current()
  if (!verifyUid) return { ok: false, message: '没有可验证的登录信息，请先扫码登录。' }
  return launch({
    ...opts, port: 0, verifyUid,
    persist(pairs) {
      if (opts.signal?.aborted) return { ok: false, message: '已取消验证。' }
      if (!sessionReadiness(pairs).ok) return { ok: false, message: '登录信息不完整，请重新扫码。' }
      if (current() !== verifyUid || uid(pairs) !== verifyUid) {
        return { ok: false, message: '验证账号发生变化，未覆盖原登录信息。' }
      }
      saveCredentials(pairs, opts.accountId)
      return { ok: true, message: '验证提示已关闭，已同步当前账号。请先确认豆包能正常回复，再结束本地冷却。' }
    },
  })
}

/**
 * 读某账号已保存的 cookie 对。
 * @param {string} accountId - 账号 id。
 * @returns {Array<{name: string, value: string}>} cookie 对（没有则空数组）。
 */
export function readAccountCookies(accountId) {
  try {
    const parsed = unsealCredentialPayload(JSON.parse(readFileSync(accountCredentialsPath(accountId), 'utf8')))
    return Array.isArray(parsed?.cookies) ? parsed.cookies : []
  } catch {
    return []
  }
}

/**
 * 统一取 cookie：账号池优先 → 已保存的扫码凭据 → 借客户端页面。
 * @param {object} opts - 依赖。
 * @param {() => Promise<string>} [opts.fromClient] - 从客户端页面取 cookie 的回调。
 * @param {() => object|undefined} [opts.fromPool] - 从账号池取（返回 {header, account}）。
 * @returns {Promise<{header: string, source: 'pool'|'saved'|'client', account?: object, ready: boolean}>} cookie 头与来源。
 */
export async function resolveCookieHeader({ fromClient, fromPool } = {}) {
  // 账号池优先（多账号时由调用方挑额度最多的）
  if (typeof fromPool === 'function') {
    const pooled = fromPool()
    if (pooled?.blocked) return pooled
    if (pooled?.header) return { ...pooled, source: pooled.source ?? 'pool', ready: true }
  }
  const saved = loadCredentials()
  if (saved) {
    const ready = sessionReadiness(saved.cookies)
    if (ready.ok) return { header: cookieHeaderOf(saved.cookies), source: 'saved', ready: true }
  }
  if (fromClient) {
    const header = await fromClient()
    const pairs = String(header ?? '').split(';').map(part => {
      const eq = part.indexOf('=')
      return eq > 0 ? { name: part.slice(0, eq).trim(), value: part.slice(eq + 1) } : null
    })
    return { header, source: 'client', ready: sessionReadiness(pairs).ok }
  }
  return { header: '', source: 'saved', ready: false }
}

/**
 * @param {number} ms - 毫秒。
 * @returns {Promise<void>} 定时结束。
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

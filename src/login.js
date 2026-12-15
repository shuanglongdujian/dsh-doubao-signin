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
import { spawn } from 'node:child_process'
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
  const port = opts.port ?? 0
  const cancelled = { ok: false, message: '已取消扫码登录。' }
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

  say(`启动浏览器: ${browserPath}`)
  const child = spawn(browserPath, [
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
  const stop = () => {
    stopped = true
    conn?.close()
    if (!child.killed) child.kill()
  }
  child.once('error', () => { stopped = true })
  child.once('exit', () => { stopped = true; conn?.close() })
  opts.signal?.addEventListener('abort', stop, { once: true })
  const interrupted = () => opts.signal?.aborted ? cancelled : { ok: false, message: '登录窗口已关闭或启动失败，请重新扫码。' }
  try {
    // 等页面起来
    let page
    while (!stopped && Date.now() < deadline) {
      try {
        const current = port ? '' : readFileSync(endpoint, 'utf8')
        const activePort = port || (current !== previousEndpoint && Number(current.split('\n')[0]))
        const targets = activePort ? await listTargets(activePort) : []
        page = targets.find(t => t.type === 'page' && /^https:\/\/(?:[\w-]+\.)*doubao\.com\//i.test(t.url ?? ''))
        if (page) break
      } catch {
        // 浏览器还没开调试口
      }
      await sleep(1000)
    }
    if (stopped) return interrupted()
    if (!page) {
      return { ok: false, message: `浏览器起来了但没找到豆包页面（${timeoutMs}ms 内）。可能被安全软件拦了调试端口。` }
    }

    conn = new CdpClient(page.webSocketDebuggerUrl)
    await conn.connect()
    // Network.getCookies 是 browser-level 命令，通常不需要 enable；
    // 但部分 Chromium 版本要求先开启 Network domain，否则返回空列表。
    try { await conn.call('Network.enable') } catch { /* 不影响 getCookies */ }
    say('已连上页面，请在弹出的浏览器窗口里用抖音 App 扫码登录')

    // 轮询 cookie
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
      if (sessionReadiness(cookies).ok) {
        const pairs = cookies.map(({ name, value }) => ({ name, value }))
        const saved = opts.persist ? opts.persist(pairs) : { path: saveCredentials(pairs, accountId) }
        return { ok: true, message: '扫码登录成功，凭据已保存。', cookieCount: pairs.length, ...saved }
      }
      await sleep(2000)
    }

    if (stopped) return interrupted()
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

/**
 * 打开独立浏览器供人工过风控滑块 / 人机验证，通过后自动回写最新 Cookie 与网页指纹。
 *
 * 与 `loginWithBrowser` 共享独立 profile，不触碰豆包桌面客户端；绝不自动识别或绕过验证码，
 * 仅在人工完成验证（验证码弹层消失或用户关窗完成验证）后收集已同步的新会话状态。
 *
 * @param {object} [opts] - 配置 `{ port, timeoutMs, accountId, targetUrl, onProgress, browserPath }`。
 * @returns {Promise<{ok: boolean, message: string, cookieCount?: number, deviceId?: string}>} 结果。
 */
export async function openVerifyBrowser(opts = {}) {
  const env = opts.env ?? process.env
  const platform = opts.platform ?? process.platform
  const port = opts.port ?? 9336
  const timeoutMs = opts.timeoutMs ?? 180_000
  const say = opts.onProgress ?? (() => {})
  const accountId = opts.accountId
  const originalUid = readAccountCookies(accountId).find(c => c.name === 'uid_tt')?.value
  if (opts.signal?.aborted) return { ok: false, message: '已取消验证。' }
  const targetUrl = opts.targetUrl ?? LOGIN_URL

  const browserPath = opts.browserPath || findBrowser(env, platform)
  if (!browserPath) {
    return { ok: false, message: '没找到 Chrome 或 Edge，请先安装其中之一。' }
  }

  const profile = accountId ? accountBrowserProfileDir(accountId) : browserProfileDir()
  mkdirSync(profile, { recursive: true })

  say('正在打开独立验证浏览器窗口，请完成页面滑块或登录验证…')
  const child = spawn(browserPath, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    targetUrl,
  ], { detached: true, stdio: 'ignore' })
  child.unref()

  let childExited = false
  child.once('exit', () => { childExited = true })

  const deadline = Date.now() + timeoutMs
  let conn = null
  let latestCookies = []
  let latestFingerprint = null
  let sawCaptcha = false
  const cancel = () => {
    childExited = true
    conn?.close()
    if (!child.killed) child.kill()
  }
  child.once('error', () => { childExited = true })
  opts.signal?.addEventListener('abort', cancel, { once: true })

  const isDoubaoDomain = domain => /(^|\.)doubao\.com$/i.test(String(domain ?? '').replace(/^\./, ''))
  const persistVerifySnapshot = cookies => {
    if (opts.signal?.aborted) return false
    const ready = sessionReadiness(cookies)
    if (!ready.ok) return false
    const currentUid = readAccountCookies(accountId).find(c => c.name === 'uid_tt')?.value
    const verifiedUid = cookies.find(c => c.name === 'uid_tt')?.value
    if (currentUid !== originalUid || (originalUid && originalUid !== verifiedUid)) {
      throw new Error('验证窗口与原账号不一致，请在登录页重新扫码。')
    }
    const pairs = cookies.map(c => ({ name: c.name, value: c.value }))
    saveCredentials(pairs, accountId)
    return true
  }

  try {
    let page
    while (Date.now() < deadline && !childExited) {
      try {
        const targets = await listTargets(port)
        page = targets.find(t => t.type === 'page' && /doubao\.com/.test(t.url ?? ''))
        if (page) break
      } catch { /* 启动中 */ }
      await sleep(900)
    }
    if (!page) {
      return { ok: false, message: '验证窗口未连接（可能被端口占用或被关闭）。' }
    }

    conn = new CdpClient(page.webSocketDebuggerUrl)
    await conn.connect()
    try { await conn.call('Network.enable') } catch {}

    const { FINGERPRINT_SCHEMA, identityFromUrl, saveFingerprint, validateIdentity } = await import('./browser-fingerprint.js')
    say('验证页面已打开：如有滑块请手工完成；完成后关闭浏览器窗口或等待自动检测通过。')

    while (Date.now() < deadline && !childExited) {
      try {
        const ckRes = await conn.call('Network.getCookies', { urls: ['https://www.doubao.com', targetUrl] })
        const list = (ckRes?.result?.cookies ?? ckRes?.cookies ?? []).filter(c => isDoubaoDomain(c?.domain))
        if (list.length > 0) latestCookies = list

        const probeJson = await conn.evaluate(`(() => {
          try {
            const isVis = el => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 8 && r.height > 8; };
            const captcha = Boolean(Array.from(document.querySelectorAll('[class*="captcha"], [id*="captcha"], [class*="secsdk"], iframe[src*="captcha"]')).find(isVis));
            const composer = Boolean(isVis(document.querySelector('.ProseMirror') || document.querySelector('[contenteditable="true"]')));
            const urls = performance.getEntriesByType('resource').map(e => e.name).slice(-80);
            const ua = navigator.userAgent || '';
            return JSON.stringify({ captcha, composer, urls, ua });
          } catch { return '{}' }
        })()`).catch(() => '{}')

        const probe = JSON.parse(probeJson || '{}')
        for (const u of probe.urls ?? []) {
          const ident = identityFromUrl(u)
          if (ident && validateIdentity(ident.query).ok) {
            latestFingerprint = {
              schema: FINGERPRINT_SCHEMA,
              capturedAt: new Date().toISOString(),
              query: ident.query,
              userAgent: probe.ua || '',
              referer: targetUrl,
            }
            break
          }
        }
        if (probe.captcha) {
          sawCaptcha = true
          say('检测到人机滑块验证框，请在浏览器窗口中手工完成验证…')
        } else if (sawCaptcha && probe.composer && sessionReadiness(latestCookies).ok) {
          if (!persistVerifySnapshot(latestCookies)) break
          if (latestFingerprint) saveFingerprint(latestFingerprint)
          return {
            ok: true,
            message: `人机验证已通过，已同步 ${latestCookies.length} 个 Cookie 与网页指纹。`,
            cookieCount: latestCookies.length,
            ...(latestFingerprint?.query?.device_id ? { deviceId: latestFingerprint.query.device_id } : {}),
          }
        }
      } catch {
        // 用户关闭窗口或导航刷新
        break
      }
      await sleep(1500)
    }

    if (persistVerifySnapshot(latestCookies)) {
      if (latestFingerprint) saveFingerprint(latestFingerprint)
      return {
        ok: true,
        message: `验证窗口已同步最新会话（${latestCookies.length} 个 Cookie）。`,
        cookieCount: latestCookies.length,
        ...(latestFingerprint?.query?.device_id ? { deviceId: latestFingerprint.query.device_id } : {}),
      }
    }
    return { ok: false, message: '未获取到完整登录态 Cookie，请确认已在验证窗口完成登录与滑块验证。' }
  } finally {
    opts.signal?.removeEventListener('abort', cancel)
    cancel()
  }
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

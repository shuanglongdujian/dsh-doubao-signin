/**
 * Muse（muse.ai）多账号池与 48 小时会话续期管理。
 *
 * 与 Doubao 主账号池分离存储（`<DSH_HOME>/doubao-signin/muse-accounts.json`），
 * 仅处理 Muse 会话所需的 `hatch_sess`、`hatch_vml`、`hatch_native_auth_device`、`hatch_gw` Cookie，
 * 支持任意格式导入（Cookie 请求头 / Chrome 导出 JSON 数组 / 键值对象），
 * 并支持通过 `/api/session` + `/api/hatch/vm/wake` 续签会话与唤醒云端 VM。
 * 凭据以 JSON 明文保存在本地文件，依赖 `0o600` 文件权限（POSIX ACL）限制为仅当前用户可读写，
 * Windows 下继承用户私有 `%USERPROFILE%\.dsh` 目录的 NTFS ACL。
 *
 * @module src/muse-store.js
 */
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { museFetch } from './muse-net.js'

/** 决定 Muse 会话有效性的三条核心 Cookie（`hatch_gw` 为可选路由缓存）。 */
export const MUSE_ESSENTIAL_COOKIES = ['hatch_sess', 'hatch_vml', 'hatch_native_auth_device']

/** `hatch_vml` 固定寿命约 48 小时，缺少真实过期时间时按此窗口估算。 */
export const MUSE_VML_TTL_SEC = 2 * 86400

export const MUSE_ORIGIN = 'https://muse.ai'
export const MUSE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

/**
 * 默认 Muse 账号池落盘路径（`<DSH_HOME>/doubao-signin/muse-accounts.json`）。
 * @returns {string} 绝对路径。
 */
export function defaultMuseAccountsPath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'muse-accounts.json')
}

function posInt(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined
}

/**
 * 计算 Muse 核心 Cookie 中最早到期的 unix 秒数。
 * @param {Record<string, number>} [cookiesExp] - Cookie 过期时间映射。
 * @returns {number|undefined} 最早过期时间。
 */
export function minMuseExpiry(cookiesExp) {
  if (!cookiesExp || typeof cookiesExp !== 'object') return undefined
  const essentialVals = []
  for (const name of MUSE_ESSENTIAL_COOKIES) {
    const v = posInt(cookiesExp[name])
    if (v) essentialVals.push(v)
  }
  if (essentialVals.length) return Math.min(...essentialVals)
  const anyVals = []
  for (const raw of Object.values(cookiesExp)) {
    const v = posInt(raw)
    if (v) anyVals.push(v)
  }
  return anyVals.length ? Math.min(...anyVals) : undefined
}

/**
 * 推算 Muse 账号的实际失效时间（优先 `hatch_vml`，其次 `baseTs + 48h`）。
 * @param {Record<string, number>} [cookiesExp] - Cookie 过期时间映射。
 * @param {number} [baseTs] - 导入/同步时间戳（unix 秒）。
 * @returns {number|undefined} unix 秒数。
 */
export function resolveMuseExpiry(cookiesExp, baseTs) {
  const vml = posInt(cookiesExp?.hatch_vml)
  if (vml) return vml
  if (posInt(baseTs)) return Math.trunc(baseTs) + MUSE_VML_TTL_SEC
  return minMuseExpiry(cookiesExp)
}

/**
 * 把任意文本/JSON 输入解析为 Muse `{ cookies, cookiesExp }`。
 * 支持：Cookie 请求头字符串、JSON Cookie 数组（Chrome/EditThisCookie 导出）、JSON 对象（含 `{ cookies, cookies_exp }`）。
 * @param {string|object|Array} input - 原始输入。
 * @returns {{cookies: Record<string, string>, cookiesExp: Record<string, number>, missingEssential: string[]}} 解析结果。
 */
export function parseMuseCookieInput(input) {
  const cookies = {}
  const cookiesExp = {}

  const acceptPair = (name, value, exp) => {
    const k = String(name ?? '').trim()
    const v = String(value ?? '').trim()
    if (!k || !v) return
    cookies[k] = v
    const e = posInt(exp)
    if (e) cookiesExp[k] = e
  }

  const walkObj = obj => {
    if (!obj || typeof obj !== 'object') return
    if (Array.isArray(obj)) {
      for (const item of obj) {
        if (!item || typeof item !== 'object') continue
        const domain = String(item.domain ?? '').toLowerCase()
        if (domain && !domain.includes('muse.ai')) continue
        acceptPair(item.name, item.value, item.expirationDate ?? item.expires)
      }
      return
    }
    if (obj.cookies && typeof obj.cookies === 'object') {
      const expMap = obj.cookiesExp ?? obj.cookies_exp ?? {}
      for (const [k, v] of Object.entries(obj.cookies)) {
        if (v && typeof v === 'object' && 'value' in v) {
          acceptPair(k, v.value, v.expires ?? expMap[k])
        } else {
          acceptPair(k, v, expMap[k])
        }
      }
      return
    }
    if ('name' in obj && 'value' in obj) {
      acceptPair(obj.name, obj.value, obj.expirationDate ?? obj.expires)
      return
    }
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === 'object' && 'value' in v) {
        acceptPair(k, v.value, v.expires)
      } else if (typeof v === 'string' || typeof v === 'number') {
        acceptPair(k, v)
      }
    }
  }

  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) {
      return { cookies, cookiesExp, missingEssential: [...MUSE_ESSENTIAL_COOKIES] }
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        walkObj(JSON.parse(trimmed))
      } catch {
        // 回落按 Cookie 请求头拆解
      }
    }
    if (!Object.keys(cookies).length) {
      const stripped = trimmed.replace(/^cookie\s*:\s*/i, '')
      for (const part of stripped.split(/[;\n\r]+/)) {
        const idx = part.indexOf('=')
        if (idx <= 0) continue
        const name = part.slice(0, idx).trim()
        const value = part.slice(idx + 1).trim()
        if (/^(?:path|domain|expires|max-age|samesite|secure|httponly)$/i.test(name)) continue
        acceptPair(name, value)
      }
    }
  } else {
    walkObj(input)
  }

  const missingEssential = MUSE_ESSENTIAL_COOKIES.filter(name => !cookies[name])
  return { cookies, cookiesExp, missingEssential }
}

function formatCookieHeader(cookies) {
  return Object.entries(cookies || {})
    .filter(([k, v]) => k && v)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

function parseSetCookies(headers) {
  const updates = {}
  const expUpdates = {}
  let lines = []
  if (headers && typeof headers.getSetCookie === 'function') {
    lines = headers.getSetCookie()
  } else if (headers && typeof headers.get === 'function') {
    const raw = headers.get('set-cookie')
    if (raw) lines = [raw]
  }
  for (const line of lines) {
    const parts = String(line).split(';')
    const kv = parts.shift() || ''
    const eq = kv.indexOf('=')
    if (eq <= 0) continue
    const name = kv.slice(0, eq).trim()
    const value = kv.slice(eq + 1).trim()
    if (!name || !value) continue
    updates[name] = value
    for (const attr of parts) {
      const [ak, ...av] = attr.split('=')
      const key = String(ak ?? '').trim().toLowerCase()
      const val = av.join('=').trim()
      if (key === 'max-age') {
        const sec = Number(val)
        if (Number.isFinite(sec) && sec > 0) expUpdates[name] = Math.trunc(Date.now() / 1000 + sec)
      } else if (key === 'expires' && !expUpdates[name]) {
        const ts = Date.parse(val)
        if (Number.isFinite(ts) && ts > 0) expUpdates[name] = Math.trunc(ts / 1000)
      }
    }
  }
  return { updates, expUpdates }
}

/**
 * 轻量误差类型，区分可判定凭证失效（401）与网络/区域临时阻断。
 */
export class MuseSessionAuthError extends Error {
  constructor(message) {
    super(message)
    this.name = 'MuseSessionAuthError'
    this.code = 'MUSE_AUTH_ERROR'
  }
}

function combineSignals(parentSignal, timeoutMs) {
  const timeoutSig = AbortSignal.timeout(timeoutMs)
  if (!parentSignal || typeof parentSignal.addEventListener !== 'function') return timeoutSig
  try {
    return AbortSignal.any([parentSignal, timeoutSig])
  } catch {
    const ctrl = new AbortController()
    if (parentSignal.aborted) {
      ctrl.abort(parentSignal.reason)
      return ctrl.signal
    }
    const onParent = () => ctrl.abort(parentSignal.reason)
    const onTimeout = () => ctrl.abort(timeoutSig.reason)
    parentSignal.addEventListener('abort', onParent, { once: true })
    timeoutSig.addEventListener('abort', onTimeout, { once: true })
    return ctrl.signal
  }
}

/**
 * 直连 `muse.ai/api/session` 续签 `hatch_vml` (+48h) / `hatch_sess` (+30d)，并按需唤醒云端 VM。
 * @param {Record<string, string>} cookies - 当前 Cookie。
 * @param {Record<string, number>} [cookiesExp] - 当前过期时间映射。
 * @param {{ wakeVm?: boolean, fetchImpl?: Function, signal?: AbortSignal, timeoutMs?: number }} [opts] - 选项。
 * @returns {Promise<object>} 续签结果与更新后 Cookie。
 */
export async function renewMuseSessionHttp(cookies, cookiesExp = {}, opts = {}) {
  const { wakeVm = true, fetchImpl = museFetch, signal, timeoutMs = 10_000, proxy = '' } = opts
  const nextCookies = { ...(cookies || {}) }
  const nextExp = { ...(cookiesExp || {}) }
  const makeHeaders = () => ({
    'user-agent': MUSE_USER_AGENT,
    origin: MUSE_ORIGIN,
    referer: `${MUSE_ORIGIN}/thread/new`,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
    cookie: formatCookieHeader(nextCookies),
  })

  let res
  try {
    res = await fetchImpl(`${MUSE_ORIGIN}/api/session`, {
      method: 'GET',
      headers: makeHeaders(),
      redirect: 'manual',
      proxy,
      timeoutMs,
      signal: combineSignals(signal, timeoutMs),
    })
  } catch (err) {
    throw new Error(`/api/session 网络请求失败（${err?.message ?? err}）；请检查网络/代理后重试`)
  }

  if (res.status === 401) {
    throw new MuseSessionAuthError('Muse 会话认证失效（HTTP 401），请重新登录或导入最新 Cookie')
  }
  if (res.status !== 200) {
    const hint = res.status === 403
      ? '访问被拒绝，请检查当前出口地区/代理；暂不能据此判定 Cookie 失效'
      : `上游返回 HTTP ${res.status}，请稍后重试`
    throw new Error(`/api/session ${hint}`)
  }

  let sessionJson
  try {
    sessionJson = await res.json()
  } catch {
    throw new Error('/api/session HTTP 200 未返回有效 JSON；会话状态未确认')
  }
  if (!sessionJson || typeof sessionJson !== 'object' || sessionJson.status !== 'assigned') {
    throw new Error(`/api/session 状态未就绪（status=${sessionJson?.status ?? 'unknown'}）`)
  }

  const parsed = parseSetCookies(res.headers)
  Object.assign(nextCookies, parsed.updates)
  Object.assign(nextExp, parsed.expUpdates)

  const vmId = sessionJson.vm_id ?? undefined
  let vmState = sessionJson.vm_state ?? undefined
  let wakeRequested = false
  let wakeOk = vmState === 'RUNNING'

  if (wakeVm && vmId && vmState !== 'DISABLED') {
    try {
      const wakeRes = await fetchImpl(`${MUSE_ORIGIN}/api/hatch/vm/wake`, {
        method: 'POST',
        headers: { ...makeHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({
          vm_id: vmId,
          retry_count: 0,
          connect_attempt_id: randomUUID(),
        }),
        signal: combineSignals(signal, Math.min(8_000, timeoutMs)),
      })
      wakeRequested = wakeRes.status === 200
      if (wakeRequested) {
        const verifyRes = await fetchImpl(`${MUSE_ORIGIN}/api/session`, {
          method: 'GET',
          headers: makeHeaders(),
          redirect: 'manual',
          signal: combineSignals(signal, Math.min(8_000, timeoutMs)),
        })
        if (verifyRes.status === 200) {
          const verified = await verifyRes.json().catch(() => null)
          if (verified?.status === 'assigned') {
            vmState = verified.vm_state || vmState
            wakeOk = vmState === 'RUNNING'
          }
          const verifyCookies = parseSetCookies(verifyRes.headers)
          Object.assign(nextCookies, verifyCookies.updates)
          Object.assign(nextExp, verifyCookies.expUpdates)
        }
      }
    } catch {
      // VM 唤醒超时不覆盖 session 本身的 assigned 状态
    }
  }

  return {
    ok: true,
    status: sessionJson.status,
    vmId,
    vmState,
    wakeRequested,
    wakeOk,
    cookies: nextCookies,
    cookiesExp: nextExp,
  }
}

function readJsonSafe(filePath, fallback) {
  if (!filePath || !existsSync(filePath)) return fallback
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeAtomicJson(filePath, value) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.muse-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.json`)
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, filePath)
    try { chmodSync(filePath, 0o600) } catch { /* Windows 等不支持完整 POSIX mode 的平台忽略 */ }
  } finally {
    if (existsSync(tmp)) {
      try { unlinkSync(tmp) } catch { /* ignore */ }
    }
  }
}

/**
 * 创建 Muse 多账号存储管理器。
 * @param {object} [opts] - `{ filePath, persist }`。
 * @returns {object} 账号池控制器。
 */
export function createMuseStore(opts = {}) {
  const persist = opts.persist !== false
  const filePath = opts.filePath ?? defaultMuseAccountsPath()
  let accounts = persist ? readJsonSafe(filePath, []) : []
  if (!Array.isArray(accounts)) accounts = []

  // 启动时校准存在 hatch_vml 的真实到期时间
  for (const acc of accounts) {
    if (acc && typeof acc === 'object') {
      const vml = posInt(acc.cookiesExp?.hatch_vml)
      if (vml) acc.expiresAt = vml
    }
  }

  let stickyId = null
  let stickyCount = 0

  const save = () => {
    if (!persist) return
    try {
      writeAtomicJson(filePath, accounts)
    } catch {
      // 持久化失败不阻断内存态调用
    }
  }

  const sanitize = acc => {
    const exp = acc.cookiesExp ?? {}
    const vml = posInt(exp.hatch_vml)
    return {
      id: acc.id,
      label: acc.label,
      cookieCount: Object.keys(acc.cookies ?? {}).length,
      essentialOk: MUSE_ESSENTIAL_COOKIES.every(name => Boolean(acc.cookies?.[name])),
      missingEssential: MUSE_ESSENTIAL_COOKIES.filter(name => !acc.cookies?.[name]),
      expiresAt: vml ?? acc.expiresAt ?? null,
      expiresEstimated: !vml,
      enabled: acc.enabled !== false,
      ok: acc.ok ?? null,
      note: acc.note ?? '',
      vmId: acc.vmId ?? null,
      vmState: acc.vmState ?? null,
      createdAt: acc.createdAt,
      lastUsed: acc.lastUsed ?? null,
      lastKeepalive: acc.lastKeepalive ?? null,
      syncedAt: acc.syncedAt ?? null,
      useCount: acc.useCount ?? 0,
    }
  }

  return {
    filePath,
    listAccounts: () => accounts.map(sanitize),
    getRawAccount: id => accounts.find(a => a.id === id) ?? null,
    hasUsableAccount: () => accounts.some(a => a.enabled !== false && MUSE_ESSENTIAL_COOKIES.every(n => Boolean(a.cookies?.[n]))),
    addOrUpdateAccount({ cookies, cookiesExp = {}, label = '', id } = {}) {
      if (!cookies || typeof cookies !== 'object' || !Object.keys(cookies).length) {
        throw new Error('未解析到有效 Muse Cookie，请至少包含 hatch_sess / hatch_vml / hatch_native_auth_device')
      }
      const now = Math.trunc(Date.now() / 1000)
      const cleanExp = {}
      for (const [k, v] of Object.entries(cookiesExp || {})) {
        const n = posInt(v)
        if (n) cleanExp[k] = n
      }
      const cleanLabel = String(label ?? '').trim()
      const existing = id
        ? accounts.find(a => a.id === id)
        : (cleanLabel ? accounts.find(a => a.label === cleanLabel) : undefined)
      if (existing) {
        existing.cookies = { ...existing.cookies, ...cookies }
        existing.cookiesExp = { ...existing.cookiesExp, ...cleanExp }
        existing.expiresAt = resolveMuseExpiry(existing.cookiesExp, now)
        existing.enabled = true
        existing.ok = true
        existing.note = ''
        existing.syncedAt = now
        save()
        return sanitize(existing)
      }
      const newId = randomUUID().replaceAll('-', '').slice(0, 12)
      const acc = {
        id: newId,
        label: cleanLabel || `muse-${newId.slice(0, 6)}`,
        cookies: { ...cookies },
        cookiesExp: cleanExp,
        expiresAt: resolveMuseExpiry(cleanExp, now),
        enabled: true,
        ok: true,
        note: '',
        vmId: null,
        vmState: null,
        createdAt: now,
        lastUsed: null,
        lastKeepalive: null,
        syncedAt: now,
        useCount: 0,
      }
      accounts.push(acc)
      save()
      return sanitize(acc)
    },
    deleteAccount(id) {
      const before = accounts.length
      accounts = accounts.filter(a => a.id !== id)
      if (accounts.length !== before) {
        if (stickyId === id) { stickyId = null; stickyCount = 0 }
        save()
        return true
      }
      return false
    },
    setEnabled(id, enabled) {
      const acc = accounts.find(a => a.id === id)
      if (!acc) return null
      acc.enabled = Boolean(enabled)
      if (!acc.enabled && stickyId === id) { stickyId = null; stickyCount = 0 }
      save()
      return sanitize(acc)
    },
    pickAccount({ preferredId, excludeIds, recordUse = true } = {}) {
      const blocked = new Set(excludeIds ? [...excludeIds] : [])
      let pool = accounts.filter(a => a.enabled !== false && Object.keys(a.cookies ?? {}).length > 0 && !blocked.has(a.id))
      if (!pool.length) return null
      const healthy = pool.filter(a => a.ok !== false)
      if (healthy.length) pool = healthy

      const pref = preferredId || stickyId
      if (pref) {
        const found = pool.find(a => a.id === pref)
        if (found && (found.id !== stickyId || stickyCount < 15)) {
          stickyId = found.id
          stickyCount = found.id === stickyId ? stickyCount + 1 : 1
          if (recordUse) {
            found.lastUsed = Date.now()
            found.useCount = (found.useCount ?? 0) + 1
            save()
          }
          return found
        }
      }

      pool.sort((a, b) => (a.lastUsed ?? 0) - (b.lastUsed ?? 0) || (a.useCount ?? 0) - (b.useCount ?? 0))
      const chosen = pool[0]
      stickyId = chosen.id
      stickyCount = 1
      if (recordUse) {
        chosen.lastUsed = Date.now()
        chosen.useCount = (chosen.useCount ?? 0) + 1
        save()
      }
      return chosen
    },
    updateAccountCookies(id, cookies, cookiesExp = {}) {
      const acc = accounts.find(a => a.id === id)
      if (!acc) return null
      const now = Math.trunc(Date.now() / 1000)
      acc.cookies = { ...acc.cookies, ...(cookies || {}) }
      for (const [k, v] of Object.entries(cookiesExp || {})) {
        const n = posInt(v)
        if (n) acc.cookiesExp[k] = n
      }
      acc.expiresAt = resolveMuseExpiry(acc.cookiesExp, now)
      acc.syncedAt = now
      save()
      return sanitize(acc)
    },
    markAccountStatus(id, { ok, note, vmId, vmState, keepalive } = {}) {
      const acc = accounts.find(a => a.id === id)
      if (!acc) return null
      const now = Math.trunc(Date.now() / 1000)
      if (ok !== undefined) acc.ok = ok
      if (note !== undefined) acc.note = String(note)
      if (vmId !== undefined) acc.vmId = vmId
      if (vmState !== undefined) acc.vmState = vmState
      if (keepalive) acc.lastKeepalive = now
      save()
      return sanitize(acc)
    },
    async keepaliveAccount(id, opts = {}) {
      const acc = accounts.find(a => a.id === id)
      if (!acc) throw new Error(`未找到 Muse 账号: ${id}`)
      try {
        const res = await renewMuseSessionHttp(acc.cookies, acc.cookiesExp, opts)
        acc.cookies = res.cookies
        acc.cookiesExp = res.cookiesExp
        const now = Math.trunc(Date.now() / 1000)
        acc.expiresAt = resolveMuseExpiry(acc.cookiesExp, now)
        acc.vmId = res.vmId ?? acc.vmId
        acc.vmState = res.vmState ?? acc.vmState
        acc.ok = true
        acc.note = res.vmState ? `VM=${res.vmState}` : '续签成功'
        acc.lastKeepalive = now
        acc.syncedAt = now
        save()
        return { ok: true, account: sanitize(acc), vmState: res.vmState, wakeOk: res.wakeOk }
      } catch (err) {
        if (err instanceof MuseSessionAuthError) {
          acc.ok = false
          acc.note = err.message
          save()
        } else {
          acc.note = err?.message ?? String(err)
          save()
        }
        return { ok: false, error: err?.message ?? String(err), authError: err instanceof MuseSessionAuthError, account: sanitize(acc) }
      }
    },
  }
}

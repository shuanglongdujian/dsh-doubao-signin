/**
 * Meta Muse 直连纯模型反代模块（Muse Code OAuth Device Flow + `https://api.meta.ai/v1`）。
 *
 * 与 Qoder / WorkBuddy / Codex / `muse-cc` 完全同款的无状态直连机制：
 * 1. 通过 RFC 8628 OAuth Device Flow (`https://auth.meta.com/oidc/device/authorization/`)
 *    让用户在浏览器授权自己的 Meta/Muse 账号，无需安装额外 CLI；
 * 2. 用获取到的 OAuth token (`dca:...`) 调用 `POST https://api.meta.ai/muse-code/key`
 *    签发长期有效的 Model API Key (`LLM|...`)；
 * 3. 也自动兼容同步本机 `muse login` 落盘的 `~/.config/muse/auth.json`、环境变量
 *    `MUSE_API_KEY` / `META_API_KEY` / `MODEL_API_KEY` 或手动导入的 `LLM|...` 密钥；
 * 4. 所有文本对话、工具调用、推理思考与生图请求直连 `https://api.meta.ai/v1`（OpenAI 兼容接口），
 *    **不走 Hatch VM、不在 `muse.ai` 网页端产生任何对话框**。
 *
 * @module src/muse-direct.js
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { defaultMediaDir, detectMediaExtension } from './media.js'
import { museRequest, museRequestStream } from './muse-net.js'

export const META_OAUTH_CLIENT_ID = '1031625952748946'
export const META_DEVICE_CODE_URL = 'https://auth.meta.com/oidc/device/authorization/'
export const META_DEVICE_TOKEN_URL = 'https://auth.meta.com/oidc/device/token/'
export const META_MUSE_KEY_URL = 'https://api.meta.ai/muse-code/key'
export const META_API_BASE_URL = 'https://api.meta.ai/v1'
export const META_API_VERSION = '1.0.0'
export const META_DIRECT_USER_AGENT = 'muse-code/1.0.0'

/**
 * Meta Model API (`https://api.meta.ai/v1`) 静态模型目录（在线 `/v1/models` 不可达时的兜底清单）。
 */
export const MUSE_DIRECT_MODELS = Object.freeze({
  'muse-spark-1.3-contributor': {
    id: 'muse-spark-1.3-contributor',
    name: 'Muse Spark 1.3 Contributor（直连）',
    desc: 'Meta Model API 纯模型直连（零对话框、原生工具调用与思考链、1M 上下文）',
    contextWindow: 1_048_576,
    defaultForAlias: true,
  },
  'muse-spark-1.3': {
    id: 'muse-spark-1.3',
    name: 'Muse Spark 1.3（直连）',
    desc: 'Meta Model API 旗舰直连模型（零对话框、原生工具调用与思考链、1M 上下文）',
    contextWindow: 1_048_576,
  },
  'muse-spark-1.2-contributor': {
    id: 'muse-spark-1.2-contributor',
    name: 'Muse Spark 1.2 Contributor（直连）',
    desc: 'Meta Model API 直连模型（零对话框）',
    contextWindow: 1_048_576,
  },
  'muse-spark-1.2': {
    id: 'muse-spark-1.2',
    name: 'Muse Spark 1.2（直连）',
    desc: 'Meta Model API 直连模型（零对话框）',
    contextWindow: 1_048_576,
  },
  'muse-spark-1.1': {
    id: 'muse-spark-1.1',
    name: 'Muse Spark 1.1（直连）',
    desc: 'Meta Model API 直连模型（零对话框）',
    contextWindow: 1_048_576,
  },
  'muse-wonder-1.0': {
    id: 'muse-wonder-1.0',
    name: 'Muse Wonder 1.0（直连）',
    desc: 'Meta 复杂长程软件工程旗舰模型（零对话框、1M 上下文）',
    contextWindow: 1_048_576,
  },
  'muse-ember-1.0': {
    id: 'muse-ember-1.0',
    name: 'Muse Ember 1.0（直连）',
    desc: 'Meta 高速低耗执行模型（零对话框）',
    contextWindow: 524_288,
  },
})

export const DEFAULT_MUSE_DIRECT_MODEL = 'muse-spark-1.3-contributor'

/** 判断模型 ID 是否明确为 Meta Model API 直连模型（非 muse-image / muse-video 网页通道）。 */
export function isMuseDirectOnlyModel(model) {
  const id = String(model ?? '').trim().toLowerCase()
  return Boolean(
    id
    && id !== 'muse-spark'
    && id !== 'muse-image'
    && id !== 'muse-video'
    && /^muse-(?:spark|wonder|ember|image-\d)/i.test(id),
  )
}

/** 默认直连账号池落盘路径。 */
export function defaultMuseDirectStorePath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'muse-direct.json')
}

/**
 * 解析本机官方 `muse login` 凭据路径：`$MUSE_AUTH_PATH` -> `$XDG_CONFIG_HOME/muse/auth.json` -> `~/.config/muse/auth.json`。
 * @returns {string} 路径。
 */
export function resolveMuseCliAuthPath() {
  const explicit = String(process.env.MUSE_AUTH_PATH ?? '').trim()
  if (explicit) return explicit
  const xdg = String(process.env.XDG_CONFIG_HOME ?? '').trim()
  if (xdg) return join(xdg, 'muse', 'auth.json')
  const home = homedir()
  return home ? join(home, '.config', 'muse', 'auth.json') : ''
}

/**
 * 读取官方 `muse login` 写入的 `providers.meta.api_key`（`LLM|...` 密钥；绝不误用 `dca:` OAuth 令牌）。
 * @param {string} [authPath] - 凭据路径，默认自动解析。
 * @returns {{ apiKey: string, baseUrl: string, path: string } | null} 读取结果。
 */
export function readMuseCliAuthKey(authPath = resolveMuseCliAuthPath()) {
  const p = String(authPath ?? '').trim()
  if (!p || !existsSync(p)) return null
  try {
    const doc = JSON.parse(readFileSync(p, 'utf8'))
    const meta = doc?.providers?.meta
    const key = String(meta?.api_key ?? '').trim()
    if (!key || /^dca:/i.test(key)) return null
    const baseUrl = String(meta?.api_base_url ?? META_API_BASE_URL).trim().replace(/\/+$/, '') || META_API_BASE_URL
    return { apiKey: key, baseUrl, path: p }
  } catch {
    return null
  }
}

/** 脱敏展示密钥（只露前后各 4 位，绝不泄密）。 */
export function maskMuseApiKey(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  if (s.length <= 10) return `${s.slice(0, 2)}***${s.slice(-2)}`
  return `${s.slice(0, 8)}...${s.slice(-4)}`
}

/**
 * 发起 Meta OAuth 2.0 Device Code 授权请求（与 `muse login` / Qoder / WorkBuddy 同款流程）。
 * @param {object} [opts] - `{ proxy, timeoutMs, signal, requestFn }`。
 * @returns {Promise<{ deviceCode: string, userCode: string, verificationUri: string, verificationUriComplete: string, expiresIn: number, intervalSec: number }>} 授权码信息。
 */
export async function requestMuseDeviceCode(opts = {}) {
  const {
    proxy = '',
    timeoutMs = 15_000,
    signal,
    requestFn = museRequest,
  } = opts
  const res = await requestFn(META_DEVICE_CODE_URL, {
    method: 'POST',
    headers: {
      'user-agent': META_DIRECT_USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
      'x-api-version': META_API_VERSION,
    },
    body: new URLSearchParams({ client_id: META_OAUTH_CLIENT_ID }).toString(),
    proxy,
    timeoutMs,
    signal,
  })
  const text = res.body ? res.body.toString('utf8') : ''
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Meta OAuth 获取授权码失败（HTTP ${res.status}）: ${text.slice(0, 180)}`)
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('Meta OAuth 返回了非 JSON 响应')
  }
  const deviceCode = String(data?.device_code ?? '').trim()
  const userCode = String(data?.user_code ?? '').trim()
  const verificationUri = String(data?.verification_uri ?? 'https://auth.meta.com/oauth/device/').trim()
  const verificationUriComplete = String(
    data?.verification_uri_complete
    || (userCode ? `${verificationUri}${verificationUri.includes('?') ? '&' : '?'}code=${encodeURIComponent(userCode)}` : verificationUri),
  ).trim()
  if (!deviceCode || !userCode) {
    throw new Error('Meta OAuth 响应缺少 device_code 或 user_code')
  }
  return {
    deviceCode,
    userCode,
    verificationUri,
    verificationUriComplete,
    expiresIn: Math.max(60, Number(data?.expires_in) || 600),
    intervalSec: Math.max(2, Number(data?.interval) || 5),
  }
}

/**
 * 轮询一次 Meta OAuth Device Token 接口。
 * @param {object} opts - `{ deviceCode, proxy, timeoutMs, signal, requestFn }`。
 * @returns {Promise<{ status: 'ok'|'pending'|'slow_down'|'expired'|'denied'|'error', accessToken?: string, error?: string }>} 轮询状态。
 */
export async function pollMuseDeviceToken(opts = {}) {
  const {
    deviceCode,
    proxy = '',
    timeoutMs = 15_000,
    signal,
    requestFn = museRequest,
  } = opts
  const res = await requestFn(META_DEVICE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'user-agent': META_DIRECT_USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
      'x-api-version': META_API_VERSION,
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: String(deviceCode ?? ''),
      client_id: META_OAUTH_CLIENT_ID,
    }).toString(),
    proxy,
    timeoutMs,
    signal,
  })
  const text = res.body ? res.body.toString('utf8') : ''
  let data = {}
  try {
    data = JSON.parse(text || '{}')
  } catch {
    data = { error: 'invalid_response', error_description: text.slice(0, 180) }
  }
  if (res.status >= 200 && res.status < 300 && data?.access_token) {
    return { status: 'ok', accessToken: String(data.access_token).trim() }
  }
  const errCode = String(data?.error ?? '').trim()
  if (errCode === 'authorization_pending') return { status: 'pending' }
  if (errCode === 'slow_down') return { status: 'slow_down' }
  if (errCode === 'expired_token') return { status: 'expired', error: '授权码已过期，请重新发起 OAuth 登录' }
  if (errCode === 'access_denied') return { status: 'denied', error: '用户已拒绝授权' }
  return {
    status: 'error',
    error: String(data?.error_description || data?.error || `HTTP ${res.status}`),
  }
}

/**
 * 用 OAuth `access_token` (`dca:...`) 调用 `POST https://api.meta.ai/muse-code/key` 签发直连模型密钥 (`LLM|...`)。
 * 遇到 429/5xx 瞬时限流时自动退避重试（设备码一次性，绝不浪费）。
 * @param {object} opts - `{ accessToken, proxy, timeoutMs, signal, requestFn, sleepFn }`。
 * @returns {Promise<{ apiKey: string, email: string, subscriptionTier: string, isSubsActive: boolean }>} 签发结果。
 */
export async function mintMuseModelApiKey(opts = {}) {
  const {
    accessToken,
    proxy = '',
    timeoutMs = 20_000,
    signal,
    requestFn = museRequest,
    sleepFn = ms => new Promise(r => setTimeout(r, ms)),
  } = opts
  const token = String(accessToken ?? '').trim()
  if (!token) throw new Error('缺少 Meta OAuth access_token')

  let res
  for (let attempt = 0; ; attempt += 1) {
    res = await requestFn(META_MUSE_KEY_URL, {
      method: 'POST',
      headers: {
        'user-agent': META_DIRECT_USER_AGENT,
        accept: 'application/json',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'x-api-version': META_API_VERSION,
      },
      body: JSON.stringify({ onboard: true }),
      proxy,
      timeoutMs,
      signal,
    })
    const transient = res.status === 429 || res.status >= 500
    if (!transient || attempt >= 2) break
    await sleepFn(4000 * (attempt + 1))
  }

  const text = res.body ? res.body.toString('utf8') : ''
  if (res.status < 200 || res.status >= 300) {
    let detail = `HTTP ${res.status} ${text.slice(0, 200)}`
    try {
      const err = JSON.parse(text)
      if (err?.title || err?.detail) {
        detail = [err.title, err.detail].filter(Boolean).join(': ')
        if (err.action_url) detail += `（处理链接: ${err.action_url}）`
      }
    } catch { /* ignore */ }
    throw new Error(`签发 Muse 直连模型密钥失败: ${detail}`)
  }

  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error('Muse 直连密钥接口返回了无效 JSON')
  }
  if (payload?.is_subs_active === false) {
    throw new Error('当前 Meta 账号尚未激活 Muse Code 权限/订阅，请先在 muse.ai 或 dev.meta.ai 开通后重试')
  }
  const actionUrl = payload?.action_url || payload?.require_payment_action_url
  if (!payload?.api_key && (payload?.require_payment || actionUrl)) {
    throw new Error(`当前账号需要先完成 Muse Code 激活${actionUrl ? `: ${actionUrl}` : ''}`)
  }
  const apiKey = String(payload?.api_key ?? '').trim()
  if (!apiKey) {
    throw new Error('Muse 直连密钥接口未返回 api_key')
  }
  return {
    apiKey,
    email: String(payload?.user_email ?? '').trim().toLowerCase(),
    subscriptionTier: String(payload?.subs_tier_name ?? '').trim(),
    isSubsActive: payload?.is_subs_active !== false,
  }
}

/**
 * 创建 Muse 直连（Meta Model API / Muse Code OAuth）多账号凭据池。
 * 自动同步环境变量（`MUSE_API_KEY` / `META_API_KEY` / `MODEL_API_KEY`）与本机 `~/.config/muse/auth.json`。
 * @param {object} [opts] - `{ filePath, persist, cliAuthPath }`。
 * @returns {object} 直连账号池实例。
 */
export function createMuseDirectStore(opts = {}) {
  const filePath = opts.filePath ?? defaultMuseDirectStorePath()
  const persist = opts.persist !== false
  const cliAuthPath = opts.cliAuthPath
  let accounts = []
  let rrIndex = 0
  let cliLastMtimeMs = 0

  function load() {
    if (!persist || !existsSync(filePath)) return
    try { chmodSync(filePath, 0o600) } catch { /* ignore */ }
    try {
      const raw = JSON.parse(readFileSync(filePath, 'utf8'))
      if (Array.isArray(raw?.accounts)) {
        accounts = raw.accounts
          .filter(a => a && typeof a === 'object' && typeof a.apiKey === 'string' && a.apiKey.trim())
          .map(a => ({
            id: String(a.id || randomUUID().slice(0, 10)),
            label: String(a.label || a.email || 'Muse 直连号'),
            email: String(a.email || ''),
            apiKey: String(a.apiKey).trim(),
            authMethod: String(a.authMethod || 'apikey'),
            oauthAccessToken: typeof a.oauthAccessToken === 'string' ? a.oauthAccessToken : '',
            subscriptionTier: String(a.subscriptionTier || ''),
            baseUrl: String(a.baseUrl || META_API_BASE_URL).replace(/\/+$/, ''),
            proxy: String(a.proxy || ''),
            enabled: a.enabled !== false,
            ok: a.ok !== false,
            note: String(a.note || ''),
            modelsCount: Number(a.modelsCount || 0),
            updatedAt: Number(a.updatedAt || Date.now()),
          }))
      }
    } catch {
      accounts = []
    }
  }

  function save() {
    if (!persist) return
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, JSON.stringify({ version: 1, accounts }, null, 2) + '\n', { mode: 0o600 })
    try { chmodSync(filePath, 0o600) } catch { /* ignore */ }
  }

  load()

  function toPublic(acc) {
    return {
      id: acc.id,
      label: acc.label,
      email: acc.email,
      maskedKey: maskMuseApiKey(acc.apiKey),
      authMethod: acc.authMethod,
      subscriptionTier: acc.subscriptionTier,
      baseUrl: acc.baseUrl,
      enabled: acc.enabled,
      ok: acc.ok,
      note: acc.note,
      modelsCount: acc.modelsCount || 0,
      updatedAt: acc.updatedAt,
    }
  }

  function syncFromCliAuth({ force = false } = {}) {
    const p = cliAuthPath ?? resolveMuseCliAuthPath()
    if (!p || !existsSync(p)) return null
    try {
      const st = statSync(p)
      if (!force && st.mtimeMs <= cliLastMtimeMs) return null
      cliLastMtimeMs = st.mtimeMs
    } catch {
      return null
    }
    const found = readMuseCliAuthKey(p)
    if (!found?.apiKey) return null
    return addOrUpdateAccount({
      id: 'muse-cli-sync',
      label: 'Muse CLI (auth.json)',
      apiKey: found.apiKey,
      baseUrl: found.baseUrl,
      authMethod: 'oauth',
      note: '已自动同步本机 muse login 凭据',
    })
  }

  function resolveEnvFallback() {
    const envKey = String(process.env.MUSE_API_KEY || process.env.META_API_KEY || process.env.MODEL_API_KEY || '').trim()
    if (!envKey) return null
    return {
      id: 'muse-env-key',
      label: '环境变量 API Key',
      email: '',
      apiKey: envKey,
      authMethod: 'env',
      subscriptionTier: '',
      baseUrl: String(process.env.META_API_BASE_URL || META_API_BASE_URL).replace(/\/+$/, ''),
      proxy: '',
      enabled: true,
      ok: true,
      note: '来自环境变量',
      modelsCount: 0,
      updatedAt: Date.now(),
    }
  }

  function addOrUpdateAccount(input = {}) {
    const apiKey = String(input.apiKey ?? '').trim()
    if (!apiKey) throw new Error('Muse 直连密钥不能为空')
    if (/^dca:/i.test(apiKey)) {
      throw new Error('请勿填入 dca: OAuth 原始令牌，请填入 LLM|... Model API Key 或点击 OAuth 一键登录')
    }
    const email = String(input.email ?? '').trim().toLowerCase()
    const keyHash = createHash('sha256').update(apiKey).digest('hex').slice(0, 10)
    const existing = accounts.find(a =>
      (input.id && a.id === input.id)
      || (email && a.email && a.email === email)
      || a.apiKey === apiKey,
    )
    const now = Date.now()
    if (existing) {
      existing.apiKey = apiKey
      if (input.label) existing.label = String(input.label).trim()
      if (email) existing.email = email
      if (input.authMethod) existing.authMethod = String(input.authMethod)
      if (input.oauthAccessToken !== undefined) existing.oauthAccessToken = String(input.oauthAccessToken || '')
      if (input.subscriptionTier !== undefined) existing.subscriptionTier = String(input.subscriptionTier || '')
      if (input.baseUrl) existing.baseUrl = String(input.baseUrl).trim().replace(/\/+$/, '')
      if (input.proxy !== undefined) existing.proxy = String(input.proxy || '')
      existing.enabled = true
      existing.ok = true
      if (input.note !== undefined) existing.note = String(input.note || '')
      existing.updatedAt = now
      save()
      return toPublic(existing)
    }
    const acc = {
      id: String(input.id || `md-${keyHash}`),
      label: String(input.label || email || `Muse直连-${accounts.length + 1}`).trim(),
      email,
      apiKey,
      authMethod: String(input.authMethod || 'apikey'),
      oauthAccessToken: String(input.oauthAccessToken || ''),
      subscriptionTier: String(input.subscriptionTier || ''),
      baseUrl: String(input.baseUrl || META_API_BASE_URL).trim().replace(/\/+$/, ''),
      proxy: String(input.proxy || ''),
      enabled: true,
      ok: true,
      note: String(input.note || ''),
      modelsCount: 0,
      updatedAt: now,
    }
    accounts.push(acc)
    save()
    return toPublic(acc)
  }

  return {
    listAccounts() {
      syncFromCliAuth()
      const list = accounts.map(toPublic)
      const envAcc = resolveEnvFallback()
      if (envAcc && !accounts.some(a => a.apiKey === envAcc.apiKey)) {
        list.unshift(toPublic(envAcc))
      }
      return list
    },

    getAccount(id) {
      syncFromCliAuth()
      const hit = accounts.find(a => a.id === id)
      if (hit) return hit
      const envAcc = resolveEnvFallback()
      if (envAcc && envAcc.id === id) return envAcc
      return null
    },

    pickAccount({ excludeIds } = {}) {
      syncFromCliAuth()
      const pool = accounts.filter(a => a.enabled && a.apiKey && (!excludeIds || !excludeIds.has(a.id)))
      const envAcc = resolveEnvFallback()
      if (envAcc && (!excludeIds || !excludeIds.has(envAcc.id)) && !pool.some(a => a.apiKey === envAcc.apiKey)) {
        pool.unshift(envAcc)
      }
      if (!pool.length) return null
      const healthy = pool.filter(a => a.ok !== false)
      const candidates = healthy.length ? healthy : pool
      const picked = candidates[rrIndex % candidates.length]
      rrIndex = (rrIndex + 1) % Math.max(1, candidates.length)
      return picked
    },

    isReady() {
      return Boolean(this.pickAccount())
    },

    addOrUpdateAccount,
    syncFromCliAuth,

    setEnabled(id, enabled) {
      const acc = accounts.find(a => a.id === id)
      if (!acc) return null
      acc.enabled = Boolean(enabled)
      acc.updatedAt = Date.now()
      save()
      return toPublic(acc)
    },

    deleteAccount(id) {
      const before = accounts.length
      accounts = accounts.filter(a => a.id !== id)
      if (accounts.length !== before) {
        save()
        return true
      }
      return false
    },

    markAccountStatus(id, patch = {}) {
      const acc = accounts.find(a => a.id === id)
      if (!acc) return null
      if (patch.ok !== undefined) acc.ok = Boolean(patch.ok)
      if (patch.note !== undefined) acc.note = String(patch.note)
      if (patch.modelsCount !== undefined) acc.modelsCount = Number(patch.modelsCount) || 0
      acc.updatedAt = Date.now()
      save()
      return toPublic(acc)
    },
  }
}

function buildDirectAuthHeaders(acc) {
  const headers = {
    'user-agent': META_DIRECT_USER_AGENT,
    authorization: `Bearer ${acc.apiKey}`,
    accept: 'application/json',
  }
  if (acc.authMethod === 'oauth') {
    headers['x-api-version'] = META_API_VERSION
  }
  return headers
}

/**
 * 将 DSH / OpenAI / Anthropic 混合形态的 messages + system 规范化为 Meta `/v1/chat/completions` 消息数组。
 * @param {Array<object>} messages - 历史消息。
 * @param {string} [system] - 顶层系统提示词。
 * @returns {Array<object>} OpenAI Chat Completions messages。
 */
export function normalizeDirectMessages(messages = [], system = '') {
  const out = []
  const sysText = String(system ?? '').trim()
  if (sysText) {
    out.push({ role: 'system', content: sysText })
  }
  for (const m of messages || []) {
    if (!m || typeof m !== 'object') continue
    const role = m.role === 'developer' ? 'system' : String(m.role || 'user')

    // DSH / Anthropic tool_result 消息展开成 OpenAI tool 消息
    if (role === 'user' && Array.isArray(m.content) && m.content.some(b => b?.type === 'tool_result')) {
      const textParts = []
      for (const b of m.content) {
        if (b?.type === 'tool_result') {
          const contentStr = typeof b.content === 'string'
            ? b.content
            : Array.isArray(b.content)
              ? b.content.map(x => (typeof x === 'string' ? x : x?.text ?? JSON.stringify(x))).join('\n')
              : JSON.stringify(b.content ?? '')
          out.push({
            role: 'tool',
            tool_call_id: String(b.tool_use_id || b.tool_call_id || 'call_0'),
            content: contentStr,
          })
        } else if (b?.type === 'text' && b.text) {
          textParts.push(b.text)
        }
      }
      if (textParts.length) out.push({ role: 'user', content: textParts.join('\n') })
      continue
    }

    // DSH / Anthropic assistant 含 tool_use 块 -> OpenAI assistant.tool_calls
    if (role === 'assistant' && Array.isArray(m.content)) {
      const textParts = []
      const toolCalls = []
      for (const b of m.content) {
        if (b?.type === 'text' && b.text) textParts.push(b.text)
        else if (b?.type === 'tool_use' || b?.type === 'tool-call') {
          const rawArgs = b.input ?? b.arguments ?? {}
          toolCalls.push({
            id: String(b.id || `call_${toolCalls.length}`),
            type: 'function',
            function: {
              name: String(b.name || 'unknown'),
              arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs),
            },
          })
        }
      }
      const msg = { role: 'assistant', content: textParts.join('\n') || (toolCalls.length ? null : '') }
      if (toolCalls.length) msg.tool_calls = toolCalls
      out.push(msg)
      continue
    }

    if (role === 'tool') {
      const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
      out.push({ role: 'tool', tool_call_id: String(m.tool_call_id || m.id || 'call_0'), content: text })
      continue
    }

    if (typeof m.content === 'string') {
      const row = { role, content: m.content }
      if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
        row.tool_calls = m.tool_calls
      }
      out.push(row)
      continue
    }

    if (Array.isArray(m.content)) {
      const parts = []
      for (const b of m.content) {
        if (!b || typeof b !== 'object') continue
        if ((b.type === 'text' || b.type === 'input_text') && typeof b.text === 'string') {
          parts.push({ type: 'text', text: b.text })
        } else if (b.type === 'image_url') {
          const url = typeof b.image_url === 'string' ? b.image_url : b.image_url?.url
          if (url) parts.push({ type: 'image_url', image_url: { url } })
        } else if (b.type === 'image' && b.source?.data) {
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${b.source.media_type || 'image/png'};base64,${b.source.data}` },
          })
        }
      }
      if (parts.length === 1 && parts[0].type === 'text') {
        out.push({ role, content: parts[0].text })
      } else if (parts.length > 0) {
        out.push({ role, content: parts })
      }
    }
  }
  return out.length ? out : [{ role: 'user', content: '你好' }]
}

/** 将 DSH / OpenAI / Anthropic 形态的 tools 统一转为 OpenAI function tools。 */
export function normalizeDirectTools(tools) {
  if (!Array.isArray(tools) || !tools.length) return undefined
  const out = []
  for (const t of tools) {
    if (!t || typeof t !== 'object') continue
    if (t.type === 'function' && t.function?.name) {
      out.push({
        type: 'function',
        function: {
          name: String(t.function.name),
          ...(t.function.description ? { description: String(t.function.description) } : {}),
          parameters: t.function.parameters ?? { type: 'object', properties: {} },
        },
      })
    } else if (typeof t.name === 'string' && t.name) {
      out.push({
        type: 'function',
        function: {
          name: t.name,
          ...(t.description ? { description: String(t.description) } : {}),
          parameters: t.parameters ?? t.input_schema ?? { type: 'object', properties: {} },
        },
      })
    }
  }
  return out.length ? out : undefined
}

/** 限制 reasoning_effort 为 Meta 实测支持的档位（`minimal|low|medium|high|xhigh`，绝不发 `max`/`none`）。 */
export function clampMetaReasoningEffort(raw) {
  const v = String(raw ?? '').trim().toLowerCase()
  if (!v || v === 'none') return undefined
  if (v === 'max' || v === 'ultra') return 'xhigh'
  if (['minimal', 'low', 'medium', 'high', 'xhigh'].includes(v)) return v
  return undefined
}

/**
 * 创建 Meta Model API (`https://api.meta.ai/v1`) 纯无状态直连客户端。
 * @param {object} [opts] - `{ store, mediaOutputDir, requestFn, streamRequestFn }`。
 * @returns {object} MuseDirectClient 实例。
 */
export function createMuseDirectClient(opts = {}) {
  const store = opts.store ?? createMuseDirectStore({ persist: !process.env.NODE_TEST_CONTEXT })
  const mediaOutputDir = opts.mediaOutputDir
  const requestFn = opts.requestFn ?? museRequest
  const streamRequestFn = opts.streamRequestFn ?? museRequestStream

  let cachedModels = null
  let cachedModelsAt = 0

  function resolveUpstreamModel(requested) {
    const id = String(requested ?? '').trim()
    if (!id || id === 'muse-spark') {
      if (Array.isArray(cachedModels) && cachedModels.length) {
        const preferred = cachedModels.find(m => m.id === DEFAULT_MUSE_DIRECT_MODEL)
          || cachedModels.find(m => /^muse-spark/i.test(m.id))
        if (preferred?.id) return preferred.id
      }
      return DEFAULT_MUSE_DIRECT_MODEL
    }
    return id
  }

  async function fetchModelsForAccount(acc, { signal, timeoutMs = 15_000 } = {}) {
    const url = `${acc.baseUrl || META_API_BASE_URL}/models`
    const res = await requestFn(url, {
      method: 'GET',
      headers: buildDirectAuthHeaders(acc),
      proxy: acc.proxy || '',
      timeoutMs,
      signal,
    })
    const text = res.body ? res.body.toString('utf8') : ''
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Meta /v1/models 返回 HTTP ${res.status}: ${text.slice(0, 180)}`)
    }
    const parsed = JSON.parse(text || '{}')
    const raw = Array.isArray(parsed?.data) ? parsed.data : []
    return raw
      .filter(m => m && typeof m.id === 'string' && m.id.trim())
      .map(m => ({ id: m.id.trim(), owned_by: m.owned_by || 'meta' }))
  }

  return {
    store,

    isReady() {
      return store.isReady()
    },

    async listModels({ force = false, signal } = {}) {
      if (!force && cachedModels && Date.now() - cachedModelsAt < 60_000) {
        return cachedModels
      }
      const acc = store.pickAccount()
      if (!acc) return Object.values(MUSE_DIRECT_MODELS)
      try {
        const live = await fetchModelsForAccount(acc, { signal })
        if (live.length) {
          cachedModels = live
          cachedModelsAt = Date.now()
          store.markAccountStatus(acc.id, { ok: true, modelsCount: live.length })
          return live
        }
      } catch {
        // 降级返回静态目录
      }
      return cachedModels ?? Object.values(MUSE_DIRECT_MODELS)
    },

    async testAccount(accountId, { signal } = {}) {
      const acc = accountId ? store.getAccount(accountId) : store.pickAccount()
      if (!acc) return { ok: false, error: '未找到对应的 Muse 直连账号' }
      try {
        const models = await fetchModelsForAccount(acc, { signal })
        const ids = models.map(m => m.id)
        store.markAccountStatus(acc.id, {
          ok: true,
          modelsCount: ids.length,
          note: `直连测试通过（${ids.length} 个模型可用）`,
        })
        if (models.length) {
          cachedModels = models
          cachedModelsAt = Date.now()
        }
        return {
          ok: true,
          models: ids,
          message: `Muse 直连可用：发现 ${ids.length} 个模型（${ids.slice(0, 4).join(', ')}${ids.length > 4 ? '…' : ''}）`,
        }
      } catch (err) {
        store.markAccountStatus(acc.id, { ok: false, note: err.message })
        return { ok: false, error: err.message }
      }
    },

    /**
     * 纯无状态直连流式对话（`POST https://api.meta.ai/v1/chat/completions`）。
     * 输出与 `createDoubaoEngine().streamChat` 完全同构的事件流：`think` / `text` / `tool-calls` / `meta` / `finish`。
     */
    async *streamChat({
      model,
      messages = [],
      system = '',
      tools,
      toolChoice,
      reasoningEffort,
      maxTokens,
      temperature,
      topP,
      signal,
      timeoutMs = 180_000,
    } = {}) {
      const tried = new Set()
      let lastErr = null
      while (true) {
        const acc = store.pickAccount({ excludeIds: tried })
        if (!acc) {
          if (tried.size === 0) {
            throw new Error('尚未配置 Muse 直连凭据。请在设置页 ->「Muse 引擎」点击「OAuth 一键授权直连」或填入 LLM|... 密钥。')
          }
          throw lastErr ?? new Error('所有 Muse 直连账号均暂不可用')
        }
        tried.add(acc.id)

        const upstreamModel = resolveUpstreamModel(model)
        const wireMessages = normalizeDirectMessages(messages, system)
        const wireTools = normalizeDirectTools(tools)
        const effort = clampMetaReasoningEffort(reasoningEffort)
        // Meta 思考链在回答前常消耗数百 token，过小 max_tokens 会导致空文本截断
        const safeMaxTokens = Number.isInteger(maxTokens) && maxTokens > 0
          ? Math.max(maxTokens, 1024)
          : undefined

        const payload = {
          model: upstreamModel,
          messages: wireMessages,
          stream: true,
          stream_options: { include_usage: true },
          ...(wireTools ? { tools: wireTools } : {}),
          ...(toolChoice !== undefined && wireTools ? { tool_choice: toolChoice } : {}),
          ...(effort ? { reasoning_effort: effort } : {}),
          ...(safeMaxTokens ? { max_tokens: safeMaxTokens } : {}),
          ...(typeof temperature === 'number' ? { temperature } : {}),
          ...(typeof topP === 'number' ? { top_p: topP } : {}),
        }

        const url = `${acc.baseUrl || META_API_BASE_URL}/chat/completions`
        let res
        try {
          res = await streamRequestFn(url, {
            method: 'POST',
            headers: {
              ...buildDirectAuthHeaders(acc),
              'content-type': 'application/json',
              accept: 'text/event-stream',
            },
            body: JSON.stringify(payload),
            proxy: acc.proxy || '',
            timeoutMs: Math.min(timeoutMs, 60_000),
            signal,
          })
        } catch (err) {
          lastErr = err
          if (signal?.aborted) throw err
          continue
        }

        if (res.status < 200 || res.status >= 300) {
          const errChunks = []
          try {
            for await (const ch of res.stream) errChunks.push(Buffer.from(ch))
          } catch { /* ignore */ }
          res.close?.()
          const errBody = Buffer.concat(errChunks).toString('utf8').slice(0, 300)
          const err = new Error(`Muse 直连上游错误（HTTP ${res.status}，model=${upstreamModel}）: ${errBody}`)
          lastErr = err
          if (res.status === 401 || res.status === 403) {
            store.markAccountStatus(acc.id, { ok: false, note: `认证失效 (HTTP ${res.status})，请重新 OAuth 登录` })
            continue
          }
          if (res.status === 429) {
            store.markAccountStatus(acc.id, { ok: true, note: '触发上游限流 (429)' })
            continue
          }
          throw err
        }

        // 解析 OpenAI SSE 流（增量 text、reasoning_content、tool_calls、usage）
        let buf = ''
        let textAcc = ''
        let finishReason = 'stop'
        const toolCallAcc = new Map() // index -> { id, type, function: { name, arguments } }
        let finalUsage = null

        try {
          for await (const rawChunk of res.stream) {
            buf += Buffer.from(rawChunk).toString('utf8')
            let nl
            while ((nl = buf.indexOf('\n')) !== -1) {
              const line = buf.slice(0, nl).replace(/\r$/, '').trim()
              buf = buf.slice(nl + 1)
              if (!line || line.startsWith(':') || !line.startsWith('data:')) continue
              const dataStr = line.slice(5).trim()
              if (!dataStr || dataStr === '[DONE]') continue
              let obj
              try {
                obj = JSON.parse(dataStr)
              } catch {
                continue
              }
              if (obj?.usage && typeof obj.usage === 'object') {
                const u = obj.usage
                const promptTokens = Number(u.prompt_tokens ?? u.input_tokens ?? 0)
                const completionTokens = Number(u.completion_tokens ?? u.output_tokens ?? 0)
                const totalTokens = Number(u.total_tokens ?? (promptTokens + completionTokens))
                const cachedTokens = Number(u.prompt_tokens_details?.cached_tokens ?? 0)
                const reasoningTokens = Number(u.completion_tokens_details?.reasoning_tokens ?? 0)
                finalUsage = {
                  openai: {
                    prompt_tokens: promptTokens,
                    completion_tokens: completionTokens,
                    total_tokens: totalTokens,
                  },
                  dsh: {
                    inputTokens: promptTokens,
                    outputTokens: completionTokens,
                    totalTokens,
                    ...(reasoningTokens ? { reasoningTokens } : {}),
                    ...(cachedTokens ? { cacheReadTokens: cachedTokens } : {}),
                  },
                }
              }
              const choice = Array.isArray(obj?.choices) ? obj.choices[0] : null
              if (!choice) continue
              if (choice.finish_reason) finishReason = String(choice.finish_reason)
              const delta = choice.delta || {}
              const thinkDelta = typeof delta.reasoning_content === 'string'
                ? delta.reasoning_content
                : (typeof delta.reasoning === 'string' ? delta.reasoning : '')
              if (thinkDelta) {
                yield { type: 'think', text: thinkDelta }
              }
              if (typeof delta.content === 'string' && delta.content) {
                textAcc += delta.content
                yield { type: 'text', text: delta.content }
              }
              if (Array.isArray(delta.tool_calls)) {
                for (const tc of delta.tool_calls) {
                  const idx = Number.isInteger(tc?.index) ? tc.index : toolCallAcc.size
                  const cur = toolCallAcc.get(idx) ?? {
                    id: tc?.id || `call_${idx}`,
                    type: 'function',
                    function: { name: '', arguments: '' },
                  }
                  if (tc?.id) cur.id = String(tc.id)
                  if (tc?.function?.name) cur.function.name += String(tc.function.name)
                  if (tc?.function?.arguments) cur.function.arguments += String(tc.function.arguments)
                  toolCallAcc.set(idx, cur)
                }
              }
            }
          }
        } finally {
          res.close?.()
        }

        if (toolCallAcc.size > 0) {
          const calls = [...toolCallAcc.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, call]) => call)
          yield { type: 'tool-calls', calls }
        }
        if (finalUsage) {
          yield { type: 'meta', usage: finalUsage }
        }
        store.markAccountStatus(acc.id, { ok: true })
        yield { type: 'finish', reason: toolCallAcc.size > 0 ? 'tool_calls' : finishReason, text: textAcc }
        return
      }
    },

    /**
     * 纯无状态直连生图（`POST https://api.meta.ai/v1/images/generations`，model=`muse-image-1.0`）。
     */
    async generateImage({ prompt, size, outputDir, signal, timeoutMs = 120_000 } = {}) {
      const acc = store.pickAccount()
      if (!acc) throw new Error('尚未配置 Muse 直连凭据')
      const url = `${acc.baseUrl || META_API_BASE_URL}/images/generations`
      const body = {
        model: 'muse-image-1.0',
        prompt: String(prompt ?? '').trim(),
        n: 1,
        response_format: 'b64_json',
        ...(size ? { size } : {}),
      }
      const res = await requestFn(url, {
        method: 'POST',
        headers: {
          ...buildDirectAuthHeaders(acc),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        proxy: acc.proxy || '',
        timeoutMs,
        signal,
      })
      const text = res.body ? res.body.toString('utf8') : ''
      if (res.status < 200 || res.status >= 300) {
        const err = new Error(`Muse 直连生图失败（HTTP ${res.status}）: ${text.slice(0, 200)}`)
        err.status = res.status
        throw err
      }
      const data = JSON.parse(text || '{}')
      const entry = Array.isArray(data?.data) ? data.data[0] : null
      let buf = null
      if (entry?.b64_json) {
        buf = Buffer.from(entry.b64_json, 'base64')
      } else if (entry?.url) {
        const imgRes = await requestFn(entry.url, { method: 'GET', proxy: acc.proxy || '', timeoutMs: 60_000, signal })
        if (imgRes.status === 200 && imgRes.body?.length) buf = imgRes.body
      }
      if (!buf?.length) throw new Error('Muse 直连生图未返回有效图片数据')

      const ext = detectMediaExtension(buf, 'png')
      const dir = outputDir || mediaOutputDir || defaultMediaDir()
      mkdirSync(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8)
      const filename = `muse-direct-img-${stamp}-${hash}.${ext}`
      const localPath = join(dir, filename)
      writeFileSync(localPath, buf)
      const fileUrl = `file://${localPath.replace(/\\/g, '/')}`
      const item = { kind: 'image', url: fileUrl, localPath, bytes: buf.length, ext }
      return {
        ok: true,
        kind: 'image',
        via: 'muse-direct-api',
        model: 'muse-image-1.0',
        items: [item],
        localPaths: [localPath],
        urls: [fileUrl],
        localPath,
        url: fileUrl,
        bytes: buf.length,
        ext,
        mime: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`,
        summary: `Muse 直连图片已保存: "${localPath}"`,
      }
    },
  }
}

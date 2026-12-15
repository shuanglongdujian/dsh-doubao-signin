/**
 * Windows DPAPI 凭据本地加密封装（非 Windows 或停用时安全退回普通 JSON）。
 *
 * 使用系统内置 .NET `System.Security.Cryptography.ProtectedData` + `-EncodedCommand`，
 * 不写临时 `.ps1`、不调用 `csc.exe`，并通过最小环境变量白名单隔离宿主敏感环境变量。
 * 通过进程内缓存避免频繁拉起 PowerShell 子进程。
 *
 * @module src/dpapi.js
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const DPAPI_SCHEMA = 'doubao-signin/dpapi/v1'
const DPAPI_PREFIX = 'DSH_DPAPI_OK:'
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

const unsealCache = new Map()
const UNSEAL_CACHE_MAX = 64

function powershellExe(env = process.env) {
  // 只从系统安装目录选取 PowerShell 7，无需将额外目录加入 PATH。
  const programs = env.ProgramW6432 || env.ProgramFiles
  if (programs) {
    const modern = join(programs, 'PowerShell', '7', 'pwsh.exe')
    if (existsSync(modern)) return modern
  }
  const root = env.SystemRoot || env.windir || 'C:\\Windows'
  const direct = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(direct) ? direct : 'powershell.exe'
}

function childEnv(env = process.env) {
  const allowed = {}
  for (const key of [
    'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATH', 'PATHEXT',
    'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE',
    'HOMEPATH', 'OS', 'PROCESSOR_ARCHITECTURE',
    'ProgramFiles', 'ProgramW6432', 'ProgramData', 'COMPUTERNAME', 'USERNAME', 'USERDOMAIN',
  ]) {
    if (env[key] !== undefined) allowed[key] = env[key]
  }
  if (!allowed.SystemRoot && allowed.windir) allowed.SystemRoot = allowed.windir
  return allowed
}

function runProtectedData(mode, inputBuffer, exec = spawnSync, env = process.env) {
  const op = mode === 'protect' ? 'Protect' : 'Unprotect'
  const ps = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    'Add-Type -AssemblyName System.Security',
    // Base64 固定为一行，无需等待 Windows 管道的 EOF。
    '$in = [Console]::In.ReadLine()',
    '$bytes = [System.Convert]::FromBase64String($in.Trim())',
    '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    'try {',
    `  $out = [System.Security.Cryptography.ProtectedData]::${op}($bytes, $null, $scope)`,
    '} catch [System.Security.Cryptography.CryptographicException] {',
    "  [Console]::Out.Write('DPAPI_CALL_FAILED')",
    '  exit 3',
    '}',
    `[Console]::Out.Write('${DPAPI_PREFIX}' + [System.Convert]::ToBase64String($out))`,
  ].join('\r\n')
  const encoded = Buffer.from(ps, 'utf16le').toString('base64')
  const res = exec(
    powershellExe(env),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    {
      encoding: 'utf8',
      maxBuffer: 1 << 20,
      windowsHide: true,
      timeout: 45_000,
      input: inputBuffer.toString('base64') + '\n',
      env: childEnv(env),
    },
  )
  if (res.error) throw res.error
  const lines = String(res.stdout ?? '').split(/\r?\n/).reverse()
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('<')) continue
    if (line === 'DPAPI_CALL_FAILED') throw new Error('DPAPI rejected blob')
    const payload = line.startsWith(DPAPI_PREFIX) ? line.slice(DPAPI_PREFIX.length) : line
    if (!BASE64_RE.test(payload) || payload.length % 4 !== 0) continue
    const decoded = Buffer.from(payload, 'base64')
    if (decoded.length > 0) return decoded
  }
  throw new Error(`DPAPI helper returned no usable output (status=${res.status})`)
}

function digestOf(str) {
  return createHash('sha256').update(str).digest('hex').slice(0, 24)
}

function setCachedUnseal(protectedStr, obj) {
  const key = digestOf(protectedStr)
  if (unsealCache.size >= UNSEAL_CACHE_MAX) {
    const first = unsealCache.keys().next().value
    if (first) unsealCache.delete(first)
  }
  unsealCache.set(key, obj)
}

/**
 * 用 Windows DPAPI 密封凭据载荷。启用加密后，失败时终止写入，保留原登录文件。
 * @param {{savedAt: string, cookies: Array<object>}} payload - 凭据对象。
 * @param {object} [opts] - `{ platform, env, protectFn }`。
 * @returns {object} 可写入 JSON 文件的密封包装或原对象。
 */
export function sealCredentialPayload(payload, opts = {}) {
  const platform = opts.platform ?? process.platform
  const env = opts.env ?? process.env
  if (platform !== 'win32' || env.DSH_DOUBAO_NO_DPAPI === '1') return payload

  const protect = opts.protectFn ?? (buf => runProtectedData('protect', buf, undefined, env))
  try {
    const raw = Buffer.from(JSON.stringify(payload), 'utf8')
    const encrypted = protect(raw)
    if (!Buffer.isBuffer(encrypted) || !encrypted.length) throw new Error('Empty DPAPI result')
    const protectedStr = encrypted.toString('base64')
    setCachedUnseal(protectedStr, payload)
    return {
      schema: DPAPI_SCHEMA,
      savedAt: payload.savedAt,
      protected: protectedStr,
    }
  } catch {
    throw new Error('Windows 无法加密登录信息，已取消保存。请检查系统 PowerShell 和当前用户环境后重试。')
  }
}

/**
 * 解封 `sealCredentialPayload` 产物，同时也透明兼容旧版明文 `{ savedAt, cookies }`。
 * @param {object} parsed - 从磁盘读出的 JSON 对象。
 * @param {object} [opts] - `{ platform, env, unprotectFn }`。
 * @returns {{savedAt?: string, cookies: Array<object>}|undefined} 解密后的凭据；格式无效返回 undefined。
 */
export function unsealCredentialPayload(parsed, opts = {}) {
  if (!parsed || typeof parsed !== 'object') return undefined
  if (Array.isArray(parsed.cookies) && parsed.cookies.length > 0) {
    return parsed
  }
  if (parsed.schema !== DPAPI_SCHEMA || typeof parsed.protected !== 'string' || !parsed.protected) {
    return undefined
  }
  const cacheKey = digestOf(parsed.protected)
  if (unsealCache.has(cacheKey)) {
    return unsealCache.get(cacheKey)
  }

  const platform = opts.platform ?? process.platform
  if (platform !== 'win32') return undefined
  const env = opts.env ?? process.env
  const unprotect = opts.unprotectFn ?? (buf => runProtectedData('unprotect', buf, undefined, env))
  try {
    const plainBuf = unprotect(Buffer.from(parsed.protected, 'base64'))
    const decoded = JSON.parse(plainBuf.toString('utf8'))
    if (!Array.isArray(decoded?.cookies) || decoded.cookies.length === 0) return undefined
    setCachedUnseal(parsed.protected, decoded)
    return decoded
  } catch {
    return undefined
  }
}

/** 清空进程内解密缓存（测试或登出时使用）。 */
export function clearDpapiCache() {
  unsealCache.clear()
}

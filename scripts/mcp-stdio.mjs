#!/usr/bin/env node
/**
 * 零 API Key 豆包 + Muse 多模态算力中台 —— 标准 stdio MCP Server。
 *
 * 适用于 Claude Code、Claude Desktop、Cursor、Windsurf、Cline、DSH 等支持 stdio MCP 的客户端。
 *
 * 工作模式：
 *   1. 默认优先连接本机已运行的网关（`http://127.0.0.1:8793/mcp`，可通过 `--url` / `DOUBAO_GATEWAY_URL` 覆盖）；
 *   2. 若本机 8793 尚未启动（且未传 `--no-autostart`），自动在进程内拉起临时回环网关，做到零配置即插即用；
 *   3. 严格遵守 MCP stdio 协议：stdout 只输出换行分隔 JSON-RPC 2.0，所有日志写往 stderr。
 *
 * 用法：
 *   node scripts/mcp-stdio.mjs [--url http://127.0.0.1:8793/mcp] [--key sk-xxx] [--no-autostart]
 */
import readline from 'node:readline'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { createMuseStore } from '../src/muse-store.js'
import { createMuseEngine } from '../src/muse-engine.js'
import { createGptImageEngine } from '../src/gpt-image-engine.js'
import { installSystemCaCertificates } from '../src/direct.js'
import { findClientIdentity, loadCachedDesktopIdentity, toIdentity } from '../src/identity.js'
import { resolveCookieHeader } from '../src/login.js'
import { accountCookieHeader, listEnabledAccounts, pickAccount } from '../src/account-pool.js'
import { ClientSigner } from '../src/signer.js'

installSystemCaCertificates()

const argv = process.argv.slice(2)
const hasFlag = name => argv.includes(`--${name}`)
const argVal = name => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

const configuredUrl = (argVal('url') ?? process.env.DOUBAO_GATEWAY_URL ?? 'http://127.0.0.1:8793/mcp').trim()
const noAutostart = hasFlag('no-autostart') || process.env.DOUBAO_MCP_NO_AUTOSTART === '1'

function readLocalGatewayToken() {
  try {
    const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const tokenFile = path.join(home, 'doubao-signin', 'gateway-local-token')
    return fs.existsSync(tokenFile) ? String(fs.readFileSync(tokenFile, 'utf8')).trim() : ''
  } catch {
    return ''
  }
}

/** 显式 --key / 环境变量优先；本机回环网关未显式给 Key 时自动复用插件生成的 gateway-local-token。 */
function currentGatewayKey() {
  const explicit = String(argVal('key') ?? process.env.DOUBAO_GATEWAY_KEY ?? '').trim()
  if (explicit) return explicit
  return isLoopbackGatewayUrl(activeMcpUrl) || isLoopbackGatewayUrl(configuredUrl) ? readLocalGatewayToken() : ''
}

let activeMcpUrl = configuredUrl.endsWith('/mcp') ? configuredUrl : `${configuredUrl.replace(/\/+$/, '')}/mcp`
let embeddedServer = null
let embeddedMuse = null
let embeddedSigner = null

function logErr(msg) {
  process.stderr.write(`[doubao-muse-mcp] ${msg}\n`)
}

function isLoopbackGatewayUrl(rawUrl) {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return host === 'localhost' || host === '127.0.0.1' || host === '::1'
  } catch {
    return false
  }
}

function assertGatewayForwardingAllowed(targetUrl) {
  if (isLoopbackGatewayUrl(targetUrl)) return
  if (process.env.DOUBAO_MCP_ALLOW_REMOTE !== '1') {
    throw new Error(`安全拦截：拒绝向非本机回环 MCP 网关转发请求（${targetUrl}）。如确需远程转发，请显式设置 DOUBAO_MCP_ALLOW_REMOTE=1 并使用 HTTPS 地址。`)
  }
  if (new URL(targetUrl).protocol !== 'https:') {
    throw new Error(`安全拦截：远程 MCP 网关必须使用 HTTPS（当前为 ${new URL(targetUrl).protocol}），拒绝携带 Bearer Key 明文传输`)
  }
}

async function isGatewayAlive(mcpUrl) {
  const healthUrl = mcpUrl.replace(/\/mcp$/, '/health')
  try {
    const r = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) })
    if (!r.ok) return false
    const body = await r.json().catch(() => null)
    // 校验健康检查响应确实来自本插件网关，避免把任意 200 页面误认为本网关后转发 Bearer Key
    return Boolean(body && typeof body === 'object' && (
      body.service === 'dsh-doubao-signin' ||
      body.role === 'free-media-hub' ||
      (body.ok === true && (body.role || body.service))
    ))
  } catch {
    return false
  }
}

async function ensureBackend() {
  if (embeddedServer) return activeMcpUrl
  assertGatewayForwardingAllowed(activeMcpUrl)
  if (await isGatewayAlive(activeMcpUrl)) return activeMcpUrl
  if (noAutostart) return activeMcpUrl

  let identityCache
  const getIdentity = () => {
    if (identityCache !== undefined) return identityCache
    const probe = findClientIdentity()
    if (probe.found) {
      identityCache = { found: true, identity: toIdentity({ ...probe.info, desktopRegistered: true }), source: probe.dir }
      return identityCache
    }
    const cached = loadCachedDesktopIdentity()
    identityCache = cached ? { found: true, identity: cached, source: 'cached-desktop-identity' } : { found: false }
    return identityCache
  }

  const ensureSigner = async () => {
    if (embeddedSigner?.conn) return embeddedSigner
    embeddedSigner = new ClientSigner({ port: 9222, relaunchClient: false, log: logErr })
    await embeddedSigner.connect()
    return embeddedSigner
  }

  const cookieSource = async () => resolveCookieHeader({
    fromClient: async () => (await ensureSigner()).cookieHeader(),
    fromPool: () => {
      const picked = pickAccount(listEnabledAccounts())
      if (!picked) return undefined
      const header = accountCookieHeader(picked)
      return header ? { header, source: 'pool', account: picked, ready: true } : undefined
    },
  })

  const engine = createDoubaoEngine({
    config: {
      cdpPort: 9222,
      relaunchClient: false,
      directFirst: true,
      allowBridgeFallback: false,
      ephemeral: true,
      statefulChat: false,
      includeWorkModels: true,
      timeoutMs: 180_000,
      minIntervalMs: 1500,
      riskCooldownMs: 10 * 60_000,
    },
    getIdentity,
    cookieSource,
    ensureSigner,
    log: logErr,
  })

  const museStore = createMuseStore({ persist: true })
  embeddedMuse = createMuseEngine({ store: museStore })
  const embeddedGpt = createGptImageEngine()
  embeddedServer = createOpenAIGateway({
    engine,
    museEngine: embeddedMuse,
    gptEngine: embeddedGpt,
    key: '',
    includeWorkModels: true,
    timeoutMs: 180_000,
  })

  await new Promise((resolveReady, rejectReady) => {
    embeddedServer.once('error', rejectReady)
    embeddedServer.listen(0, '127.0.0.1', () => {
      const addr = embeddedServer.address()
      activeMcpUrl = `http://127.0.0.1:${addr.port}/mcp`
      logErr(`未检测到外部网关，已自动启动内置回环中台：${activeMcpUrl}`)
      resolveReady()
    })
  })
  return activeMcpUrl
}

async function forwardRpc(payload) {
  const url = await ensureBackend()
  const headers = { 'content-type': 'application/json' }
  const key = embeddedServer ? '' : currentGatewayKey()
  if (key) headers.authorization = `Bearer ${key}`
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(300_000),
  })
  if (res.status === 204) return null
  const text = await res.text()
  const jsonRpcError = (code, message) => ({
    jsonrpc: '2.0',
    id: payload?.id ?? null,
    error: { code, message },
  })
  if (!text) {
    if (!res.ok) return jsonRpcError(-32603, `网关请求失败（HTTP ${res.status}）：响应为空${res.status === 401 ? '，请检查 gateway-local-token 或 --key 是否与网关一致' : ''}`)
    return null
  }
  let reply
  try {
    reply = JSON.parse(text)
  } catch {
    return jsonRpcError(-32603, `网关返回非 JSON（HTTP ${res.status}）: ${text.slice(0, 200)}`)
  }
  // 网关错误响应是 OpenAI 风格的 { error: { message } }，不是合法 JSON-RPC，直接透传会让 MCP 客户端解析失败。
  if (!res.ok || !reply || typeof reply !== 'object' || Array.isArray(reply) || reply.jsonrpc !== '2.0') {
    const detail = reply?.error?.message || reply?.message || text.slice(0, 200)
    const hint = res.status === 401 ? '；请检查 gateway-local-token 或 --key 是否与网关一致' : ''
    return jsonRpcError(res.status === 401 ? -32001 : -32603, `网关请求失败（HTTP ${res.status}）: ${detail}${hint}`)
  }
  if (reply.error && typeof reply.error === 'object' && typeof reply.error.message === 'string'
    && (reply.id === undefined || reply.id === null) && payload?.id !== undefined) {
    return {
      ...reply,
      id: payload?.id ?? null,
    }
  }
  return reply
}

function writeMessage(obj) {
  if (!obj) return
  process.stdout.write(JSON.stringify(obj) + '\n')
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
let chain = Promise.resolve()

rl.on('line', rawLine => {
  const line = rawLine.trim()
  if (!line) return
  chain = chain.then(async () => {
    let payload
    try {
      payload = JSON.parse(line)
    } catch {
      writeMessage({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    try {
      const reply = await forwardRpc(payload)
      if (reply && payload.id !== undefined) writeMessage(reply)
    } catch (error) {
      if (payload.id !== undefined) {
        writeMessage({
          jsonrpc: '2.0',
          id: payload.id,
          error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
        })
      }
    }
  })
})

const shutdown = () => {
  try { embeddedSigner?.close() } catch {}
  try { void embeddedMuse?.close() } catch {}
  try { embeddedServer?.close() } catch {}
  process.exit(0)
}
rl.on('close', () => { chain.finally(shutdown) })
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

#!/usr/bin/env node
/**
 * 独立启动本机豆包 OpenAI + Anthropic 兼容反代网关（不依赖 DSH 运行）。
 *
 * 用法：
 *   node scripts/gateway.mjs [--port 8793] [--key sk-xxx] [--stateful] [--no-direct]
 *
 * 环境变量：
 *   DOUBAO_GATEWAY_PORT   监听端口，默认 8793
 *   DOUBAO_GATEWAY_KEY    可选网关 API Key（不设则仅本机回环免密访问）
 *   DOUBAO_CDP_PORT       豆包客户端调试端口，默认 9222
 *   DOUBAO_RELAUNCH       设为 1 允许自动带调试端口重启豆包客户端
 *   DOUBAO_EPHEMERAL      设为 0 关闭无痕（开启服务端会话记忆）
 */
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { createMuseStore } from '../src/muse-store.js'
import { createMuseEngine } from '../src/muse-engine.js'
import { installSystemCaCertificates } from '../src/direct.js'

installSystemCaCertificates()
import { findClientIdentity, toIdentity } from '../src/identity.js'
import { resolveCookieHeader } from '../src/login.js'
import { accountCookieHeader, listEnabledAccounts, pickAccount } from '../src/account-pool.js'
import { ClientSigner } from '../src/signer.js'

const argv = process.argv.slice(2)
const hasFlag = name => argv.includes(`--${name}`)
const argVal = name => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

const port = Number(argVal('port') ?? process.env.DOUBAO_GATEWAY_PORT ?? 8793)
const key = argVal('key') ?? process.env.DOUBAO_GATEWAY_KEY ?? ''
const cdpPort = Number(argVal('cdp-port') ?? process.env.DOUBAO_CDP_PORT ?? 9222)
const relaunchClient = hasFlag('relaunch') || process.env.DOUBAO_RELAUNCH === '1'
const ephemeral = !hasFlag('stateful') && process.env.DOUBAO_EPHEMERAL !== '0'
const directFirst = !hasFlag('no-direct') && process.env.DOUBAO_DIRECT_FIRST !== '0'

let signer = null
let identityCache

const getIdentity = () => {
  if (identityCache !== undefined) return identityCache
  const probe = findClientIdentity()
  identityCache = probe.found ? { found: true, identity: toIdentity(probe.info), source: probe.dir } : { found: false }
  return identityCache
}

const ensureSigner = async () => {
  if (signer?.conn) return signer
  signer = new ClientSigner({
    port: cdpPort,
    relaunchClient,
    log: msg => console.log(`[signer] ${msg}`),
  })
  await signer.connect()
  return signer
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
    cdpPort,
    relaunchClient,
    directFirst,
    allowBridgeFallback: true,
    ephemeral,
    statefulChat: !ephemeral,
    includeWorkModels: true,
    timeoutMs: 180_000,
    minIntervalMs: 1500,
    riskCooldownMs: 10 * 60_000,
  },
  getIdentity,
  cookieSource,
  ensureSigner,
  log: msg => console.log(`[doubao] ${msg}`),
})

const museStore = createMuseStore({ persist: true })
const museEngine = createMuseEngine({ store: museStore })

const server = createOpenAIGateway({
  engine,
  museEngine,
  key,
  includeWorkModels: true,
  timeoutMs: 180_000,
})

server.listen(port, '127.0.0.1', () => {
  console.log(`豆包 + Muse 本机反代网关已启动：http://127.0.0.1:${port}`)
  console.log(`  OpenAI    Base URL : http://127.0.0.1:${port}/v1  (含 muse-image / muse-video / muse-spark)`)
  console.log(`  Anthropic Base URL : http://127.0.0.1:${port}`)
  console.log(`  无痕模式           : ${ephemeral ? '开（账号零对话残留）' : '关（服务端真多轮）'}`)
  console.log(`  Muse 可用账号      : ${museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length}`)
  console.log(`  API Key 校验       : ${key ? '已开启' : '未设 Key（仅限本机回环访问）'}`)
})

const shutdown = () => {
  signer?.close()
  void museEngine.close()
  server.close(() => process.exit(0))
  server.closeAllConnections?.()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

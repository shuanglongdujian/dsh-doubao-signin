#!/usr/bin/env node
/**
 * 独立启动本机豆包 OpenAI + Anthropic 兼容反代网关（不依赖 DSH 运行）。
 *
 * 用法：
 *   node scripts/gateway.mjs [--port 8793] [--host 127.0.0.1] [--key sk-xxx] [--stateful] [--no-direct]
 *
 * 环境变量：
 *   DOUBAO_GATEWAY_HOST   监听地址，默认 127.0.0.1（设为 0.0.0.0 供局域网/Docker ComfyUI 访问时必须配合 DOUBAO_GATEWAY_KEY）
 *   DOUBAO_GATEWAY_PORT   监听端口，默认 8793
 *   DOUBAO_GATEWAY_KEY    网关 API Key（不设时自动生成/复用 ~/.dsh/doubao-signin/gateway-local-token）
 *   DOUBAO_CDP_PORT       豆包客户端调试端口，默认 9222
 *   DOUBAO_RELAUNCH       设为 1 允许自动带调试端口重启豆包客户端
 *   DOUBAO_EPHEMERAL      设为 0 关闭无痕（开启服务端会话记忆）
 */
import pluginPackage from '../package.json' with { type: 'json' }
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { createMuseStore } from '../src/muse-store.js'
import { createMuseDirectStore } from '../src/muse-direct.js'
import { createMuseEngine } from '../src/muse-engine.js'
import { createGptImageEngine } from '../src/gpt-image-engine.js'
import { installSystemCaCertificates } from '../src/direct.js'

installSystemCaCertificates()
import { findClientIdentity, toIdentity } from '../src/identity.js'
import { resolveCookieHeader } from '../src/login.js'
import { createLoginSession, listEnabledAccounts, resolvePoolCookie } from '../src/account-pool.js'
import { ClientSigner } from '../src/signer.js'
import { QUOTA_PATH, parseQuotaSummary, renderQuota } from '../src/quota.js'
import { buildDirectQuery } from '../src/direct.js'
import { querySigninState, smartPerformCheckin, readCheckinRiskSummary, clearAllCheckinRiskAttempts } from '../src/doubao-checkin.js'
import { queryTasks } from '../src/doubao-tasks.js'
import { claimTaskReward } from '../src/doubao-task-actions.js'
import { runDoctor } from '../src/doctor.js'

const argv = process.argv.slice(2)
const hasFlag = name => argv.includes(`--${name}`)
const argVal = name => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

const host = argVal('host') ?? process.env.DOUBAO_GATEWAY_HOST ?? '127.0.0.1'
const port = Number(argVal('port') ?? process.env.DOUBAO_GATEWAY_PORT ?? 8793)
let key = String(argVal('key') ?? process.env.DOUBAO_GATEWAY_KEY ?? '').trim()
const allowRemote = !['127.0.0.1', 'localhost', '::1'].includes(host)
if (allowRemote && !key) {
  console.error('❌ 绑定非回环地址（--host ' + host + '）时必须同时设置 --key 或 DOUBAO_GATEWAY_KEY 以保护本机凭据安全。')
  process.exit(2)
}
const tokenFile = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'gateway-local-token')
const explicitKey = Boolean(key)
let usedAutoToken = false
let generatedLocalToken = false
if (!key && !allowRemote) {
  usedAutoToken = true
  try {
    if (existsSync(tokenFile)) key = readFileSync(tokenFile, 'utf8').trim()
    if (!key) {
      key = randomBytes(24).toString('hex')
      mkdirSync(dirname(tokenFile), { recursive: true })
      writeFileSync(tokenFile, key + '\n', { encoding: 'utf8', mode: 0o600 })
      generatedLocalToken = true
    }
  } catch (error) {
    key = key || randomBytes(24).toString('hex')
    generatedLocalToken = true
    console.error(`⚠️ 读写本地 token 文件失败（${error.message}），本次使用临时生成的 Key。`)
  }
}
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
  fromPool: resolvePoolCookie,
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
const museDirectStore = createMuseDirectStore({ persist: true })
const museEngine = createMuseEngine({ store: museStore, directStore: museDirectStore, ephemeral })
const gptEngine = createGptImageEngine()

const login = createLoginSession({ successPhase: 'done' })

const hubActions = {
  readQuota: async signal => {
    const cookie = await cookieSource().catch(() => ({ header: '', source: 'none' }))
    if (!cookie.header) return { ok: false, summary: '尚未登录，请点击「扫码登录豆包」' }
    const probe = getIdentity()
    const query = probe.found ? buildDirectQuery(probe.identity) : `aid=582478&device_platform=web&_t=${Date.now()}`
    const r = await fetch(`https://www.doubao.com${QUOTA_PATH}?${query}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/plain, */*',
        origin: 'https://www.doubao.com',
        referer: 'https://www.doubao.com/chat/',
        cookie: cookie.header,
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
      },
      body: '{}',
      signal: signal ?? AbortSignal.timeout(20_000),
    })
    if (!r.ok) return { ok: false, summary: `额度接口 HTTP ${r.status}` }
    const parsed = parseQuotaSummary(await r.json().catch(() => null))
    if (!parsed) return { ok: false, summary: '额度解析失败' }
    return { ok: true, total: parsed.total, windows: parsed.windows, source: cookie.source, summary: renderQuota(parsed.windows, parsed.total) }
  },
  readCheckinStatus: async () => {
    const cookie = await cookieSource().catch(() => ({ header: '' }))
    if (!cookie.header) return { ok: false, state: 'unlogged', message: '尚未登录，请先扫码登录。' }
    const res = await querySigninState({ cookieHeader: cookie.header, ids: getIdentity().identity ?? {} })
    return { ...res, risk: readCheckinRiskSummary() }
  },
  runCheckin: async () => {
    const cookie = await cookieSource().catch(() => ({ header: '' }))
    if (!cookie.header) return { ok: false, state: 'no_cookie', message: '尚未登录，请先扫码登录。' }
    return smartPerformCheckin({ cookieHeader: cookie.header, ids: getIdentity().identity ?? {}, accountKey: cookie.account?.id })
  },
  resetCheckinRisk: () => {
    const res = clearAllCheckinRiskAttempts()
    return { ...res, message: res.cleared > 0 ? `已清除今日 ${res.cleared} 次风控本地计数。` : '今日无风控计数需要清除。' }
  },
  readTasks: async () => {
    const cookie = await cookieSource().catch(() => ({ header: '' }))
    if (!cookie.header) return { ok: false, tasks: [], milestones: [], message: '尚未登录，请先扫码登录。' }
    return queryTasks({ cookieHeader: cookie.header, ids: getIdentity().identity ?? {} })
  },
  readDoctor: () => runDoctor({
    cookieSource,
    listAccounts: listEnabledAccounts,
    resolveIdentity: () => getIdentity().identity ?? {},
    readCheckinStatus: async () => {
      const cookie = await cookieSource().catch(() => ({ header: '' }))
      if (!cookie.header) return { ok: false, state: 'no_cookie', message: '尚未登录' }
      return querySigninState({ cookieHeader: cookie.header, ids: getIdentity().identity ?? {} })
    },
    readCheckinRisk: () => readCheckinRiskSummary(),
    readCircuit: () => ({
      open: engine.circuit.open,
      remainingSec: engine.circuit.open ? Math.ceil(engine.circuit.remainingMs / 1000) : 0,
    }),
    readMuseStatus: () => ({ usableCount: museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length }),
    readGatewayStatus: () => ({ gatewayEnabled: true, gatewayPort: port, gatewayListening: true }),
    readGptStatus: () => gptEngine.getStatus(),
  }),
  claimTask: async opts => {
    const cookie = await cookieSource().catch(() => ({ header: '' }))
    if (!cookie.header) return { ok: false, message: '尚未登录，请先扫码登录。' }
    return claimTaskReward({ cookieHeader: cookie.header, taskId: opts?.taskId, taskCode: opts?.taskCode, fields: opts?.fields, ids: getIdentity().identity ?? {} })
  },
  startLogin: login.start,
  pollLogin: login.poll,
  cancelLogin: login.cancel,
}

const server = createOpenAIGateway({
  engine,
  museEngine,
  gptEngine,
  key,
  allowRemote,
  includeWorkModels: true,
  timeoutMs: 180_000,
  hubActions,
  requireKey: true,
})

server.listen(port, host, () => {
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host
  console.log(`豆包 + Muse + GPT 免费多模态算力中台（Free Media Hub v${pluginPackage.version}）已启动：http://${displayHost}:${port}`)
  console.log(`  Web 控制台（扫码/签到/识图）: http://${displayHost}:${port}/ui`)
  console.log(`  OpenAI / Toonflow Base URL : http://${displayHost}:${port}/v1  (doubao-image / doubao-video / muse-image / muse-video / muse-spark / gpt-image)`)
  console.log(`  Vision 豆包之眼识图接口     : http://${displayHost}:${port}/v1/vision/analyze`)
  console.log(`  Anthropic Base URL         : http://${displayHost}:${port}`)
  console.log(`  HTTP MCP Endpoint          : http://${displayHost}:${port}/mcp`)
  console.log(`  Hub Status                 : http://${displayHost}:${port}/v1/hub/status`)
  console.log(`  监听地址                   : ${host}:${port}${allowRemote ? '（局域网/Docker 已启用密钥鉴权）' : '（仅本机回环，已强制 API Key）'}`)
  console.log(`  无痕模式                   : ${ephemeral ? '开（账号零对话残留）' : '关（服务端真多轮）'}`)
  console.log(`  Muse 可用账号              : ${museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length}`)
  console.log(`  API Key 校验               : 已开启（所有业务请求须带 Authorization: Bearer <Key>）`)
  if (usedAutoToken && !explicitKey) {
    console.log(`  本地 Key 持久化文件         : ${tokenFile}${generatedLocalToken ? '（本次已生成）' : ''}`)
    console.log(`  调用示例                   : curl -H "Authorization: Bearer ${key}" http://${displayHost}:${port}/v1/models`)
  }
})

const shutdown = () => {
  signer?.close()
  void museEngine.close()
  server.close(() => process.exit(0))
  server.closeAllConnections?.()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

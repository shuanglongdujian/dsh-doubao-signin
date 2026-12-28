/**
 * dsh-doubao-signin —— Host 半身。
 *
 * 双入口统一架构：
 * 1. DeepSeek Harness 插件：
 *    - 模型选择器（provider: `doubao`）接入全部 15 个豆包模型（真逐字流式、默认无痕）；
 *    - Agent 工具：`doubao_login` / `doubao_chat` / `doubao_checkin` / `doubao_status` / `doubao_quota` / `doubao_accounts`；
 *    - 设置页卡片路由（`/plugins/dsh-doubao-signin/*`）。
 * 2. 本机 OpenAI + Anthropic 兼容反代网关（`127.0.0.1:8793`）：
 *    - `/v1/models`、`/v1/chat/completions`、`/v1/messages` 直接反代豆包模型，供外部软件使用；
 *    - 既可在 DSH 内随插件开启，也可通过 `npm run gateway` 独立启动。
 *
 * 本文件不 import 任何 `@deepseek-ai/*`：第三方插件跑在 profile 的 node_modules，
 * 那里没有核心包，一切交互走 `ctx` 服务面。
 *
 * @module dsh-doubao-signin
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { findClient, listTargets, runCheckin } from './src/checkin.js'
import { verifyDesktop } from './src/manual-verification.js'
import { loadCredentials, saveCredentials, openVerifyBrowser, resolveCookieHeader } from './src/login.js'
import { CREATIVE_MODELS, MODELS } from './src/protocol.js'
import { createDoubaoEngine, parseModelMode, resolveDoubaoModel } from './src/doubao-engine.js'
import { ClientSigner } from './src/signer.js'
import { parseQuotaSummary, renderQuota, QUOTA_PATH } from './src/quota.js'
import { buildDirectQuery, directPostJson, installSystemCaCertificates } from './src/direct.js'
import { describeEffectiveCatalog, invalidateDiscovery, refreshDiscovery } from './src/discovery.js'
import { identityFromFingerprint } from './src/browser-fingerprint.js'
import { findClientIdentity, loadCachedDesktopIdentity, saveCachedDesktopIdentity, toIdentity } from './src/identity.js'
import { registerQuotaRoute } from './src/routes.js'
import { createDoubaoAdapter, PROVIDER } from './src/doubao-adapter.js'
import { randomBytes } from 'node:crypto'
import { createOpenAIGateway } from './src/openai-gateway.js'
import { closeBrowserRelay } from './src/browser-relay.js'
import { createMediaStudio, defaultJobsPath } from './src/media-jobs.js'
import { analyzeVision } from './src/doubao-vision.js'
import { createMuseStore, parseMuseCookieInput } from './src/muse-store.js'
import {
  createMuseDirectStore,
  mintMuseModelApiKey,
  pollMuseDeviceToken,
  requestMuseDeviceCode,
} from './src/muse-direct.js'
import { createMuseEngine, loginMuseWithBrowser } from './src/muse-engine.js'
import { createGptImageEngine } from './src/gpt-image-engine.js'
import { runDoctor } from './src/doctor.js'
import { downloadMediaToLocal, extractMediaFromMessageList, LATEST_MESSAGELIST_PATH, mediaKindForPath, defaultMediaDir } from './src/media.js'
import { createRecipeStore, enhanceMediaPrompt, fillRecipePrompt } from './src/recipes.js'
import { probeFfmpeg, runMontage } from './src/montage.js'
import { notifyMediaEvent, notifyDailyDigest } from './src/notify.js'
import {
  accountCookieHeader,
  createLoginSession,
  loginAccount,
  SAVED_ACCOUNT_ID,
  clearAccountError,
  listEnabledAccounts,
  listPoolAccounts,
  loadPool,
  markAccountFailed,
  markAccountOk,
  resolvePoolCookie,
  preferAccount,
  removeAccount,
  renameAccount,
  savePool,
  setAccountEnabled,
} from './src/account-pool.js'
import { runAutoCheckin, loadAutoCheckinState } from './src/auto-checkin.js'
import { querySigninState, smartPerformCheckin, readCheckinRiskSummary, clearAllCheckinRiskAttempts } from './src/doubao-checkin.js'
import { createActivityLog } from './src/activity-log.js'

/** Cordis 插件名。 */
export const name = 'doubao-signin'

/** 唯一硬依赖：tools（工具）和 llm（让豆包模型出现在模型选择器）。 */
export const inject = ['tools', 'llm']

/** 默认配置；patch 里的 config 会逐项覆盖。 */
export const DEFAULTS = {
  /** 默认不在选择器里铺开的非核心模型：新装用户默认只展示 doubao-smart / doubao / doubao-expert，设置页「模型」里可随时打开。 */
  cdpPort: 9222,
  relaunchClient: false,
  exePath: '',
  defaultModel: 'doubao',
  timeoutMs: 180_000,
  /** 轮间最小间隔（毫秒）。 */
  minIntervalMs: 1500,
  /** 风控熔断冷却（毫秒）。 */
  riskCooldownMs: 10 * 60_000,
  /** 是否将账号直连风控避让标记与全局冷却落盘持久化（默认 true）。 */
  persistRiskState: true,
  /** 直连优先：健康账号先直连；710022004 风控优先走独立浏览器中转（不依赖也不打开豆包桌面软件）。 */
  directFirst: true,
  /** 是否允许在直连失败后拉起/借助豆包桌面客户端 CDP 页面中继（默认 false，避免选豆包模型自动弹出桌面软件）。 */
  allowBridgeFallback: false,
  /** 每日自动签到（默认开启，保持 v1.7.4 行为；关闭后在设置页关掉，启动延迟 autoCheckinDelayMs 跑一次，今天跑过就跳过）。 */
  autoCheckin: true,
  /** 自动签到启动延迟（毫秒）。 */
  autoCheckinDelayMs: 30_000,
  /** 遇到 710010702 且本机未安装豆包桌面版时，是否允许尝试无头 Edge/Chrome 浏览器通道（SamanthaDoubao UA + bdms 签名）。 */
  headlessBrowserCheckin: true,
  /** 多账号池：凭据失效时自动换下一个账号。 */
  accountFailover: true,
  /** 全部 15 个模型始终可见（含工作面模型）。 */
  includeWorkModels: true,
  /** 暂不在选择器与网关默认暴露「本地（:local）」模式（需开启时在配置里设为 true）。 */
  includeLocalModels: false,
  /** 在模型选择器中隐藏的模型 id（不含 :local 后缀）；设置页「模型」里逐个开关，隐藏后不影响 :local 与云端。 */
  // 默认不隐藏任何模型（保持 v1.7.4 兼容，避免升级后已有会话选中模型被隐藏而报 model-unavailable）。
  hiddenModels: [],
  /**
   * 无痕对话模式（默认 true，账号不留对话记录）：
   * - 对话面模型走 `/samantha/chat/completion` (`memory_type=2`)，服务端不建档；
   * - 工作面模型走 `/chat/completion` 并于流结束后自动调 `/im/conversation/batch_del_user_conv` 删除会话；
   * - 标题请求全部本地拦截生成，不发往豆包。
   */
  ephemeral: true,
  /** Muse 无痕反代模式（默认 true：每轮结束并落盘后自动删除/归档云端副对话；若 VM 不支持删除则复用单一槽位）。 */
  museEphemeral: true,
  /** 服务端真会话（仅在 ephemeral: false 时生效）。 */
  statefulChat: false,
  /** 本机 OpenAI / Anthropic 兼容反代网关开关（供 Cursor / Cherry Studio / Claude Code 等外部软件直连）。 */
  openaiGatewayEnabled: false,
  openaiGatewayPort: 8793,
  openaiGatewayKey: '',
  openaiGatewayModelIds: [],
  /** 媒体生成与消费保护配置（借鉴 dsh-jimeng 四重闸门与 dsh-video-gen-plugin 异步宽限策略）。 */
  allowSpend: true,
  allowVideoSpend: true,
  minCreditsToKeep: 0,
  videoWaitGraceMs: 120_000,
  mediaOutputDir: '',
  downloadSelectorMedia: true,
  persistJobs: true,
  notifyDesktop: true,
  notifyWebhookUrl: '',
  notifyMinDurationMs: 30_000,
  fallbackImageBaseUrl: '',
  fallbackImageModel: '',
  fallbackImageApiKey: '',
  /** 设置面板主题：auto 跟随 DSH 宿主，light 强制浅色，dark 强制深色。 */
  theme: 'auto',
  /** 是否持久化本地脱敏活动日志（最多 200 条 / 1 MiB，不含 Cookie/正文）。 */
  persistActivityLog: true,
  /** 模型上下文窗口档位：auto（按各模型真实上限）/ 32k / 64k / 128k / 200k / 256k / 300k / custom。 */
  contextWindowPreset: 'auto',
  /** 自定义上下文窗口 token 数（仅 contextWindowPreset === 'custom' 时生效）。 */
  contextWindowCustom: 0,
  /** 是否允许突破豆包模型默认上游上限（默认 false：按模型真实上限裁剪，避免豆包服务端截断）。 */
  contextWindowAllowExceed: false,
}

/**
 * DSH 宿主提供的 schemastery。独立运行（单测 / `npm run gateway`）时没有宿主，优雅降级为无 schema。
 */
let z
let schemaImportError = ''
try {
  z = (await import('@deepseek-ai/schemastery')).default
} catch (error) { schemaImportError = String(error?.message ?? error) }

/** 标 volatile：DSH 设置页可直接编辑，保存后提交到运行中的 config 引用（无需重启插件）。 */
const live = schema => schema.extra('volatile', true)

/**
 * 插件 Config schema。DSH 的 configForms 只会给声明了 volatile 字段的插件生成可编辑表单；
 * 没有这份 schema，设置页拿不到 settingsScope，点保存什么都不会发生。
 * 字段与 DEFAULTS 一一对应，默认值也来自 DEFAULTS。
 */
export const Config = z ? z.object({
  cdpPort: live(z.number().default(DEFAULTS.cdpPort)),
  relaunchClient: live(z.boolean().default(DEFAULTS.relaunchClient)),
  exePath: live(z.string().default(DEFAULTS.exePath)),
  defaultModel: live(z.string().default(DEFAULTS.defaultModel)),
  timeoutMs: live(z.number().default(DEFAULTS.timeoutMs)),
  minIntervalMs: live(z.number().default(DEFAULTS.minIntervalMs)),
  riskCooldownMs: live(z.number().default(DEFAULTS.riskCooldownMs)),
  persistRiskState: live(z.boolean().default(DEFAULTS.persistRiskState)),
  directFirst: live(z.boolean().default(DEFAULTS.directFirst)),
  allowBridgeFallback: live(z.boolean().default(DEFAULTS.allowBridgeFallback)),
  autoCheckin: live(z.boolean().default(DEFAULTS.autoCheckin)),
  autoCheckinDelayMs: live(z.number().default(DEFAULTS.autoCheckinDelayMs)),
  headlessBrowserCheckin: live(z.boolean().default(DEFAULTS.headlessBrowserCheckin)),
  accountFailover: live(z.boolean().default(DEFAULTS.accountFailover)),
  includeWorkModels: live(z.boolean().default(DEFAULTS.includeWorkModels)),
  includeLocalModels: live(z.boolean().default(DEFAULTS.includeLocalModels)),
  hiddenModels: live(z.array(z.string()).default(DEFAULTS.hiddenModels)),
  ephemeral: live(z.boolean().default(DEFAULTS.ephemeral)),
  museEphemeral: live(z.boolean().default(DEFAULTS.museEphemeral)),
  statefulChat: live(z.boolean().default(DEFAULTS.statefulChat)),
  openaiGatewayEnabled: live(z.boolean().default(DEFAULTS.openaiGatewayEnabled)),
  openaiGatewayPort: live(z.number().default(DEFAULTS.openaiGatewayPort)),
  openaiGatewayKey: live(z.string().default(DEFAULTS.openaiGatewayKey)),
  openaiGatewayModelIds: live(z.array(z.string()).default(DEFAULTS.openaiGatewayModelIds)),
  allowSpend: live(z.boolean().default(DEFAULTS.allowSpend)),
  allowVideoSpend: live(z.boolean().default(DEFAULTS.allowVideoSpend)),
  minCreditsToKeep: live(z.number().default(DEFAULTS.minCreditsToKeep)),
  videoWaitGraceMs: live(z.number().default(DEFAULTS.videoWaitGraceMs)),
  mediaOutputDir: live(z.string().default(DEFAULTS.mediaOutputDir)),
  downloadSelectorMedia: live(z.boolean().default(DEFAULTS.downloadSelectorMedia)),
  persistJobs: live(z.boolean().default(DEFAULTS.persistJobs)),
  notifyDesktop: live(z.boolean().default(DEFAULTS.notifyDesktop)),
  notifyWebhookUrl: live(z.string().default(DEFAULTS.notifyWebhookUrl)),
  notifyMinDurationMs: live(z.number().default(DEFAULTS.notifyMinDurationMs)),
  fallbackImageBaseUrl: live(z.string().default(DEFAULTS.fallbackImageBaseUrl)),
  fallbackImageModel: live(z.string().default(DEFAULTS.fallbackImageModel)),
  fallbackImageApiKey: live(z.string().default(DEFAULTS.fallbackImageApiKey)),
  theme: live(z.string().default(DEFAULTS.theme)),
  persistActivityLog: live(z.boolean().default(DEFAULTS.persistActivityLog)),
  contextWindowPreset: live(z.string().default(DEFAULTS.contextWindowPreset)),
  contextWindowCustom: live(z.number().default(DEFAULTS.contextWindowCustom)),
  contextWindowAllowExceed: live(z.boolean().default(DEFAULTS.contextWindowAllowExceed)),
}).loose() : undefined

/** 聊天工具的参数 JSON Schema（隐式根对象，逐属性写 required）。 */
const CHAT_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    prompt: { type: 'string', description: '要发送的内容。' },
    system: { type: 'string', description: '系统设定，会以「[系统设定]」前缀拼进 prompt。' },
    model: {
      type: 'string',
      enum: [...Object.keys(CREATIVE_MODELS), ...Object.keys(MODELS)],
      description: `模型，默认 ${DEFAULTS.defaultModel}。doubao-image / doubao-video 为生图/生视频直达模型；其余为豆包云端模型。`,
    },
    mode: {
      type: 'string',
      enum: ['cloud', 'local'],
      description: '运行模式：cloud（豆包云端能力）或 local（专注调本机工具操控电脑）。',
    },
    reasoningEffort: {
      type: 'string',
      enum: ['low', 'medium', 'high', 'xhigh', 'max'],
      description: '思考深度档位（部分模型支持）。',
    },
    ephemeral: {
      type: 'boolean',
      description: '是否开启无痕模式（不在豆包账号留下对话记录）。默认跟随插件配置（true）。',
    },
    tools: {
      type: 'array',
      description: 'OpenAI 风格 tools 数组；用 <tool_call> 文本协议仿真后解析回 toolCalls。',
      items: { type: 'object', additionalProperties: true },
    },
    timeoutMs: { type: 'integer', description: `超时毫秒数，默认 ${DEFAULTS.timeoutMs}。` },
  },
  required: ['prompt'],
}

/** 聊天工具的返回 schema。 */
const CHAT_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string' },
    model: { type: 'string' },
    thinking: { type: 'string' },
    toolCalls: { type: 'array', items: { type: 'object', additionalProperties: true } },
    media: { type: 'array', items: { type: 'object', additionalProperties: true } },
    unknownFrames: { type: 'integer' },
    notes: { type: 'array', items: { type: 'string' } },
  },
  required: ['text', 'model', 'notes'],
}

/** 签到工具的参数 schema。 */
const CHECKIN_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  properties: {
    dryRun: { type: 'boolean', description: '只判定状态、不点击。第一次用请先跑这个。' },
    relaunchClient: { type: 'boolean', description: '端口没开时是否重启客户端。' },
    exePath: { type: 'string', description: '显式指定客户端可执行文件，跳过自动发现。' },
    timeoutMs: { type: 'integer', description: '等待签到页就绪的毫秒数，默认 25000。' },
  },
}

/** 签到工具的返回 schema。 */
const CHECKIN_OUTPUT = {
  type: 'object',
  additionalProperties: true,
  properties: {
    ok: { type: 'boolean' },
    state: { type: 'string' },
    message: { type: 'string' },
  },
  required: ['ok', 'state', 'message'],
}

/** 状态工具的参数 schema。 */
const STATUS_PARAMETERS = { type: 'object', additionalProperties: false, properties: {} }

/** 状态工具的返回 schema。 */
const STATUS_OUTPUT = {
  type: 'object',
  additionalProperties: true,
  properties: {
    clientFound: { type: 'boolean' },
    summary: { type: 'string' },
  },
  required: ['clientFound', 'summary'],
}

/**
 * 取一个能用的 logger（兼容对象形态与工厂形态，缺服务时退回 console）。
 * @param {object} ctx - Cordis 上下文。
 * @returns {{info: Function, warn: Function, error: Function}} logger。
 */
function makeLogger(ctx) {
  let raw
  try {
    raw = ctx?.logger
  } catch {
    raw = undefined
  }
  if (raw && typeof raw.info === 'function') {
    return { info: raw.info.bind(raw), warn: raw.warn?.bind(raw) ?? raw.info, error: raw.error?.bind(raw) ?? raw.info }
  }
  if (typeof raw === 'function') {
    try {
      const sub = raw('doubao')
      if (sub && typeof sub.info === 'function') {
        return { info: sub.info.bind(sub), warn: sub.warn?.bind(sub) ?? sub.info, error: sub.error?.bind(sub) ?? sub.info }
      }
    } catch {
      // 工厂调用失败落回 console
    }
  }
  return { info: console.info, warn: console.warn, error: console.error }
}

/**
 * 挂载插件。
 * @param {object} ctx - Cordis 上下文。
 * @param {object} [rawConfig] - patch 提供的配置，缺项用 DEFAULTS 补。
 * @returns {Promise<void>} 注册完成。
 */
export async function apply(ctx, rawConfig = {}) {
  installSystemCaCertificates()
  const debugSink = (() => {
    try {
      if (process.env.DSH_DOUBAO_DEBUG !== '1') return null
      const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
      const file = path.join(home, 'doubao-signin-debug.log')
      return message => fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`, { encoding: 'utf8' })
    } catch {
      return null
    }
  })()
  debugSink?.(`apply entered, pid=${process.pid}`)
  debugSink?.(`Config schema: ${z ? 'present' : 'MISSING'}${z ? '' : ' — ' + schemaImportError}`)

  // DSH 的 volatile 字段是 live 引用（带 get()），保存设置时会就地提交到传入的 rawConfig；
  // 不能拷贝成快照，否则拿不到更新后的值。读取时解包 volatile，缺省字段回退 DEFAULTS。
  const config = new Proxy(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver)
      const plain = value !== null && typeof value === 'object' && Symbol.for('cosmokit.volatile.write') in value
        ? value.get()
        : value
      return plain === undefined && Object.hasOwn(DEFAULTS, key) ? DEFAULTS[key] : plain
    },
  })
  const logger = makeLogger(ctx)
  const log = (...args) => {
    debugSink?.(args.map(a => String(a)).join(' '))
    try {
      logger.info(...args)
    } catch {
      // 日志失败不影响工具本身
    }
  }

  let signer = null
  let gatewayListening = false
  let identityCache

  const getIdentity = () => {
    if (identityCache !== undefined) return identityCache
    const probe = findClientIdentity()
    if (probe.found) {
      const identity = toIdentity({ ...probe.info, desktopRegistered: true })
      saveCachedDesktopIdentity(identity)
      identityCache = { found: true, identity, source: probe.dir }
      return identityCache
    }
    const cached = loadCachedDesktopIdentity()
    if (cached) {
      identityCache = { found: true, identity: cached, source: 'cached-desktop-identity' }
      return identityCache
    }
    identityCache = { found: false }
    return identityCache
  }

  const resolveIdentity = () => getIdentity()?.identity ?? identityFromFingerprint()

  let connecting
  const ensureSigner = async () => {
    if (config.directFirst !== false && config.allowBridgeFallback === false) {
      throw new Error('桌面客户端回退已关闭，请在登录页扫码。')
    }
    if (connecting) return connecting
    if (signer?.conn?.isOpen) return signer
    signer?.close()
    const client = new ClientSigner({
      port: config.cdpPort,
      exePath: config.exePath || undefined,
      relaunchClient: config.relaunchClient,
      log,
    })
    signer = client
    connecting = client.connect().then(() => client).catch(error => {
      client.close()
      throw error
    }).finally(() => { connecting = undefined })
    return connecting
  }
  ctx.effect?.(() => () => signer?.close())

  const cookieSource = async () => resolveCookieHeader({
    fromClient: async () => {
      const client = await ensureSigner()
      const header = await client.cookieHeader()
      // 若成功从真实豆包桌面客户端借到会话 Cookie，顺手以 DPAPI 加密落盘，方便后续免开客户端复用
      if (header && !process.env.NODE_TEST_CONTEXT && !loadCredentials()) {
        const parsed = String(header).split(';').map(s => s.trim()).filter(Boolean).map(p => {
          const eq = p.indexOf('=')
          return eq > 0 ? { name: p.slice(0, eq).trim(), value: p.slice(eq + 1).trim() } : null
        }).filter(Boolean)
        if (parsed.length > 0) {
          try { saveCredentials(parsed) } catch { /* 忽略落盘错误 */ }
        }
      }
      return header
    },
    fromPool: resolvePoolCookie,
  })

  let lastKnownCredits
  const fetchQuotaSummary = async signal => {
    const cookie = await cookieSource().catch(() => ({ header: '', source: 'none', ready: false }))
    if (cookie.blocked) return { ok: false, summary: '没有可用账号，请在登录页启用账号或重新扫码。' }
    let payload
    if (cookie.header) {
      const probe = getIdentity()
      const query = probe.found
        ? buildDirectQuery(probe.identity)
        : `aid=582478&device_platform=web&_t=${Date.now()}`
      const res = await fetch(`https://www.doubao.com${QUOTA_PATH}?${query}`, {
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
      if (!res.ok) throw new Error(`额度端点 HTTP ${res.status}`)
      payload = await res.json()
    } else {
      const client = await ensureSigner()
      payload = await client.getQuota(signal)
    }
    const parsed = parseQuotaSummary(payload)
    if (!parsed) {
      return {
        ok: false,
        summary: '无法解析额度信息，请稍后重试。'
      }
    }
    if (typeof parsed.total === 'number' && Number.isFinite(parsed.total)) {
      lastKnownCredits = parsed.total
    }
    return {
      ok: true,
      total: parsed.total,
      ...(typeof parsed.expiringSoon === 'number' && parsed.expiringSoon > 0 ? { expiringSoon: parsed.expiringSoon } : {}),
      windows: parsed.windows,
      source: cookie.source,
      summary: renderQuota(parsed.windows, parsed.total, parsed.expiringSoon ?? 0),
    }
  }

  const readCheckinStatus = async () => {
    const cookie = await cookieSource().catch(() => ({ header: '' }))
    if (!cookie.header) {
      return { ok: false, state: 'unlogged', message: '没有登录凭据。先扫码登录，再查签到状态。' }
    }
    const res = await querySigninState({ cookieHeader: cookie.header, ids: resolveIdentity() })
    return { ...res, risk: readCheckinRiskSummary() }
  }

  const activityLog = createActivityLog({ persist: config.persistActivityLog !== false })

  const executePluginCheckin = async ({ cookie, dryRun = false, exePath, port = config.cdpPort, relaunchClient = config.relaunchClient } = {}) => {
    const resolvedCookie = cookie ?? await cookieSource().catch(() => ({ header: '' }))
    if (resolvedCookie.blocked) return { ok: false, state: 'unlogged', message: '没有可用账号，请启用账号或重新扫码。' }
    const ids = resolveIdentity()
    if (dryRun) {
      if (!resolvedCookie?.header) return readCheckinStatus()
      return querySigninState({ cookieHeader: resolvedCookie.header, ids })
    }
    if (resolvedCookie?.header) {
      const accountKey = resolvedCookie.account?.id === SAVED_ACCOUNT_ID ? undefined : resolvedCookie.account?.id
      // 优先走免客户端隐身无头浏览器通道（官方 bdms.js 真签名），避免无签名 HTTP 先触 710010702
      const res = await smartPerformCheckin({
        cookieHeader: resolvedCookie.header,
        ids,
        accountKey,
        preferHeadless: config.headlessBrowserCheckin !== false,
      })
      if (resolvedCookie.account?.id) {
        if (res.ok) markAccountOk(resolvedCookie.account.id)
        else if (res.state === 'unlogged') markAccountFailed(resolvedCookie.account.id, res.message)
      }
      // 已选账号的签到只返回该账号自己的结果。
      activityLog.record({
        action: 'checkin',
        status: res.ok ? 'ok' : (res.state === 'risk_blocked' ? 'warn' : 'error'),
        summary: res.message || `签到状态：${res.state}`,
        accountId: resolvedCookie.account?.id,
        accountLabel: resolvedCookie.account?.label,
      })
      return res
    }
    try {
      await findClient(exePath || config.exePath || undefined)
      const fallbackRes = await runCheckin({
        port,
        exePath: exePath || config.exePath || undefined,
        dryRun: false,
        relaunchClient,
        timeoutMs: 30_000,
      })
      activityLog.record({
        action: 'checkin',
        status: fallbackRes?.ok ? 'ok' : 'error',
        summary: fallbackRes?.message || `客户端签到：${fallbackRes?.state ?? 'unknown'}`,
      })
      return fallbackRes
    } catch {
      const noCookieRes = {
        ok: false,
        state: 'no_cookie',
        message: '没有豆包登录凭据。请先在设置页「登录」标签扫码（或调用 doubao_login），即可直接在插件内完成签到。',
      }
      activityLog.record({ action: 'checkin', status: 'warn', summary: noCookieRes.message })
      return noCookieRes
    }
  }

  /** 一键批量签到（内置防重入锁）：顺序为账号池内全部已启用账号执行每日签到（无号池时回落主账号）。 */
  let batchCheckinTask = null
  const executeBatchCheckin = async () => {
    if (batchCheckinTask) return batchCheckinTask
    const run = async () => {
      const accounts = listEnabledAccounts()
      if (!accounts.length) {
        const single = await executePluginCheckin({ dryRun: false })
        const already = ['already', 'already_signed'].includes(single?.state)
        const succeeded = single?.ok === true && !already ? 1 : 0
        return {
          ok: single?.ok === true,
          total: 1,
          succeeded,
          already: already ? 1 : 0,
          failed: single?.ok === true ? 0 : 1,
          message: single?.message || '已完成主账号签到检查。',
          results: [{ id: 'primary', label: '当前主账号', ok: single?.ok === true, state: single?.state ?? 'unknown', message: single?.message ?? '' }],
        }
      }
      const results = []
      let succeeded = 0
      let already = 0
      let failed = 0
      for (let i = 0; i < accounts.length; i += 1) {
        const acct = accounts[i]
        const header = accountCookieHeader(acct)
        if (!header) {
          failed += 1
          activityLog.record({
            action: 'checkin',
            status: 'error',
            summary: '批量签到跳过：凭据缺失或已失效',
            accountId: acct.id,
            accountLabel: acct.label || acct.id,
          })
          results.push({ id: acct.id, label: acct.label || acct.id, ok: false, state: 'unlogged', message: '凭据缺失或已失效' })
          continue
        }
        const res = await executePluginCheckin({
          cookie: { header, source: 'pool', account: acct, ready: true },
          dryRun: false,
        }).catch(err => ({ ok: false, state: 'error', message: err.message }))
        const isAlready = ['already', 'already_signed'].includes(res?.state)
        if (res?.ok && isAlready) already += 1
        else if (res?.ok) succeeded += 1
        else failed += 1
        results.push({
          id: acct.id,
          label: acct.label || acct.id,
          ok: res?.ok === true,
          state: res?.state ?? 'unknown',
          message: res?.message ?? '',
        })
        if (i + 1 < accounts.length) {
          await new Promise(r => setTimeout(r, 1200))
        }
      }
      const summary = `全号签到完成：共 ${accounts.length} 个账号（新签 ${succeeded} · 已签 ${already} · 失败 ${failed}）`
      activityLog.record({
        action: 'checkin_batch',
        status: failed === 0 ? 'ok' : (succeeded + already > 0 ? 'warn' : 'error'),
        summary,
      })
      return {
        ok: failed === 0,
        total: accounts.length,
        succeeded,
        already,
        failed,
        message: summary,
        results,
      }
    }
    batchCheckinTask = run().finally(() => { batchCheckinTask = null })
    return batchCheckinTask
  }

  // —— 统一核心引擎 ——
  const engine = createDoubaoEngine({
    config,
    getIdentity,
    cookieSource,
    ensureSigner,
    getRemainingCredits: () => lastKnownCredits,
    log,
  })

  // —— Muse 账号池与引擎（直连 OAuth/API Key 零对话框优先 + muse.ai 无痕 Hatch 兜底） ——
  const museStore = createMuseStore({ persist: !process.env.NODE_TEST_CONTEXT })
  const museDirectStore = createMuseDirectStore({ persist: !process.env.NODE_TEST_CONTEXT })
  const museEngine = createMuseEngine({
    store: museStore,
    directStore: museDirectStore,
    mediaOutputDir: config.mediaOutputDir || undefined,
    browserPath: config.museBrowserPath || undefined,
    cdpPort: config.museCdpPort,
    ephemeral: config.museEphemeral !== false && config.ephemeral !== false,
  })
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => void museEngine.close(), 'doubao: muse engine')
  }

  // —— 第三生图引擎（gpt-image：OpenAI 兼容生图 API / 本机已登录 ChatGPT 浏览器标签页） ——
  const gptEngine = createGptImageEngine({
    initialConfig: config,
    mediaOutputDir: config.mediaOutputDir || undefined,
  })

  // —— 专业生图 / 生视频媒体工作室（工具、MCP、画廊与反代网关共享） ——
  const mediaStudio = createMediaStudio({
    engine,
    museEngine,
    gptEngine,
    checkQuota: () => fetchQuotaSummary(AbortSignal.timeout(15_000)),
    resolveCookie: () => cookieSource(),
    checkConversationMedia: async cid => {
      const cookie = await cookieSource().catch(() => ({ header: '' }))
      const id = getIdentity()?.identity ?? identityFromFingerprint()
      const res = await directPostJson({
        path: LATEST_MESSAGELIST_PATH,
        body: { request_list: [{ conversation_id: String(cid), message_index: 0, count: 20 }] },
        identity: id,
        getCookie: async () => cookie.header,
        signal: AbortSignal.timeout(15_000),
      })
      if (!res?.ok || !res?.data) return { media: [], pending: true }
      return extractMediaFromMessageList(res.data, String(cid))
    },
    onNotify: ev => notifyMediaEvent(ev, {
      desktop: config.notifyDesktop !== false && !process.env.NODE_TEST_CONTEXT,
      webhookUrl: config.notifyWebhookUrl,
      minDurationMs: config.notifyMinDurationMs,
    }),
    jobsFile: config.persistJobs !== false ? defaultJobsPath() : false,
    config,
  })
  const recipeStore = createRecipeStore()

  // —— LLM provider：让豆包模型（及已配置的扩展模型）进入 DSH 选择器 ——
  const adapter = createDoubaoAdapter({
    config,
    engine,
    museEngine,
    gptEngine,
    isMuseReady: () => museEngine.isAnyReady(),
    isGptReady: () => gptEngine.isReady(),
    mediaStudio,
    downloadMedia: async (url, dlOpts) => {
      const cookie = await cookieSource().catch(() => ({ header: '' }))
      const id = getIdentity()?.identity ?? identityFromFingerprint()
      return downloadMediaToLocal(url, {
        ...dlOpts,
        ...(config.mediaOutputDir ? { outputDir: config.mediaOutputDir } : {}),
        cookieHeader: cookie.header,
        userAgent: id?.userAgent,
      })
    },
    log,
  })
  try {
    if (typeof ctx.llm?.registerAdapter === 'function') {
      const releaseAdapter = ctx.llm.registerAdapter([PROVIDER], adapter)
      ctx.effect(() => () => releaseAdapter(), 'doubao: llm adapter')
      log('LLM provider 已注册: ' + PROVIDER)
    }
  } catch (error) {
    log('LLM provider 注册失败（工具仍可用）: ' + error.message)
  }

  // —— 本机 OpenAI / Anthropic 兼容反代网关（支持运行期改配置/开关热启停） ——
  let gatewayServer = null
  let gatewayBoundPort = 0
  let gatewayFingerprint = ''
  let gatewayActiveKey = ''
  let gatewayRetryAt = 0
  let sharedLogin = null
  const gatewayTokenFile = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'doubao-signin', 'gateway-local-token')
  const resolveGatewayKey = () => {
    const explicit = String(process.env.DOUBAO_GATEWAY_KEY ?? config.openaiGatewayKey ?? '').trim()
    if (explicit) return explicit
    try {
      if (fs.existsSync(gatewayTokenFile)) {
        const existing = fs.readFileSync(gatewayTokenFile, 'utf8').trim()
        if (existing) return existing
      }
      fs.mkdirSync(path.dirname(gatewayTokenFile), { recursive: true })
      const token = randomBytes(24).toString('hex')
      fs.writeFileSync(gatewayTokenFile, token + '\n', { encoding: 'utf8', mode: 0o600 })
      try { fs.chmodSync(gatewayTokenFile, 0o600) } catch { /* Windows 上 mode 尽力而为 */ }
      return token
    } catch (error) {
      log('读写本地网关 token 失败：' + error.message)
      return ''
    }
  }
  const readGatewayPort = () => {
    const raw = config.openaiGatewayPort
    const port = raw === '' || raw === null || raw === undefined ? DEFAULTS.openaiGatewayPort : Number(raw)
    return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
  }
  const closeGatewayServer = () => {
    const old = gatewayServer
    gatewayServer = null
    gatewayListening = false
    gatewayBoundPort = 0
    if (old) {
      try { old.close() } catch { /* ignore */ }
      try { old.closeAllConnections?.() } catch { /* ignore */ }
    }
  }
  const syncGateway = () => {
    const enabled = config.openaiGatewayEnabled === true
    const port = readGatewayPort()
    const key = enabled ? resolveGatewayKey() : ''
    gatewayActiveKey = key
    const nextFp = JSON.stringify({
      enabled: enabled && port !== null,
      port,
      key,
      modelIds: Array.isArray(config.openaiGatewayModelIds) ? config.openaiGatewayModelIds : [],
      includeWorkModels: config.includeWorkModels !== false,
      includeLocalModels: config.includeLocalModels !== false,
      timeoutMs: config.timeoutMs,
    })
    if (nextFp === gatewayFingerprint) return
    if (gatewayRetryAt && Date.now() < gatewayRetryAt) return
    closeGatewayServer()
    gatewayFingerprint = nextFp
    if (!enabled) return
    if (port === null) {
      log('反代网关未启动：openaiGatewayPort 必须是 1 到 65535 的整数。')
      return
    }
    let server
    try {
      server = createOpenAIGateway({
        engine,
        museEngine,
        gptEngine,
        mediaStudio,
        mediaOutputDir: config.mediaOutputDir || undefined,
        key,
        requireKey: Boolean(key),
        modelIds: config.openaiGatewayModelIds,
        includeWorkModels: config.includeWorkModels !== false,
        includeLocalModels: config.includeLocalModels !== false,
        timeoutMs: config.timeoutMs,
        hubActions: {
          startLogin: opts => sharedLogin
            ? sharedLogin.start(opts ?? {})
            : { ok: false, phase: 'unsupported', message: '扫码登录尚未就绪，请稍后重试。' },
          pollLogin: () => sharedLogin ? sharedLogin.poll() : { phase: 'idle', message: '' },
          cancelLogin: () => { sharedLogin?.cancel(); return { ok: true, phase: 'idle' } },
          readQuota: sig => readQuota(sig),
          readDoctor: () => runDoctor({
            cookieSource,
            listAccounts: listEnabledAccounts,
            resolveIdentity,
            readCheckinStatus,
            readCheckinRisk: () => readCheckinRiskSummary(),
            readCircuit: () => ({
              open: engine.circuit.open,
              remainingSec: engine.circuit.open ? Math.ceil(engine.circuit.remainingMs / 1000) : 0,
            }),
            readMuseStatus: () => {
              const list = museStore.listAccounts()
              return { usableCount: list.filter(a => a.enabled && a.essentialOk).length }
            },
            readGatewayStatus: () => ({
              gatewayEnabled: config.openaiGatewayEnabled === true,
              gatewayPort: gatewayBoundPort || port,
              gatewayListening,
            }),
            readGptStatus: () => gptEngine.getStatus(),
          }),
          readCheckinStatus,
          runCheckin: () => executePluginCheckin({ dryRun: false }),
          resetCheckinRisk: () => clearAllCheckinRiskAttempts(),
          readTasks: async () => {
            const cookie = await cookieSource().catch(() => ({ header: '' }))
            if (!cookie.header) return { ok: false, tasks: [], milestones: [], message: '没有登录凭据，先扫码登录。' }
            const { queryTasks } = await import('./src/doubao-tasks.js')
            return queryTasks({ cookieHeader: cookie.header, ids: resolveIdentity() })
          },
          claimTask: async opts => {
            const cookie = await cookieSource().catch(() => ({ header: '' }))
            if (!cookie.header) return { ok: false, message: '没有登录凭据，先扫码登录。' }
            if (opts?.taskCode === 'daily_signin') return executePluginCheckin({ cookie, dryRun: false })
            const { claimTaskReward } = await import('./src/doubao-task-actions.js')
            return claimTaskReward({ cookieHeader: cookie.header, taskId: opts?.taskId, taskCode: opts?.taskCode, fields: opts?.fields, ids: resolveIdentity() })
          },
        },
      })
    } catch (error) {
      log('反代网关未启动：' + error.message)
      gatewayFingerprint = ''
      return
    }
    server.on('error', error => {
      if (gatewayServer !== server) return
      gatewayListening = false
      gatewayBoundPort = 0
      gatewayServer = null
      // 监听失败（如 EADDRINUSE）后清空指纹并退避重试，避免网关永久停摆到下次改配置。
      gatewayFingerprint = ''
      gatewayRetryAt = Date.now() + 5000
      log('反代网关监听失败：' + (error.code ?? error.name))
    })
    server.listen(port, '127.0.0.1', () => {
      if (gatewayServer !== server) return
      gatewayListening = true
      gatewayRetryAt = 0
      const addr = server.address()
      gatewayBoundPort = typeof addr === 'object' && addr ? addr.port : port
      log(`豆包反代网关已启动：OpenAI http://127.0.0.1:${gatewayBoundPort}/v1 | Anthropic http://127.0.0.1:${gatewayBoundPort}${key ? '' : '（仅本机回环免密）'}`)
    })
    gatewayServer = server
  }
  syncGateway()
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      syncGateway()
      // 宿主对 volatile 字段热更新不会重跑插件 apply；轻量轮询配置指纹以在 1.5s 内启停/换端口。
      const timer = setInterval(() => {
        try { syncGateway() } catch (err) { log('反代网关同步配置异常：' + err.message) }
      }, 1500)
      timer.unref?.()
      return () => {
        clearInterval(timer)
        closeGatewayServer()
        gatewayFingerprint = ''
      }
    }, 'doubao: OpenAI/Anthropic gateway')
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { void closeBrowserRelay() }, 'doubao: browser relay cleanup')
  }

  // —— doubao_accounts：账号池管理 ——
  ctx.tools.register({
    name: 'doubao_accounts',
    description:
      '管理豆包账号池：列出账号与各自的额度、启用或停用某个账号。'
      + '多个账号时，聊天和额度查询会自动用剩余额度最多的那个；'
      + '某个账号凭据失效时会自动换下一个。加账号用 doubao_login（带 label 参数）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'enable', 'disable'],
          description: 'list=看账号池（默认）；enable/disable=启用或停用某个账号。',
        },
        accountId: { type: 'string', description: 'enable/disable 时指定账号 id。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          summary: { type: 'string' },
        },
        required: ['ok', 'summary'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary }]
      },
    },
    timeoutMs: 60_000,
    isConcurrencySafe: () => true,
    presentCall() {
      return { card: 'generic', title: '豆包账号池', kind: 'other', rawInput: {} }
    },
    async execute(args) {
      const pool = loadPool()
      if (args.action === 'enable' || args.action === 'disable') {
        const a = pool.accounts.find(x => x.id === args.accountId)
        if (!a) return { ok: false, summary: `没有这个账号: ${args.accountId}` }
        if (args.action === 'enable') {
          a.enabled = true
          a.disabledReason = null
        } else {
          a.enabled = false
          a.disabledReason = '用户停用'
        }
        savePool(pool)
        lastKnownCredits = undefined
        invalidateDiscovery()
        return { ok: true, summary: `账号 ${a.label ?? a.id} 已${args.action === 'enable' ? '启用' : '停用'}` }
      }

      const rows = []
      for (const a of pool.accounts) {
        let quota = a.quota ?? null
        const header = a.enabled !== false && !a.disabledReason ? accountCookieHeader(a) : ''
        if (header) {
          try {
            const res = await fetch(`https://www.doubao.com${QUOTA_PATH}?aid=497858&device_platform=web&_t=${Date.now()}`, {
              method: 'POST',
              headers: {
                'content-type': 'application/json', accept: 'application/json, text/plain, */*',
                origin: 'https://www.doubao.com', referer: 'https://www.doubao.com/chat/',
                'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
                cookie: header,
              },
              body: '{}',
              signal: AbortSignal.timeout(15_000),
            })
            if (res.ok) {
              const parsed = parseQuotaSummary(await res.json())
              if (parsed) {
                quota = { total: parsed.total, windows: parsed.windows.length }
                markAccountOk(a.id, quota)
              }
            }
          } catch (error) {
            markAccountFailed(a.id, error.message, false)
          }
        }
        rows.push(
          `  ${a.label ?? a.id}  ${a.enabled === false ? '(已停用)' : ''}  `
          + `剩余额度 ${quota?.total ?? '未知'}  ${a.lastError ? '上次错误: ' + a.lastError : ''}`,
        )
      }
      const auto = loadAutoCheckinState()
      const summary = [
        `账号池（${pool.accounts.length} 个）:`,
        ...(rows.length ? rows : ['  （空）—— 用 doubao_login 扫码登录一个账号']),
        `自动签到: ${auto.enabled ? '开' : '关'} | 上次跑: ${auto.lastDate ?? '从未'}`,
      ].join('\n')
      return { ok: true, summary }
    },
  })

  // —— doubao_login：浏览器扫码登录 ——
  ctx.tools.register({
    name: 'doubao_login',
    description:
      '打开浏览器扫码登录豆包（用抖音 App 扫），把会话 cookie 保存到本机，'
      + '之后聊天/额度/签到都用这份凭据。**不需要安装豆包桌面客户端**。'
      + '再次扫码可以添加其他账号，重复扫码同一账号会更新登录状态。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        timeoutMs: { type: 'integer', description: '等待扫码的毫秒数，默认 180000（3 分钟）。' },
        browserPath: { type: 'string', description: '显式指定 Chrome/Edge 路径，缺省自动发现。' },
        dryRun: { type: 'boolean', description: '只看当前登录态、不拉起浏览器。' },
        label: {
          type: 'string',
          description: '可选的账号显示名称，留空自动命名。',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
          cookieCount: { type: 'integer' },
        },
        required: ['ok', 'message'],
      },
      render(_args, value) {
        const out = [`${value.ok ? '✓' : '✗'} ${value.message}`]
        if (value.path) out.push(`  凭据: ${value.path}`)
        if (value.cookieCount) out.push(`  cookie 数: ${value.cookieCount}`)
        if (value.missingCore?.length) out.push(`  缺: ${value.missingCore.join(', ')}`)
        return [{ type: 'text', text: out.join('\n') }]
      },
    },
    timeoutMs: 240_000,
    isConcurrencySafe: () => false,
    presentCall(args) {
      return { card: 'generic', title: args.dryRun ? '豆包登录状态' : '豆包扫码登录', kind: 'other', rawInput: args }
    },
    async execute(args, exec) {
      if (args.dryRun === true) {
        const resolved = resolvePoolCookie()
        if (!resolved?.ready) return { ok: false, message: '没有可用的本机登录凭据，请启用账号或扫码登录。' }
        return { ok: true, message: '本机凭据已就绪：' + resolved.account.label, cookieCount: resolved.header.split(';').length }
      }
      const progress = []
      const result = await loginAccount({
        label: args.label,
        timeoutMs: args.timeoutMs ?? 180_000,
        browserPath: args.browserPath || undefined,
        signal: exec?.signal,
        onProgress: msg => progress.push(msg),
      })
      if (result.ok) {
        engine.circuit.reset()
        lastKnownCredits = undefined
        invalidateDiscovery()
        log('doubao_login 扫码登录成功，已自动解除风控冷却')
      }
      return { ...result, ...(progress.length ? { progress } : {}) }
    },
  })

  // —— doubao_chat：统一引擎聊天工具 ——
  ctx.tools.register({
    name: 'doubao_chat',
    description:
      '向豆包发一次对话，返回回答文本（默认无痕模式，不在账号留下记录；支持全部 15 个模型与 <tool_call> 仿真）。'
      + '优先使用本机凭据直连，遇到风控时自动降级到豆包电脑版客户端签名中继。',
    parameters: CHAT_PARAMETERS,
    output: {
      schema: CHAT_OUTPUT,
      render(_args, value) {
        const blocks = [{ type: 'text', text: value.text || '(上游没有返回文本)' }]
        if (value.toolCalls?.length) {
          const names = value.toolCalls.map(c => c?.function?.name ?? '?').join(', ')
          blocks.push({ type: 'text', text: `\n[工具调用 ${value.toolCalls.length} 个] ${names}` })
        }
        if (value.notes?.length) blocks.push({ type: 'text', text: `\n[说明] ${value.notes.join('；')}` })
        return blocks
      },
    },
    timeoutMs: config.timeoutMs + 30_000,
    isConcurrencySafe: () => false,
    presentCall(args) {
      return {
        card: 'generic',
        title: `豆包 · ${args.model ?? config.defaultModel}`,
        kind: 'other',
        rawInput: { prompt: args.prompt?.slice(0, 200), system: args.system },
      }
    },
    async execute(args, exec) {
      const requestedModel = args.model ?? config.defaultModel
      const parsedModel = parseModelMode(requestedModel)
      const model = parsedModel.baseModel ?? resolveDoubaoModel(requestedModel)
      if (!model) {
        throw new Error(`未知模型: ${requestedModel}。可用: ${Object.keys(MODELS).join(', ')}`)
      }

      const ac = new AbortController()
      const budget = args.timeoutMs ?? config.timeoutMs
      const timer = setTimeout(() => ac.abort(new Error('doubao_chat 超时')), budget)
      const onAbort = () => ac.abort(new Error('调用方取消'))
      exec?.signal?.addEventListener('abort', onAbort, { once: true })

      try {
        const res = await engine.chatOnce({
          model,
          executionMode: args.mode ?? parsedModel.mode,
          system: args.system,
          messages: [{ role: 'user', content: args.prompt }],
          tools: args.tools,
          reasoningEffort: args.reasoningEffort,
          ephemeral: args.ephemeral,
          timeoutMs: budget,
          signal: ac.signal,
        })
        return {
          text: res.text,
          model: res.model,
          ...(res.thinking ? { thinking: res.thinking } : {}),
          ...(res.toolCalls?.length ? { toolCalls: res.toolCalls } : {}),
          ...(res.media?.length ? { media: res.media } : {}),
          unknownFrames: res.unknownFrames,
          notes: res.notes,
        }
      } finally {
        clearTimeout(timer)
        exec?.signal?.removeEventListener('abort', onAbort)
      }
    },
  })

  // —— doubao_checkin：每日签到 ——
  ctx.tools.register({
    name: 'doubao_checkin',
    description:
      '领取豆包「天天领额度」的每日签到（平日 200 额度，周一翻倍）。'
      + '用逆向实证的正确参数（只传 scene）从登录态 Cookie 直接签到，**不需要豆包电脑版**。'
      + '签到前先只读查状态，已签就跳过；签到后复核。dryRun: true 只查状态。',
    parameters: CHECKIN_PARAMETERS,
    output: {
      schema: CHECKIN_OUTPUT,
      render(_args, value) {
        const icon = value.ok ? '✓' : '✗'
        const out = [`${icon} [${value.state}] ${value.message}`]
        if (value.before && typeof value.before === 'object') {
          out.push(`  签到前: 已签=${value.before.checked} 连续=${value.before.days}天 状态=${value.before.status}`)
        }
        if (value.after && typeof value.after === 'object') {
          out.push(`  签到后: 已签=${value.after.checked} 连续=${value.after.days}天 +${value.after.reward}额度`)
        }
        if (value.client) out.push(`  客户端: ${value.client}`)
        return [{ type: 'text', text: out.join('\n') }]
      },
    },
    timeoutMs: 120_000,
    isConcurrencySafe: () => false,
    presentCall(args) {
      return {
        card: 'generic',
        title: args.dryRun ? '豆包签到（只看状态）' : '豆包每日签到',
        kind: 'other',
        rawInput: args,
      }
    },
    async execute(args) {
      try {
        return await executePluginCheckin({
          dryRun: args.dryRun === true,
          exePath: args.exePath,
          relaunchClient: args.relaunchClient ?? config.relaunchClient,
        })
      } catch (error) {
        return { ok: false, state: 'error', message: `签到失败: ${error.message}` }
      }
    },
  })

  // —— doubao_task：做任务领额度（纯 HTTP + 设备指纹透传）——
  ctx.tools.register({
    name: 'doubao_task',
    description:
      '查询并完成豆包工作任务领额度（不需要豆包电脑版）。'
      + 'action=query 查看当前账号全部任务与真实 taskId；'
      + 'action=list 查看可选 18 项工作领域；'
      + 'action=submit 提交工作领域（fields 为领域 id 数组）；'
      + 'action=claim 领取奖励（工作领域传 fields；每日签到传 taskCode="daily_signin"；其它可领任务传 taskId 或 taskCode）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'query', 'submit', 'claim'], description: '默认 list；查账号实时任务请用 query。' },
        taskCode: { type: 'string', description: '任务 code，如 select_work_fields、daily_signin。' },
        taskId: { type: 'string', description: '领奖所需 task_id（非工作领域任务可选，未传时按 taskCode 自动查找）。' },
        fields: { type: 'array', items: { type: 'string' }, description: '工作领域 id 数组，如 ["office","finance"]。' },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: true,
        properties: { ok: { type: 'boolean' }, message: { type: 'string' } },
        required: ['ok', 'message'],
      },
      render(_args, value) {
        const lines = [`${value.ok ? '✓' : '✗'} ${value.message}`]
        if (Array.isArray(value.tasks) && value.tasks.length) {
          for (const tk of value.tasks) {
            lines.push(`  - [${tk.code}] ${tk.title} | 状态=${tk.status}${tk.checked ? '(今日已完成)' : ''} | 奖励=${tk.reward || 0}${tk.taskId ? ` | taskId=${tk.taskId}` : ''}`)
          }
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    timeoutMs: 60_000,
    isConcurrencySafe: () => false,
    presentCall(args) {
      return { card: 'generic', title: '豆包任务操作', kind: 'other', rawInput: args }
    },
    async execute(args) {
      const action = args.action ?? 'list'
      const { WORK_FIELDS, submitWorkFields, claimTaskReward } = await import('./src/doubao-task-actions.js')
      if (action === 'list') {
        return {
          ok: true,
          message: '可选工作领域：' + WORK_FIELDS.map(f => `${f.id}(${f.label})`).join('、'),
          fields: WORK_FIELDS,
        }
      }
      const cookie = await cookieSource().catch(() => ({ header: '' }))
      if (!cookie.header) return { ok: false, state: 'no_cookie', message: '没有登录凭据，先 doubao_login 扫码。' }
      const ids = resolveIdentity()
      try {
        if (action === 'query') {
          const { queryTasks } = await import('./src/doubao-tasks.js')
          return await queryTasks({ cookieHeader: cookie.header, ids })
        }
        if (action === 'submit') {
          return await submitWorkFields({ cookieHeader: cookie.header, fields: args.fields ?? [], ids })
        }
        if (action === 'claim') {
          return await claimTaskReward({
            cookieHeader: cookie.header,
            taskId: args.taskId,
            taskCode: args.taskCode,
            fields: args.fields,
            ids,
          })
        }
        return { ok: false, message: `未知 action: ${action}` }
      } catch (error) {
        return { ok: false, message: `任务操作失败: ${error.message}` }
      }
    },
  })

  // —— doubao_status：只读环境体检 ——
  ctx.tools.register({
    name: 'doubao_status',
    description:
      '检查豆包环境：客户端装在哪、CDP 端口通不通、反代网关状态、签到卡片状态。'
      + '不点击、不重启、不改任何东西。',
    parameters: STATUS_PARAMETERS,
    output: {
      schema: STATUS_OUTPUT,
      render(_args, value) {
        return [{ type: 'text', text: value.summary }]
      },
    },
    timeoutMs: 60_000,
    isConcurrencySafe: () => true,
    presentCall() {
      return { card: 'generic', title: '豆包环境检查', kind: 'other', rawInput: {} }
    },
    async execute() {
      const parts = []

      let clientFound = false
      let clientPath = ''
      try {
        clientPath = await findClient(config.exePath || undefined)
        clientFound = true
        parts.push(`客户端: ${clientPath}`)
      } catch (error) {
        parts.push(`客户端: 未找到（${error.message}）`)
      }

      let portOpen = false
      if (clientFound) {
        try {
          const targets = await listTargets(config.cdpPort)
          portOpen = true
          const pages = targets.filter(t => t.type === 'page')
          parts.push(`CDP ${config.cdpPort}: 已开，${pages.length} 个页面`)
          const doubao = pages.find(p => /doubao\.com/.test(p.url ?? ''))
          parts.push(
            doubao
              ? `豆包页面: ${doubao.url}`
              : '豆包页面: 没有（降级使用时会自动打开）',
          )
        } catch {
          parts.push(
            `CDP ${config.cdpPort}: 未开（`
            + (config.relaunchClient
              ? '降级时会自动带端口重启客户端'
              : '需要在启动客户端时带 --remote-debugging-port，或打开 relaunchClient')
            + '）',
          )
        }
      }

      parts.push(`无痕模式: ${config.ephemeral !== false ? '开（零会话记录）' : '关（云端会话）'}`)
      parts.push(
        config.openaiGatewayEnabled === true
          ? `本机反代网关: ${gatewayListening ? '运行中' : '已配置未监听'} -> http://127.0.0.1:${gatewayBoundPort || readGatewayPort() || config.openaiGatewayPort}/v1`
          : '本机反代网关: 未启用（可在设置页打开 openaiGatewayEnabled）',
      )
      if (engine.circuit.open) {
        parts.push(`风控冷却: 熔断中（还剩 ${Math.ceil(engine.circuit.remainingMs / 1000)}s；本插件的豆包模型共用冷却，清除本地计时无法解除服务端限制）`)
      }

      let checkin
      const cookie = await cookieSource().catch(() => ({ header: '', source: 'none', ready: false }))
      if (cookie.header) {
        const { querySigninStatus } = await import('./src/signin-status.js')
        checkin = await querySigninStatus(cookie.header).catch(error => ({
          ok: false, state: 'error', message: error.message,
        }))
        parts.push(`签到状态: [${checkin.state}] ${checkin.message}（只读查询）`)
      } else {
        checkin = await runCheckin({
          port: config.cdpPort,
          exePath: config.exePath || undefined,
          dryRun: true,
          relaunchClient: false,
          timeoutMs: 8000,
        }).catch(error => ({ ok: false, state: 'error', message: error.message }))
        parts.push(`签到状态: [${checkin.state}] ${checkin.message}（CDP 探测）`)
      }

      const doctor = await runDoctor({
        cookieSource: async () => cookie,
        listAccounts: listEnabledAccounts,
        resolveIdentity,
        readCheckinStatus: async () => checkin,
        readCheckinRisk: () => readCheckinRiskSummary(),
        readCircuit: () => ({
          open: engine.circuit.open,
          remainingSec: engine.circuit.open ? Math.ceil(engine.circuit.remainingMs / 1000) : 0,
        }),
        readMuseStatus: () => ({ usableCount: museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length }),
        readGatewayStatus: () => ({
          gatewayEnabled: config.openaiGatewayEnabled === true,
          gatewayPort: gatewayBoundPort || readGatewayPort() || config.openaiGatewayPort,
          gatewayListening,
        }),
        readGptStatus: () => gptEngine.getStatus(),
      }).catch(() => null)
      if (doctor?.checks?.length) {
        parts.push('')
        parts.push(`一键体检: ${doctor.summary}`)
        for (const c of doctor.checks) {
          const mark = c.status === 'ok' ? '✔' : c.status === 'fail' ? '✖' : c.status === 'warn' ? '▲' : 'ℹ'
          parts.push(`  ${mark} ${c.title}: ${c.summary}`)
        }
      }

      return {
        clientFound,
        ...(clientPath ? { clientPath } : {}),
        portOpen,
        gatewayListening,
        checkin,
        summary: parts.join('\n'),
      }
    },
  })

  // —— doubao_quota：只读额度看板 ——
  ctx.tools.register({
    name: 'doubao_quota',
    description:
      '查询豆包账号剩余额度：套餐积分与活动赠送额度（签到领的那份），带重置倒计时。'
      + '只读、不消耗推理额度。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          total: { type: 'integer', description: '剩余额度合计。' },
          summary: { type: 'string' },
        },
        required: ['ok', 'summary'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary }]
      },
    },
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    presentCall() {
      return { card: 'generic', title: '豆包额度查询', kind: 'other', rawInput: {} }
    },
    async execute(_args, exec) {
      try {
        return await fetchQuotaSummary(exec?.signal)
      } catch (error) {
        const message = error?.message ?? String(error)
        return {
          ok: false,
          summary: `额度查询失败: ${message}\n`
            + '先跑 doubao_login（扫码登录）或 doubao_status 看凭据来源。',
        }
      }
    },
  })

  // —— doubao_image：Seedream 生图 / 参考图生图（自动落盘无水印原图） ——
  ctx.tools.register({
    name: 'doubao_image',
    description:
      '使用豆包 Seedream 或 Muse（model: "muse-image"）模型生成图片或按参考图修改图片，自动提取无水印原图并下载落盘到本地，DSH 聊天窗口内联展示。'
      + '支持 aspectRatio（16:9 / 9:16 / 1:1 等）、referenceImagePath（图生图/参考图）与 dryRun（不扣额度预检）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        prompt: { type: 'string', description: '画面描述词。' },
        model: { type: 'string', description: '可选模型 id（默认 doubao；传 muse-image 走 Muse 生图）。' },
        aspectRatio: { type: 'string', description: '画面比例，例如 1:1、16:9、9:16、4:3、3:4。' },
        style: { type: 'string', description: '可选风格说明（如水彩、写实、赛博朋克）。' },
        count: { type: 'integer', description: '可选批量生成张数（1~4，默认 1）。' },
        compare: { type: 'boolean', description: 'true 时并发调用豆包 Seedream 与 Muse 同屏 A/B 对比。' },
        referenceImagePath: { type: 'string', description: '可选本地参考图片路径或 URL（图生图）。' },
        outputDir: { type: 'string', description: '可选输出目录（默认写入 ~/.dsh/doubao-signin/media）。' },
        download: { type: 'boolean', description: '是否下载落盘到本地，默认 true。' },
        dryRun: { type: 'boolean', description: 'true 时仅预检请求载荷，不提交、不扣费。' },
        timeoutMs: { type: 'integer', description: '可选超时毫秒数。' },
      },
      required: ['prompt'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          localPaths: { type: 'array', items: { type: 'string' } },
          urls: { type: 'array', items: { type: 'string' } },
          summary: { type: 'string' },
        },
        required: ['ok', 'summary'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary }]
      },
    },
    timeoutMs: config.timeoutMs + 30_000,
    isConcurrencySafe: () => false,
    presentCall(args) {
      return {
        card: 'generic',
        title: args?.dryRun ? '豆包生图预检' : '豆包生图',
        kind: 'other',
        rawInput: { prompt: String(args?.prompt ?? '').slice(0, 160), aspectRatio: args?.aspectRatio },
      }
    },
    async execute(args, exec) {
      const opts = {
        prompt: args.prompt,
        model: args.model,
        aspectRatio: args.aspectRatio,
        style: args.style,
        count: Math.max(1, Math.min(4, Number(args.count ?? 1) || 1)),
        referenceImages: args.referenceImagePath ? [args.referenceImagePath] : [],
        outputDir: args.outputDir,
        download: args.download !== false,
        dryRun: args.dryRun === true,
        timeoutMs: args.timeoutMs ?? config.timeoutMs,
        signal: exec?.signal,
      }
      if (args.compare === true || String(args.model || '').trim().toLowerCase() === 'compare') {
        return mediaStudio.compareDualEngineImage(opts)
      }
      return mediaStudio.generateImage(opts)
    },
  })

  // —— doubao_video：异步文生视频 / 首帧图生视频 + 进度查询 + 取消 ——
  ctx.tools.register({
    name: 'doubao_video',
    description:
      '使用豆包（Seedance）或 Muse（传 model: "muse-video"）生成视频（支持文生视频与 imagePath 首帧图生视频），自动跟踪异步任务、下载 MP4 到本地并在 DSH 聊天窗口内联播放。'
      + '长耗时任务可先返回 jobId，之后通过 jobId 查询完成情况或 cancel: true 取消。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        prompt: { type: 'string', description: '视频画面/动作描述（新建任务时必填）。' },
        model: { type: 'string', description: '可选模型 id（默认 doubao；传 muse-video 走 Muse 生视频）。' },
        imagePath: { type: 'string', description: '可选首帧参考图片本地路径或 URL（图生视频）。' },
        endImagePath: { type: 'string', description: '可选尾帧参考图片本地路径或 URL（首尾帧过渡视频）。' },
        aspectRatio: { type: 'string', description: '画面比例，例如 16:9、9:16、1:1。' },
        duration: { type: 'integer', description: '可选目标秒数（如 5 / 10）。' },
        wait: { type: 'string', enum: ['grace', 'until_done', 'none'], description: '等待策略：grace（默认等待宽限时间）、until_done（等到完成）、none（立即返回 jobId）。' },
        waitGraceMs: { type: 'integer', description: 'grace 模式最大等待毫秒数。' },
        jobId: { type: 'string', description: '查询或取消已有视频任务时传入的任务 ID。' },
        cancel: { type: 'boolean', description: '传 true 并配合 jobId 取消进行中的任务。' },
        outputDir: { type: 'string', description: '可选输出目录。' },
        download: { type: 'boolean', description: '是否下载 MP4 落盘，默认 true。' },
        dryRun: { type: 'boolean', description: 'true 时仅预检，不实际提交生成。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          id: { type: 'string' },
          status: { type: 'string' },
          local_path: { type: 'string' },
          url: { type: 'string' },
          summary: { type: 'string' },
        },
        required: ['status', 'summary'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary || value.status }]
      },
    },
    timeoutMs: Math.max(240_000, config.timeoutMs + 60_000),
    isConcurrencySafe: () => false,
    presentCall(args) {
      return {
        card: 'generic',
        title: args?.jobId ? (args?.cancel ? '取消豆包视频' : '查询豆包视频进度') : '豆包生视频',
        kind: 'other',
        rawInput: { prompt: String(args?.prompt ?? '').slice(0, 160), jobId: args?.jobId, dryRun: args?.dryRun },
      }
    },
    async execute(args, exec) {
      if (args.cancel && args.jobId) {
        const res = mediaStudio.cancelJob(args.jobId)
        if (!res.ok) return { status: 'not_found', summary: res.error }
        return res.job
      }
      if (args.jobId && !args.prompt) {
        const job = await mediaStudio.resumeJob(args.jobId)
        if (!job) return { status: 'not_found', summary: `未找到视频任务: ${args.jobId}` }
        return job
      }
      if (!args.prompt) {
        throw new Error('请提供 prompt 发起新任务，或提供 jobId 查询/取消已有任务。')
      }
      return mediaStudio.startVideoJob({
        prompt: args.prompt,
        model: args.model,
        imagePath: args.imagePath,
        endImagePath: args.endImagePath,
        aspectRatio: args.aspectRatio,
        duration: args.duration,
        wait: args.wait ?? 'grace',
        waitGraceMs: args.waitGraceMs,
        outputDir: args.outputDir,
        download: args.download !== false,
        dryRun: args.dryRun === true,
        signal: exec?.signal,
      })
    },
  })

  // —— doubao_show_media：内联展示本机已有图片/视频/音频（不扣额度） ——
  ctx.tools.register({
    name: 'doubao_show_media',
    description:
      '在 DSH 聊天窗口内联展示/播放本地硬盘上已存在的图片、视频（MP4/WebM/MOV）或音频文件。只校验路径并呈现，不消耗任何额度。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: '本地媒体文件的绝对路径。' },
        title: { type: 'string', description: '可选展示标题。' },
      },
      required: ['path'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          path: { type: 'string' },
          kind: { type: 'string' },
          bytes: { type: 'integer' },
          summary: { type: 'string' },
        },
        required: ['ok', 'summary'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary }]
      },
    },
    timeoutMs: 10_000,
    isConcurrencySafe: () => true,
    presentCall(args) {
      return {
        card: 'generic',
        title: '展示本地媒体',
        kind: 'other',
        rawInput: { path: args?.path, title: args?.title },
      }
    },
    async execute(args) {
      const target = String(args?.path ?? '').trim()
      if (!target || !path.isAbsolute(target)) {
        throw new Error('doubao_show_media 需要媒体文件的绝对路径。')
      }
      const kind = mediaKindForPath(target)
      if (!kind) {
        throw new Error(`不支持的媒体格式: ${target}（支持 png/jpg/webp/gif/mp4/mov/webm/mp3/wav 等）。`)
      }
      const st = fs.statSync(target)
      if (!st.isFile()) throw new Error(`路径不是普通文件: ${target}`)
      return {
        ok: true,
        path: target,
        kind,
        bytes: st.size,
        ...(args.title ? { title: String(args.title) } : {}),
        summary: `已加载本地${kind === 'video' ? '视频' : kind === 'audio' ? '音频' : '图片'}: "${target}" (${st.size} B)`,
      }
    },
  })

  // —— doubao_vision：零成本免费视觉识图（豆包之眼，让纯文本模型免费看图/OCR/UI/报错） ——
  ctx.tools.register({
    name: 'doubao_vision',
    description:
      '零成本免费视觉识图（豆包之眼）：把单张或多张本地图片/截图发给豆包（或传 model: "muse-spark" 走 Muse）进行视觉理解，'
      + '让纯文本 DeepSeek 模型无需任何视觉 API Key 即可看图、OCR 提取文字表格、审查 UI 布局、诊断报错截图或做多图差异对比。默认无痕运行。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        imagePath: { type: 'string', description: '单张图片绝对路径、data:image Base64 或 http(s) URL。' },
        images: { type: 'array', items: { type: 'string' }, description: '多张图片路径/Base64/URL 列表（最多 8 张）。' },
        prompt: { type: 'string', description: '想针对图片提问的内容或关注重点。' },
        mode: { type: 'string', enum: ['general', 'ocr', 'ui', 'debug', 'diff', 'reverse_prompt', 'translate', 'extract_json'], description: '预设分析模式：general(通用) / ocr(文字表格) / ui(界面审查) / debug(报错诊断) / diff(多图对比) / reverse_prompt(反推提示词) / translate(精准翻译) / extract_json(提取JSON)。' },
        model: { type: 'string', description: '可选模型（默认 doubao，可传 muse-spark）。' },
        noCache: { type: 'boolean', description: 'true 时跳过 SHA-256 本地缓存强制重新分析。' },
        dryRun: { type: 'boolean', description: 'true 时仅校验图片与模式，不发请求。' },
        timeoutMs: { type: 'integer', description: '可选超时毫秒数。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          mode: { type: 'string' },
          via: { type: 'string' },
          imageCount: { type: 'integer' },
          text: { type: 'string' },
          summary: { type: 'string' },
        },
        required: ['ok', 'summary'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.summary || value.text || '' }]
      },
    },
    timeoutMs: config.timeoutMs + 15_000,
    isConcurrencySafe: () => true,
    presentCall(args) {
      const cnt = Array.isArray(args?.images) && args.images.length ? args.images.length : (args?.imagePath ? 1 : 0)
      return {
        card: 'generic',
        title: `豆包识图 (${args?.mode || 'general'}${cnt > 1 ? ` · ${cnt}图` : ''})`,
        kind: 'other',
        rawInput: { mode: args?.mode || 'general', imageCount: cnt, prompt: String(args?.prompt ?? '').slice(0, 120) },
      }
    },
    async execute(args, exec) {
      return analyzeVision({ engine, museEngine, defaultModel: config.defaultModel || 'doubao' }, {
        imagePath: args.imagePath,
        images: args.images,
        prompt: args.prompt,
        mode: args.mode,
        model: args.model,
        noCache: args.noCache === true,
        dryRun: args.dryRun === true,
        timeoutMs: args.timeoutMs ?? config.timeoutMs,
        signal: exec?.signal,
      })
    },
  })

  log(`已注册 doubao_chat / doubao_vision / doubao_image / doubao_video / doubao_show_media / doubao_login / doubao_checkin / doubao_task / doubao_status / doubao_quota / doubao_accounts（共 11 个工具，CDP ${config.cdpPort}，默认模型 ${config.defaultModel}）`)

  // —— 卡片数据源：loopback 路由 ——
  const registerRoutesOn = (scoped, server) => {
    let museLoginTask = null
    let museLoginState = { phase: 'idle' }
    let museOAuthState = { phase: 'idle' }
    let museOAuthAbort = null

    const runOnlineDiscovery = async (force = true) => {
      const id = getIdentity()?.identity ?? identityFromFingerprint()
      return refreshDiscovery({
        force,
        postJson: (p, b) => directPostJson({
          path: p,
          body: b,
          identity: id,
          getCookie: async () => (await cookieSource()).header,
        }),
      })
    }

    const login = createLoginSession({
      onResult(result) {
        activityLog.record({
          action: 'login',
          status: result.ok ? 'ok' : 'error',
          summary: result.message,
          accountId: result.accountId,
        })
        if (result.ok) {
          engine.circuit.reset()
          lastKnownCredits = undefined
          invalidateDiscovery()
          void runOnlineDiscovery(true).catch(() => {})
        }
      },
    })
    sharedLogin = login
    const verification = createLoginSession({
      purpose: 'verify',
      login: async opts => {
        const { circuit } = engine
        if (circuit.open && circuit.reasonCode === 710022002) {
          return { ok: false, message: '访问频繁（710022002），没有要求滑块验证。请等待 ' + Math.ceil(circuit.remainingMs / 1000) + ' 秒后再试。' }
        }
        const { openUntil } = circuit
        const observe = async promise => {
          const result = await promise
          if (!opts.signal.aborted && result.noChallenge) circuit.markNoChallenge(openUntil)
          return result
        }
        const via = circuit.open ? circuit.via : ''
        if (via === 'cdp' || (!via && config.directFirst === false)) {
          opts.onProgress('正在显示原豆包客户端，请在该窗口检查验证提示。')
          return observe(verifyDesktop({ ...opts, port: config.cdpPort, exePath: config.exePath, targetId: signer?.targetId }))
        }
        const selected = resolvePoolCookie()
        if (!selected?.header || selected.blocked) {
          return { ok: false, message: '请先扫码登录或启用要验证的账号。' }
        }
        return observe(openVerifyBrowser({ ...opts, accountId: selected.account?.dir }))
      },
      onResult(result) {
        activityLog.record({ action: 'verify', status: result.ok ? 'ok' : 'warn', summary: result.message })
      },
    })
    scoped.effect?.(() => () => {
      login.cancel()
      verification.cancel()
      if (sharedLogin === login) sharedLogin = null
    })

    registerQuotaRoute(scoped, {
      webServer: server,
      readCheckinStatus,
      resetCheckinRisk: () => {
        const cleared = clearAllCheckinRiskAttempts()
        log(`用户手动清除了今日签到风控计数（共清除 ${cleared.cleared} 次记录）`)
        return {
          ...cleared,
          message: cleared.cleared > 0
            ? `已清除今日 ${cleared.cleared} 次 710010702 本地拦截计数，请确认已冷却后再试。`
            : '今日无签到风控本地计数需要清除。',
        }
      },
      readTasks: async () => {
        const cookie = await cookieSource().catch(() => ({ header: '' }))
        if (!cookie.header) return { ok: false, state: 'no_cookie', tasks: [], message: '没有登录凭据，先扫码登录。' }
        const { queryTasks } = await import('./src/doubao-tasks.js')
        return queryTasks({ cookieHeader: cookie.header, ids: resolveIdentity() })
      },
      claimTask: async (opts) => {
        const cookie = await cookieSource().catch(() => ({ header: '' }))
        if (!cookie.header) return { ok: false, state: 'no_cookie', message: '没有登录凭据，先扫码登录。' }
        const ids = resolveIdentity()
        if (opts.action === 'checkin' || opts.taskCode === 'daily_signin') {
          return executePluginCheckin({ cookie, dryRun: false })
        }
        const { submitWorkFields, claimTaskReward } = await import('./src/doubao-task-actions.js')
        if (opts.action === 'submit') return submitWorkFields({ cookieHeader: cookie.header, fields: opts.fields ?? [], ids })
        return claimTaskReward({
          cookieHeader: cookie.header,
          taskId: opts.taskId,
          taskCode: opts.taskCode,
          fields: opts.fields,
          ids,
        })
      },
      readStatus: async () => ({
        ephemeral: config.ephemeral !== false,
        directFirst: config.directFirst !== false,
        allowBridgeFallback: config.allowBridgeFallback !== false,
        gatewayEnabled: config.openaiGatewayEnabled === true,
        gatewayPort: gatewayBoundPort || readGatewayPort() || config.openaiGatewayPort,
        gatewayListening,
        gatewayKey: gatewayActiveKey || undefined,
        accountCount: listEnabledAccounts().length,
        circuitOpen: engine.circuit.open,
        rateLimited: engine.circuit.open && engine.circuit.reasonCode === 710022002,
        noChallenge: engine.circuit.open && engine.circuit.noChallenge,
        circuitRemainingSec: engine.circuit.open ? Math.ceil(engine.circuit.remainingMs / 1000) : 0,
        theme: ['auto', 'light', 'dark'].includes(config.theme) ? config.theme : 'auto',
      }),
      readActivity: query => activityLog.list(query),
      clearActivity: () => activityLog.clear(),
      readDoctor: () => runDoctor({
        cookieSource,
        listAccounts: listEnabledAccounts,
        resolveIdentity,
        readCheckinStatus,
        readCheckinRisk: () => readCheckinRiskSummary(),
        readCircuit: () => ({
          open: engine.circuit.open,
          remainingSec: engine.circuit.open ? Math.ceil(engine.circuit.remainingMs / 1000) : 0,
        }),
        readMuseStatus: () => {
          const list = museStore.listAccounts()
          return { usableCount: list.filter(a => a.enabled && a.essentialOk).length }
        },
        readGatewayStatus: () => ({
          gatewayEnabled: config.openaiGatewayEnabled === true,
          gatewayPort: gatewayBoundPort || readGatewayPort() || config.openaiGatewayPort,
          gatewayListening,
        }),
        readGptStatus: () => gptEngine.getStatus(),
      }),
      readGptConfig: () => gptEngine.getStatus(),
      saveGptConfig: body => gptEngine.saveConfig(body ?? {}),
      readAccounts: () => listPoolAccounts(),
      actionAccount: body => {
        const act = String(body?.action ?? '').trim()
        const id = String(body?.id ?? '').trim()
        if (!id) return { ok: false, error: '缺少账号 id' }
        let out = { ok: false, error: `未知账号操作：${act}` }
        if (act === 'enable') out = setAccountEnabled(id, true)
        else if (act === 'disable') out = setAccountEnabled(id, false)
        else if (act === 'prefer') out = preferAccount(id)
        else if (act === 'reset_errors') out = clearAccountError(id)
        else if (act === 'rename') out = renameAccount(id, body?.label)
        else if (act === 'delete') out = removeAccount(id)
        if (out.ok) {
          lastKnownCredits = undefined
          invalidateDiscovery()
        }
        activityLog.record({
          action: `account_${act}`,
          status: out.ok ? 'ok' : 'error',
          summary: out.ok ? `账号池操作 ${act} 成功（${id}）` : (out.error || `账号池操作 ${act} 失败`),
          accountId: id,
        })
        return out
      },
      resetCircuit: () => {
        engine.circuit.reset()
        log('用户手动解除了风控熔断冷却')
        activityLog.record({ action: 'circuit_reset', status: 'ok', summary: '手动解除风控熔断冷却' })
        return { ok: true, circuitOpen: false, circuitRemainingSec: 0, message: '已解除本地冷却。此操作不会改变豆包服务端的限制。' }
      },
      readModels: () => describeEffectiveCatalog(),
      refreshModels: async () => {
        const res = await runOnlineDiscovery(true)
        const catalog = describeEffectiveCatalog()
        return { ok: res.ok, ...catalog, ...(res.error ? { error: res.error } : {}) }
      },
      readMediaJobs: query => mediaStudio.queryGallery(query),
      resumeMediaJob: id => mediaStudio.resumeJob(id),
      cancelMediaJob: id => mediaStudio.cancelJob(id),
      generateGalleryMedia: async body => {
        const prompt = String(body?.prompt ?? '').trim()
        const refs = Array.isArray(body?.referenceImages)
          ? body.referenceImages.filter(Boolean)
          : (body?.referenceImage ? [body.referenceImage] : [])
        if (!prompt && !refs.length) return { ok: false, error: '请先输入画面描述或选择参考图' }
        const kind = body?.kind === 'video' || String(body?.model || '').includes('video') ? 'video' : 'image'
        const model = String(body?.model || (kind === 'video' ? 'muse-video' : 'muse-image')).trim()
        const outputDir = config.mediaOutputDir || defaultMediaDir()
        if (kind === 'video') {
          const job = await mediaStudio.startVideoJob({
            prompt,
            model,
            imagePath: refs[0],
            ...(body?.endImagePath || body?.endFrame ? { endImagePath: body.endImagePath || body.endFrame } : {}),
            ...(refs.length ? { referenceImages: refs } : {}),
            aspectRatio: body?.aspectRatio || undefined,
            duration: body?.duration ? Number(body.duration) : undefined,
            style: body?.style || undefined,
            negativePrompt: body?.negativePrompt || undefined,
            wait: 'none',
            outputDir,
          })
          return { ok: true, job }
        }
        if (body?.compare === true || model.toLowerCase() === 'compare') {
          const cmp = await mediaStudio.compareDualEngineImage({
            prompt,
            aspectRatio: body?.aspectRatio || undefined,
            style: body?.style || undefined,
            negativePrompt: body?.negativePrompt || undefined,
            referenceImages: refs,
            outputDir,
          })
          return { ok: cmp.ok, compare: true, doubao: cmp.doubao, muse: cmp.muse, items: cmp.items, summary: cmp.summary }
        }
        const res = await mediaStudio.generateImage({
          prompt,
          model,
          aspectRatio: body?.aspectRatio || undefined,
          style: body?.style || undefined,
          negativePrompt: body?.negativePrompt || undefined,
          count: Math.max(1, Math.min(4, Number(body?.count ?? 1) || 1)),
          referenceImage: refs[0],
          referenceImages: refs,
          outputDir,
        })
        const job = mediaStudio.getJob(res?.jobId)
        if (!res?.ok) {
          return { ok: false, error: res?.summary || job?.summary || '未能生成图片', result: res, job }
        }
        return { ok: true, result: res, job }
      },
      mutateGalleryMedia: body => {
        if (!body?.id) return { ok: false, error: '缺少作品 id' }
        return mediaStudio.mutateJob(body.id, {
          favorite: body.favorite,
          tags: body.tags,
          note: body.note,
          delete: body.delete === true,
          deleteFile: body.deleteFile === true,
        })
      },
      revealGalleryMedia: body => {
        const rawPath = String(body?.path ?? '').trim()
        if (!rawPath || !path.isAbsolute(rawPath)) return { ok: false, error: '需要有效本机绝对路径' }
        const resolved = path.resolve(rawPath)
        const dirs = mediaStudio.getScanDirs()
        const allowed = dirs.some(d => {
          const lowD = path.resolve(d).toLowerCase()
          const lowF = resolved.toLowerCase()
          return lowF === lowD || lowF.startsWith(`${lowD}${process.platform === 'win32' ? '\\' : '/'}`)
        }) || mediaStudio.listJobs().some(j => j.local_path && path.resolve(j.local_path).toLowerCase() === resolved.toLowerCase())
        if (!allowed || !fs.existsSync(resolved)) return { ok: false, error: '目标文件不在允许目录内或不存在' }
        if (process.platform === 'win32') {
          spawn('explorer.exe', [`/select,${resolved}`], { detached: true, stdio: 'ignore' }).unref()
        } else if (process.platform === 'darwin') {
          spawn('open', ['-R', resolved], { detached: true, stdio: 'ignore' }).unref()
        } else {
          spawn('xdg-open', [path.dirname(resolved)], { detached: true, stdio: 'ignore' }).unref()
        }
        return { ok: true, path: resolved }
      },
      readMediaRecipes: query => recipeStore.listRecipes(query),
      mutateMediaRecipes: body => {
        const action = String(body?.action ?? '').trim()
        if (action === 'enhance') {
          return {
            ok: true,
            prompt: enhanceMediaPrompt({
              prompt: body.prompt,
              kind: body.kind,
              camera: body.camera,
              lighting: body.lighting,
              aspectRatio: body.aspectRatio,
              qualityTag: body.qualityTag !== false,
            }),
          }
        }
        if (action === 'fill') {
          const rec = recipeStore.listRecipes().recipes.find(r => r.id === body.id)
          if (!rec) return { ok: false, error: '未找到指定配方' }
          return { ok: true, prompt: fillRecipePrompt(rec, body.values), recipe: rec }
        }
        if (action === 'save') {
          return { ok: true, recipe: recipeStore.saveCustomRecipe(body.recipe ?? body) }
        }
        if (action === 'delete') {
          return { ok: recipeStore.deleteCustomRecipe(body.id) }
        }
        return { ok: false, error: `未知配方操作: ${action}` }
      },
      readMediaAssets: () => ({
        assets: mediaStudio.listAssets(),
        scanDirs: mediaStudio.getScanDirs(),
      }),
      mutateMediaAssets: body => {
        const action = String(body?.action ?? '').trim()
        if (action === 'saveAsset') {
          return { ok: true, asset: mediaStudio.saveAsset(body.asset ?? body), assets: mediaStudio.listAssets() }
        }
        if (action === 'deleteAsset') {
          return { ok: mediaStudio.deleteAsset(body.id), assets: mediaStudio.listAssets() }
        }
        if (action === 'setDirs') {
          const dirs = mediaStudio.setExtraScanDirs(body.dirs)
          return { ok: true, scanDirs: dirs }
        }
        return { ok: false, error: `未知资产操作: ${action}` }
      },
      runMediaMontage: async body => {
        if (body?.action === 'probe') {
          return probeFfmpeg()
        }
        const outDir = config.mediaOutputDir || defaultMediaDir()
        const res = await runMontage({
          segments: body?.segments,
          aspectRatio: body?.aspectRatio || '16:9',
          outputDir: outDir,
        })
        if (res.ok && res.path) {
          const job = mediaStudio.recordStreamMedia({
            kind: 'video',
            model: 'ffmpeg-montage',
            prompt: String(body?.title || `混剪成片 (${(body?.segments || []).length} 段)`),
            items: [{ kind: 'video', url: `file://${res.path.replace(/\\/g, '/')}`, localPath: res.path, bytes: res.bytes, ext: 'mp4' }],
            via: 'montage',
          })
          return { ok: true, path: res.path, bytes: res.bytes, job }
        }
        return res
      },
      readMuseStatus: () => {
        const directAccounts = museDirectStore.listAccounts()
        return {
          accounts: museStore.listAccounts(),
          usableCount: museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length,
          directAccounts,
          directUsableCount: directAccounts.filter(a => a.enabled).length,
          loginState: museLoginState,
          oauthState: museOAuthState,
        }
      },
      importMuseAccount: async body => {
        const parsed = parseMuseCookieInput(body?.cookies ?? body?.cookie ?? body?.raw ?? '')
        if (!Object.keys(parsed.cookies).length) {
          return { ok: false, error: '未解析到任何 Muse Cookie，请粘贴完整的 Cookie 头或导出的 JSON' }
        }
        if (parsed.missingEssential.length) {
          return { ok: false, error: `缺少 Muse 核心 Cookie：${parsed.missingEssential.join(', ')}。请在浏览器登录后重试。` }
        }
        const account = museStore.addOrUpdateAccount({
          cookies: parsed.cookies,
          cookiesExp: parsed.cookiesExp,
          label: body?.label || '',
        })
        const ka = await museStore.keepaliveAccount(account.id, { wakeVm: true }).catch(() => null)
        return {
          ok: true,
          account: ka?.account ?? account,
          vmState: ka?.vmState ?? null,
          accounts: museStore.listAccounts(),
        }
      },
      actionMuseAccount: async body => {
        const action = String(body?.action ?? '').trim()
        const id = String(body?.id ?? '').trim()
        if (action === 'directImportKey') {
          const rawKey = String(body?.apiKey ?? body?.key ?? '').trim()
          if (!rawKey) return { ok: false, error: '请填写 LLM|... 密钥' }
          const acc = museDirectStore.addOrUpdateAccount({
            apiKey: rawKey,
            label: String(body?.label ?? '').trim(),
            baseUrl: String(body?.baseUrl ?? '').trim() || undefined,
            authMethod: 'apikey',
          })
          const tested = await museEngine.directClient.testAccount(acc.id).catch(e => ({ ok: false, error: e.message }))
          activityLog.record({
            action: 'muse-direct-key',
            status: tested?.ok ? 'ok' : 'warn',
            summary: tested?.message || tested?.error || '已导入 Muse 直连密钥',
          })
          return {
            ok: true,
            account: acc,
            tested,
            message: tested?.ok ? tested.message : `已保存直连密钥（校验提示：${tested?.error || '请检查网络/代理'}）`,
            directAccounts: museDirectStore.listAccounts(),
            accounts: museStore.listAccounts(),
          }
        }
        if (action === 'directSyncCli') {
          const synced = museDirectStore.syncFromCliAuth({ force: true })
          if (!synced) {
            return {
              ok: false,
              error: '未在本机检测到 ~/.config/muse/auth.json（请先点上方「OAuth 一键授权直连」或运行 muse login）',
              directAccounts: museDirectStore.listAccounts(),
            }
          }
          const tested = await museEngine.directClient.testAccount(synced.id).catch(e => ({ ok: false, error: e.message }))
          return {
            ok: true,
            account: synced,
            tested,
            message: tested?.ok ? `已同步本机 muse login：${tested.message}` : `已同步本机 auth.json（校验提示：${tested?.error || '未知'}）`,
            directAccounts: museDirectStore.listAccounts(),
            accounts: museStore.listAccounts(),
          }
        }
        if (action === 'directTest') {
          const res = await museEngine.directClient.testAccount(id || undefined)
          return { ...res, directAccounts: museDirectStore.listAccounts(), accounts: museStore.listAccounts() }
        }
        if (action === 'directToggle') {
          const acc = museDirectStore.setEnabled(id, body?.enabled !== false)
          return { ok: Boolean(acc), account: acc, directAccounts: museDirectStore.listAccounts(), accounts: museStore.listAccounts() }
        }
        if (action === 'directDelete') {
          const ok = museDirectStore.deleteAccount(id)
          return { ok, directAccounts: museDirectStore.listAccounts(), accounts: museStore.listAccounts() }
        }
        if (action === 'keepaliveAll') {
          const results = []
          for (const acc of museStore.listAccounts()) {
            results.push(await museStore.keepaliveAccount(acc.id, { wakeVm: true }))
          }
          return { ok: true, results, accounts: museStore.listAccounts() }
        }
        if (action === 'cleanupThreadsAll') {
          const results = []
          let cleaned = 0
          let total = 0
          for (const acc of museStore.listAccounts().filter(a => a.enabled && a.essentialOk)) {
            const r = await museEngine.cleanupAccountThreads(acc.id).catch(err => ({
              ok: false, total: 0, cleaned: 0, failed: 0, message: err.message,
            }))
            cleaned += Number(r?.cleaned || 0)
            total += Number(r?.total || 0)
            results.push({ id: acc.id, label: acc.label, ...r })
          }
          const summary = total > 0
            ? `已批量清理 ${cleaned} / ${total} 条 Muse 副对话线程（已保护各号主对话）。`
            : '所有可用 Muse 账号当前均无残留副对话。'
          activityLog.record({ action: 'muse-cleanup', status: 'ok', summary })
          return { ok: true, cleaned, total, message: summary, results, accounts: museStore.listAccounts() }
        }
        if (!id) return { ok: false, error: '缺少账号 id' }
        if (action === 'cleanupThreads') {
          const res = await museEngine.cleanupAccountThreads(id)
          activityLog.record({
            action: 'muse-cleanup',
            status: res?.ok ? 'ok' : 'warn',
            summary: res?.message || 'Muse 副对话清理完成',
            accountId: id,
          })
          return { ...res, accounts: museStore.listAccounts() }
        }
        if (action === 'keepalive') {
          const res = await museStore.keepaliveAccount(id, { wakeVm: true })
          return { ...res, accounts: museStore.listAccounts() }
        }
        if (action === 'toggle') {
          const acc = museStore.setEnabled(id, body?.enabled !== false)
          return { ok: Boolean(acc), account: acc, accounts: museStore.listAccounts() }
        }
        if (action === 'delete') {
          const ok = museStore.deleteAccount(id)
          return { ok, accounts: museStore.listAccounts() }
        }
        return { ok: false, error: `不支持的 Muse 账号操作: ${action}` }
      },
      startMuseLogin: async body => {
        if (museLoginTask) return museLoginState
        museLoginState = { phase: 'starting', message: '正在打开独立浏览器访问 muse.ai，请完成登录…' }
        museLoginTask = loginMuseWithBrowser({
          store: museStore,
          label: String(body?.label ?? '').trim(),
          browserPath: config.museBrowserPath || undefined,
          timeoutMs: 180_000,
        }).then(result => {
          museLoginState = result.ok
            ? { phase: 'success', ok: true, message: `Muse 登录成功（${result.account?.label || '已入库'}，已保存 ${result.cookieCount} 条 Cookie）`, account: result.account }
            : { phase: 'error', ok: false, message: result.error || 'Muse 登录失败' }
          return result
        }).catch(err => {
          museLoginState = { phase: 'error', ok: false, message: err.message }
          return { ok: false, error: err.message }
        }).finally(() => { museLoginTask = null })
        return museLoginState
      },
      pollMuseLogin: () => museLoginState,
      cancelMuseLogin: () => { museLoginState = { phase: 'idle' } },
      startMuseOAuth: async body => {
        if (museOAuthAbort) {
          try { museOAuthAbort.abort() } catch { /* ignore */ }
          museOAuthAbort = null
        }
        const label = String(body?.label ?? '').trim()
        const ac = new AbortController()
        museOAuthAbort = ac
        try {
          const dev = await requestMuseDeviceCode({ signal: ac.signal })
          museOAuthState = {
            phase: 'waiting',
            userCode: dev.userCode,
            verificationUri: dev.verificationUri,
            verificationUriComplete: dev.verificationUriComplete,
            expiresIn: dev.expiresIn,
            message: `请在浏览器确认授权码 ${dev.userCode}（已自动尝试打开授权页）`,
          }
          // 自动在默认浏览器拉起 Meta OAuth 授权页（与 Qoder / WorkBuddy / Codex 一致）
          if (!process.env.NODE_TEST_CONTEXT && dev.verificationUriComplete) {
            try {
              if (process.platform === 'win32') {
                spawn('cmd.exe', ['/c', 'start', '', dev.verificationUriComplete], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
              } else if (process.platform === 'darwin') {
                spawn('open', [dev.verificationUriComplete], { detached: true, stdio: 'ignore' }).unref()
              } else {
                spawn('xdg-open', [dev.verificationUriComplete], { detached: true, stdio: 'ignore' }).unref()
              }
            } catch { /* 手动点链接即可 */ }
          }
          const deadline = Date.now() + dev.expiresIn * 1000
          let intervalMs = Math.max(3000, (dev.intervalSec || 5) * 1000)
          ;(async () => {
            try {
              while (!ac.signal.aborted && Date.now() < deadline) {
                await new Promise((resolve, reject) => {
                  const t = setTimeout(resolve, intervalMs)
                  ac.signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')) }, { once: true })
                })
                if (ac.signal.aborted) break
                const polled = await pollMuseDeviceToken({ deviceCode: dev.deviceCode, signal: ac.signal })
                if (polled.status === 'pending') continue
                if (polled.status === 'slow_down') {
                  intervalMs = Math.min(intervalMs + 5000, 15_000)
                  continue
                }
                if (polled.status === 'ok' && polled.accessToken) {
                  museOAuthState = { ...museOAuthState, phase: 'exchanging', message: '授权成功，正在向 api.meta.ai 签发纯模型直连密钥…' }
                  const minted = await mintMuseModelApiKey({ accessToken: polled.accessToken, signal: ac.signal })
                  const saved = museDirectStore.addOrUpdateAccount({
                    apiKey: minted.apiKey,
                    email: minted.email,
                    label: label || minted.email || 'Muse OAuth 直连',
                    authMethod: 'oauth',
                    oauthAccessToken: polled.accessToken,
                    subscriptionTier: minted.subscriptionTier,
                    note: minted.subscriptionTier ? `OAuth 直连（${minted.subscriptionTier}）` : 'OAuth 纯模型直连',
                  })
                  const tested = await museEngine.directClient.testAccount(saved.id).catch(() => null)
                  const msg = `Muse OAuth 直连成功：${saved.label}${minted.subscriptionTier ? `（${minted.subscriptionTier}）` : ''}${tested?.ok ? ` · ${tested.models?.length || 0} 个模型就绪` : ''}`
                  museOAuthState = {
                    phase: 'success',
                    ok: true,
                    account: saved,
                    message: msg,
                  }
                  activityLog.record({ action: 'muse-oauth', status: 'ok', summary: msg })
                  return
                }
                museOAuthState = { phase: 'error', ok: false, message: polled.error || 'OAuth 授权失败' }
                return
              }
              if (!ac.signal.aborted) {
                museOAuthState = { phase: 'error', ok: false, message: 'OAuth 授权超时，请重试' }
              }
            } catch (err) {
              if (!ac.signal.aborted) {
                museOAuthState = { phase: 'error', ok: false, message: err?.message || 'OAuth 授权异常' }
                activityLog.record({ action: 'muse-oauth', status: 'error', summary: err?.message || 'Muse OAuth 失败' })
              }
            } finally {
              if (museOAuthAbort === ac) museOAuthAbort = null
            }
          })()
          return museOAuthState
        } catch (err) {
          museOAuthAbort = null
          museOAuthState = { phase: 'error', ok: false, message: err?.message || '无法发起 Meta OAuth 授权' }
          return { ok: false, ...museOAuthState }
        }
      },
      pollMuseOAuth: () => ({
        ...museOAuthState,
        directAccounts: museDirectStore.listAccounts(),
      }),
      cancelMuseOAuth: () => {
        if (museOAuthAbort) {
          try { museOAuthAbort.abort() } catch { /* ignore */ }
          museOAuthAbort = null
        }
        museOAuthState = { phase: 'idle' }
      },
      analyzeVisionRoute: async body => analyzeVision(
        { engine, museEngine, defaultModel: config.defaultModel || 'doubao' },
        {
          imagePath: body?.imagePath || body?.path,
          images: body?.images,
          image: body?.image,
          prompt: body?.prompt ?? body?.question,
          mode: body?.mode || 'reverse_prompt',
          model: body?.model,
          noCache: body?.noCache === true,
          dryRun: body?.dryRun === true,
          timeoutMs: config.timeoutMs,
        },
      ),
      startVerify: verification.start,
      pollVerify: verification.poll,
      cancelVerify: verification.cancel,
      readQuota: async () => {
        try {
          return await fetchQuotaSummary(AbortSignal.timeout(20_000))
        } catch (error) {
          return { ok: false, summary: `读不了额度：${error.message}` }
        }
      },
      runCheckin: async () => executePluginCheckin({ dryRun: false }),
      runBatchCheckin: async () => executeBatchCheckin(),
      startLogin: login.start,
      pollLogin: login.poll,
      cancelLogin: login.cancel,
      log,
    })
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scoped => {
      const server = scoped.webServer
      if (!server || typeof server.register !== 'function') return
      registerRoutesOn(scoped, server)
      log('卡片路由已注册: /plugins/dsh-doubao-signin/{quota,status,checkin/*,login/*}')
    })
  } else {
    let webServer
    try {
      webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
      if (!webServer || typeof webServer.register !== 'function') {
        try { webServer = ctx.webServer } catch { webServer = undefined }
      }
    } catch { webServer = undefined }
    if (webServer && typeof webServer.register === 'function' && typeof ctx.effect === 'function') {
      registerRoutesOn(ctx, webServer)
    }
  }

  // —— 每日自动签到（隐身无头浏览器免客户端优先，多账号错峰，遇 710010702/里程碑待补领自动退避重试，插件卸载自动清理定时器）——
  {
    let activeCheckinTimer = null
    let disposed = false
    let enabledSeen = config.autoCheckin !== false
    const scheduleAutoCheckin = delayMs => {
      if (disposed) return
      if (config.autoCheckin === false) return
      if (activeCheckinTimer) clearTimeout(activeCheckinTimer)
      activeCheckinTimer = setTimeout(() => {
        activeCheckinTimer = null
        if (disposed || config.autoCheckin === false) return
        runAutoCheckin({
          delayMs: 0,
          log: m => log('自动签到: ' + m),
          accounts: listEnabledAccounts,
          runOne: async account => {
            const cookie = { header: accountCookieHeader(account), account }
            if (!cookie.header) return { ok: false, state: 'unlogged', message: '该账号没有可用凭据。' }
            const r = await executePluginCheckin({ cookie, dryRun: false })
            let claimedMilestones = 0
            let extraReward = 0
            let pendingMilestones = Boolean(r.pendingMilestones)
            // 签到成功/已签时顺带扫描并尝试补领已达标里程碑（若遇桌面设备限制则静默记录，不中断主签到）
            if (r.ok && cookie?.header) {
              try {
                const { claimAllPendingRewards } = await import('./src/doubao-task-actions.js')
                const batch = await claimAllPendingRewards({
                  cookieHeader: cookie.header,
                  ids: resolveIdentity(),
                  includeCheckin: false,
                })
                claimedMilestones = Number(batch?.claimed?.length || 0)
                extraReward = Number(batch?.totalReward || 0)
                if (batch?.pendingMilestones && !batch.failed?.some(f => f.state === 'desktop_device_required')) {
                  pendingMilestones = true
                }
              } catch { /* 里程碑补领异常不影响签到结果 */ }
            }
            return {
              ok: r.ok === true,
              state: r.state ?? 'unknown',
              rewardAdded: Number(r.after?.reward || 0) + extraReward,
              milestonesClaimed: claimedMilestones,
              message: claimedMilestones
                ? `${r.message}（顺带补领 ${claimedMilestones} 项任务/里程碑 +${extraReward} 额度）`
                : r.message,
              ...(pendingMilestones ? { pendingMilestones: true } : {}),
            }
          },
        }).then(async outcome => {
          if (outcome?.ran && Array.isArray(outcome.results) && outcome.results.length > 0 && !process.env.NODE_TEST_CONTEXT) {
            const rewardAdded = outcome.results.reduce((s, x) => s + Number(x.rewardAdded || 0), 0)
            const milestonesClaimed = outcome.results.reduce((s, x) => s + Number(x.milestonesClaimed || 0), 0)
            const quotaSnap = await fetchQuotaSummary(AbortSignal.timeout(12_000)).catch(() => null)
            const museUsableCount = museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length
            await notifyDailyDigest({
              date: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
              checkinSummary: outcome.results.map(x => x.message).filter(Boolean).join('；'),
              rewardAdded,
              milestonesClaimed,
              quotaTotal: quotaSnap?.ok ? quotaSnap.total : undefined,
              museUsableCount,
              pendingMilestones: Boolean(outcome.partialPending),
            }, {
              desktop: config.notifyDesktop !== false,
              webhookUrl: config.notifyWebhookUrl,
            }).catch(() => {})
          }
          if (!disposed && config.autoCheckin !== false && outcome?.nextRetryAt && outcome.nextRetryAt > Date.now()) {
            const waitMs = Math.min(Math.max(outcome.nextRetryAt - Date.now(), 60_000), 6 * 3600_000)
            scheduleAutoCheckin(waitMs)
          }
        }).catch(error => log('自动签到失败: ' + error.message))
      }, delayMs)
      activeCheckinTimer.unref?.()
    }
    // 宿主对 volatile 配置热更新不会重跑 apply；轮询开关变化，让设置页的 autoCheckin 开关无需重启即可生效。
    const watchAutoCheckinToggle = () => {
      if (disposed) return
      const enabledNow = config.autoCheckin !== false
      if (enabledNow === enabledSeen) return
      enabledSeen = enabledNow
      if (activeCheckinTimer) {
        clearTimeout(activeCheckinTimer)
        activeCheckinTimer = null
      }
      if (enabledNow) scheduleAutoCheckin(Math.min(config.autoCheckinDelayMs ?? 30_000, 2000))
    }
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => {
        if (enabledSeen) scheduleAutoCheckin(config.autoCheckinDelayMs ?? 30_000)
        const toggleWatcher = setInterval(watchAutoCheckinToggle, 1500)
        toggleWatcher.unref?.()
        return () => {
          disposed = true
          clearInterval(toggleWatcher)
          if (activeCheckinTimer) {
            clearTimeout(activeCheckinTimer)
            activeCheckinTimer = null
          }
        }
      }, 'doubao: auto-checkin scheduler')
    } else {
      if (enabledSeen) scheduleAutoCheckin(config.autoCheckinDelayMs ?? 30_000)
    }
  }
}

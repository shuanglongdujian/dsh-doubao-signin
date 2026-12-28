/**
 * Host 侧 loopback 路由：给 client 卡片读额度、跑签到、扫码登录，以及支持 HTTP Range 的本地媒体流播放。
 *
 * 路由清单（client/doubao-card.js 顶部常量与此对齐）：
 * - GET  /plugins/dsh-doubao-signin/quota          额度看板数据
 * - GET  /plugins/dsh-doubao-signin/checkin/status 当日签到状态
 * - POST /plugins/dsh-doubao-signin/checkin/run   执行一次每日签到
 * - POST /plugins/dsh-doubao-signin/login/start   拉起浏览器扫码登录
 * - GET  /plugins/dsh-doubao-signin/login/poll    查扫码进度
 * - POST /plugins/dsh-doubao-signin/login/cancel 取消扫码
 * - GET  /plugins/dsh-doubao-signin/media         支持 Range 206 的本地媒体文件流
 *
 * 安全模型（对齐 dsh-connect-workbuddy / dsh-connect-doubaowork 的做法）：
 * - 只注册 exact 路径；
 * - Host 头必须是监听器自己（防 DNS rebinding），带 Origin 时必须是本机回环；
 * - 响应按显式允许清单构造，不透传上游任何字段；`Cache-Control: no-store`。
 *
 * @module src/routes.js
 */
import { appendFileSync, createReadStream, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { mediaKindForPath } from './media.js'
import { formatDiagnosticMarkdown } from './error-advisor.js'

function logRejectedRoute(reason, req) {
  if (process.env.NODE_TEST_CONTEXT) return
  try {
    const logPath = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'logs', 'dsh-doubao-signin-route.log')
    mkdirSync(dirname(logPath), { recursive: true })
    const line = `${new Date().toISOString()} [${reason}] ${req?.method ?? '?'} ${req?.url ?? '?'} host=${req?.headers?.host ?? '-'} origin=${req?.headers?.origin ?? '-'} site=${req?.headers?.['sec-fetch-site'] ?? '-'}\n`
    appendFileSync(logPath, line, 'utf8')
  } catch { /* ignore */ }
}

const MIME_BY_MEDIA_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aac': 'audio/aac',
}

/** 额度路由路径。 */
export const QUOTA_ROUTE_PATH = '/plugins/dsh-doubao-signin/quota'

/** 签到执行路由。 */
export const CHECKIN_ROUTE_PATH = '/plugins/dsh-doubao-signin/checkin/run'
/** 多账号一键批量签到路由（POST）。 */
export const CHECKIN_ALL_ROUTE_PATH = '/plugins/dsh-doubao-signin/checkin/all'
export const CHECKIN_STATUS_ROUTE_PATH = '/plugins/dsh-doubao-signin/checkin/status'
/** 清除今日签到 710010702 本地风控计数路由（POST）。 */
export const CHECKIN_RISK_RESET_ROUTE_PATH = '/plugins/dsh-doubao-signin/checkin/risk/reset'
/** 只读任务面板（每日签到/做任务领额度等）。 */
export const TASKS_ROUTE_PATH = '/plugins/dsh-doubao-signin/tasks'
/** 执行任务操作（领奖/提交工作领域）。 */
export const TASK_CLAIM_ROUTE_PATH = '/plugins/dsh-doubao-signin/task/claim'

/** 扫码登录启动路由。 */
export const LOGIN_START_ROUTE_PATH = '/plugins/dsh-doubao-signin/login/start'

/** 扫码登录轮询路由。 */
export const LOGIN_POLL_ROUTE_PATH = '/plugins/dsh-doubao-signin/login/poll'

/** 扫码登录取消路由。 */
export const LOGIN_CANCEL_ROUTE_PATH = '/plugins/dsh-doubao-signin/login/cancel'

/** 插件运行状态与网关摘要路由（只读）。 */
export const STATUS_ROUTE_PATH = '/plugins/dsh-doubao-signin/status'

/** 一键体检诊断路由（只读，GET）。 */
export const DOCTOR_ROUTE_PATH = '/plugins/dsh-doubao-signin/doctor'

/** 本地脱敏活动日志路由（GET 查询/筛异常，POST 清空）。 */
export const ACTIVITY_ROUTE_PATH = '/plugins/dsh-doubao-signin/activity'

/** 第三生图引擎（gpt-image）配置查询与保存路由（GET/POST）。 */
export const GPT_CONFIG_ROUTE_PATH = '/plugins/dsh-doubao-signin/gpt/config'

/** 豆包多账号池只读列表路由（GET，绝不返回 Cookie 明文）。 */
export const ACCOUNTS_ROUTE_PATH = '/plugins/dsh-doubao-signin/accounts'

/** 豆包多账号池管理路由（POST：enable/disable/prefer/rename/reset_errors/delete）。 */
export const ACCOUNTS_ACTION_ROUTE_PATH = '/plugins/dsh-doubao-signin/accounts/action'

/** 手动解除风控熔断冷却路由（用户在网页或中转浏览器完成滑块验证后调用）。 */
export const CIRCUIT_RESET_ROUTE_PATH = '/plugins/dsh-doubao-signin/circuit/reset'

/** 支持 HTTP Range 206 字节流的本地媒体播放路由（仅允许媒体扩展名与普通文件）。 */
export const MEDIA_ROUTE_PATH = '/plugins/dsh-doubao-signin/media'

/** 创作任务画廊与每日消耗统计路由（只读）。 */
export const MEDIA_JOBS_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/jobs'

/** 续查进行中/中断的云端视频任务路由。 */
export const MEDIA_RESUME_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/resume'

/** 取消进行中视频任务路由。 */
export const MEDIA_CANCEL_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/cancel'

/** 画廊直出生图/生视频、作品变更（收藏/标签/删除）、定位文件、配方灵感、参考资产与短片拼接路由。 */
export const MEDIA_GENERATE_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/generate'
export const MEDIA_MUTATE_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/mutate'
export const MEDIA_REVEAL_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/reveal'
export const MEDIA_RECIPES_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/recipes'
/** 零成本豆包之眼视觉识图 / 反推提示词路由（POST）。 */
export const VISION_ANALYZE_ROUTE_PATH = '/plugins/dsh-doubao-signin/vision/analyze'
export const MEDIA_ASSETS_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/assets'
export const MEDIA_MONTAGE_ROUTE_PATH = '/plugins/dsh-doubao-signin/media/montage'

/** 线上模型菜单与积分倍率查询/刷新路由。 */
export const MODELS_ROUTE_PATH = '/plugins/dsh-doubao-signin/models'

/** 一键打开独立验证浏览器（人工过滑块 + 同步 Cookie/指纹）路由。 */
export const VERIFY_START_ROUTE_PATH = '/plugins/dsh-doubao-signin/verify/start'
export const VERIFY_POLL_ROUTE_PATH = '/plugins/dsh-doubao-signin/verify/poll'
export const VERIFY_CANCEL_ROUTE_PATH = '/plugins/dsh-doubao-signin/verify/cancel'

/** Muse 账号池与一键登录控制路由。 */
export const MUSE_STATUS_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/status'
export const MUSE_IMPORT_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/accounts/import'
export const MUSE_ACTION_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/accounts/action'
export const MUSE_LOGIN_START_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/login/start'
export const MUSE_LOGIN_POLL_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/login/poll'
export const MUSE_LOGIN_CANCEL_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/login/cancel'
/** Muse Code OAuth Device Flow 直连授权路由（类似 Qoder / WorkBuddy，签发 LLM|... 纯模型密钥，零对话框）。 */
export const MUSE_OAUTH_START_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/oauth/start'
export const MUSE_OAUTH_POLL_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/oauth/poll'
export const MUSE_OAUTH_CANCEL_ROUTE_PATH = '/plugins/dsh-doubao-signin/muse/oauth/cancel'
/** 浏览器缓存用量统计（只读）。 */
export const CACHE_USAGE_ROUTE_PATH = '/plugins/dsh-doubao-signin/cache/usage'
/** 清理浏览器可重建缓存（不动 Cookie / 登录态）。 */
export const CACHE_CLEAN_ROUTE_PATH = '/plugins/dsh-doubao-signin/cache/clean'

/**
 * 解析 HTTP `Range: bytes=start-end` 头。
 * @param {string|undefined} header - Range 请求头。
 * @param {number} size - 文件总字节数。
 * @returns {{start: number, end: number}|'invalid'|undefined} 字节区间、无效标识或未带 Range。
 */
export function parseByteRange(header, size) {
  if (typeof header !== 'string' || !header.trim()) return undefined
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!m || size <= 0) return 'invalid'
  const rawStart = m[1]
  const rawEnd = m[2]
  if (!rawStart && !rawEnd) return 'invalid'

  let start
  let end
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd ? Number(rawEnd) : size - 1
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= size) return 'invalid'
    end = Math.min(size - 1, end)
    if (end < start) return 'invalid'
  }
  return { start, end }
}

/**
 * Host 头是否指向本机监听器。
 * @param {string|undefined} host - 请求 Host 头。
 * @param {string|undefined} localAddress - socket 本地地址。
 * @returns {boolean} 可信。
 */
export function hostMatchesListener(host, localAddress) {
  if (typeof host !== 'string' || host.trim() === '') return false
  const bare = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.split(':')[0]
  const name = (bare ?? '').trim().toLowerCase()
  if (name === 'localhost' || name === '::1' || name === '127.0.0.1') return true
  if (name === '0.0.0.0' || name === '::') return false
  return typeof localAddress === 'string' && name === localAddress.trim().toLowerCase()
}

/**
 * Origin 是否本机回环（缺失视为放行——桌面桥或同源部分内核不带；显式 `null` 一律拒绝）。
 * @param {string|undefined} origin - 请求 Origin 头。
 * @param {string|undefined} localAddress - socket 本地地址。
 * @returns {boolean} 可信。
 */
export function originIsLoopback(origin, localAddress) {
  if (typeof origin !== 'string' || origin.trim() === '') return true
  if (origin.trim().toLowerCase() === 'null') return false
  try {
    return hostMatchesListener(new URL(origin).host, localAddress)
  } catch {
    return false
  }
}

/**
 * DSH 宿主访问控制闸门：若宿主提供 `connection.requestRejection` 则优先校验宿主会话令牌。
 * 结合 `passLoopback`（Host + Origin + Referer + Sec-Fetch-Site）构成双层纵深防御；
 * 同时兼容 Electron 桌面协议桥（`dsh-app://app` 转发时会删除 Origin / Sec-Fetch-Site 并注入宿主签名 Cookie）。
 * @param {object} ctx - cordis 上下文。
 * @param {object} req - HTTP 请求。
 * @param {object} res - HTTP 响应。
 * @param {object} [peer] - 宿主 webServer 完成 `auth` 校验后传入的 Peer。
 * @returns {boolean} 通过返回 true，已拒绝返回 false。
 */
export async function passHostAccess(ctx, req, res, peer) {
  // 宿主 webServer 对注册策略为 auth:'required' 的路由已先行完成 Host/Origin 与凭据认证，
  // 并将认证后的 peer 传入 handler。此时直接信任宿主结果，避免二次读取 connection 触发
  // cordis 跨 fiber 未声明 inject（without inject）而误把所有合法请求打成 503。
  if (peer !== undefined && peer !== null) return true
  let connection
  try {
    connection = typeof ctx?.get === 'function' ? ctx.get('connection') : ctx?.connection
  } catch {
    connection = undefined
  }
  const reject = code => {
    logRejectedRoute(`host-auth-${code}`, req)
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: 'unauthorized' }))
    return false
  }
  const facts = {
    headers: req.headers,
    url: req.url,
    method: req.method,
    socket: req.socket,
  }
  try {
    // 新版宿主优先使用 admit（Host/Origin/sec-fetch-site 信任校验 + 凭据 Peer 准入）
    let admitFn = null
    let requestRejectionFn = null
    try {
      if (connection) admitFn = connection.admit
      if (connection) requestRejectionFn = connection.requestRejection
    } catch (propErr) {
      // cordis 在调用方未声明 inject: ['connection'] 时访问属性会抛 "without inject"；
      // 路由本身已有 webServer auth:'required' 与 passLoopback 双重防护，回退放行而非 503 误杀。
      logRejectedRoute(`host-auth-skip: ${propErr?.message ?? propErr}`, req)
      return true
    }
    if (typeof admitFn === 'function') {
      const decision = await connection.admit(facts)
      if (decision && typeof decision === 'object' && 'rejection' in decision) {
        return reject(Number(decision.rejection) || 403)
      }
      if (decision && typeof decision === 'object' && decision.peer) return true
      return reject(503)
    }
    if (typeof requestRejectionFn === 'function') {
      const rejection = await connection.requestRejection({
        headers: req.headers,
        url: req.url,
        method: req.method,
      })
      if (typeof rejection === 'number') return reject(rejection)
    }
  } catch (err) {
    logRejectedRoute(`host-auth-error: ${err?.message ?? err}`, req)
    return reject(503)
  }
  return true
}

/**
 * 判断请求是否通过 loopback + 跨站防御闸门（Host + Origin + Referer + Sec-Fetch-Site）。
 * 注意：Chromium 中本机跨端口请求报 `Sec-Fetch-Site: same-site`（端口不参与 site 判定），
 * 因此当 `Sec-Fetch-Site` 存在时只放行 `same-origin` 与 `none`，`same-site` 与 `cross-site` 均拒绝。
 * @param {object} req - 请求。
 * @param {object} res - 响应。
 * @returns {boolean} 通过则 true。
 */
function passLoopback(req, res) {
  if (!hostMatchesListener(req.headers.host, req.socket?.localAddress)) {
    logRejectedRoute('host-not-trusted', req)
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'host-not-trusted' }))
    return false
  }
  if (!originIsLoopback(req.headers.origin, req.socket?.localAddress)) {
    logRejectedRoute('origin-not-trusted', req)
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'origin-not-trusted' }))
    return false
  }
  const rawFetchSite = req.headers['sec-fetch-site']
  if (typeof rawFetchSite === 'string' && rawFetchSite.trim() !== '') {
    const fetchSite = rawFetchSite.trim().toLowerCase()
    if (fetchSite !== 'same-origin' && fetchSite !== 'none') {
      logRejectedRoute(`fetch-site-${fetchSite}`, req)
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: fetchSite === 'same-site' ? 'same-site-blocked' : 'cross-site-blocked' }))
      return false
    }
  }
  const referer = req.headers.referer
  if (typeof referer === 'string' && referer.trim() !== '' && !originIsLoopback(referer, req.socket?.localAddress)) {
    logRejectedRoute('referer-not-trusted', req)
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'referer-not-trusted' }))
    return false
  }
  return true
}

/**
 * 注册全部 loopback 路由。
 * @param {object} ctx - cordis 上下文（需要 webServer 服务）。
 * @param {object} deps - 依赖。
 * @param {() => Promise<object>} deps.readQuota - 读额度。
 * @param {() => Promise<object>} [deps.readCheckinStatus] - 只读签到状态。
 * @param {() => Promise<object>} [deps.readTasks] - 只读任务面板。
 * @param {(opts: object) => Promise<object>} [deps.claimTask] - 执行任务（领奖/提交领域）。
 * @param {(opts: object) => Promise<object>} [deps.runCheckin] - 跑签到。
 * @param {() => Promise<object>} [deps.startLogin] - 拉起扫码登录。
 * @param {() => object} [deps.pollLogin] - 查扫码进度。
 * @param {() => void} [deps.cancelLogin] - 取消扫码。
 * @param {{info?: Function, error?: Function}} [deps.log] - 日志。
 * @returns {void}
 */
export function registerQuotaRoute(ctx, {
  readQuota,
  readCheckinStatus,
  resetCheckinRisk,
  readTasks,
  claimTask,
  runCheckin,
  runBatchCheckin,
  startLogin,
  pollLogin,
  cancelLogin,
  startVerify,
  pollVerify,
  cancelVerify,
  readStatus,
  readDoctor,
  readActivity,
  clearActivity,
  readGptConfig,
  saveGptConfig,
  readAccounts,
  actionAccount,
  resetCircuit,
  readModels,
  refreshModels,
  readMediaJobs,
  resumeMediaJob,
  cancelMediaJob,
  generateGalleryMedia,
  mutateGalleryMedia,
  revealGalleryMedia,
  readMediaRecipes,
  mutateMediaRecipes,
  readMediaAssets,
  mutateMediaAssets,
  runMediaMontage,
  readMediaScanDirs,
  readMuseStatus,
  importMuseAccount,
  actionMuseAccount,
  startMuseLogin,
  pollMuseLogin,
  cancelMuseLogin,
  startMuseOAuth,
  pollMuseOAuth,
  cancelMuseOAuth,
  analyzeVisionRoute,
  webServer,
  log = {},
}) {
  ctx.effect(() => {
    const server = webServer ?? ctx.webServer
    if (!server || typeof server.register !== 'function') return
    const disposers = []
    const route = entry => disposers.push(server.register({
      ...entry,
      auth: entry.auth ?? 'required',
      handler: async (req, res, peer) => {
        if (!(await passHostAccess(ctx, req, res, peer))) return
        return entry.handler(req, res, peer)
      },
    }))

    /**
     * 发 JSON 响应。
     * @param {object} res - 响应。
     * @param {number} code - 状态码。
     * @param {object} body - body。
     * @returns {void}
     */
    const json = (res, code, body) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }

    const readJsonReqBody = async (req, limitBytes = 2 * 1024 * 1024) => {
      let size = 0
      const parts = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > limitBytes) throw new Error(`请求体超过 ${Math.round(limitBytes / 1024 / 1024)} MiB`)
        parts.push(chunk)
      }
      const raw = Buffer.concat(parts).toString('utf8').trim()
      return raw ? JSON.parse(raw) : {}
    }

    // —— 额度（GET，只读）——
    route({
      kind: 'exact',
      path: QUOTA_ROUTE_PATH,
      handler: async (req, res) => {
        if (!passLoopback(req, res)) return
        if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
        try {
          const data = await readQuota()
          json(res, 200, {
            ok: data.ok === true,
            ...(data.ok === true ? { total: data.total, windows: data.windows ?? [] } : {}),
            ...(typeof data.expiringSoon === 'number' && data.expiringSoon > 0 ? { expiringSoon: data.expiringSoon } : {}),
            ...(['pool', 'saved', 'client'].includes(data.source) ? { source: data.source } : {}),
            ...(typeof data.summary === 'string' ? { summary: data.summary } : {}),
          })
        } catch (error) {
          log.error?.(`quota route 失败: ${error.message}`)
          json(res, 500, { ok: false, error: 'quota-read-failed' })
        }
      },
    })

    if (typeof readDoctor === 'function') {
      route({
        kind: 'exact',
        path: DOCTOR_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const report = await readDoctor()
            json(res, 200, { ...report, markdown: formatDiagnosticMarkdown(report) })
          } catch (error) {
            log.error?.(`doctor route 失败: ${error.message}`)
            json(res, 500, { ok: false, summary: '体检执行失败', checks: [] })
          }
        },
      })
    }

    if (typeof readGptConfig === 'function' || typeof saveGptConfig === 'function') {
      route({
        kind: 'exact',
        path: GPT_CONFIG_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method === 'GET') {
            try {
              const out = typeof readGptConfig === 'function' ? await readGptConfig() : { ok: true, ready: false }
              json(res, 200, out)
            } catch (error) {
              log.error?.(`gpt config get 失败: ${error.message}`)
              json(res, 500, { ok: false, error: 'gpt-config-read-failed' })
            }
            return
          }
          if (req.method === 'POST') {
            if (typeof saveGptConfig !== 'function') { json(res, 405, { error: 'method not allowed' }); return }
            try {
              const body = await readJsonReqBody(req)
              json(res, 200, await saveGptConfig(body ?? {}))
            } catch (error) {
              log.error?.(`gpt config save 失败: ${error.message}`)
              json(res, 500, { ok: false, error: error.message || 'gpt-config-save-failed' })
            }
            return
          }
          json(res, 405, { error: 'method not allowed' })
        },
      })
    }

    if (typeof readCheckinStatus === 'function') {
      route({
        kind: 'exact',
        path: CHECKIN_STATUS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await readCheckinStatus()
            json(res, 200, {
              ok: result.ok === true,
              state: result.state,
              message: result.message,
              ...(result.risk ? { risk: result.risk } : {}),
            })
          } catch (error) {
            log.error?.(`checkin status route 失败: ${error.message}`)
            json(res, 500, { ok: false, state: 'error', message: '暂时无法查询签到状态' })
          }
        },
      })
    }

    // —— 清除今日签到 710010702 风控本地计数（POST）——
    if (typeof resetCheckinRisk === 'function') {
      route({
        kind: 'exact',
        path: CHECKIN_RISK_RESET_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await resetCheckinRisk()
            json(res, 200, {
              ok: result?.ok !== false,
              cleared: Number(result?.cleared ?? 0),
              message: result?.message ?? '已清除今日签到风控本地计数。',
            })
          } catch (error) {
            log.error?.(`checkin risk reset route 失败: ${error.message}`)
            json(res, 500, { ok: false, message: '清除风控计数失败' })
          }
        },
      })
    }

    // —— 任务面板（只读，GET）——
    if (typeof readTasks === 'function') {
      route({
        kind: 'exact',
        path: TASKS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await readTasks()
            json(res, 200, result)
          } catch (error) {
            log.error?.(`tasks route 失败: ${error.message}`)
            json(res, 500, { ok: false, tasks: [], message: '暂时无法读取任务面板' })
          }
        },
      })
    }

    // —— 执行任务（POST，纯 HTTP）——
    if (typeof claimTask === 'function') {
      route({
        kind: 'exact',
        path: TASK_CLAIM_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            const result = await claimTask(body ?? {})
            json(res, 200, result)
          } catch (error) {
            log.error?.(`task claim route 失败: ${error.message}`)
            json(res, 500, { ok: false, message: `任务操作失败: ${error.message}` })
          }
        },
      })
    }

    if (typeof readActivity === 'function' || typeof clearActivity === 'function') {
      route({
        kind: 'exact',
        path: ACTIVITY_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method === 'GET' && typeof readActivity === 'function') {
            try {
              const u = new URL(req.url ?? ACTIVITY_ROUTE_PATH, 'http://localhost')
              const errorsOnly = u.searchParams.get('errorsOnly') === '1' || u.searchParams.get('errorsOnly') === 'true'
              const limit = Number(u.searchParams.get('limit') || 60)
              json(res, 200, await readActivity({ errorsOnly, limit }))
            } catch (error) {
              log.error?.(`activity read 失败: ${error.message}`)
              json(res, 500, { ok: false, entries: [], days: [], error: 'activity-read-failed' })
            }
            return
          }
          if (req.method === 'POST' && typeof clearActivity === 'function') {
            try {
              const body = await readJsonReqBody(req).catch(() => ({}))
              if (body?.action === 'clear') {
                json(res, 200, await clearActivity())
                return
              }
              json(res, 400, { ok: false, error: 'unsupported-activity-action' })
            } catch (error) {
              log.error?.(`activity clear 失败: ${error.message}`)
              json(res, 500, { ok: false, error: 'activity-clear-failed' })
            }
            return
          }
          json(res, 405, { error: 'method not allowed' })
        },
      })
    }

    // —— 签到（POST，会动客户端）——
    if (typeof runCheckin === 'function') {
      route({
        kind: 'exact',
        path: CHECKIN_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await runCheckin({})
            json(res, 200, {
              ok: result.ok === true,
              state: result.state ?? 'unknown',
              message: result.message ?? '',
            })
          } catch (error) {
            log.error?.(`checkin route 失败: ${error.message}`)
            json(res, 500, { ok: false, state: 'error', message: 'checkin failed' })
          }
        },
      })
    }

    if (typeof runBatchCheckin === 'function') {
      route({
        kind: 'exact',
        path: CHECKIN_ALL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await runBatchCheckin()
            json(res, 200, {
              ok: result?.ok === true,
              total: Number(result?.total ?? 0),
              succeeded: Number(result?.succeeded ?? 0),
              already: Number(result?.already ?? 0),
              failed: Number(result?.failed ?? 0),
              message: String(result?.message ?? ''),
              results: Array.isArray(result?.results) ? result.results : [],
            })
          } catch (error) {
            log.error?.(`batch checkin route 失败: ${error.message}`)
            json(res, 500, { ok: false, total: 0, succeeded: 0, already: 0, failed: 0, results: [], message: 'batch checkin failed' })
          }
        },
      })
    }

    if (typeof readAccounts === 'function') {
      route({
        kind: 'exact',
        path: ACCOUNTS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            json(res, 200, await readAccounts())
          } catch (error) {
            log.error?.(`accounts route 失败: ${error.message}`)
            json(res, 500, { ok: false, accounts: [], error: 'accounts-read-failed' })
          }
        },
      })
    }

    if (typeof actionAccount === 'function') {
      route({
        kind: 'exact',
        path: ACCOUNTS_ACTION_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            json(res, 200, await actionAccount(body ?? {}))
          } catch (error) {
            log.error?.(`accounts action 失败: ${error.message}`)
            json(res, 500, { ok: false, error: error.message || 'accounts-action-failed' })
          }
        },
      })
    }

    // —— 扫码登录：start / poll / cancel ——
    if (typeof startLogin === 'function') {
      route({
        kind: 'exact',
        path: LOGIN_START_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req).catch(() => null)
            if (!body || typeof body !== 'object' || Array.isArray(body) || (body.label !== undefined && typeof body.label !== 'string')) {
              json(res, 400, { ok: false, phase: 'error', message: '登录请求格式错误，请刷新页面后重试。' })
              return
            }
            const result = await startLogin(body)
            json(res, 200, result)
          } catch (error) {
            log.error?.(`login start 失败: ${error.message}`)
            json(res, 500, { ok: false, phase: 'error', message: 'login start failed' })
          }
        },
      })
    }
    if (typeof pollLogin === 'function') {
      route({
        kind: 'exact',
        path: LOGIN_POLL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            json(res, 200, pollLogin())
          } catch (error) {
            json(res, 500, { phase: 'error', message: 'poll failed' })
          }
        },
      })
    }
    if (typeof cancelLogin === 'function') {
      route({
        kind: 'exact',
        path: LOGIN_CANCEL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            cancelLogin()
            json(res, 200, { ok: true, phase: 'idle' })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: 'cancel failed' })
          }
        },
      })
    }

    // —— 一键打开验证浏览器过滑块：start / poll / cancel ——
    if (typeof startVerify === 'function') {
      route({
        kind: 'exact',
        path: VERIFY_START_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            json(res, 200, await startVerify())
          } catch (error) {
            log.error?.(`verify start 失败: ${error.message}`)
            json(res, 500, { ok: false, phase: 'error', message: 'verify start failed' })
          }
        },
      })
    }
    if (typeof pollVerify === 'function') {
      route({
        kind: 'exact',
        path: VERIFY_POLL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            json(res, 200, pollVerify())
          } catch {
            json(res, 500, { phase: 'error', message: 'verify poll failed' })
          }
        },
      })
    }
    if (typeof cancelVerify === 'function') {
      route({
        kind: 'exact',
        path: VERIFY_CANCEL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            cancelVerify()
            json(res, 200, { ok: true, phase: 'idle' })
          } catch {
            json(res, 500, { ok: false, phase: 'error', message: 'verify cancel failed' })
          }
        },
      })
    }

    // —— 模型与积分倍率菜单（GET 读取，POST 在线强制刷新）——
    if (typeof readModels === 'function' || typeof refreshModels === 'function') {
      route({
        kind: 'exact',
        path: MODELS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method === 'GET' && typeof readModels === 'function') {
            try {
              const catalog = await readModels()
              json(res, 200, { ok: true, models: catalog?.models ?? [], discovery: catalog?.discovery ?? {} })
            } catch (error) {
              log.error?.(`models read 失败: ${error.message}`)
              json(res, 500, { ok: false, error: 'models-read-failed' })
            }
            return
          }
          if (req.method === 'POST' && typeof refreshModels === 'function') {
            try {
              const out = await refreshModels()
              json(res, 200, {
                ok: out?.ok !== false,
                models: out?.models ?? [],
                discovery: out?.discovery ?? {},
                ...(out?.error ? { error: out.error } : {}),
              })
            } catch (error) {
              log.error?.(`models refresh 失败: ${error.message}`)
              json(res, 500, { ok: false, error: 'models-refresh-failed' })
            }
            return
          }
          json(res, 405, { error: 'method not allowed' })
        },
      })
    }
    if (typeof readStatus === 'function') {
      route({
        kind: 'exact',
        path: STATUS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const info = await readStatus()
            json(res, 200, {
              ok: true,
              ephemeral: info?.ephemeral !== false,
              directFirst: info?.directFirst !== false,
              allowBridgeFallback: info?.allowBridgeFallback !== false,
              gatewayEnabled: info?.gatewayEnabled === true,
              gatewayPort: Number.isInteger(info?.gatewayPort) ? info.gatewayPort : 8793,
              gatewayListening: info?.gatewayListening === true,
              accountCount: Number(info?.accountCount ?? 0),
              circuitOpen: info?.circuitOpen === true,
              rateLimited: info?.rateLimited === true,
              noChallenge: info?.circuitOpen === true && info?.noChallenge === true,
              circuitRemainingSec: Number(info?.circuitRemainingSec ?? 0),
              theme: ['auto', 'light', 'dark'].includes(info?.theme) ? info.theme : 'auto',
            })
          } catch (error) {
            json(res, 500, { ok: false, error: 'status-read-failed' })
          }
        },
      })
    }
    if (typeof resetCircuit === 'function') {
      route({
        kind: 'exact',
        path: CIRCUIT_RESET_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await resetCircuit()
            json(res, 200, {
              ok: result?.ok !== false,
              circuitOpen: result?.circuitOpen === true,
              circuitRemainingSec: Number(result?.circuitRemainingSec ?? 0),
              message: String(result?.message ?? '已解除风控冷却'),
            })
          } catch (error) {
            log.error?.(`circuit reset 失败: ${error.message}`)
            json(res, 500, { ok: false, error: 'circuit-reset-failed' })
          }
        },
      })
    }
    if (typeof readMediaJobs === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_JOBS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            let query = {}
            try {
              const sp = new URL(req.url ?? '', 'http://127.0.0.1').searchParams
              query = {
                kind: sp.get('kind') ?? '',
                source: sp.get('source') ?? '',
                favorite: sp.get('favorite') ?? '',
                q: sp.get('q') ?? '',
                refresh: sp.get('refresh') ?? '',
                offset: sp.get('offset') ?? '',
                limit: sp.get('limit') ?? '',
              }
            } catch { /* ignore */ }
            const info = await readMediaJobs(query)
            json(res, 200, {
              ok: true,
              jobs: Array.isArray(info?.jobs) ? info.jobs : (Array.isArray(info?.items) ? info.items : []),
              ...(Number.isFinite(info?.total) ? { total: info.total } : {}),
              ...(Array.isArray(info?.scanDirs) ? { scanDirs: info.scanDirs } : {}),
              ...(Array.isArray(info?.assets) ? { assets: info.assets } : {}),
              daily: info?.daily ?? { stats: { images: 0, videos: 0, fallbacks: 0, failures: 0 }, recentDays: [] },
            })
          } catch (error) {
            log.error?.(`media jobs 失败: ${error.message}`)
            json(res, 500, { ok: false, error: 'media-jobs-failed' })
          }
        },
      })
    }
    if (typeof generateGalleryMedia === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_GENERATE_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req, 16 * 1024 * 1024)
            const out = await generateGalleryMedia(body ?? {})
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: false })
          } catch (error) {
            json(res, 400, { ok: false, error: error?.message ?? 'media-generate-failed' })
          }
        },
      })
    }
    if (typeof mutateGalleryMedia === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_MUTATE_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            const out = await mutateGalleryMedia(body ?? {})
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: false })
          } catch (error) {
            json(res, 400, { ok: false, error: error?.message ?? 'media-mutate-failed' })
          }
        },
      })
    }
    if (typeof revealGalleryMedia === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_REVEAL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            const out = await revealGalleryMedia(body ?? {})
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: false })
          } catch (error) {
            json(res, 400, { ok: false, error: error?.message ?? 'media-reveal-failed' })
          }
        },
      })
    }
    if (typeof readMediaRecipes === 'function' || typeof mutateMediaRecipes === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_RECIPES_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method === 'GET' && typeof readMediaRecipes === 'function') {
            try {
              const sp = new URL(req.url ?? '', 'http://127.0.0.1').searchParams
              const out = await readMediaRecipes({
                kind: sp.get('kind') ?? '',
                category: sp.get('category') ?? '',
                q: sp.get('q') ?? '',
              })
              json(res, 200, { ok: true, ...out })
            } catch (error) {
              json(res, 500, { ok: false, error: error?.message ?? 'media-recipes-failed' })
            }
            return
          }
          if (req.method === 'POST' && typeof mutateMediaRecipes === 'function') {
            try {
              const body = await readJsonReqBody(req)
              const out = await mutateMediaRecipes(body ?? {})
              json(res, out?.ok === false ? 400 : 200, out ?? { ok: false })
            } catch (error) {
              json(res, 400, { ok: false, error: error?.message ?? 'media-recipes-failed' })
            }
            return
          }
          json(res, 405, { error: 'method not allowed' })
        },
      })
    }
    if (typeof readMediaAssets === 'function' || typeof mutateMediaAssets === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_ASSETS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method === 'GET' && typeof readMediaAssets === 'function') {
            try {
              const out = await readMediaAssets()
              json(res, 200, { ok: true, ...out })
            } catch (error) {
              json(res, 500, { ok: false, error: error?.message ?? 'media-assets-failed' })
            }
            return
          }
          if (req.method === 'POST' && typeof mutateMediaAssets === 'function') {
            try {
              const body = await readJsonReqBody(req)
              const out = await mutateMediaAssets(body ?? {})
              json(res, out?.ok === false ? 400 : 200, out ?? { ok: false })
            } catch (error) {
              json(res, 400, { ok: false, error: error?.message ?? 'media-assets-failed' })
            }
            return
          }
          json(res, 405, { error: 'method not allowed' })
        },
      })
    }
    if (typeof runMediaMontage === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_MONTAGE_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            const out = await runMediaMontage(body ?? {})
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: false })
          } catch (error) {
            json(res, 500, { ok: false, error: error?.message ?? 'media-montage-failed' })
          }
        },
      })
    }
    const readQueryJobId = req => {
      try { return (new URL(req.url ?? '', 'http://127.0.0.1').searchParams.get('id') ?? '').trim() } catch { return '' }
    }
    if (typeof resumeMediaJob === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_RESUME_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          const id = readQueryJobId(req)
          if (!id) { json(res, 400, { ok: false, error: 'missing-job-id' }); return }
          try {
            const job = await resumeMediaJob(id)
            if (!job) { json(res, 404, { ok: false, error: 'job-not-found' }); return }
            json(res, 200, { ok: true, job })
          } catch (error) {
            log.error?.(`media resume 失败: ${error.message}`)
            json(res, 500, { ok: false, error: 'media-resume-failed' })
          }
        },
      })
    }
    if (typeof cancelMediaJob === 'function') {
      route({
        kind: 'exact',
        path: MEDIA_CANCEL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          const id = readQueryJobId(req)
          if (!id) { json(res, 400, { ok: false, error: 'missing-job-id' }); return }
          try {
            const out = await cancelMediaJob(id)
            json(res, out?.ok ? 200 : 404, out ?? { ok: false, error: 'job-not-found' })
          } catch (error) {
            log.error?.(`media cancel 失败: ${error.message}`)
            json(res, 500, { ok: false, error: 'media-cancel-failed' })
          }
        },
      })
    }

    // —— 支持 HTTP Range 206 的本地媒体文件流（用于 DSH 聊天内联 <video>/<img>/audio 播放） ——
    route({
      kind: 'exact',
      path: MEDIA_ROUTE_PATH,
      handler: async (req, res) => {
        if (!passLoopback(req, res)) return
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          json(res, 405, { error: 'method not allowed' })
          return
        }
        let targetRaw = ''
        try {
          targetRaw = new URL(req.url ?? '', 'http://127.0.0.1').searchParams.get('path') ?? ''
        } catch {
          json(res, 400, { error: 'invalid-url' })
          return
        }
        if (!targetRaw || !isAbsolute(targetRaw)) {
          json(res, 400, { error: 'absolute-media-path-required' })
          return
        }
        const resolved = resolve(targetRaw)
        if (!mediaKindForPath(resolved)) {
          json(res, 403, { error: 'unsupported-media-extension' })
          return
        }

        // 若上层提供了媒体归属信息（scanDirs / 已入库 localPath），严格限制只能读取归属目录或已入库文件，
        // 并校验 realpath 与符号链接，阻断 `?path=...` 越权读取任意路径（生产 index.js 恒传 readMediaJobs）。
        if (typeof readMediaJobs === 'function' || typeof readMediaScanDirs === 'function') {
          try {
            let stL
            try { stL = lstatSync(resolved) } catch { json(res, 404, { error: 'media-not-found' }); return }
            if (stL.isSymbolicLink()) { json(res, 403, { error: 'symlink-not-allowed' }); return }
            const targetReal = realpathSync(resolved).toLowerCase()
            const insideDir = (dirPath) => {
              try {
                const rootReal = realpathSync(resolve(String(dirPath))).toLowerCase()
                return targetReal.startsWith(`${rootReal}${process.platform === 'win32' ? '\\' : '/'}`)
              } catch { return false }
            }
            let scanDirs = []
            if (typeof readMediaScanDirs === 'function') scanDirs = (await readMediaScanDirs()) ?? []
            let gallery = null
            if (typeof readMediaJobs === 'function') {
              gallery = await readMediaJobs({ limit: 200 })
              if (Array.isArray(gallery?.scanDirs)) scanDirs = [...scanDirs, ...gallery.scanDirs]
            }
            const ownedFiles = new Set()
            const collectItems = list => {
              for (const item of Array.isArray(list) ? list : []) {
                const p = item?.localPath || item?.local_path
                if (p) {
                  try { ownedFiles.add(realpathSync(resolve(String(p))).toLowerCase()) } catch { /* ignore */ }
                }
                if (Array.isArray(item?.items)) collectItems(item.items)
              }
            }
            if (gallery) {
              collectItems(gallery.items)
              collectItems(gallery.jobs)
            }
            if (!scanDirs.some(insideDir) && !ownedFiles.has(targetReal)) {
              json(res, 403, { error: 'media-outside-owned-roots' })
              return
            }
          } catch {
            json(res, 403, { error: 'media-path-check-failed' })
            return
          }
        }

        let stat
        try {
          stat = statSync(resolved)
        } catch {
          json(res, 404, { error: 'media-not-found' })
          return
        }
        if (!stat.isFile()) {
          json(res, 403, { error: 'not-a-regular-file' })
          return
        }

        const ext = extname(resolved).toLowerCase()
        const contentType = MIME_BY_MEDIA_EXT[ext] ?? 'application/octet-stream'
        const size = stat.size
        const range = parseByteRange(req.headers.range, size)
        if (range === 'invalid') {
          res.writeHead(416, {
            'content-range': `bytes */${size}`,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store',
          })
          res.end()
          return
        }

        const commonHeaders = {
          'content-type': contentType,
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
        }
        if (range) {
          const length = range.end - range.start + 1
          res.writeHead(206, {
            ...commonHeaders,
            'content-range': `bytes ${range.start}-${range.end}/${size}`,
            'content-length': length,
          })
          if (req.method === 'HEAD') { res.end(); return }
          createReadStream(resolved, { start: range.start, end: range.end }).pipe(res)
          return
        }

        res.writeHead(200, {
          ...commonHeaders,
          'content-length': size,
        })
        if (req.method === 'HEAD') { res.end(); return }
        createReadStream(resolved).pipe(res)
      },
    })

    if (typeof analyzeVisionRoute === 'function') {
      route({
        kind: 'exact',
        path: VISION_ANALYZE_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req, 12 * 1024 * 1024)
            const out = await analyzeVisionRoute(body)
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: false, error: 'vision-empty' })
          } catch (error) {
            json(res, 400, { ok: false, error: error.message || 'vision-analyze-failed' })
          }
        },
      })
    }
    if (typeof readMuseStatus === 'function') {
      route({
        kind: 'exact',
        path: MUSE_STATUS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const info = await readMuseStatus()
            json(res, 200, { ok: true, ...(info && typeof info === 'object' ? info : {}) })
          } catch (error) {
            log.error?.(`muse status 失败: ${error.message}`)
            json(res, 500, { ok: false, error: 'muse-status-failed' })
          }
        },
      })
    }
    if (typeof importMuseAccount === 'function') {
      route({
        kind: 'exact',
        path: MUSE_IMPORT_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            const out = await importMuseAccount(body)
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: true })
          } catch (error) {
            json(res, 400, { ok: false, error: error.message || 'muse-import-failed' })
          }
        },
      })
    }
    if (typeof actionMuseAccount === 'function') {
      route({
        kind: 'exact',
        path: MUSE_ACTION_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req)
            const out = await actionMuseAccount(body)
            json(res, out?.ok === false ? 400 : 200, out ?? { ok: true })
          } catch (error) {
            json(res, 400, { ok: false, error: error.message || 'muse-action-failed' })
          }
        },
      })
    }
    if (typeof startMuseLogin === 'function') {
      route({
        kind: 'exact',
        path: MUSE_LOGIN_START_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req).catch(() => ({}))
            const state = await startMuseLogin(body)
            json(res, 200, { ok: true, ...(state ?? {}) })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: error.message })
          }
        },
      })
      route({
        kind: 'exact',
        path: MUSE_LOGIN_POLL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            json(res, 200, { ok: true, ...(await pollMuseLogin?.() ?? { phase: 'idle' }) })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: error.message })
          }
        },
      })
      route({
        kind: 'exact',
        path: MUSE_LOGIN_CANCEL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            await cancelMuseLogin?.()
            json(res, 200, { ok: true, phase: 'idle' })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: error.message })
          }
        },
      })
    }
    if (typeof startMuseOAuth === 'function') {
      route({
        kind: 'exact',
        path: MUSE_OAUTH_START_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const body = await readJsonReqBody(req).catch(() => ({}))
            const state = await startMuseOAuth(body)
            json(res, state?.ok === false ? 400 : 200, { ok: state?.ok !== false, ...(state ?? {}) })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: error.message })
          }
        },
      })
      route({
        kind: 'exact',
        path: MUSE_OAUTH_POLL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            json(res, 200, { ok: true, ...(await pollMuseOAuth?.() ?? { phase: 'idle' }) })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: error.message })
          }
        },
      })
      route({
        kind: 'exact',
        path: MUSE_OAUTH_CANCEL_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            await cancelMuseOAuth?.()
            json(res, 200, { ok: true, phase: 'idle' })
          } catch (error) {
            json(res, 500, { ok: false, phase: 'error', message: error.message })
          }
        },
      })
    }

    // —— 浏览器缓存统计 / 清理（只动 Chromium 可重建缓存，绝不动 Cookie/登录态）——
    route({
      kind: 'exact',
      path: CACHE_USAGE_ROUTE_PATH,
      handler: async (req, res) => {
        if (!passLoopback(req, res)) return
        if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
        try {
          const { measureCache } = await import('./cache-clean.js')
          json(res, 200, { ok: true, ...await measureCache() })
        } catch (error) {
          json(res, 500, { ok: false, error: error.message })
        }
      },
    })
    route({
      kind: 'exact',
      path: CACHE_CLEAN_ROUTE_PATH,
      handler: async (req, res) => {
        if (!passLoopback(req, res)) return
        if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
        try {
          const { cleanCache } = await import('./cache-clean.js')
          const result = await cleanCache()
          log.info?.(`缓存清理完成，释放 ${result.freedMB} MB，跳过 ${result.failed.length} 项`)
          json(res, 200, result)
        } catch (error) {
          json(res, 500, { ok: false, error: error.message })
        }
      },
    })

    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* 热重载竞态下可能已卸载 */ }
      }
    }
  }, 'plugin-doubao: loopback routes')
}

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
import { createReadStream, statSync } from 'node:fs'
import { extname, isAbsolute, resolve } from 'node:path'
import { mediaKindForPath } from './media.js'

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
export const CHECKIN_STATUS_ROUTE_PATH = '/plugins/dsh-doubao-signin/checkin/status'

/** 扫码登录启动路由。 */
export const LOGIN_START_ROUTE_PATH = '/plugins/dsh-doubao-signin/login/start'

/** 扫码登录轮询路由。 */
export const LOGIN_POLL_ROUTE_PATH = '/plugins/dsh-doubao-signin/login/poll'

/** 扫码登录取消路由。 */
export const LOGIN_CANCEL_ROUTE_PATH = '/plugins/dsh-doubao-signin/login/cancel'

/** 插件运行状态与网关摘要路由（只读）。 */
export const STATUS_ROUTE_PATH = '/plugins/dsh-doubao-signin/status'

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
 * Origin 是否本机回环（缺失视为放行——同源 fetch 在部分内核不带）。
 * @param {string|undefined} origin - 请求 Origin 头。
 * @param {string|undefined} localAddress - socket 本地地址。
 * @returns {boolean} 可信。
 */
export function originIsLoopback(origin, localAddress) {
  if (typeof origin !== 'string' || origin.trim() === '') return true
  try {
    return hostMatchesListener(new URL(origin).host, localAddress)
  } catch {
    return false
  }
}

/**
 * 判断请求是否通过 loopback 闸门。
 * @param {object} req - 请求。
 * @param {object} res - 响应。
 * @param {object} res - 响应。
 * @returns {boolean} 通过则 true。
 */
function passLoopback(req, res) {
  if (!hostMatchesListener(req.headers.host, req.socket?.localAddress)) {
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'host-not-trusted' }))
    return false
  }
  if (!originIsLoopback(req.headers.origin, req.socket?.localAddress)) {
    res.writeHead(403, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'origin-not-trusted' }))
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
  runCheckin,
  startLogin,
  pollLogin,
  cancelLogin,
  readStatus,
  resetCircuit,
  readMediaJobs,
  resumeMediaJob,
  cancelMediaJob,
  webServer,
  log = {},
}) {
  ctx.effect(() => {
    const server = webServer ?? ctx.webServer
    if (!server || typeof server.register !== 'function') return
    const disposers = []
    const route = entry => disposers.push(server.register(entry))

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
            ...(['pool', 'saved', 'client'].includes(data.source) ? { source: data.source } : {}),
            ...(typeof data.summary === 'string' ? { summary: data.summary } : {}),
          })
        } catch (error) {
          log.error?.(`quota route 失败: ${error.message}`)
          json(res, 500, { ok: false, error: 'quota-read-failed' })
        }
      },
    })

    if (typeof readCheckinStatus === 'function') {
      route({
        kind: 'exact',
        path: CHECKIN_STATUS_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await readCheckinStatus()
            json(res, 200, { ok: result.ok === true, state: result.state, message: result.message })
          } catch (error) {
            log.error?.(`checkin status route 失败: ${error.message}`)
            json(res, 500, { ok: false, state: 'error', message: '暂时无法查询签到状态' })
          }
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

    // —— 扫码登录：start / poll / cancel ——
    if (typeof startLogin === 'function') {
      route({
        kind: 'exact',
        path: LOGIN_START_ROUTE_PATH,
        handler: async (req, res) => {
          if (!passLoopback(req, res)) return
          if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return }
          try {
            const result = await startLogin()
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
              circuitRemainingSec: Number(info?.circuitRemainingSec ?? 0),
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
            const info = await readMediaJobs()
            json(res, 200, {
              ok: true,
              jobs: Array.isArray(info?.jobs) ? info.jobs : [],
              daily: info?.daily ?? { stats: { images: 0, videos: 0, fallbacks: 0, failures: 0 }, recentDays: [] },
            })
          } catch (error) {
            log.error?.(`media jobs 失败: ${error.message}`)
            json(res, 500, { ok: false, error: 'media-jobs-failed' })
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

    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* 热重载竞态下可能已卸载 */ }
      }
    }
  }, 'plugin-doubao: loopback routes')
}

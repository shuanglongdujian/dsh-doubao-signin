/**
 * routes.js 的离线测试：loopback 闸门与响应形状。
 *
 * @module test/routes.test.js
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  QUOTA_ROUTE_PATH,
  hostMatchesListener,
  originIsLoopback,
  registerQuotaRoute,
} from '../src/routes.js'

/* ===== host 闸 ===== */

test('hostMatchesListener：localhost / 127.0.0.1 / ::1 可信', () => {
  assert.equal(hostMatchesListener('localhost:60331'), true)
  assert.equal(hostMatchesListener('127.0.0.1:60331'), true)
  assert.equal(hostMatchesListener('[::1]:60331'), true)
})

test('hostMatchesListener：非本机名不可信（DNS rebinding 面）', () => {
  assert.equal(hostMatchesListener('evil.example.com'), false)
  assert.equal(hostMatchesListener('0.0.0.0:80'), false)
  assert.equal(hostMatchesListener(''), false)
  assert.equal(hostMatchesListener(undefined), false)
})

test('hostMatchesListener：与监听器本地地址完全一致也可信', () => {
  assert.equal(hostMatchesListener('192.168.1.5:8080', '192.168.1.5'), true)
  assert.equal(hostMatchesListener('192.168.1.5:8080', '192.168.1.6'), false)
})

/* ===== origin 闸 ===== */

test('originIsLoopback：缺失放行（curl / 插件自身调用）', () => {
  assert.equal(originIsLoopback(undefined), true)
  assert.equal(originIsLoopback(''), true)
})

test('originIsLoopback：本机回环可信，外部 Origin 拒绝', () => {
  assert.equal(originIsLoopback('http://localhost:60331'), true)
  assert.equal(originIsLoopback('http://127.0.0.1:60331'), true)
  assert.equal(originIsLoopback('http://evil.example.com'), false)
})

test('originIsLoopback：畸形 Origin 拒绝', () => {
  assert.equal(originIsLoopback('not a url'), false)
})

/* ===== registerQuotaRoute ===== */

/**
 * 构造假 webServer + 假 req/res。
 * @returns {object} { ctx, handler, makeReq, makeRes }。
 */
function makeHarness() {
  const registered = []
  const effects = []
  const ctx = {
    effect(fn) { effects.push(fn) },
    webServer: { register(entry) { registered.push(entry); return () => {} } },
  }
  return {
    ctx,
    registered,
    boot() { for (const fn of effects) fn() },
    get handler() { return registered[0]?.handler },
    makeReq(method = 'GET', headers = {}, localAddress = '127.0.0.1') {
      return { method, headers, socket: { localAddress } }
    },
    makeRes() {
      const res = { statusCode: 0, headers: {}, body: null }
      res.writeHead = (code, headers) => { res.statusCode = code; res.headers = headers }
      res.end = body => { res.body = body ? JSON.parse(body) : null }
      return res
    },
  }
}

test('registerQuotaRoute：注册 exact 路径，disposer 生效', () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({ ok: true, total: 1, windows: [] }) })
  h.boot()
  // quota + media + 缓存用量 + 缓存清理（缓存路由总是注册）
  assert.equal(h.registered.length, 4)
  assert.equal(h.registered[0].path, QUOTA_ROUTE_PATH)
  assert.equal(h.registered[0].kind, 'exact')
  assert.equal(h.registered[1].path, '/plugins/dsh-doubao-signin/media')
  assert.ok(h.registered.some(r => r.path === '/plugins/dsh-doubao-signin/cache/usage'))
  assert.ok(h.registered.some(r => r.path === '/plugins/dsh-doubao-signin/cache/clean'))
})

test('registerQuotaRoute：GET 成功返回允许清单字段', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true, total: 123, windows: [{ name: '套餐积分', remaining: 100, total: 9000, usedPercent: 5 }], summary: '剩余额度合计: 123', source: 'pool' }),
  })
  h.boot()
  const res = h.makeRes()
  await h.handler(h.makeReq('GET', { host: 'localhost:1' }), res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.total, 123)
  assert.equal(res.body.source, 'pool')
  assert.equal(res.body.windows[0].name, '套餐积分')
  assert.equal(res.headers['cache-control'], 'no-store')
  // 不该有上游透传字段
  assert.ok(!('raw' in res.body))
})

test('registerQuotaRoute：坏 Host 403', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({ ok: true }) })
  h.boot()
  const res = h.makeRes()
  await h.handler(h.makeReq('GET', { host: 'evil.example.com' }), res)
  assert.equal(res.statusCode, 403)
  assert.equal(res.body.error, 'host-not-trusted')
})

test('registerQuotaRoute：外部 Origin 403', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({ ok: true }) })
  h.boot()
  const res = h.makeRes()
  await h.handler(h.makeReq('GET', { host: 'localhost:1', origin: 'http://evil.example.com' }), res)
  assert.equal(res.statusCode, 403)
})

test('registerQuotaRoute：POST 405', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({ ok: true }) })
  h.boot()
  const res = h.makeRes()
  await h.handler(h.makeReq('POST', { host: 'localhost:1' }), res)
  assert.equal(res.statusCode, 405)
})

test('registerQuotaRoute：读取失败 500 且不泄内部信息', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => { throw new Error('cookie jar missing secret=x') } })
  h.boot()
  const res = h.makeRes()
  await h.handler(h.makeReq('GET', { host: 'localhost:1' }), res)
  assert.equal(res.statusCode, 500)
  assert.equal(res.body.error, 'quota-read-failed')
  assert.ok(!JSON.stringify(res.body).includes('secret'))
})

test('registerQuotaRoute：readQuota 返回 ok:false 时照实转发', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({ ok: false, summary: '客户端没在运行' }) })
  h.boot()
  const res = h.makeRes()
  await h.handler(h.makeReq('GET', { host: 'localhost:1' }), res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, false)
  assert.equal(res.body.summary, '客户端没在运行')
})

/* ===== 签到与扫码登录路由 ===== */

test('registerQuotaRoute：注册额度、签到查询、签到执行和扫码路由', () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true, total: 1, windows: [] }),
    readCheckinStatus: async () => ({ ok: true, state: 'can_sign', message: '今日可签' }),
    runCheckin: async () => ({ ok: true, state: 'done', message: '签到成功' }),
    startLogin: async () => ({ phase: 'starting' }),
    pollLogin: () => ({ phase: 'waiting' }),
    cancelLogin: () => {},
  })
  h.boot()
  const paths = h.registered.map(r => r.path).sort()
  assert.deepEqual(paths, [
    '/plugins/dsh-doubao-signin/cache/clean',
    '/plugins/dsh-doubao-signin/cache/usage',
    '/plugins/dsh-doubao-signin/checkin/run',
    '/plugins/dsh-doubao-signin/checkin/status',
    '/plugins/dsh-doubao-signin/login/cancel',
    '/plugins/dsh-doubao-signin/login/poll',
    '/plugins/dsh-doubao-signin/login/start',
    '/plugins/dsh-doubao-signin/media',
    '/plugins/dsh-doubao-signin/quota',
  ])
})

test('registerQuotaRoute：状态路由返回只读插件摘要并受 loopback 保护', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    readStatus: async () => ({
      ephemeral: true,
      directFirst: true,
      allowBridgeFallback: true,
      gatewayEnabled: true,
      gatewayPort: 8793,
      gatewayListening: true,
      accountCount: 2,
      secretFieldShouldDrop: 'leaked',
    }),
  })
  h.boot()
  const handler = h.registered.find(r => r.path.endsWith('/status')).handler
  const okRes = h.makeRes()
  await handler(h.makeReq('GET', { host: '127.0.0.1:8793' }), okRes)
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.body.gatewayListening, true)
  assert.equal(okRes.body.accountCount, 2)
  assert.equal('secretFieldShouldDrop' in okRes.body, false)

  const badRes = h.makeRes()
  await handler(h.makeReq('GET', { host: 'evil.example.com' }), badRes)
  assert.equal(badRes.statusCode, 403)
})

test('签到状态路由只允许本机 GET，走只读查询并剔除内部字段', async () => {
  const h = makeHarness()
  let reads = 0
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: false }),
    readCheckinStatus: async () => {
      reads++
      return { ok: true, state: 'can_sign', message: '今日可签', details: { internal: true } }
    },
    runCheckin: async () => assert.fail('状态查询触发了签到'),
  })
  h.boot()
  const handler = h.registered.find(route => route.path.endsWith('/checkin/status')).handler
  const valid = h.makeRes()
  await handler(h.makeReq('GET', { host: 'localhost:1' }), valid)
  assert.deepEqual(valid.body, { ok: true, state: 'can_sign', message: '今日可签' })
  for (const [method, host, status] of [['POST', 'localhost:1', 405], ['GET', 'example.com', 403]]) {
    const res = h.makeRes()
    await handler(h.makeReq(method, { host }), res)
    assert.equal(res.statusCode, status)
  }
  assert.equal(reads, 1)
})

test('registerQuotaRoute：签到路由 POST 成功返回 state', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    runCheckin: async () => ({ ok: true, state: 'signed', message: '签到成功 +200' }),
  })
  h.boot()
  const handler = h.registered.find(r => r.path.endsWith('/checkin/run')).handler
  const res = h.makeRes()
  await handler(h.makeReq('POST', { host: 'localhost:1' }), res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.state, 'signed')
})

test('registerQuotaRoute：签到路由 GET 被拒（405）', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({ ok: true }), runCheckin: async () => ({ ok: true }) })
  h.boot()
  const handler = h.registered.find(r => r.path.endsWith('/checkin/run')).handler
  const res = h.makeRes()
  await handler(h.makeReq('GET', { host: 'localhost:1' }), res)
  assert.equal(res.statusCode, 405)
})

test('registerQuotaRoute：扫码 start → poll → cancel 全链路', async () => {
  const h = makeHarness()
  let phase = 'idle'
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    startLogin: async () => { phase = 'waiting'; return { phase } },
    pollLogin: () => ({ phase }),
    cancelLogin: () => { phase = 'idle' },
  })
  h.boot()
  const start = h.registered.find(r => r.path.endsWith('/login/start')).handler
  const poll = h.registered.find(r => r.path.endsWith('/login/poll')).handler
  const cancel = h.registered.find(r => r.path.endsWith('/login/cancel')).handler

  let res = h.makeRes()
  const req = h.makeReq('POST', { host: 'localhost:1' })
  req[Symbol.asyncIterator] = async function* () { yield Buffer.from('{') }
  await start(req, res)
  assert.equal(res.statusCode, 400)
  assert.equal(phase, 'idle')
  res = h.makeRes()
  req[Symbol.asyncIterator] = async function* () {}
  await start(req, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.phase, 'waiting')

  res = h.makeRes()
  await poll(h.makeReq('GET', { host: 'localhost:1' }), res)
  assert.equal(res.body.phase, 'waiting')

  res = h.makeRes()
  await cancel(h.makeReq('POST', { host: 'localhost:1' }), res)
  assert.equal(res.body.phase, 'idle')
})

test('registerQuotaRoute：扫码路由同样受 loopback 闸门保护', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    startLogin: async () => ({ phase: 'starting' }),
  })
  h.boot()
  const start = h.registered.find(r => r.path.endsWith('/login/start')).handler
  const res = h.makeRes()
  await start(h.makeReq('POST', { host: 'evil.example.com' }), res)
  assert.equal(res.statusCode, 403)
})

test('registerQuotaRoute：状态暴露 circuitOpen 且 /circuit/reset 仅允许本机 POST', async () => {
  const h = makeHarness()
  let circuitOpen = true
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    readStatus: async () => ({ circuitOpen, noChallenge: true, circuitRemainingSec: circuitOpen ? 320 : 0 }),
    resetCircuit: () => {
      circuitOpen = false
      return { ok: true, circuitOpen: false, circuitRemainingSec: 0, message: '已解除风控冷却' }
    },
  })
  h.boot()
  const statusHandler = h.registered.find(r => r.path.endsWith('/status')).handler
  const resetHandler = h.registered.find(r => r.path.endsWith('/circuit/reset')).handler

  const s1 = h.makeRes()
  await statusHandler(h.makeReq('GET', { host: '127.0.0.1:8793' }), s1)
  assert.equal(s1.body.circuitOpen, true)
  assert.equal(s1.body.circuitRemainingSec, 320)
  assert.equal(s1.body.noChallenge, true)

  const getRes = h.makeRes()
  await resetHandler(h.makeReq('GET', { host: '127.0.0.1:8793' }), getRes)
  assert.equal(getRes.statusCode, 405)

  const evilRes = h.makeRes()
  await resetHandler(h.makeReq('POST', { host: 'evil.example.com' }), evilRes)
  assert.equal(evilRes.statusCode, 403)

  const okRes = h.makeRes()
  await resetHandler(h.makeReq('POST', { host: '127.0.0.1:8793' }), okRes)
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.body.ok, true)
  assert.equal(okRes.body.circuitOpen, false)
  const s2 = h.makeRes()
  await statusHandler(h.makeReq('GET', { host: '127.0.0.1:8793' }), s2)
  assert.equal(s2.body.noChallenge, false)
})

test('registerQuotaRoute：/media/jobs 与 /media/resume /media/cancel 路由受 loopback 与方法约束保护', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    readMediaJobs: async () => ({ jobs: [{ id: 'vid_1', status: 'in_progress' }], daily: { stats: { images: 2, videos: 1 } } }),
    resumeMediaJob: async id => (id === 'vid_1' ? { id: 'vid_1', status: 'completed' } : undefined),
    cancelMediaJob: id => (id === 'vid_1' ? { ok: true, job: { id: 'vid_1', status: 'cancelled' } } : { ok: false, error: 'not found' }),
  })
  h.boot()
  const jobsHandler = h.registered.find(r => r.path.endsWith('/media/jobs')).handler
  const resumeHandler = h.registered.find(r => r.path.endsWith('/media/resume')).handler
  const cancelHandler = h.registered.find(r => r.path.endsWith('/media/cancel')).handler

  const j1 = h.makeRes()
  await jobsHandler(h.makeReq('GET', { host: '127.0.0.1:8793' }), j1)
  assert.equal(j1.statusCode, 200)
  assert.equal(j1.body.jobs.length, 1)
  assert.equal(j1.body.daily.stats.images, 2)

  const r1 = h.makeRes()
  await resumeHandler({ method: 'POST', url: '/plugins/dsh-doubao-signin/media/resume?id=vid_1', headers: { host: '127.0.0.1:8793' }, socket: { localAddress: '127.0.0.1' } }, r1)
  assert.equal(r1.statusCode, 200)
  assert.equal(r1.body.job.status, 'completed')

  const cBad = h.makeRes()
  await cancelHandler({ method: 'GET', url: '/plugins/dsh-doubao-signin/media/cancel?id=vid_1', headers: { host: '127.0.0.1:8793' }, socket: { localAddress: '127.0.0.1' } }, cBad)
  assert.equal(cBad.statusCode, 405)
})

test('registerQuotaRoute：/models 与 /verify/* 路由受 loopback 保护与方法约束', async () => {
  const h = makeHarness()
  let vPhase = 'idle'
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    readModels: () => ({ models: [{ id: 'doubao-2.1-pro', rate: '0.65x' }], discovery: { discoveredCount: 15 } }),
    refreshModels: async () => ({ ok: true, models: [{ id: 'doubao-2.1-pro', rate: '0.50x' }], discovery: { discoveredCount: 16 } }),
    startVerify: async () => { vPhase = 'waiting'; return { phase: vPhase, message: '请过滑块' } },
    pollVerify: () => ({ phase: vPhase }),
    cancelVerify: () => { vPhase = 'idle' },
  })
  h.boot()
  const modelsH = h.registered.find(r => r.path.endsWith('/models')).handler
  const vStart = h.registered.find(r => r.path.endsWith('/verify/start')).handler
  const vPoll = h.registered.find(r => r.path.endsWith('/verify/poll')).handler
  const vCancel = h.registered.find(r => r.path.endsWith('/verify/cancel')).handler

  const mGet = h.makeRes()
  await modelsH(h.makeReq('GET', { host: '127.0.0.1:8793' }), mGet)
  assert.equal(mGet.statusCode, 200)
  assert.equal(mGet.body.models[0].rate, '0.65x')

  const mPost = h.makeRes()
  await modelsH(h.makeReq('POST', { host: '127.0.0.1:8793' }), mPost)
  assert.equal(mPost.statusCode, 200)
  assert.equal(mPost.body.models[0].rate, '0.50x')

  const vs = h.makeRes()
  await vStart(h.makeReq('POST', { host: 'localhost:1' }), vs)
  assert.equal(vs.statusCode, 200)
  assert.equal(vs.body.phase, 'waiting')

  const vp = h.makeRes()
  await vPoll(h.makeReq('GET', { host: 'localhost:1' }), vp)
  assert.equal(vp.body.phase, 'waiting')

  const vc = h.makeRes()
  await vCancel(h.makeReq('POST', { host: 'localhost:1' }), vc)
  assert.equal(vc.body.phase, 'idle')

  const badOrigin = h.makeRes()
  await vStart(h.makeReq('POST', { host: '127.0.0.1:8793', origin: 'https://evil.example' }), badOrigin)
  assert.equal(badOrigin.statusCode, 403)
})

test('registerQuotaRoute：/tasks 与 /task/claim 路由转发与方法保护', async () => {
  const h = makeHarness()
  let claimedBody = null
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    readTasks: async () => ({ ok: true, tasks: [{ code: 'select_work_fields', status: 2, taskId: 'tid_1' }] }),
    claimTask: async body => { claimedBody = body; return { ok: true, reward: 100, message: '领取成功 +100 额度' } },
  })
  h.boot()
  const tasksH = h.registered.find(r => r.path.endsWith('/tasks')).handler
  const claimH = h.registered.find(r => r.path.endsWith('/task/claim')).handler

  const tRes = h.makeRes()
  await tasksH(h.makeReq('GET', { host: '127.0.0.1:8793' }), tRes)
  assert.equal(tRes.statusCode, 200)
  assert.equal(tRes.body.tasks[0].taskId, 'tid_1')

  const tBadMethod = h.makeRes()
  await tasksH(h.makeReq('POST', { host: '127.0.0.1:8793' }), tBadMethod)
  assert.equal(tBadMethod.statusCode, 405)

  const cBadOrigin = h.makeRes()
  await claimH(h.makeReq('POST', { host: '127.0.0.1:8793', origin: 'https://evil.com' }), cBadOrigin)
  assert.equal(cBadOrigin.statusCode, 403)
})

test('registerQuotaRoute：跨站 Sec-Fetch-Site/Referer 严格拒绝 403，且 /checkin/risk/reset 可清理计数', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, {
    readQuota: async () => ({ ok: true }),
    resetCheckinRisk: () => ({ ok: true, cleared: 2, message: '已清除 2 次' }),
  })
  h.boot()
  const resetH = h.registered.find(r => r.path.endsWith('/checkin/risk/reset')).handler

  const crossSite = h.makeRes()
  await resetH(h.makeReq('POST', { host: '127.0.0.1:8793', 'sec-fetch-site': 'cross-site' }), crossSite)
  assert.equal(crossSite.statusCode, 403)

  const evilRef = h.makeRes()
  await resetH(h.makeReq('POST', { host: '127.0.0.1:8793', referer: 'https://evil.example/pwn' }), evilRef)
  assert.equal(evilRef.statusCode, 403)

  const ok = h.makeRes()
  await resetH(h.makeReq('POST', { host: '127.0.0.1:8793', 'sec-fetch-site': 'same-origin' }), ok)
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.body.cleared, 2)
})

test('缓存管理只允许本机同源请求，拒绝以 GET 执行清理', async () => {
  const h = makeHarness()
  registerQuotaRoute(h.ctx, { readQuota: async () => ({}) })
  h.boot()
  for (const [path, method, origin, expected] of [
    ['clean', 'POST', 'https://untrusted.invalid', 403],
    ['clean', 'GET', 'http://localhost:1', 405],
    ['usage', 'POST', 'http://localhost:1', 405],
    ['usage', 'GET', 'https://untrusted.invalid', 403],
  ]) {
    const route = h.registered.find(item => item.path.endsWith('/cache/' + path))
    const res = h.makeRes()
    await route.handler(h.makeReq(method, { host: 'localhost:1', origin }), res)
    assert.equal(res.statusCode, expected)
  }
})

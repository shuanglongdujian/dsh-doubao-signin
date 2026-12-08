/**
 * 豆包签到模块测试：钉住逆向实证参数、status=1 DirectClaim 判定、CSRF 头、桌面身份缓存与 710010702 防猛点保护。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  checkinBody,
  checkinUrl,
  campaignHeaders,
  readSigninState,
  querySigninState,
  performCheckin,
  smartPerformCheckin,
  buildStealthBrowserArgs,
  buildMatchedSamanthaOverride,
  resolveCheckinProfileDir,
  buildHumanMouseTrail,
  filterAuthCookiesForProfile,
  browserCheckinViaHeadless,
  RISK_BLOCKED_CODE,
  DESKTOP_AID,
} from '../src/doubao-checkin.js'
import { saveCachedDesktopIdentity, loadCachedDesktopIdentity } from '../src/identity.js'

test('签到 body 只有 scene 一个字段（逆向实证，其他字段会导致 710010702 作废额度）', () => {
  const b = checkinBody()
  assert.deepEqual(b, { scene: 'pc_incentive_task_mvp_v3' })
  assert.equal(Object.keys(b).length, 1)
})

test('签到 URL 携带公共参数；持有真实桌面注册 device_id 时切到桌面参数组', () => {
  const uWeb = new URL(checkinUrl({ deviceId: '123' }))
  assert.equal(uWeb.pathname, '/alice/ug/campaign/landing/checkin')
  assert.equal(uWeb.searchParams.get('aid'), '497858')
  assert.equal(uWeb.searchParams.get('device_id'), '123')

  const uDesk = new URL(checkinUrl(
    { deviceId: '7654321098765432101', clientVersion: '2.38.16', desktopRegistered: true },
    { uid: 'u_demo', useDesktopParams: true },
  ))
  assert.equal(uDesk.searchParams.get('aid'), DESKTOP_AID)
  assert.equal(uDesk.searchParams.get('client_platform'), 'pc_client')
  assert.equal(uDesk.searchParams.get('doubao_device_platform'), 'desktop')
  assert.equal(uDesk.searchParams.get('fp'), 'verify_7654321098765432101')
})

test('campaignHeaders 自动携带 SamanthaDoubao UA 与 x-tt-passport-csrf-token', () => {
  const headers = campaignHeaders('sessionid=abc; passport_csrf_token=csrf_tok_999', {})
  assert.match(headers['user-agent'], /SamanthaDoubao\//)
  assert.equal(headers['x-tt-passport-csrf-token'], 'csrf_tok_999')
  assert.equal(headers['Agw-Js-Conv'], 'str')
})

test('readSigninState 正确解析已签状态与 rewardMode', () => {
  const detail = { data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 3, reward_mode: 2,
    daily_checkin: { checked_in_today: true, continuous_days: 6, reward: { reward_amount: 200 }, last_checkin_date: '2026-12-04' },
  }] } }
  const s = readSigninState(detail)
  assert.equal(s.checked, true)
  assert.equal(s.status, 3)
  assert.equal(s.rewardMode, 2)
  assert.equal(s.days, 6)
  assert.equal(s.reward, 200)
})

test('performCheckin：已签时不调用签到接口（安全，不碰当天额度）', async () => {
  const detail = { data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 3,
    daily_checkin: { checked_in_today: true, continuous_days: 1, reward: { reward_amount: 200 } },
  }] } }
  let checkinCalls = 0
  const fetchImpl = async () => {
    checkinCalls++
    return { ok: true, json: async () => detail, text: async () => JSON.stringify(detail) }
  }
  const r = await performCheckin({ cookieHeader: 'sessionid=x', fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.state, 'already')
  assert.equal(checkinCalls, 1, '只查状态，不调签到接口')
})

test('querySigninState / performCheckin：支持豆包真实的未签 status=1 (DirectClaim) 形态且携带 CSRF 头', async () => {
  let body
  let headers
  let call = 0
  const unsignedV3 = { code: 0, data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 1, reward_mode: 2,
    daily_checkin: { checked_in_today: false, continuous_days: 1, reward: { reward_amount: 200 }, last_checkin_date: '2026-12-04' },
  }] } }
  const signed = { code: 0, data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 3, reward_mode: 2,
    daily_checkin: { checked_in_today: true, continuous_days: 2, reward: { reward_amount: 200 }, last_checkin_date: '2026-12-05' },
  }] } }
  const fetchImpl = async (_url, init) => {
    call++
    if (call === 1) return { ok: true, status: 200, json: async () => unsignedV3, text: async () => JSON.stringify(unsignedV3) }
    if (call === 2) {
      body = JSON.parse(init.body)
      headers = init.headers
      return { ok: true, status: 200, json: async () => ({ code: 0, data: { checked_in: true, idempotent: false, reward_amount: 200 } }), text: async () => JSON.stringify({ code: 0, data: { checked_in: true, reward_amount: 200 } }) }
    }
    return { ok: true, status: 200, json: async () => signed, text: async () => JSON.stringify(signed) }
  }

  const q = await querySigninState({ cookieHeader: 'sessionid=x; uid_tt=12345', fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(unsignedV3) }) })
  assert.equal(q.ok, true)
  assert.equal(q.state, 'claimable')

  const r = await performCheckin({ cookieHeader: 'sessionid=x; passport_csrf_token=tok123; uid_tt=12345', fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.state, 'signed')
  assert.deepEqual(body, { scene: 'pc_incentive_task_mvp_v3' })
  assert.equal(headers['x-tt-passport-csrf-token'], 'tok123')
  assert.match(headers['user-agent'], /SamanthaDoubao\//)
})

test('querySigninState / performCheckin：登录失效(710012001)或 status=0 未开放时绝不盲打签到接口', async () => {
  const urls = []
  const expiredFetch = async (url) => {
    urls.push(url)
    return { ok: true, status: 200, json: async () => ({ code: 710012001, msg: 'not login' }), text: async () => JSON.stringify({ code: 710012001, msg: 'not login' }) }
  }
  const q1 = await querySigninState({ cookieHeader: 'sessionid=x', fetchImpl: expiredFetch })
  assert.equal(q1.ok, false)
  assert.equal(q1.state, 'unlogged')

  const p1 = await performCheckin({ cookieHeader: 'sessionid=x', fetchImpl: expiredFetch })
  assert.equal(p1.ok, false)
  assert.equal(p1.state, 'unlogged')
  assert.ok(!urls.some(u => u.includes('/landing/checkin')), '登录失效绝不触碰 /landing/checkin')

  const notReadyUrls = []
  const notReadyDetail = { code: 0, data: { tasks: [{ task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 0, daily_checkin: { checked_in_today: false } }] } }
  const notReadyFetch = async (url) => {
    notReadyUrls.push(url)
    return { ok: true, status: 200, json: async () => notReadyDetail, text: async () => JSON.stringify(notReadyDetail) }
  }
  const p2 = await performCheckin({ cookieHeader: 'sessionid=x', fetchImpl: notReadyFetch })
  assert.equal(p2.ok, false)
  assert.equal(p2.state, 'not_ready')
  assert.equal(notReadyUrls.length, 1, 'status=0 未开放时仅查 detail，不发签到请求')
})

test('performCheckin：710010702 风控记录并触发当日防猛点节流保护', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ck-risk-'))
  const riskStatePath = path.join(tmp, 'checkin-risk.json')
  try {
    let checkinCalls = 0
    const unsigned = { code: 0, data: { tasks: [{ task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 1, reward_mode: 2, daily_checkin: { checked_in_today: false, reward: { reward_amount: 200 } } }] } }
    const riskFetch = async (url) => {
      if (url.includes('/landing/checkin')) {
        checkinCalls++
        return { ok: true, status: 200, text: async () => JSON.stringify({ code: RISK_BLOCKED_CODE, msg: '系统错误', data: null }) }
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(unsigned) }
    }

    const r1 = await performCheckin({ cookieHeader: 'sessionid=x; uid_tt=u1', fetchImpl: riskFetch, riskStatePath, maxRiskAttempts: 2 })
    assert.equal(r1.ok, false)
    assert.equal(r1.state, 'risk_blocked')
    assert.equal(r1.riskAttemptsToday, 1)
    assert.equal(checkinCalls, 1)

    const r2 = await performCheckin({ cookieHeader: 'sessionid=x; uid_tt=u1', fetchImpl: riskFetch, riskStatePath, maxRiskAttempts: 2 })
    assert.equal(r2.state, 'risk_blocked')
    assert.equal(r2.riskAttemptsToday, 2)
    assert.equal(checkinCalls, 2)

    // 第 3 次必须被本地防猛点拦截，不再打 /landing/checkin
    const r3 = await performCheckin({ cookieHeader: 'sessionid=x; uid_tt=u1', fetchImpl: riskFetch, riskStatePath, maxRiskAttempts: 2 })
    assert.equal(r3.state, 'risk_blocked')
    assert.equal(r3.riskThrottled, true)
    assert.equal(checkinCalls, 2, '超过当日上限后绝不继续发送 /landing/checkin')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('performCheckin：完整透传设备指纹 ids，且能识别 biz_error', async () => {
  const seenUrls = []
  let call = 0
  const unlogged = { code: 0, data: { tasks: [{ task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 2, daily_checkin: { checked_in_today: false, reward: { reward_amount: 200 } } }] } }
  const fetchImpl = async (url) => {
    seenUrls.push(url)
    call++
    if (call === 1) return { ok: true, status: 200, text: async () => JSON.stringify(unlogged) }
    return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { biz_error: { code: 2, message: '暂不可领' } } }) }
  }
  const r = await performCheckin({
    cookieHeader: 'sessionid=x',
    ids: { deviceId: '9988', webId: '7766', fp: 'verify_9988' },
    fetchImpl,
  })
  assert.equal(r.ok, false)
  assert.equal(r.state, 'failed')
  assert.match(r.message, /暂不可领/)
  assert.ok(seenUrls.every(u => u.includes('device_id=9988') && u.includes('web_id=7766') && u.includes('fp=verify_9988')))
})

test('desktop-identity 缓存持久化往返：保存桌面端 deviceId 后卸载仍可读回', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-desk-id-'))
  const cacheFile = path.join(tmp, 'desktop-identity.json')
  try {
    const saved = saveCachedDesktopIdentity({
      deviceId: '7654321098765432101',
      webId: '7654321098765432102',
      clientVersion: '2.38.16',
    }, cacheFile)
    assert.equal(saved, cacheFile)
    const loaded = loadCachedDesktopIdentity(cacheFile)
    assert.equal(loaded.deviceId, '7654321098765432101')
    assert.equal(loaded.fp, 'verify_7654321098765432101')
    assert.equal(loaded.desktopRegistered, true)
    assert.equal(loaded.cached, true)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('隐身无头浏览器参数与 UA/Client Hints 对齐（消除 bdms webdriver/consistent/hook/debugger 标记）', () => {
  const args = buildStealthBrowserArgs({ port: 9348, profileDir: 'C:/tmp/p', headless: true })
  assert.ok(args.includes('--headless=new'))
  assert.ok(args.includes('--disable-blink-features=AutomationControlled'))
  assert.ok(args.includes('--user-data-dir=C:/tmp/p'))
  assert.ok(!args.some(a => a.startsWith('--user-agent=')), '不应在 CLI 写死可能与浏览器版本失配的 UA')

  const ov = buildMatchedSamanthaOverride('HeadlessChrome/158.0.7200.12', '2.38.16')
  assert.match(ov.userAgent, /Chrome\/158\.0\.7200\.12 Safari\/537\.36 SamanthaDoubao\/2\.38\.16$/)
  assert.equal(ov.userAgentMetadata.fullVersion, '158.0.7200.12')
  assert.ok(ov.userAgentMetadata.brands.some(b => b.brand === 'Chromium' && b.version === '158'))

  const trail = buildHumanMouseTrail(200, 150, 548, 378, 8)
  assert.equal(trail.length, 8)
  assert.equal(trail[trail.length - 1].x, 548)
  assert.equal(trail[trail.length - 1].y, 378)

  const src = browserCheckinViaHeadless.toString()
  assert.ok(!src.includes('XMLHttpRequest.prototype'), '禁止注入 XHR Hook，防止触发 bdms t.hook')
  assert.ok(!src.includes("'Runtime.enable'"), '禁止启用 Runtime.enable，防止触发 bdms t.debugger')

  const filtered = filterAuthCookiesForProfile('sessionid=s1; uid_tt=u1; msToken=stale_ms; ttwid=stale_tt; s_v_web_id=stale_fp; passport_csrf_token=c1')
  assert.deepEqual(filtered.map(c => c.name), ['sessionid', 'uid_tt', 'passport_csrf_token'])
})

test('resolveCheckinProfileDir 优先复用已预热的 browser-profile（即使传入 uid_tt 哈希）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ck-prof-'))
  try {
    // 无主 browser-profile 时退到持久化 checkin-profiles
    const p1 = resolveCheckinProfileDir('acct-alpha', { env: { DSH_HOME: tmp } })
    const p2 = resolveCheckinProfileDir('acct-alpha', { env: { DSH_HOME: tmp } })
    assert.equal(p1, p2)
    assert.ok(fs.existsSync(p1))
    assert.ok(p1.includes('checkin-profiles'))

    // 一旦存在已扫码登录的主 browser-profile，即使传入 uid_tt 哈希也必须复用它
    const shared = path.join(tmp, 'doubao-signin', 'browser-profile')
    fs.mkdirSync(shared, { recursive: true })
    assert.equal(resolveCheckinProfileDir('085dc93fcb425261841082643c71216b', { env: { DSH_HOME: tmp } }), shared)

    // 多账号池存在专属 browser-profile 时优先用该账号自己的
    const acctProf = path.join(tmp, 'doubao-signin', 'accounts', 'acct-beta', 'browser-profile')
    fs.mkdirSync(acctProf, { recursive: true })
    assert.equal(resolveCheckinProfileDir('acct-beta', { env: { DSH_HOME: tmp } }), acctProf)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('smartPerformCheckin：优先走隐身无头浏览器通道；成功或风控时绝不补打无签名 HTTP 请求', async () => {
  let httpCalls = 0
  let headlessCalls = 0
  const okRes = await smartPerformCheckin({
    cookieHeader: 'sessionid=x',
    preferHeadless: true,
    headlessCheckinImpl: async () => {
      headlessCalls++
      return { ok: true, state: 'signed', via: 'headless_browser', message: '签到成功 +400 额度' }
    },
    performCheckinImpl: async () => {
      httpCalls++
      return { ok: false, state: 'risk_blocked' }
    },
  })
  assert.equal(okRes.ok, true)
  assert.equal(headlessCalls, 1)
  assert.equal(httpCalls, 0, '无头通道成功时不触碰无签名 HTTP 接口')

  // 无头通道明确收到 710010702 时也绝不再补打无签名 HTTP 加重风控
  const riskRes = await smartPerformCheckin({
    cookieHeader: 'sessionid=x',
    preferHeadless: true,
    headlessCheckinImpl: async () => ({ ok: false, state: 'risk_blocked', code: RISK_BLOCKED_CODE }),
    performCheckinImpl: async () => {
      httpCalls++
      return { ok: false, state: 'risk_blocked' }
    },
  })
  assert.equal(riskRes.state, 'risk_blocked')
  assert.equal(httpCalls, 0)

  // 无头通道不可用（如无 GUI 服务器返回 no_browser/error）时自动回退 HTTP
  const fbRes = await smartPerformCheckin({
    cookieHeader: 'sessionid=x',
    preferHeadless: true,
    headlessCheckinImpl: async () => ({ ok: false, state: 'no_browser' }),
    performCheckinImpl: async () => {
      httpCalls++
      return { ok: true, state: 'signed', message: 'http fallback' }
    },
  })
  assert.equal(fbRes.ok, true)
  assert.equal(httpCalls, 1)
})

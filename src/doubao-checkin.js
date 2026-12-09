/**
 * 豆包每日签到 —— 逆向实证 + 社区最佳实践整合实现（CreditDaddy + tututashu）。
 *
 * ## 协议与行为实证
 *
 * 1. 官方活动页前端（`agent-explore_page.*.js`）判定逻辑：
 *    `daily_signin` 为 `reward_mode: 2`（DirectClaim），每日未签时服务端返回
 *    `task_status: 1` 且 `daily_checkin.checked_in_today: false`；前端仅凭
 *    `!checked_in_today` 即显示「立即签到」并调用 `POST /alice/ug/campaign/landing/checkin`，
 *    请求体 `{ scene: "pc_incentive_task_mvp_v3" }`。
 * 2. 请求头与指纹（对齐 CreditDaddy）：
 *    - UA 携带 `SamanthaDoubao/<ver>`（活动页 `/SamanthaDoubao/` 正则门禁）；
 *    - 自动透传 `x-tt-passport-csrf-token`；
 *    - 无桌面 `device_id` 时按 `uid_tt` 派生稳定 18 位 `web_id` 与 16 位 `tea_uuid`；
 *    - 持有真实桌面端注册的 `device_id` 时优先使用桌面参数（`aid=582478`、`client_platform=pc_client`）。
 * 3. `710010702` 风控防猛点保护：
 *    - 同日（UTC+8）记录每个账号遇到 `710010702` 的次数，达到上限后自动熔断提示，
 *      避免反复重试加重豆包官方风控。
 * 4. 无头浏览器通道（对齐 tututashu/doubao-auto-checkin）：
 *    - 使用本机 Edge/Chrome `--headless=new` + `SamanthaDoubao` UA + 注入会话 Cookie，
 *      由官方页面 `bdms.js` 现场签名并执行真实 CDP 点击（日常无需启动豆包桌面软件）。
 *
 * @module src/doubao-checkin.js
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { DETAIL_PATH, CAMPAIGN_SCENE, SIGNIN_TASK, LOGIN_INVALID, COMMON_PARAMS } from './signin-status.js'
import { CdpClient, listTargets } from './checkin.js'
import { installSystemCaCertificates } from './direct.js'
import { browserProfileDir, findBrowser } from './login.js'
import { sanitizeUpstreamSnippet } from './hardening.js'

/** 签到接口。 */
export const CHECKIN_PATH = '/alice/ug/campaign/landing/checkin'

/** 豆包服务端风控/桌面环境拒绝码。 */
export const RISK_BLOCKED_CODE = 710010702

/** 豆包桌面端 App ID。 */
export const DESKTOP_AID = '582478'

/** 默认客户端 UA 版本号（对齐官方活动页 `/SamanthaDoubao/` 正则）。 */
export const DEFAULT_SAMANTHA_VERSION = '2.38.16'

/** 默认活动页 Referer。 */
export const CAMPAIGN_REFERER = 'https://www.doubao.com/pc/agent-explore?enter_method=fixed_entry'
export const REWARD_CLAIM_ENDPOINT = '/alice/ug/campaign/item/reward/claim/'
export const EVENT_REPORT_ENDPOINT = '/alice/ug/event/report'

/** 单账号每日触发 710010702 的最大尝试次数（超过后本地拦截，防止加重风控）。 */
export const MAX_RISK_ATTEMPTS_PER_DAY = 2

/** 构造豆包电脑版标识 UA。 */
export function samanthaUserAgent(version = DEFAULT_SAMANTHA_VERSION) {
  const ver = String(version || DEFAULT_SAMANTHA_VERSION).trim() || DEFAULT_SAMANTHA_VERSION
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.7727.149 Safari/537.36 SamanthaDoubao/${ver}`
}

/**
 * 从 Cookie 头中提取单个 Cookie 值。
 * @param {string} cookieHeader - Cookie 头字符串。
 * @param {string} name - Cookie 名称。
 * @returns {string} 提取到的值；不存在返回空串。
 */
export function extractCookieValue(cookieHeader, name) {
  if (!cookieHeader || !name) return ''
  for (const part of String(cookieHeader).split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return ''
}

/**
 * 按 uid 派生稳定数字型 web_id / tea_uuid（每号恒定，避免传空串）。
 * @param {string} [uid] - 账号标识（如 uid_tt）。
 * @returns {{webId: string, teaUuid: string}} 稳定 ID。
 */
export function deriveStableWebIds(uid = '') {
  const seed = crypto.createHash('sha256').update(`doubao-dev:${uid || 'anonymous'}`).digest()
  const webId = '76' + [...seed.subarray(0, 8)].map(b => b % 10).join('')
  const teaUuid = [...seed.subarray(8, 16)].map(b => b % 10).join('').padEnd(16, '7')
  return { webId, teaUuid }
}

/**
 * 北京时间日期键（UTC+8，豆包每日 0 点翻日）。
 * @param {Date} [now] - 当前时间。
 * @returns {string} `YYYY-MM-DD`。
 */
export function beijingDateKey(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10)
}

/** 签到风控计数落盘路径。 */
export function checkinRiskStatePath() {
  return path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'doubao-signin', 'checkin-risk.json')
}

/** 读今日某账号的风控触发次数。 */
export function readCheckinRiskAttempts(accountKey = 'default', opts = {}) {
  if (process.env.NODE_TEST_CONTEXT && !opts.statePath) return 0
  const file = opts.statePath || checkinRiskStatePath()
  const today = beijingDateKey(opts.now)
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed?.day !== today || !parsed?.accounts || typeof parsed.accounts !== 'object') return 0
    return Number(parsed.accounts[String(accountKey || 'default')]) || 0
  } catch {
    return 0
  }
}

/** 递增今日某账号的 710010702 风控触发次数。 */
export function recordCheckinRiskAttempt(accountKey = 'default', opts = {}) {
  if (process.env.NODE_TEST_CONTEXT && !opts.statePath) return 1
  const file = opts.statePath || checkinRiskStatePath()
  const today = beijingDateKey(opts.now)
  const key = String(accountKey || 'default')
  let accounts = {}
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed?.day === today && parsed?.accounts && typeof parsed.accounts === 'object') {
      accounts = { ...parsed.accounts }
    }
  } catch { /* 新建文件 */ }
  const count = (Number(accounts[key]) || 0) + 1
  accounts[key] = count
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ day: today, accounts, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8')
  } catch { /* 写入失败不影响主流程 */ }
  return count
}

/** 读今日所有账号的风控拦截摘要（供设置面板与独立看板展示）。 */
export function readCheckinRiskSummary(opts = {}) {
  const file = opts.statePath || checkinRiskStatePath()
  const today = beijingDateKey(opts.now)
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed?.day !== today || !parsed?.accounts || typeof parsed.accounts !== 'object') {
      return { day: today, totalHits: 0, accounts: {}, updatedAt: null }
    }
    const totalHits = Object.values(parsed.accounts).reduce((s, v) => s + (Number(v) || 0), 0)
    return {
      day: today,
      totalHits,
      accounts: { ...parsed.accounts },
      updatedAt: parsed.updatedAt ?? null,
    }
  } catch {
    return { day: today, totalHits: 0, accounts: {}, updatedAt: null }
  }
}

/** 清空今日全部账号的 710010702 风控本地计数（冷却后手动重试前调用）。 */
export function clearAllCheckinRiskAttempts(opts = {}) {
  if (process.env.NODE_TEST_CONTEXT && !opts.statePath) return { ok: true, cleared: 0 }
  const file = opts.statePath || checkinRiskStatePath()
  const today = beijingDateKey(opts.now)
  const prev = readCheckinRiskSummary(opts)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ day: today, accounts: {}, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8')
    return { ok: true, cleared: prev.totalHits }
  } catch (err) {
    return { ok: false, cleared: 0, message: err?.message || '清理失败' }
  }
}

/** 规范化风控账号键（单账号默认模式统一归到 'default'，避免 uid_tt 与 'default' 拆成两份计数）。 */
export function normalizeRiskAccountKey(accountKey, uid = '') {
  const raw = String(accountKey || '').trim()
  if (raw) return raw
  return uid ? 'default' : 'default'
}

/** 清除今日某账号的风控计数（签到成功或已签时调用）。 */
export function clearCheckinRiskAttempt(accountKey = 'default', opts = {}) {
  if (process.env.NODE_TEST_CONTEXT && !opts.statePath) return
  const file = opts.statePath || checkinRiskStatePath()
  const key = String(accountKey || 'default')
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!parsed?.accounts || !(key in parsed.accounts)) return
    delete parsed.accounts[key]
    fs.writeFileSync(file, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
  } catch { /* 忽略 */ }
}

/**
 * 构造带设备指纹的活动类接口 query 参数。
 * @param {object} [ids] - `{ deviceId, webId, teaUuid, fp, clientVersion, desktopRegistered }`。
 * @param {object} [opts] - `{ uid, useDesktopParams }`。
 * @returns {URLSearchParams} query 对象。
 */
export function buildCampaignQuery(ids = {}, opts = {}) {
  const pcVersion = ids?.clientVersion || COMMON_PARAMS.pc_version
  const derived = opts?.uid ? deriveStableWebIds(opts.uid) : null
  const webId = ids?.webId || derived?.webId || ''
  const teaUuid = ids?.teaUuid || ids?.deviceId || derived?.teaUuid || ''
  const deviceId = ids?.deviceId || ''
  const useDesktop = Boolean(opts?.useDesktopParams && ids?.desktopRegistered && deviceId)

  if (useDesktop) {
    return new URLSearchParams({
      version_code: '20800',
      language: 'zh',
      device_platform: 'web',
      doubao_device_platform: 'desktop',
      aid: DESKTOP_AID,
      os: 'windows',
      real_aid: DESKTOP_AID,
      pkg_type: 'release_version',
      device_id: deviceId,
      pc_version: pcVersion,
      doubao_pc_version: pcVersion,
      web_id: webId || deviceId,
      tea_uuid: deviceId,
      region: 'CN',
      sys_region: 'CN',
      samantha_web: '1',
      web_platform: 'desktop',
      'use-olympus-account': '1',
      runtime: 'web',
      runtime_version: '3.47.0',
      client_platform: 'pc_client',
      channel: 'win',
      fp: ids?.fp || `verify_${deviceId}`,
      _t: String(Date.now()),
    })
  }

  return new URLSearchParams({
    ...COMMON_PARAMS,
    pc_version: pcVersion,
    doubao_pc_version: pcVersion,
    web_id: webId,
    tea_uuid: teaUuid,
    device_id: deviceId,
    ...(ids?.fp ? { fp: ids.fp } : {}),
    _t: String(Date.now()),
  })
}

/**
 * 拼活动接口完整 URL。
 * @param {string} routePath - 接口路径（以 `/` 开头）。
 * @param {object} [ids] - 设备身份。
 * @param {object} [opts] - 额外选项。
 * @returns {string} 完整 URL。
 */
export function campaignUrl(routePath, ids = {}, opts = {}) {
  return `https://www.doubao.com${routePath}?${buildCampaignQuery(ids, opts).toString()}`
}

/**
 * 拼任务面板 detail URL。
 * @param {object} [ids] - 设备身份。
 * @param {object} [opts] - 额外选项。
 * @returns {string} 完整 URL。
 */
export function detailCampaignUrl(ids = {}, opts = {}) {
  return campaignUrl(DETAIL_PATH, ids, opts)
}

/**
 * 拼签到 URL。
 * @param {object} [ids] - 设备身份。
 * @param {object} [opts] - 额外选项。
 * @returns {string} 完整 URL。
 */
export function checkinUrl(ids = {}, opts = {}) {
  return campaignUrl(CHECKIN_PATH, ids, opts)
}

/**
 * 构造活动/签到接口公共请求头（带 SamanthaDoubao UA 与 CSRF 令牌）。
 * @param {string} cookieHeader - Cookie 字符串。
 * @param {object} [ids] - 设备身份。
 * @returns {Record<string, string>} 请求头。
 */
export function campaignHeaders(cookieHeader, ids = {}) {
  const csrf = extractCookieValue(cookieHeader, 'passport_csrf_token')
    || extractCookieValue(cookieHeader, 'passport_csrf_token_default')
  return {
    'content-type': 'application/json',
    accept: 'application/json, text/plain, */*',
    origin: 'https://www.doubao.com',
    referer: CAMPAIGN_REFERER,
    'user-agent': ids?.userAgent || samanthaUserAgent(ids?.clientVersion),
    'Agw-Js-Conv': 'str',
    ...(csrf ? { 'x-tt-passport-csrf-token': csrf } : {}),
    cookie: cookieHeader,
  }
}

/** 签到 body（只有 scene）。 */
export function checkinBody() {
  return { scene: CAMPAIGN_SCENE }
}

/**
 * 从 detail 读签到状态。
 * @param {object} detail - detail JSON。
 */
export function readSigninState(detail) {
  const data = detail?.data ?? detail
  const tasks = Array.isArray(data?.tasks)
    ? data.tasks
    : (Array.isArray(data?.campaign_group?.tasks) ? data.campaign_group.tasks : [])
  const withDaily = tasks.filter(t => t?.daily_checkin && typeof t.daily_checkin === 'object' && !Array.isArray(t.daily_checkin))
  const task = tasks.find(t => t?.task_kind === SIGNIN_TASK || t?.campaign_code === SIGNIN_TASK)
    ?? (withDaily.length === 1 ? withDaily[0] : undefined)
  const dc = task?.daily_checkin ?? {}
  return {
    found: Boolean(task),
    checked: dc.checked_in_today === true,
    status: Number(task?.task_status ?? 0),
    rewardMode: Number(task?.reward_mode ?? 0),
    days: Number(dc.continuous_days ?? 0),
    reward: Number(dc.reward?.reward_amount ?? task?.reward_summaries?.[0]?.reward_amount ?? 0),
    lastDate: dc.last_checkin_date ?? '',
    taskId: task?.task_id ? String(task.task_id) : '',
  }
}

/**
 * 判断签到任务当前是否可提交签到（对齐官方前端 `daily && !completedToday`）。
 * 实测：豆包 `daily_signin` 未签时 `task_status` 为 `1`（`reward_mode: 2`），
 * 部分场景也为 `2`；`3` 为已领取，`0` 为未开放/未开始。
 * @param {ReturnType<typeof readSigninState>} state
 * @returns {boolean}
 */
export function isSigninClaimable(state) {
  if (!state?.found || state.checked || state.status === 3) return false
  return state.status === 2 || state.status === 1
}

/**
 * 安全解析 HTTP 响应体（兼容真实 Fetch Response 与单/双函数 Mock）。
 * @param {Response|object} res - 响应对象。
 * @returns {Promise<{json: object|null, text: string}>} 解析结果。
 */
export async function readJsonPayload(res) {
  if (typeof res?.clone === 'function' && typeof res?.text === 'function') {
    const text = await res.text().catch(() => '')
    if (!text) return { json: null, text: '' }
    try { return { json: JSON.parse(text), text } } catch { return { json: null, text } }
  }
  if (typeof res?.json === 'function') {
    try {
      const json = await res.json()
      if (json && typeof json === 'object') return { json, text: JSON.stringify(json) }
    } catch { /* fall back to text */ }
  }
  const text = typeof res?.text === 'function' ? await res.text().catch(() => '') : ''
  if (!text) return { json: null, text: '' }
  try { return { json: JSON.parse(text), text } } catch { return { json: null, text } }
}

/**
 * 请求 campaign/v3/detail 并严格校验 HTTP 状态和业务 code。
 * @param {object} opts - `{ cookieHeader, ids, fetchImpl }`。
 * @returns {Promise<{ok: boolean, state?: string, json?: object, signin?: object, message?: string}>} detail 结果。
 */
export async function fetchCampaignDetail({ cookieHeader, ids = {}, fetchImpl = fetch } = {}) {
  if (fetchImpl === fetch) installSystemCaCertificates()
  const uid = extractCookieValue(cookieHeader, 'uid_tt') || extractCookieValue(cookieHeader, 'uid_tt_ss')
  const res = await fetchImpl(detailCampaignUrl(ids, { uid }), {
    method: 'POST',
    headers: campaignHeaders(cookieHeader, ids),
    body: JSON.stringify({ campaign_group_code: CAMPAIGN_SCENE }),
    signal: AbortSignal.timeout(15_000),
  })
  const { json, text } = await readJsonPayload(res)
  const hasCode = json?.code !== undefined && json?.code !== null
  const code = hasCode ? Number(json.code) : NaN
  if (code === LOGIN_INVALID || res?.status === 401) {
    return { ok: false, state: 'unlogged', message: '豆包登录已过期（Cookie 失效），请重新扫码登录。' }
  }
  if (res?.ok === false || (res?.status ?? 200) >= 400) {
    return { ok: false, state: 'error', message: `查询签到/任务状态异常（HTTP ${res?.status ?? '?'})` }
  }
  const hasTaskArray = Array.isArray(json?.data?.tasks)
    || Array.isArray(json?.data?.campaign_group?.tasks)
    || Array.isArray(json?.tasks)
  if (!json || (hasCode ? code !== 0 : !hasTaskArray)) {
    const extra = json?.msg ? ` ${sanitizeUpstreamSnippet(json.msg, 100)}` : (text ? ` ${sanitizeUpstreamSnippet(text, 100)}` : '')
    return { ok: false, state: 'error', message: `查询签到状态失败（code=${json?.code ?? '?'}）${extra}` }
  }
  return { ok: true, json, signin: readSigninState(json) }
}

/** 只读查状态。 */
export async function querySigninState({ cookieHeader, ids = {}, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有登录凭据，先扫码登录。' }
  let detailRes
  try {
    detailRes = await fetchCampaignDetail({ cookieHeader, ids, fetchImpl })
  } catch (error) {
    return { ok: false, state: 'error', message: `查询签到状态失败: ${error.message}` }
  }
  if (!detailRes.ok) return detailRes
  const state = detailRes.signin
  if (!state.found) {
    return {
      ok: false,
      state: 'no_task',
      ...state,
      message: '当前账号没有每日签到任务（可能是工作版/企业账号或活动未投放）。',
    }
  }
  if (state.checked || state.status === 3) {
    return {
      ok: true,
      state: 'already',
      ...state,
      message: `今天已签到（连续 ${state.days} 天，+${state.reward} 额度）`,
    }
  }
  if (isSigninClaimable(state)) {
    return {
      ok: true,
      state: 'claimable',
      ...state,
      message: `今日可签到（+${state.reward || 200} 额度），点击执行签到即可领取`,
    }
  }
  return {
    ok: false,
    state: 'not_ready',
    ...state,
    message: `今日暂不可领（状态 ${state.status}）`,
  }
}

/** 构造 710010702 风控提示文案。 */
export function buildRiskBlockedMessage(attempts, hasDesktopId = false, extraHint = '') {
  const parts = [
    `豆包服务端拦截了本次签到（code ${RISK_BLOCKED_CODE}，今日已触发 ${attempts} 次）`,
    hasDesktopId
      ? '该账号当前处于豆包官方临时风控期，请过几小时或明天再试，切勿反复点击以免加重风控'
      : '当前缺少豆包桌面端注册设备会话（卸载桌面版后纯网页 Cookie 容易触发 710010702）',
  ]
  if (extraHint) parts.push(extraHint)
  return parts.join('；') + '。'
}

/**
 * 执行签到（先严格查状态、支持 status=1/2、710010702 每日防猛点节流、签到后复核）。
 * @param {object} opts - `{ cookieHeader, ids, fetchImpl, accountKey, riskStatePath, maxRiskAttempts, force }`。
 * @returns {Promise<object>} 结果。
 */
export async function performCheckin({
  cookieHeader,
  ids = {},
  fetchImpl = fetch,
  accountKey,
  riskStatePath,
  maxRiskAttempts = MAX_RISK_ATTEMPTS_PER_DAY,
  force = false,
} = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有豆包登录凭据，先扫码登录。' }

  const uid = extractCookieValue(cookieHeader, 'uid_tt') || extractCookieValue(cookieHeader, 'uid_tt_ss')
  const acctKey = normalizeRiskAccountKey(accountKey, uid)

  // 1. 先查状态并严格判错：失效、无活动或未开放时不碰 checkin
  let detailRes
  try {
    detailRes = await fetchCampaignDetail({ cookieHeader, ids, fetchImpl })
  } catch (error) {
    return { ok: false, state: 'error', message: `查询签到状态失败: ${error.message}` }
  }
  if (!detailRes.ok) return detailRes

  const before = detailRes.signin
  if (before.checked || before.status === 3) {
    clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
    return { ok: true, state: 'already', before, message: `今天已签到（连续 ${before.days} 天，+${before.reward} 额度），跳过。` }
  }
  if (!before.found) {
    return { ok: false, state: 'no_task', before, message: '当前账号没有每日签到任务（可能是工作版/企业账号），已跳过。' }
  }
  if (!isSigninClaimable(before)) {
    return {
      ok: false,
      state: 'not_ready',
      before,
      message: `今日暂不可签到（状态=${before.status}），已跳过以免误触限流。`,
    }
  }

  // 2. 710010702 每日防猛点保护：同一天连续触发多次后停止继续打接口
  const priorHits = readCheckinRiskAttempts(acctKey, { statePath: riskStatePath })
  if (!force && maxRiskAttempts > 0 && priorHits >= maxRiskAttempts) {
    return {
      ok: false,
      state: 'risk_blocked',
      riskBlocked: true,
      riskThrottled: true,
      riskAttemptsToday: priorHits,
      code: RISK_BLOCKED_CODE,
      before,
      message: buildRiskBlockedMessage(
        priorHits,
        Boolean(ids?.desktopRegistered && ids?.deviceId),
        '已触发今日保护上限并自动跳过，避免反复重试加重风控',
      ),
    }
  }

  // 3. 签到：只传 scene，携带设备参数、SamanthaDoubao UA 与 CSRF 头
  if (fetchImpl === fetch) installSystemCaCertificates()
  let claim
  try {
    const r = await fetchImpl(checkinUrl(ids, { uid, useDesktopParams: Boolean(ids?.desktopRegistered && ids?.deviceId) }), {
      method: 'POST',
      headers: campaignHeaders(cookieHeader, ids),
      body: JSON.stringify(checkinBody()),
      signal: AbortSignal.timeout(20_000),
    })
    const { json, text } = await readJsonPayload(r)
    const code = Number(json?.code)
    const bizError = json?.data?.biz_error
    if (code === LOGIN_INVALID || r?.status === 401) {
      return { ok: false, state: 'unlogged', before, message: '豆包登录已过期（Cookie 失效），请重新扫码登录。' }
    }
    if (code === RISK_BLOCKED_CODE) {
      const attempts = recordCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
      return {
        ok: false,
        state: 'risk_blocked',
        riskBlocked: true,
        riskAttemptsToday: attempts,
        code: RISK_BLOCKED_CODE,
        before,
        message: buildRiskBlockedMessage(attempts, Boolean(ids?.desktopRegistered && ids?.deviceId)),
      }
    }
    if (r?.ok === false || (r?.status ?? 200) >= 400 || !json || code !== 0 || bizError) {
      if (bizError && String(bizError.code) === '4') {
        clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
        return { ok: true, state: 'already', before, message: '今天已签到（服务端已发放）。' }
      }
      const detail = bizError
        ? `业务错误 ${bizError.code ?? '?'}: ${sanitizeUpstreamSnippet(bizError.message ?? '', 160)}`
        : `HTTP ${r?.status ?? '?'} code=${json?.code ?? '?'}: ${sanitizeUpstreamSnippet(json?.msg ?? text, 160)}`
      return { ok: false, state: 'failed', before, message: `签到失败（${detail}）` }
    }
    claim = json?.data ?? {}
  } catch (error) {
    return { ok: false, state: 'error', before, message: `签到请求失败: ${error.message}` }
  }

  // 4. 复核
  let after
  try {
    const afterRes = await fetchCampaignDetail({ cookieHeader, ids, fetchImpl })
    if (afterRes.ok) after = afterRes.signin
  } catch { /* 复核失败时按响应字段兜底 */ }

  const amount = Number(after?.reward || claim.reward_amount || before.reward || 0)
  if (after?.checked) {
    clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
    return {
      ok: true,
      state: 'signed',
      before,
      after,
      message: `签到成功${amount ? ` +${amount} 额度` : ''}，连续 ${after.days} 天。`,
    }
  }
  if (claim.checked_in === true) {
    clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
    return {
      ok: true,
      state: 'claimed',
      before,
      after,
      message: `签到成功${amount ? ` +${amount} 额度` : ''}（服务端已确认）。`,
    }
  }
  if (claim.idempotent === true) {
    return {
      ok: false,
      state: 'not_verified',
      before,
      after,
      message: '签到接口返回幂等但复核未见今日已签，请刷新任务面板或检查风控状态。',
    }
  }
  return {
    ok: true,
    state: 'claimed',
    before,
    after,
    message: `签到已受理${amount ? ` +${amount} 额度` : ''}，请刷新查看最新状态。`,
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 构造无头隐身浏览器启动参数（消除 bdms.js `webdriver` 标记，不写死失配 UA）。
 * @param {object} opts - `{ port, profileDir, headless }`。
 * @returns {string[]} Chromium 启动参数数组。
 */
export function buildStealthBrowserArgs({ port = 9348, profileDir, headless = true } = {}) {
  return [
    ...(headless ? ['--headless=new'] : ['--window-position=-2400,-2400']),
    '--disable-blink-features=AutomationControlled',
    '--no-proxy-server',
    `--remote-debugging-port=${port}`,
    ...(profileDir ? [`--user-data-dir=${profileDir}`] : []),
    '--window-size=1280,900',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    'about:blank',
  ]
}

/**
 * 按当前浏览器真实 Chromium 版本构造与 Client Hints 100% 对齐的 SamanthaDoubao UA 覆盖参数，
 * 避免 bdms.js `t.consistent`（bit 10）因 UA 与 userAgentData 版本不一致而标红。
 * @param {string} rawBrowserUa - `Browser.getVersion().userAgent`。
 * @param {string} [clientVersion] - SamanthaDoubao 客户端版本号。
 * @returns {object} `Emulation.setUserAgentOverride` 参数对象。
 */
export function buildMatchedSamanthaOverride(rawBrowserUa = '', clientVersion = DEFAULT_SAMANTHA_VERSION) {
  const m = String(rawBrowserUa || '').match(/(?:Headless)?Chrome\/([\d.]+)/)
  const fullChromeVer = m ? m[1] : '131.0.0.0'
  const majorVer = fullChromeVer.split('.')[0] || '131'
  const ver = String(clientVersion || DEFAULT_SAMANTHA_VERSION).trim() || DEFAULT_SAMANTHA_VERSION
  return {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${fullChromeVer} Safari/537.36 SamanthaDoubao/${ver}`,
    acceptLanguage: 'zh-CN,zh;q=0.9',
    platform: 'Win32',
    userAgentMetadata: {
      brands: [
        { brand: 'Not(A:Brand', version: '99' },
        { brand: 'Chromium', version: majorVer },
        { brand: 'Google Chrome', version: majorVer },
      ],
      fullVersionList: [
        { brand: 'Not(A:Brand', version: '99.0.0.0' },
        { brand: 'Chromium', version: fullChromeVer },
        { brand: 'Google Chrome', version: fullChromeVer },
      ],
      fullVersion: fullChromeVer,
      platform: 'Windows',
      platformVersion: '15.0.0',
      architecture: 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
    },
  }
}

/**
 * 返回签到专用的持久化浏览器 profile 路径（替代每次新建临时空目录，避免 bdms `incognito` 标红）。
 * @param {string} [accountKey] - 账号标识。
 * @param {object} [opts] - `{ env, preferSharedDefault }`。
 * @returns {string} 持久化目录路径。
 */
export function resolveCheckinProfileDir(accountKey = 'default', opts = {}) {
  const env = opts.env ?? process.env
  const root = path.join(env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'doubao-signin')
  const key = String(accountKey || 'default').trim() || 'default'
  if (opts.preferSharedDefault !== false) {
    // 1. 多账号池：优先复用该账号独立的扫码登录 profile
    if (key !== 'default') {
      const safeAcct = key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64)
      const acctProfile = path.join(root, 'accounts', safeAcct, 'browser-profile')
      if (fs.existsSync(acctProfile)) return acctProfile
    }
    // 2. 单账号/默认扫码登录（即使 acctKey 传入 uid_tt 哈希）：务必优先复用已预热的 browser-profile
    const shared = path.join(root, 'browser-profile')
    if (fs.existsSync(shared)) return shared
  }
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || 'default'
  const dir = path.join(root, 'checkin-profiles', safe)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 生成平滑人类鼠标移动轨迹（供 bdms.js `moveList` / `ubcode` 采集真实交互信号）。
 * @param {number} fromX - 起点 X。
 * @param {number} fromY - 起点 Y。
 * @param {number} toX - 目标 X。
 * @param {number} toY - 目标 Y。
 * @param {number} [steps] - 步数。
 * @returns {Array<{x: number, y: number}>} 路径点数组。
 */
export function buildHumanMouseTrail(fromX, fromY, toX, toY, steps = 8) {
  const count = Math.max(2, Math.min(20, Number(steps) || 8))
  const points = []
  for (let i = 1; i <= count; i++) {
    const t = i / count
    const ease = 1 - Math.pow(1 - t, 2)
    const wave = i === count ? 0 : Math.sin(t * Math.PI) * 6
    points.push({
      x: Math.round((fromX + (toX - fromX) * ease + wave) * 10) / 10,
      y: Math.round((fromY + (toY - fromY) * ease - wave * 0.5) * 10) / 10,
    })
  }
  return points
}

async function tryAttachRunningRelayTab(relayPort = 9334) {
  try {
    const targets = await listTargets(relayPort)
    const anyPage = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
    if (!anyPage) return null
    const created = await fetch(`http://127.0.0.1:${relayPort}/json/new?about:blank`, {
      method: 'PUT',
      signal: AbortSignal.timeout(4_000),
    }).then(r => (r.ok ? r.json() : null)).catch(() => null)
    const tab = created?.webSocketDebuggerUrl
      ? created
      : await fetch(`http://127.0.0.1:${relayPort}/json/new?about:blank`, {
        signal: AbortSignal.timeout(4_000),
      }).then(r => (r.ok ? r.json() : null)).catch(() => null)
    if (!tab?.webSocketDebuggerUrl) return null
    return {
      child: null,
      target: tab,
      reusedRelayPort: relayPort,
      closeTab: async () => {
        if (tab.id) {
          await fetch(`http://127.0.0.1:${relayPort}/json/close/${encodeURIComponent(tab.id)}`, {
            signal: AbortSignal.timeout(3_000),
          }).catch(() => {})
        }
      },
    }
  } catch {
    return null
  }
}

async function launchStealthCdp(exe, port, profileDir, timeoutMs) {
  const child = spawn(exe, buildStealthBrowserArgs({ port, profileDir, headless: true }), { stdio: 'ignore' })
  const deadline = Date.now() + timeoutMs
  let target = null
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break
    try {
      const targets = await listTargets(port)
      target = targets.find(t => t.type === 'page')
      if (target?.webSocketDebuggerUrl) break
    } catch { /* 启动中 */ }
    await sleep(250)
  }
  if (!target?.webSocketDebuggerUrl) {
    try { child.kill() } catch {}
    return null
  }
  return { child, target }
}

/**
 * 无头 Edge/Chrome 隐身浏览器通道签到（零豆包客户端实证打穿方案）。
 *
 * 关键反风控对齐（基于豆包 `bdms.js` + `agent-explore` 生产包逆向实证）：
 * 1. 先只读查 `campaign/v3/detail`，已签/失效/无任务时不启动浏览器；
 * 2. 复用持久化浏览器 profile（若默认目录被占用则自动切账号独立持久目录），避免 `t.incognito`；
 * 3. `--disable-blink-features=AutomationControlled` 消除 `t.webdriver`；
 * 4. 禁止调用 `Runtime.enable` 避免 CDP 控制台序列化探针触发 `t.debugger`；
 * 5. 零页面 JS 注入、零 XHR Monkey-Patch（避免 `t.hook`），改用纯 CDP `Network.getResponseBody` 抓响应；
 * 6. 读取真实 Chromium 版本并用 `Emulation.setUserAgentOverride` 对齐 UA 与 `userAgentMetadata`（消除 `t.consistent`）；
 * 7. 使用平滑人类鼠标轨迹移动后再点击，填满 `bdms` `moveList`/`ubcode` 行为特征。
 *
 * @param {object} opts - `{ cookieHeader, ids, browserPath, port, timeoutMs, accountKey, riskStatePath, maxRiskAttempts, force, fetchImpl, profileDir, skipPrecheck }`。
 * @returns {Promise<object>} 签到结果。
 */
/** 仅同步登录鉴权类 Cookie，避免拿旧快照覆盖 browser-profile 里活体的 msToken / ttwid / s_v_web_id。 */
const AUTH_SYNC_COOKIE_ALLOW = new Set([
  'sessionid',
  'sessionid_ss',
  'sid_tt',
  'sid_guard',
  'uid_tt',
  'uid_tt_ss',
  'odin_tt',
  'passport_csrf_token',
  'passport_csrf_token_default',
  'passport_auth_status',
  'passport_auth_status_ss',
  'store-region',
  'store-region-src',
  'sid_ucp_v1',
  'ssid_ucp_v1',
])

/**
 * 筛选需要同步到持久化浏览器 profile 的鉴权 Cookie（跳过易失反爬 Cookie）。
 * @param {string} cookieHeader - 完整 Cookie 头。
 * @returns {Array<{name: string, value: string}>} 需同步的键值对。
 */
export function filterAuthCookiesForProfile(cookieHeader = '') {
  const out = []
  for (const pair of String(cookieHeader || '').split(';').map(s => s.trim()).filter(Boolean)) {
    const eq = pair.indexOf('=')
    if (eq <= 0) continue
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim()
    if (!name || !value) continue
    if (AUTH_SYNC_COOKIE_ALLOW.has(name)) out.push({ name, value })
  }
  return out
}

export async function browserCheckinViaHeadless({
  cookieHeader,
  ids = {},
  browserPath,
  port = 9348,
  timeoutMs = 35_000,
  accountKey,
  riskStatePath,
  maxRiskAttempts = MAX_RISK_ATTEMPTS_PER_DAY,
  force = false,
  fetchImpl = fetch,
  profileDir,
  // 默认不在浏览器启动前发无签名 Node fetch 预检，避免 Node TLS 指纹在点击前 1 秒提前暴露自动化特征；
  // 浏览器页面自身已通过官方 bdms.js 签名加载 detail 并判断「已签到/可签到」。
  skipPrecheck = true,
} = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有豆包登录凭据，先扫码登录。' }
  const exe = browserPath || findBrowser()
  if (!exe) return { ok: false, state: 'no_browser', message: '本机未找到 Chrome 或 Edge，无法启动无头浏览器签到。' }

  const uid = extractCookieValue(cookieHeader, 'uid_tt') || extractCookieValue(cookieHeader, 'uid_tt_ss')
  const acctKey = normalizeRiskAccountKey(accountKey, uid)

  // 1. 先只读查一次状态，已签/未登录/无任务时不浪费启动浏览器
  let before
  if (!skipPrecheck) {
    try {
      const detailRes = await fetchCampaignDetail({ cookieHeader, ids, fetchImpl })
      if (!detailRes.ok) return detailRes
      before = detailRes.signin
      if (before.checked || before.status === 3) {
        clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
        return { ok: true, state: 'already', before, via: 'headless_browser', message: `今天已签到（连续 ${before.days} 天，+${before.reward} 额度），跳过。` }
      }
      if (!before.found) {
        return { ok: false, state: 'no_task', before, via: 'headless_browser', message: '当前账号没有每日签到任务（可能是工作版/企业账号），已跳过。' }
      }
      if (!isSigninClaimable(before)) {
        return { ok: false, state: 'not_ready', before, via: 'headless_browser', message: `今日暂不可签到（状态=${before.status}），已跳过以免误触限流。` }
      }
    } catch {
      // 只读探针网络抖动时仍可继续让浏览器通道实测
    }
  }

  // 2. 710010702 每日防猛点节流
  const priorHits = readCheckinRiskAttempts(acctKey, { statePath: riskStatePath })
  if (!force && maxRiskAttempts > 0 && priorHits >= maxRiskAttempts) {
    return {
      ok: false,
      state: 'risk_blocked',
      riskBlocked: true,
      riskThrottled: true,
      riskAttemptsToday: priorHits,
      code: RISK_BLOCKED_CODE,
      before,
      via: 'headless_browser',
      message: buildRiskBlockedMessage(
        priorHits,
        Boolean(ids?.desktopRegistered && ids?.deviceId),
        '已触发今日保护上限并自动跳过，避免反复重试加重风控',
      ),
    }
  }

  // 3. 启动隐身无头浏览器（优先复用已预热的 browser-profile；若被独立中转浏览器占锁，优先复用中转进程开临时标签页，最后才退到专属持久化目录）
  const primaryProfile = profileDir || resolveCheckinProfileDir(acctKey, { preferSharedDefault: true })
  let launched = await launchStealthCdp(exe, port, primaryProfile, Math.min(timeoutMs, 10_000))
  if (!launched && !profileDir) {
    launched = await tryAttachRunningRelayTab(9334)
  }
  if (!launched && !profileDir) {
    const dedicated = resolveCheckinProfileDir(acctKey, { preferSharedDefault: false })
    if (dedicated !== primaryProfile) {
      launched = await launchStealthCdp(exe, port + 1, dedicated, Math.min(timeoutMs, 12_000))
    }
  }
  if (!launched) {
    return { ok: false, state: 'error', via: 'headless_browser', message: '无头浏览器启动超时，未能建立调试连接。' }
  }

  const { child, target, closeTab } = launched
  let cdp = null
  try {
    cdp = new CdpClient(target.webSocketDebuggerUrl)
    await cdp.connect()

    // 读取真实浏览器版本并对齐 UA + Client Hints（消除 bdms t.consistent）
    const ver = await cdp.call('Browser.getVersion').catch(() => ({}))
    const uaOverride = buildMatchedSamanthaOverride(ver?.userAgent, ids?.clientVersion)

    await cdp.call('Network.enable')
    await cdp.call('Page.enable')
    // 严禁调用 Runtime.enable（防 bdms t.debugger 控制台序列化检测）；Runtime.evaluate 无需它即可工作
    await cdp.call('Emulation.setUserAgentOverride', uaOverride)

    // 纯 CDP 协议层捕获 /alice/ug/campaign/landing/checkin 响应（零页面 JS 注入，避免 bdms t.hook）
    const pendingCheckinReqs = new Map()
    let checkinResp = null
    cdp.onEvent('Network.requestWillBeSent', params => {
      const url = String(params?.request?.url || '')
      if (url.includes(CHECKIN_PATH)) {
        pendingCheckinReqs.set(params.requestId, { url, status: 0 })
      }
    })
    cdp.onEvent('Network.responseReceived', params => {
      const rec = pendingCheckinReqs.get(params.requestId)
      if (rec) rec.status = Number(params?.response?.status || 0)
    })
    cdp.onEvent('Network.loadingFinished', async params => {
      const rec = pendingCheckinReqs.get(params.requestId)
      if (!rec) return
      try {
        const body = await cdp.call('Network.getResponseBody', { requestId: params.requestId }, 5_000)
        const text = body?.base64Encoded
          ? Buffer.from(body.body, 'base64').toString('utf8')
          : String(body?.body || '')
        checkinResp = { status: rec.status, text: text.slice(0, 2000) }
      } catch { /* 读取响应体失败时走后续 detail 复核 */ }
    })

    // 仅同步登录态 Cookie，保留 browser-profile 里由官方 SDK 维护的活体 msToken / ttwid / s_v_web_id
    const cookiesToSync = filterAuthCookiesForProfile(cookieHeader)
    for (const { name, value } of cookiesToSync) {
      await cdp.call('Network.setCookie', {
        name,
        value,
        domain: '.doubao.com',
        path: '/',
        secure: true,
      }).catch(() => {})
    }

    await cdp.call('Page.navigate', { url: CAMPAIGN_REFERER })
    const readyDeadline = Date.now() + Math.max(12_000, timeoutMs - 8_000)
    let cardState = null
    let moveStep = 0
    while (Date.now() < readyDeadline) {
      await sleep(700)
      moveStep++
      // 页面加载期间产生自然指针轨迹，预热 bdms moveList / ubcode
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 220 + (moveStep * 47) % 480,
        y: 170 + (moveStep * 31) % 300,
      }).catch(() => {})

      const evalRes = await cdp.call('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const text = (document.body?.innerText || '').trim();
          const card = document.querySelector('[data-reward-code="daily_signin"]');
          if (!card) {
            return JSON.stringify({
              ready: false,
              clientOnly: text.includes('仅支持在豆包电脑版参与'),
              regionBan: location.pathname.includes('region-ban'),
              loginWall: location.search.includes('loginSuccessBackUrl') || (Boolean(document.querySelector('[class*="login"], [class*="qrcode"]')) && text.length > 0),
            });
          }
          const btns = [...card.querySelectorAll('button, [role="button"]')];
          const signBtn = btns.find(b => /签到|领取/.test(b.innerText || '') && !b.disabled && b.getAttribute('aria-disabled') !== 'true');
          const rewarded = Boolean(card.querySelector('[class*="rewarded"]')) || (!signBtn && /每日签到/.test(card.innerText || ''));
          if (signBtn) {
            signBtn.scrollIntoView({ block: 'center', inline: 'center' });
            const r = signBtn.getBoundingClientRect();
            return JSON.stringify({ ready: true, canSign: true, rewarded: false, x: r.left + r.width / 2, y: r.top + r.height / 2, label: signBtn.innerText.trim() });
          }
          return JSON.stringify({ ready: true, canSign: false, rewarded });
        })()`,
      }).catch(() => null)
      const parsed = evalRes?.result?.value ? JSON.parse(evalRes.result.value) : null
      if (parsed?.ready) { cardState = parsed; break }
      if (parsed?.regionBan) {
        return { ok: false, state: 'error', via: 'headless_browser', message: '无头浏览器被豆包地区限制拦截（请关闭全局海外代理后重试）。' }
      }
      if (parsed?.clientOnly) {
        return { ok: false, state: 'client_only', via: 'headless_browser', message: '活动页提示仅支持在豆包电脑版参与。' }
      }
    }

    if (!cardState) {
      return { ok: false, state: 'error', via: 'headless_browser', message: '无头浏览器等待活动页签到卡片超时。' }
    }
    if (!cardState.canSign && cardState.rewarded) {
      clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
      return { ok: true, state: 'already', via: 'headless_browser', message: '今天已签到（无头浏览器页面已确认）。' }
    }
    if (!cardState.canSign) {
      return { ok: false, state: 'not_ready', via: 'headless_browser', message: '无头浏览器页面未出现可点击的签到按钮。' }
    }

    // 等待 bdms / webmssdk / UserLaunchCore 完全稳态后再平滑移动鼠标点击
    await sleep(600)
    await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 260, y: 195 }).catch(() => {})
    await sleep(300)
    const trail = buildHumanMouseTrail(260, 195, cardState.x, cardState.y, 8)
    for (const pt of trail) {
      await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y })
      await sleep(50)
    }
    await sleep(120)
    await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: cardState.x, y: cardState.y, button: 'left', clickCount: 1 })
    await sleep(75)
    await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cardState.x, y: cardState.y, button: 'left', clickCount: 1 })

    const settleDeadline = Date.now() + 9_000
    while (Date.now() < settleDeadline) {
      if (checkinResp) break
      await sleep(350)
    }

    if (checkinResp?.text) {
      let json = null
      try { json = JSON.parse(checkinResp.text) } catch {}
      const code = Number(json?.code)
      if (code === RISK_BLOCKED_CODE) {
        const attempts = recordCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
        return {
          ok: false,
          state: 'risk_blocked',
          riskBlocked: true,
          riskAttemptsToday: attempts,
          code: RISK_BLOCKED_CODE,
          via: 'headless_browser',
          message: buildRiskBlockedMessage(
            attempts,
            Boolean(ids?.desktopRegistered && ids?.deviceId),
            '无头隐身浏览器带真签名点击仍被豆包风控拦截',
          ),
        }
      }
      if (code === LOGIN_INVALID) {
        return { ok: false, state: 'unlogged', via: 'headless_browser', message: '豆包登录已过期（Cookie 失效），请重新扫码登录。' }
      }
      if (code === 0 && (json?.data?.checked_in === true || json?.data?.idempotent === true)) {
        clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
        const amt = Number(json?.data?.reward_amount || before?.reward || 200)
        const days = Number(json?.data?.continuous_days || 0)
        return {
          ok: true,
          state: json?.data?.idempotent ? 'already' : 'signed',
          via: 'headless_browser',
          before,
          after: { checked: true, reward: amt, days },
          message: json?.data?.idempotent
            ? '今天已签到（无头隐身浏览器已确认）。'
            : `签到成功 +${amt} 额度${days ? `，连续 ${days} 天` : ''}（免豆包桌面客户端完成）。`,
        }
      }
    }

    // 二次读 detail 复核
    const verify = await fetchCampaignDetail({ cookieHeader, ids, fetchImpl }).catch(() => null)
    if (verify?.ok && verify.signin?.checked) {
      clearCheckinRiskAttempt(acctKey, { statePath: riskStatePath })
      return {
        ok: true,
        state: 'signed',
        via: 'headless_browser',
        before,
        after: verify.signin,
        message: `签到成功 +${verify.signin.reward || 200} 额度，连续 ${verify.signin.days} 天（免豆包桌面客户端完成）。`,
      }
    }
    return { ok: false, state: 'failed', via: 'headless_browser', message: '无头浏览器已点击签到按钮，但未能确认签到成功。' }
  } catch (error) {
    return { ok: false, state: 'error', via: 'headless_browser', message: `无头浏览器签到失败: ${error.message}` }
  } finally {
    try { cdp?.close() } catch {}
    if (typeof closeTab === 'function') {
      try { await closeTab() } catch {}
    }
    try { child?.kill() } catch {}
  }
}

/**
 * 智能多通道签到调度器（免客户端优先）：
 * 1. 有可用 Chrome/Edge 且启用 `preferHeadless` 时，**优先**走隐身无头浏览器通道
 *    （由官方页面 `bdms.js` + `webmssdk` 现场生成真 `a_bogus` / `msToken`，避免无签名直连先触发 `710010702`）；
 * 2. 若本机无浏览器（如无 GUI 容器）或显式禁用无头通道，则回退纯 HTTP `performCheckin`。
 *
 * @param {object} opts - 传给 `browserCheckinViaHeadless` / `performCheckin` 的选项。
 * @returns {Promise<object>} 签到结果。
 */
export async function smartPerformCheckin(opts = {}) {
  const {
    preferHeadless = true,
    browserPath,
    headlessCheckinImpl = browserCheckinViaHeadless,
    performCheckinImpl = performCheckin,
  } = opts

  const canUseHeadless = preferHeadless !== false
    && (opts.headlessCheckinImpl || (!process.env.NODE_TEST_CONTEXT && Boolean(browserPath || findBrowser())))

  if (canUseHeadless) {
    const hRes = await headlessCheckinImpl(opts).catch(err => ({
      ok: false,
      state: 'error',
      via: 'headless_browser',
      message: err?.message || '无头浏览器通道异常',
    }))
    // 成功、已签、未登录、无任务、暂不可领、或已被风控拦截时直接返回，绝不再补打无签名 HTTP 请求加重风控
    if (hRes && (hRes.ok || ['already', 'unlogged', 'no_task', 'not_ready', 'risk_blocked'].includes(hRes.state))) {
      return hRes
    }
  }

  return performCheckinImpl(opts)
}

/**
 * 通过与隐身签到完全一致的无头 Edge/Chrome 官方 `bdms.js` 真签名通道，领取任务或里程碑奖励（支持单领或一次批量领完）。
 *
 * 实证说明：豆包 `/alice/ug/campaign/item/reward/claim/` 与签到接口同样受 `bdms.js` + `SamanthaDoubao` 签名约束；
 * 活动页上所有里程碑（`<button data-reward-code="points_milestone_*">`）与任务卡片（`<div data-reward-code="...">`）
 * 均可通过真实鼠标轨迹点击触发官方签名请求，零 XHR 劫持、零 `Runtime.enable`。
 *
 * @param {object} opts - `{ cookieHeader, ids, taskCodes, fields, fieldLabels, browserPath, port, timeoutMs, accountKey, profileDir }`。
 * @returns {Promise<object>} `{ ok, via, claimed, skipped, failed, totalReward, pendingMilestones, message }`。
 */
export async function browserClaimRewardsViaHeadless({
  cookieHeader,
  ids = {},
  taskCodes,
  fields = [],
  fieldLabels = [],
  browserPath,
  port = 9350,
  timeoutMs = 45_000,
  accountKey,
  profileDir,
} = {}) {
  if (!cookieHeader) {
    return { ok: false, state: 'no_cookie', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: '没有豆包登录凭据，先扫码登录。' }
  }
  const exe = browserPath || findBrowser()
  if (!exe) {
    return { ok: false, state: 'no_browser', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: '本机未找到 Chrome 或 Edge，无法启动无头浏览器领奖。' }
  }

  const uid = extractCookieValue(cookieHeader, 'uid_tt') || extractCookieValue(cookieHeader, 'uid_tt_ss')
  const acctKey = normalizeRiskAccountKey(accountKey, uid)
  const primaryProfile = profileDir || resolveCheckinProfileDir(acctKey, { preferSharedDefault: true })

  let launched = await launchStealthCdp(exe, port, primaryProfile, Math.min(timeoutMs, 10_000))
  if (!launched && !profileDir) {
    launched = await tryAttachRunningRelayTab(9334)
  }
  if (!launched && !profileDir) {
    const dedicated = resolveCheckinProfileDir(acctKey, { preferSharedDefault: false })
    if (dedicated !== primaryProfile) {
      launched = await launchStealthCdp(exe, port + 1, dedicated, Math.min(timeoutMs, 12_000))
    }
  }
  if (!launched) {
    return { ok: false, state: 'error', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: '无头浏览器启动超时，未能建立调试连接。' }
  }

  const { child, target, closeTab } = launched
  let cdp = null
  try {
    cdp = new CdpClient(target.webSocketDebuggerUrl)
    await cdp.connect()

    const ver = await cdp.call('Browser.getVersion').catch(() => ({}))
    const uaOverride = buildMatchedSamanthaOverride(ver?.userAgent, ids?.clientVersion)

    await cdp.call('Network.enable')
    await cdp.call('Page.enable')
    await cdp.call('Emulation.setUserAgentOverride', uaOverride)

    const pendingReqs = new Map()
    const capturedClaims = []
    const capturedReports = []
    cdp.onEvent('Network.requestWillBeSent', params => {
      const url = String(params?.request?.url || '')
      if (url.includes(REWARD_CLAIM_ENDPOINT)) {
        pendingReqs.set(params.requestId, { kind: 'claim', url, status: 0 })
      } else if (url.includes(EVENT_REPORT_ENDPOINT)) {
        pendingReqs.set(params.requestId, { kind: 'report', url, status: 0 })
      }
    })
    cdp.onEvent('Network.responseReceived', params => {
      const rec = pendingReqs.get(params.requestId)
      if (rec) rec.status = Number(params?.response?.status || 0)
    })
    cdp.onEvent('Network.loadingFinished', async params => {
      const rec = pendingReqs.get(params.requestId)
      if (!rec) return
      try {
        const body = await cdp.call('Network.getResponseBody', { requestId: params.requestId }, 5_000)
        const text = body?.base64Encoded
          ? Buffer.from(body.body, 'base64').toString('utf8')
          : String(body?.body || '')
        const entry = { status: rec.status, text: text.slice(0, 2500), at: Date.now() }
        if (rec.kind === 'claim') capturedClaims.push(entry)
        else capturedReports.push(entry)
      } catch { /* ignore */ }
    })

    for (const { name, value } of filterAuthCookiesForProfile(cookieHeader)) {
      await cdp.call('Network.setCookie', {
        name,
        value,
        domain: '.doubao.com',
        path: '/',
        secure: true,
      }).catch(() => {})
    }

    // 若存在已缓存/已探测到的豆包桌面端注册 deviceId，提前写入 localStorage 供官方 uniParamsManager 读取
    if (ids?.deviceId) {
      await cdp.call('Page.addScriptToEvaluateOnNewDocument', {
        source: `try { localStorage.setItem('client_device_info', JSON.stringify({ deviceId: ${JSON.stringify(String(ids.deviceId))}, ugUtmSource: '' })); } catch {}`,
      }).catch(() => {})
    }

    await cdp.call('Page.navigate', { url: CAMPAIGN_REFERER })
    const readyDeadline = Date.now() + Math.min(20_000, Math.max(12_000, timeoutMs - 10_000))
    let pageReady = false
    let moveStep = 0
    while (Date.now() < readyDeadline) {
      await sleep(650)
      moveStep++
      await cdp.call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 210 + (moveStep * 43) % 520,
        y: 165 + (moveStep * 29) % 320,
      }).catch(() => {})
      const res = await cdp.call('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const text = (document.body?.innerText || '').trim();
          const nodes = document.querySelectorAll('[data-reward-code]');
          if (nodes.length > 0) return JSON.stringify({ ready: true, count: nodes.length });
          return JSON.stringify({
            ready: false,
            regionBan: location.pathname.includes('region-ban'),
            clientOnly: text.includes('仅支持在豆包电脑版参与'),
          });
        })()`,
      }).catch(() => null)
      const parsed = res?.result?.value ? JSON.parse(res.result.value) : null
      if (parsed?.ready) { pageReady = true; break }
      if (parsed?.regionBan) {
        return { ok: false, state: 'error', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: '无头浏览器被豆包地区限制拦截（请关闭全局海外代理后重试）。' }
      }
      if (parsed?.clientOnly) {
        return { ok: false, state: 'client_only', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: '活动页提示仅支持在豆包电脑版参与。' }
      }
    }

    if (!pageReady) {
      return { ok: false, state: 'error', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: '无头浏览器等待任务活动页加载超时。' }
    }

    await sleep(650)

    const clickAt = async (fromX, fromY, toX, toY) => {
      const trail = buildHumanMouseTrail(fromX, fromY, toX, toY, 7)
      for (const pt of trail) {
        await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y })
        await sleep(45)
      }
      await sleep(100)
      await cdp.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: toX, y: toY, button: 'left', clickCount: 1 })
      await sleep(70)
      await cdp.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toX, y: toY, button: 'left', clickCount: 1 })
    }

    let targets = Array.isArray(taskCodes) && taskCodes.length
      ? taskCodes.map(c => String(c || '').trim()).filter(Boolean)
      : []

    if (!targets.length) {
      const scanRes = await cdp.call('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const out = [];
          for (const el of document.querySelectorAll('[data-reward-code]')) {
            const code = el.getAttribute('data-reward-code') || '';
            if (!code || code === 'daily_signin' || code === 'c2b_guide') continue;
            if (el.tagName === 'BUTTON') {
              const cls = String(el.className || '');
              const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
              if (!disabled && /available/i.test(cls)) out.push(code);
              continue;
            }
            const btn = [...el.querySelectorAll('button, [role="button"]')].find(b =>
              /领奖励|领取/.test(b.innerText || '') && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
            );
            if (btn) out.push(code);
          }
          return JSON.stringify(out);
        })()`,
      }).catch(() => null)
      targets = scanRes?.result?.value ? JSON.parse(scanRes.result.value) : []
    }

    if (!targets.length) {
      return {
        ok: true,
        state: 'nothing_to_claim',
        via: 'headless_browser',
        claimed: [],
        skipped: [],
        failed: [],
        totalReward: 0,
        pendingMilestones: false,
        message: '当前活动页没有待领取的任务或里程碑奖励。',
      }
    }

    const claimed = []
    const skipped = []
    const failed = []
    let totalReward = 0
    let cursorX = 260
    let cursorY = 195

    for (const code of targets) {
      if (code === 'c2b_guide') {
        skipped.push({ code, state: 'external_guide', message: '企业微信认证引导任务需在活动页手动完成' })
        continue
      }

      const inspectTarget = async () => {
        const res = await cdp.call('Runtime.evaluate', {
          returnByValue: true,
          expression: `((targetCode) => {
            const el = document.querySelector('[data-reward-code="' + targetCode.replace(/"/g, '') + '"]');
            if (!el) return JSON.stringify({ found: false });
            el.scrollIntoView({ block: 'center', inline: 'center' });
            if (el.tagName === 'BUTTON') {
              const cls = String(el.className || '');
              const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
              const r = el.getBoundingClientRect();
              return JSON.stringify({
                found: true,
                isMilestone: true,
                available: !disabled && /available/i.test(cls),
                claimed: /claimed|rewarded|done/i.test(cls),
                disabled,
                cls,
                x: r.left + r.width / 2,
                y: r.top + r.height / 2,
                label: (el.innerText || targetCode).trim(),
              });
            }
            const btns = [...el.querySelectorAll('button, [role="button"]')];
            const btn = btns.find(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true') || btns[0] || null;
            const rewarded = Boolean(el.querySelector('[class*="rewarded"], [class*="claimed"]')) || (!btn && /已领|已完成/.test(el.innerText || ''));
            if (!btn) {
              return JSON.stringify({ found: true, isMilestone: false, available: false, claimed: rewarded, label: '' });
            }
            btn.scrollIntoView({ block: 'center', inline: 'center' });
            const r = btn.getBoundingClientRect();
            const label = (btn.innerText || '').trim();
            return JSON.stringify({
              found: true,
              isMilestone: false,
              available: /领奖励|领取/.test(label) && !btn.disabled,
              needsAction: /去完成|去选择|选择/.test(label) && !btn.disabled,
              claimed: rewarded || /已领|已完成/.test(label),
              disabled: Boolean(btn.disabled || btn.getAttribute('aria-disabled') === 'true'),
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              label,
            });
          })(${JSON.stringify(code)})`,
        }).catch(() => null)
        return res?.result?.value ? JSON.parse(res.result.value) : { found: false }
      }

      let info = await inspectTarget()
      if (!info.found) {
        skipped.push({ code, state: 'not_found', message: `活动页未找到任务卡片 ${code}` })
        continue
      }
      if (info.claimed) {
        skipped.push({ code, state: 'already_claimed', message: `${code} 奖励已领取` })
        continue
      }

      if (code === 'select_work_fields' && info.needsAction && !info.available) {
        const prevRepLen = capturedReports.length
        await clickAt(cursorX, cursorY, info.x, info.y)
        cursorX = info.x
        cursorY = info.y
        await sleep(900)
        const wantedLabels = fieldLabels.length
          ? fieldLabels
          : (fields.length ? fields : ['办公', '研发运维'])
        await cdp.call('Runtime.evaluate', {
          returnByValue: true,
          expression: `((wanted) => {
            const modal = document.querySelector('[role="dialog"], [class*="modal" i], [class*="Modal"]');
            if (!modal) return JSON.stringify({ ok: false, reason: 'no-modal' });
            const opts = [...modal.querySelectorAll('button, [role="button"], [class*="item"], [class*="tag"], label, div')]
              .filter(el => {
                const t = (el.innerText || '').trim();
                return t && t.length <= 12 && el.children.length === 0;
              });
            let clicked = 0;
            for (const el of opts) {
              const t = (el.innerText || '').trim();
              if (wanted.some(w => t === w || t.includes(w))) {
                el.click();
                clicked++;
              }
            }
            if (clicked === 0 && opts[0]) { opts[0].click(); clicked = 1; }
            const confirmBtn = [...modal.querySelectorAll('button, [role="button"]')].find(b =>
              /确认|确定|提交|保存|完成/.test((b.innerText || '').trim()) && !b.disabled
            );
            if (confirmBtn) confirmBtn.click();
            return JSON.stringify({ ok: Boolean(confirmBtn), clicked });
          })(${JSON.stringify(wantedLabels)})`,
        }).catch(() => null)
        const repDeadline = Date.now() + 6_000
        while (Date.now() < repDeadline && capturedReports.length === prevRepLen) {
          await sleep(300)
        }
        await sleep(800)
        info = await inspectTarget()
      }

      if (!info.available) {
        skipped.push({ code, state: 'not_ready', message: `${code} 当前暂不可领取（${info.label || '未达条件'}）` })
        continue
      }

      const prevClaimLen = capturedClaims.length
      await clickAt(cursorX, cursorY, info.x, info.y)
      cursorX = info.x
      cursorY = info.y

      const claimDeadline = Date.now() + 7_500
      while (Date.now() < claimDeadline && capturedClaims.length === prevClaimLen) {
        await sleep(300)
      }

      const respEntry = capturedClaims.length > prevClaimLen ? capturedClaims[capturedClaims.length - 1] : null
      let json = null
      if (respEntry?.text) {
        try { json = JSON.parse(respEntry.text) } catch {}
      }
      const respCode = Number(json?.code)
      const bizError = json?.data?.biz_error

      if (respCode === RISK_BLOCKED_CODE) {
        failed.push({ code, state: 'risk_blocked', codeNum: RISK_BLOCKED_CODE, message: `${code} 触发风控拦截（710010702）` })
      } else if (respCode === LOGIN_INVALID) {
        failed.push({ code, state: 'unlogged', message: '豆包登录已过期（Cookie 失效）' })
        break
      } else if (json && respCode === 0 && !bizError) {
        const reward = Number(json?.data?.reward_amount ?? json?.data?.amount ?? 0)
        totalReward += reward
        claimed.push({ code, ok: true, reward, message: `已领取 ${code}${reward ? ` +${reward} 额度` : ''}` })
      } else if (bizError) {
        const isDesktopGated = Number(bizError.code) === 2 && !ids?.desktopRegistered
        const hint = isDesktopGated
          ? '（豆包后端对任务/里程碑领奖接口校验已注册桌面端 device_id，与免客户端每日签到不同；曾登录过豆包电脑版并缓存设备指纹后即可免客户端直领）'
          : ''
        failed.push({
          code,
          state: isDesktopGated ? 'desktop_device_required' : 'biz_error',
          bizErrorCode: bizError.code,
          message: `${code} 领奖被拒（${bizError.code ?? '?'}: ${bizError.message ?? ''}）${hint}`,
        })
      } else {
        await sleep(600)
        const afterInfo = await inspectTarget()
        if (afterInfo.claimed || !afterInfo.available) {
          claimed.push({ code, ok: true, reward: 0, message: `已领取 ${code}（页面已确认）` })
        } else {
          failed.push({ code, state: 'unconfirmed', message: `${code} 已点击但未收到领奖确认` })
        }
      }

      await sleep(850)
    }

    const pendingMilestones = failed.some(f => f.code.startsWith('points_milestone'))
      || skipped.some(s => s.code.startsWith('points_milestone') && s.state === 'not_ready')
    const ok = claimed.length > 0 || (failed.length === 0 && skipped.every(s => s.state === 'already_claimed'))
    const summaryParts = []
    if (claimed.length) summaryParts.push(`成功领取 ${claimed.length} 项${totalReward ? `（共 +${totalReward} 额度）` : ''}`)
    if (skipped.length) summaryParts.push(`跳过 ${skipped.length} 项`)
    if (failed.length) summaryParts.push(`失败 ${failed.length} 项（${failed.map(f => f.message).join('；')}）`)

    return {
      ok,
      state: claimed.length ? 'claimed' : (failed.length ? failed[0].state : (skipped[0]?.state || 'skipped')),
      via: 'headless_browser',
      claimed,
      skipped,
      failed,
      totalReward,
      pendingMilestones,
      message: summaryParts.join('，') || '未执行任何领奖操作。',
    }
  } catch (error) {
    return {
      ok: false,
      state: 'error',
      via: 'headless_browser',
      claimed: [],
      skipped: [],
      failed: [],
      totalReward: 0,
      message: `无头浏览器领奖失败: ${error.message}`,
    }
  } finally {
    try { cdp?.close() } catch {}
    if (typeof closeTab === 'function') {
      try { await closeTab() } catch {}
    }
    try { child?.kill() } catch {}
  }
}

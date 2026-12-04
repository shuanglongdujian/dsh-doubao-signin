/**
 * 豆包每日签到 —— 逆向实证的正确实现（2026-12-04）。
 *
 * ## 逆向结论
 *
 * 前端 JS（agent-explore_page.48da7054.js）真实调用：
 *   incentiveTaskUgCampaignApiService.DailyCheckIn({ scene: campaignGroupCode })
 *
 * 即 POST /alice/ug/campaign/landing/checkin，body 只有 { scene: "pc_incentive_task_mvp_v3" }。
 *
 * ## 为什么以前失败
 *
 * 传 campaign_id / reward_code 等错误参数 → 710010702 并作废当天额度。
 * 正确的参数在已签状态下实测：code:0、idempotent:true、状态不变（不作废）。
 *
 * ## 安全设计
 *
 * 1. 调用前先查 detail：已签就不碰 checkin；
 * 2. 只传 scene 一个字段；
 * 3. 签到后复核状态。
 *
 * @module src/doubao-checkin.js
 */
import { DETAIL_PATH, CAMPAIGN_SCENE, SIGNIN_TASK, CLIENT_UA, COMMON_PARAMS } from './signin-status.js'

/** 签到接口。 */
export const CHECKIN_PATH = '/alice/ug/campaign/landing/checkin'

/** 拼签到 URL。 */
export function checkinUrl(ids = {}) {
  const q = new URLSearchParams({
    ...COMMON_PARAMS,
    web_id: ids.webId ?? '',
    tea_uuid: ids.teaUuid ?? '',
    device_id: ids.deviceId ?? '',
    _t: String(Date.now()),
  })
  return `https://www.doubao.com${CHECKIN_PATH}?${q.toString()}`
}

/** 签到 body（只有 scene）。 */
export function checkinBody() {
  return { scene: CAMPAIGN_SCENE }
}

/** 从 detail 读签到状态。 */
export function readSigninState(detail) {
  const tasks = detail?.data?.tasks ?? detail?.tasks ?? []
  const task = tasks.find(t => t?.task_kind === SIGNIN_TASK || t?.campaign_code === SIGNIN_TASK)
  const dc = task?.daily_checkin ?? {}
  return {
    checked: dc.checked_in_today === true,
    status: Number(task?.task_status ?? 0),
    days: Number(dc.continuous_days ?? 0),
    reward: Number(dc.reward?.reward_amount ?? 0),
    lastDate: dc.last_checkin_date ?? '',
  }
}

/** 只读查状态。 */
export async function querySigninState({ cookieHeader, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有登录凭据' }
  const headers = {
    'content-type': 'application/json', accept: 'application/json, text/plain, */*',
    origin: 'https://www.doubao.com',
    referer: 'https://www.doubao.com/pc/agent-explore?enter_method=fixed_entry',
    'user-agent': CLIENT_UA, 'Agw-Js-Conv': 'str', cookie: cookieHeader,
  }
  const url = `https://www.doubao.com${DETAIL_PATH}?${new URLSearchParams({ ...COMMON_PARAMS, _t: String(Date.now()) })}`
  const r = await fetchImpl(url, {
    method: 'POST', headers,
    body: JSON.stringify({ campaign_group_code: CAMPAIGN_SCENE }),
    signal: AbortSignal.timeout(15_000),
  })
  const state = readSigninState(await r.json().catch(() => null))
  return {
    ok: true, state: state.checked ? 'already' : (state.status === 2 ? 'claimable' : 'not_ready'),
    ...state,
    message: state.checked
      ? `今天已签到（连续 ${state.days} 天，+${state.reward} 额度）`
      : (state.status === 2 ? '今日可签到，调用签到领取' : `今日暂不可领（状态 ${state.status}）`),
  }
}

/**
 * 执行签到（先查状态、已签跳过、签到后复核）。
 * @param {object} opts - { cookieHeader, ids, fetchImpl }。
 * @returns {Promise<object>} 结果。
 */
export async function performCheckin({ cookieHeader, ids = {}, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有豆包登录凭据，先扫码登录。' }
  const headers = {
    'content-type': 'application/json', accept: 'application/json, text/plain, */*',
    origin: 'https://www.doubao.com',
    referer: 'https://www.doubao.com/pc/agent-explore?enter_method=fixed_entry',
    'user-agent': CLIENT_UA, 'Agw-Js-Conv': 'str', cookie: cookieHeader,
  }

  // 1. 先查状态：已签就不碰 checkin
  let before
  try {
    const detailUrl = `https://www.doubao.com${DETAIL_PATH}?${new URLSearchParams({ ...COMMON_PARAMS, _t: String(Date.now()) })}`
    const r = await fetchImpl(detailUrl, {
      method: 'POST', headers,
      body: JSON.stringify({ campaign_group_code: CAMPAIGN_SCENE }),
      signal: AbortSignal.timeout(15_000),
    })
    before = readSigninState(await r.json().catch(() => null))
  } catch (error) {
    return { ok: false, state: 'error', message: `查询签到状态失败: ${error.message}` }
  }
  if (before.checked) {
    return { ok: true, state: 'already', before, message: `今天已签到（连续 ${before.days} 天，+${before.reward} 额度），跳过。` }
  }

  // 2. 签到：只传 scene
  let claim
  try {
    const r = await fetchImpl(checkinUrl(ids), {
      method: 'POST', headers,
      body: JSON.stringify(checkinBody()),
      signal: AbortSignal.timeout(20_000),
    })
    const text = await r.text().catch(() => '')
    let json
    try { json = JSON.parse(text) } catch { json = null }
    if (!r.ok || Number(json?.code ?? -1) !== 0) {
      return {
        ok: false, state: 'failed', before,
        message: `签到失败 HTTP ${r.status} code=${json?.code ?? '?'}: ${String(json?.msg ?? text).slice(0, 160)}`,
      }
    }
    claim = json?.data ?? {}
  } catch (error) {
    return { ok: false, state: 'error', before, message: `签到请求失败: ${error.message}` }
  }

  // 3. 复核
  let after
  try {
    const detailUrl = `https://www.doubao.com${DETAIL_PATH}?${new URLSearchParams({ ...COMMON_PARAMS, _t: String(Date.now()) })}`
    const r = await fetchImpl(detailUrl, {
      method: 'POST', headers,
      body: JSON.stringify({ campaign_group_code: CAMPAIGN_SCENE }),
      signal: AbortSignal.timeout(15_000),
    })
    after = readSigninState(await r.json().catch(() => null))
  } catch { /* 复核失败不影响已受理结果 */ }

  return {
    ok: true,
    state: after?.checked ? 'signed' : 'claimed',
    before, after,
    message: after?.checked
      ? `签到成功 +${after.reward || claim.reward_amount || 200} 额度，连续 ${after.days} 天。`
      : `签到已受理（${claim.idempotent ? '幂等' : '新领取'} +${claim.reward_amount || 200} 额度）。`,
  }
}

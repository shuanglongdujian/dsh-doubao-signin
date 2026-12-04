/**
 * 豆包任务面板 —— 从 campaign/v3/detail 读出所有可做任务及状态。
 *
 * detail 接口返回的 tasks 包含：daily_signin(每日签到+200)、select_work_fields(选择工作领域+100)、
 * c2b_guide(拉团队试用)、pc_task_*(完成工作任务) 等。
 * 这里把它们规范化成卡片可显示的任务列表（只读，不领取）。
 *
 * @module src/doubao-tasks.js
 */
import { DETAIL_PATH, CAMPAIGN_SCENE, COMMON_PARAMS, CLIENT_UA } from './signin-status.js'

/**
 * 从 detail 响应提取任务列表。
 * @param {object} detail - detail JSON。
 * @returns {Array<object>} 规范化任务。
 */
export function readTasks(detail) {
  const tasks = detail?.data?.tasks ?? detail?.tasks ?? []
  const progress = detail?.data?.progress ?? {}
  return tasks.map(t => {
    const dc = t?.daily_checkin ?? {}
    return {
      code: t?.campaign_code ?? t?.task_kind ?? '',
      title: t?.title ?? '',
      subtitle: t?.subtitle ?? '',
      kind: t?.task_kind ?? '',
      status: Number(t?.task_status ?? 0),
      rewardMode: t?.reward_mode ?? 0,
      checked: dc.checked_in_today === true,
      days: Number(dc.continuous_days ?? 0),
      reward: Number(dc.reward?.reward_amount ?? 0),
      taskId: t?.task_id ?? '',
    }
  })
}

/**
 * 只读查询任务面板。
 * @param {object} opts - {cookieHeader, fetchImpl}。
 * @returns {Promise<object>} {ok, tasks, progress, message}。
 */
export async function queryTasks({ cookieHeader, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, tasks: [], message: '没有登录凭据' }
  const url = `https://www.doubao.com${DETAIL_PATH}?${new URLSearchParams({ ...COMMON_PARAMS, _t: String(Date.now()) })}`
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/plain, */*',
        origin: 'https://www.doubao.com',
        referer: 'https://www.doubao.com/pc/agent-explore?enter_method=fixed_entry',
        'user-agent': CLIENT_UA, 'Agw-Js-Conv': 'str', cookie: cookieHeader,
      },
      body: JSON.stringify({ campaign_group_code: CAMPAIGN_SCENE }),
      signal: AbortSignal.timeout(15_000),
    })
    const json = await res.json().catch(() => null)
    const tasks = readTasks(json)
    const progress = json?.data?.progress ?? {}
    return {
      ok: Number(json?.code ?? -1) === 0,
      tasks,
      progress,
      message: `共 ${tasks.length} 个任务`,
    }
  } catch (error) {
    return { ok: false, tasks: [], message: `查询任务失败: ${error.message}` }
  }
}

/** 状态文案（前端用）。 */
export function statusLabel(status, checked) {
  if (checked) return '已完成'
  if (status === 2) return '可领取'
  if (status === 3) return '已领取'
  if (status === 1) return '进行中'
  return '未开始'
}

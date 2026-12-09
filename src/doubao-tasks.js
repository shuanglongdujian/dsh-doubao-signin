/**
 * 豆包任务面板 —— 从 campaign/v3/detail 读出所有可做任务及状态。
 *
 * detail 接口返回的 tasks 包含：daily_signin(每日签到+200)、select_work_fields(选择工作领域+100)、
 * c2b_guide(拉团队试用)、pc_task_*(完成工作任务) 等。
 *
 * @module src/doubao-tasks.js
 */
import { fetchCampaignDetail } from './doubao-checkin.js'

/**
 * 从 detail 响应提取任务列表。
 * @param {object} detail - detail JSON。
 * @returns {Array<object>} 规范化任务。
 */
export function readTasks(detail) {
  const data = detail?.data ?? detail
  const tasks = Array.isArray(data?.tasks)
    ? data.tasks
    : (Array.isArray(data?.campaign_group?.tasks) ? data.campaign_group.tasks : [])
  return tasks.map(t => {
    const dc = t?.daily_checkin ?? {}
    const wf = t?.campaign_task_data?.work_field_selection ?? {}
    const code = t?.campaign_code ?? t?.task_kind ?? ''
    return {
      code,
      campaignGroupCode: t?.campaign_group_code ?? 'pc_incentive_task_mvp_v3',
      title: t?.title ?? '',
      subtitle: t?.subtitle ?? '',
      kind: t?.task_kind ?? '',
      status: Number(t?.task_status ?? 0),
      rewardMode: t?.reward_mode ?? 0,
      checked: dc.checked_in_today === true,
      days: Number(dc.continuous_days ?? 0),
      reward: Number(dc.reward?.reward_amount ?? t?.reward_summaries?.[0]?.reward_amount ?? 0),
      taskId: t?.task_id ? String(t.task_id) : '',
      options: wf.options ?? [],
      selectedIds: Array.isArray(wf.selected_ids) ? wf.selected_ids : [],
      externalOnly: code === 'c2b_guide',
    }
  })
}

/**
 * 从 detail 响应提取累计额度里程碑奖励（如 500/2000/5000 点额外领奖）。
 * @param {object} detail - detail JSON。
 * @returns {Array<object>} 按门槛升序排列的里程碑列表。
 */
export function readMilestones(detail) {
  const data = detail?.data ?? detail
  const raw = Array.isArray(data?.milestones)
    ? data.milestones
    : (Array.isArray(data?.campaign_group?.milestones) ? data.campaign_group.milestones : [])
  return raw
    .map(m => {
      const status = Number(m?.task_status ?? 0)
      return {
        code: m?.campaign_code ?? '',
        campaignGroupCode: m?.campaign_group_code ?? 'pc_incentive_task_mvp_v3',
        title: m?.title ?? '',
        subtitle: m?.subtitle ?? '',
        kind: m?.task_kind ?? 'points_milestone',
        threshold: Number(m?.milestone_threshold ?? 0),
        reward: Number(m?.reward_summaries?.[0]?.reward_amount ?? 0),
        status,
        reached: status === 2 || status === 3,
        claimed: status === 3,
        claimable: status === 2,
        taskId: m?.task_id ? String(m.task_id) : '',
      }
    })
    .filter(m => m.code && m.threshold > 0)
    .sort((a, b) => a.threshold - b.threshold)
}

/**
 * 只读查询任务面板。
 * @param {object} opts - `{ cookieHeader, ids, fetchImpl }`。
 * @returns {Promise<object>} `{ ok, state?, tasks, milestones, progress, message }`。
 */
export async function queryTasks({ cookieHeader, ids = {}, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', tasks: [], milestones: [], progress: {}, message: '没有登录凭据，先扫码登录。' }
  try {
    const detailRes = await fetchCampaignDetail({ cookieHeader, ids, fetchImpl })
    if (!detailRes.ok) {
      return {
        ok: false,
        state: detailRes.state ?? 'error',
        tasks: [],
        milestones: [],
        progress: {},
        message: detailRes.message || '查询任务失败',
      }
    }
    const tasks = readTasks(detailRes.json)
    const milestones = readMilestones(detailRes.json)
    const progress = detailRes.json?.data?.progress ?? {}
    const claimableMilestones = milestones.filter(m => m.claimable).length
    return {
      ok: true,
      tasks,
      milestones,
      progress,
      message: `共 ${tasks.length} 个任务${milestones.length ? `，${milestones.length} 个里程碑${claimableMilestones ? `（${claimableMilestones} 个可领取）` : ''}` : ''}`,
    }
  } catch (error) {
    return { ok: false, state: 'error', tasks: [], milestones: [], progress: {}, message: `查询任务失败: ${error.message}` }
  }
}

/** 状态文案（前端用）。 */
export function statusLabel(status, checked, code = '', rewardMode = 0) {
  if (checked) return '已完成'
  if (status === 2) return '可领取'
  if (status === 3) return '已领取'
  if (status === 1 && (code === 'daily_signin' || Number(rewardMode) === 2)) return '可领取'
  if (status === 1) return '进行中'
  return '未开始'
}

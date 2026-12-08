/**
 * 豆包任务操作 —— 逆向实证的完整协议链（纯 HTTP + 设备指纹透传）。
 *
 * ## 抓包实证
 *
 * ① 提交工作领域：
 *   POST /alice/ug/event/report
 *   body: {scene:"client_action", campaign_item_code:"select_work_fields",
 *          params:{work_field_ids:'["office"]'}}
 *   响应: {code:0, data:{task_id:"...", task_status:2}}
 *
 * ② 领取奖励：
 *   POST /alice/ug/campaign/item/reward/claim/
 *   body: {task_id:"..."}
 *
 * ③ 每日签到（daily_signin）：
 *   复用 performCheckin (`POST /alice/ug/campaign/landing/checkin`)。
 *
 * @module src/doubao-task-actions.js
 */
import { LOGIN_INVALID, CAMPAIGN_SCENE } from './signin-status.js'
import { campaignUrl, campaignHeaders, smartPerformCheckin, readJsonPayload } from './doubao-checkin.js'
import { queryTasks, statusLabel } from './doubao-tasks.js'

/** event/report 接口。 */
export const EVENT_REPORT_PATH = '/alice/ug/event/report'
/** 领奖接口。 */
export const REWARD_CLAIM_PATH = '/alice/ug/campaign/item/reward/claim/'

/**
 * 提交工作领域选择。
 * @param {object} opts - `{ cookieHeader, fields: string[], ids, fetchImpl }`。
 * @returns {Promise<object>} `{ ok, taskId?, taskStatus?, state?, message }`。
 */
export async function submitWorkFields({ cookieHeader, fields = [], ids = {}, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有登录凭据' }
  if (!Array.isArray(fields) || fields.length === 0) return { ok: false, message: '至少选一个工作领域' }
  const body = {
    scene: 'client_action',
    campaign_item_code: 'select_work_fields',
    params: { work_field_ids: JSON.stringify(fields) },
  }
  try {
    const res = await fetchImpl(campaignUrl(EVENT_REPORT_PATH, ids), {
      method: 'POST',
      headers: campaignHeaders(cookieHeader, ids),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    const { json, text } = await readJsonPayload(res)
    const code = Number(json?.code)
    const bizError = json?.data?.biz_error
    if (code === LOGIN_INVALID || res?.status === 401) {
      return { ok: false, state: 'unlogged', message: '豆包登录已过期（Cookie 失效），请重新扫码登录。' }
    }
    if (res?.ok === false || (res?.status ?? 200) >= 400 || !json || code !== 0 || bizError) {
      const detail = bizError
        ? `业务错误 ${bizError.code ?? '?'}: ${bizError.message ?? ''}`
        : `HTTP ${res?.status ?? '?'} code=${json?.code ?? '?'}: ${String(json?.msg ?? text).slice(0, 120)}`
      return { ok: false, state: 'failed', message: `提交工作领域失败（${detail}）` }
    }
    let taskId = json?.data?.task_id ? String(json.data.task_id) : ''
    const taskStatus = Number(json?.data?.task_status ?? 0)
    if (!taskId) {
      const fallback = await queryTasks({ cookieHeader, ids, fetchImpl }).catch(() => null)
      const matched = fallback?.tasks?.find(t => t.code === 'select_work_fields')
      if (matched?.taskId) taskId = matched.taskId
    }
    if (!taskId && taskStatus !== 3) {
      return { ok: false, state: 'error', taskStatus, message: '工作领域已提交但服务端未返回 task_id，请刷新任务面板后重试。' }
    }
    return {
      ok: true,
      taskId,
      taskStatus,
      message: `已提交 ${fields.length} 个工作领域${taskId ? `（task_id=${taskId}）` : ''}`,
    }
  } catch (error) {
    return { ok: false, state: 'error', message: `提交失败: ${error.message}` }
  }
}

/**
 * 领取任务奖励（自动兼容每日签到、工作领域任务、以及按 taskCode 反查 task_id）。
 * @param {object} opts - `{ cookieHeader, taskId, taskCode, fields, ids, fetchImpl }`。
 * @returns {Promise<object>} 结果。
 */
export async function claimTaskReward({ cookieHeader, taskId, taskCode, fields, ids = {}, fetchImpl = fetch } = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有登录凭据' }

  if (taskCode === 'daily_signin') {
    return smartPerformCheckin({ cookieHeader, ids, fetchImpl, preferHeadless: fetchImpl === fetch })
  }

  // 里程碑奖励（points_milestone_500 / 2000 / 5000）：官方走 campaign_group_code + campaign_item_code 领取，无需 task_id
  const isMilestone = typeof taskCode === 'string' && taskCode.startsWith('points_milestone')
  let claimPayload = null
  if (isMilestone) {
    claimPayload = {
      campaign_group_code: CAMPAIGN_SCENE,
      campaign_item_code: taskCode,
      ...(taskId ? { task_id: String(taskId) } : {}),
    }
  }

  let id = taskId ? String(taskId) : ''
  if (!isMilestone && taskCode === 'select_work_fields') {
    if (Array.isArray(fields) && fields.length > 0) {
      const submitted = await submitWorkFields({ cookieHeader, fields, ids, fetchImpl })
      if (!submitted.ok) return submitted
      if (submitted.taskStatus === 3) {
        return { ok: true, alreadyClaimed: true, taskId: submitted.taskId || id, message: '工作领域任务奖励已领取。' }
      }
      id = submitted.taskId
    } else if (!id) {
      return { ok: false, message: '请至少选择一个工作领域。' }
    }
  }

  if (!isMilestone && !id && taskCode) {
    const live = await queryTasks({ cookieHeader, ids, fetchImpl })
    if (!live.ok) return live
    const match = live.tasks.find(t => t.code === taskCode)
    if (!match) {
      return { ok: false, state: 'not_found', message: `未找到任务 ${taskCode}，请先刷新任务列表。` }
    }
    if (match.checked || match.status === 3) {
      return { ok: true, alreadyClaimed: true, taskId: match.taskId || '', message: `任务「${match.title || taskCode}」奖励已领取。` }
    }
    if (match.taskId) {
      id = match.taskId
    } else if (match.status !== 2) {
      return {
        ok: false,
        state: 'not_ready',
        message: `任务「${match.title || taskCode}」当前状态为「${statusLabel(match.status, match.checked)}」，需先完成前置条件后再领奖。`,
      }
    }
  }

  if (!claimPayload) {
    if (!id) return { ok: false, message: '缺少 task_id；工作领域任务请传 fields，或其它任务传 taskId。' }
    claimPayload = { task_id: String(id) }
  }

  try {
    const res = await fetchImpl(campaignUrl(REWARD_CLAIM_PATH, ids), {
      method: 'POST',
      headers: campaignHeaders(cookieHeader, ids),
      body: JSON.stringify(claimPayload),
      signal: AbortSignal.timeout(20_000),
    })
    const { json, text } = await readJsonPayload(res)
    const code = Number(json?.code)
    // 顶层 code:0 不代表真的领到了！服务端会把业务错误藏在 data.biz_error 里：
    //   {"data":{"biz_error":{"code":2,"message":"当前暂不符合领取条件"},"task_status":0},"code":0}
    const bizError = json?.data?.biz_error
    if (code === LOGIN_INVALID || res?.status === 401) {
      return { ok: false, state: 'unlogged', taskId: String(id), message: '豆包登录已过期（Cookie 失效），请重新扫码登录。' }
    }
    if (res?.ok === false || (res?.status ?? 200) >= 400 || !json || code !== 0 || bizError) {
      const detail = bizError
        ? `业务错误 ${bizError.code ?? '?'}: ${bizError.message ?? ''}`
        : `HTTP ${res?.status ?? '?'} code=${json?.code ?? '?'} ${String(json?.msg ?? text).slice(0, 120)}`
      const fpHint = ids?.deviceId
        ? '请确认任务前置条件已完成（或尝试在豆包客户端/验证页打开活动页后重试）。'
        : '当前缺少本机设备指纹（device_id），建议在登录/验证窗口访问一次豆包活动页后再试。'
      return {
        ok: false,
        state: 'failed',
        taskId: String(id),
        message: `领奖失败（${detail}）。${fpHint}`,
      }
    }
    const reward = Number(json?.data?.reward_amount ?? json?.data?.amount ?? 0)
    return {
      ok: true,
      taskId: String(id),
      reward,
      message: `领取成功${reward ? ` +${reward} 额度` : ''}`,
    }
  } catch (error) {
    return { ok: false, state: 'error', taskId: String(id), message: `领奖请求失败: ${error.message}` }
  }
}

/** 工作领域可选清单（detail 里给的完整 18 项）。 */
export const WORK_FIELDS = [
  { id: 'finance', label: '金融' },
  { id: 'education_research', label: '教育科研' },
  { id: 'enterprise_management', label: '企业管理' },
  { id: 'research_development_operations', label: '研发运维' },
  { id: 'ecommerce', label: '电商' },
  { id: 'legal_government', label: '法律政务' },
  { id: 'office', label: '办公' },
  { id: 'marketing_sales', label: '营销销售' },
  { id: 'life_travel', label: '生活出行' },
  { id: 'multimedia_creation', label: '多媒体创作' },
  { id: 'healthcare', label: '医疗' },
  { id: 'content_creation', label: '内容创作' },
  { id: 'productivity_tools', label: '效率工具' },
  { id: 'tax_payment', label: '财税支付' },
  { id: 'data_analysis', label: '数据分析' },
  { id: 'product', label: '产品' },
  { id: 'engineering', label: '工程' },
  { id: 'other', label: '其他' },
]

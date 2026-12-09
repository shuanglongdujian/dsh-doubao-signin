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
import {
  campaignUrl,
  campaignHeaders,
  smartPerformCheckin,
  browserClaimRewardsViaHeadless,
  readJsonPayload,
} from './doubao-checkin.js'
import { findBrowser } from './login.js'
import { queryTasks, statusLabel } from './doubao-tasks.js'
import { sanitizeUpstreamSnippet } from './hardening.js'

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
        ? `业务错误 ${bizError.code ?? '?'}: ${sanitizeUpstreamSnippet(bizError.message ?? '', 120)}`
        : `HTTP ${res?.status ?? '?'} code=${json?.code ?? '?'}: ${sanitizeUpstreamSnippet(json?.msg ?? text, 120)}`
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
 * 领取任务奖励（自动兼容每日签到、工作领域任务、累计里程碑与其它任务；真机优先走隐身无头浏览器真 `bdms.js` 签名）。
 * @param {object} opts - `{ cookieHeader, taskId, taskCode, fields, ids, fetchImpl, preferHeadless, browserPath, headlessClaimImpl }`。
 * @returns {Promise<object>} 结果。
 */
export async function claimTaskReward({
  cookieHeader,
  taskId,
  taskCode,
  fields,
  ids = {},
  fetchImpl = fetch,
  preferHeadless,
  browserPath,
  headlessClaimImpl,
} = {}) {
  if (!cookieHeader) return { ok: false, state: 'no_cookie', message: '没有登录凭据' }

  if (taskCode === 'daily_signin') {
    return smartPerformCheckin({ cookieHeader, ids, fetchImpl, preferHeadless: preferHeadless ?? (fetchImpl === fetch), browserPath })
  }

  if (taskCode === 'c2b_guide') {
    return {
      ok: false,
      state: 'external_guide',
      message: '「拉上团队一起用」为企业微信认证外部引导任务，需在豆包活动页手动认证，无法通过接口自动领奖。',
    }
  }

  if (taskCode === 'all' || taskCode === '__all__') {
    return claimAllPendingRewards({
      cookieHeader,
      ids,
      fields,
      fetchImpl,
      preferHeadless,
      browserPath,
      headlessClaimImpl,
      includeCheckin: true,
    })
  }

  const fieldLabels = Array.isArray(fields)
    ? fields.map(f => WORK_FIELDS.find(w => w.id === f)?.label || String(f))
    : []

  const useHeadless = (preferHeadless ?? (fetchImpl === fetch)) !== false
    && Boolean(taskCode)
    && (typeof headlessClaimImpl === 'function' || (!process.env.NODE_TEST_CONTEXT && Boolean(browserPath || findBrowser())))

  if (useHeadless) {
    const claimRunner = headlessClaimImpl ?? browserClaimRewardsViaHeadless
    const hRes = await claimRunner({
      cookieHeader,
      ids,
      taskCodes: [taskCode],
      fields: Array.isArray(fields) ? fields : [],
      fieldLabels,
      browserPath,
    }).catch(err => ({ ok: false, state: 'error', via: 'headless_browser', claimed: [], skipped: [], failed: [], totalReward: 0, message: err?.message || '无头浏览器领奖异常' }))
    if (hRes?.ok) {
      const first = hRes.claimed?.[0]
      return {
        ok: true,
        via: 'headless_browser',
        taskId: String(taskId || ''),
        reward: Number(first?.reward ?? hRes.totalReward ?? 0),
        alreadyClaimed: hRes.claimed?.length === 0 && hRes.skipped?.some(s => s.state === 'already_claimed'),
        claimed: hRes.claimed ?? [],
        message: hRes.message || `领取成功${hRes.totalReward ? ` +${hRes.totalReward} 额度` : ''}`,
      }
    }
    if (hRes && ['unlogged', 'risk_blocked', 'not_ready', 'already_claimed', 'external_guide'].includes(hRes.state)) {
      return hRes
    }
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
    if (!id && Array.isArray(fields) && fields.length > 0) {
      const submitted = await submitWorkFields({ cookieHeader, fields, ids, fetchImpl })
      if (!submitted.ok) return submitted
      if (submitted.taskStatus === 3) {
        return { ok: true, alreadyClaimed: true, taskId: submitted.taskId || id, message: '工作领域任务奖励已领取。' }
      }
      id = submitted.taskId
    } else if (!id) {
      const live = await queryTasks({ cookieHeader, ids, fetchImpl }).catch(() => null)
      const match = live?.tasks?.find(t => t.code === 'select_work_fields')
      if (match?.taskId && match.status === 2) {
        id = match.taskId
      } else if (match?.status === 3) {
        return { ok: true, alreadyClaimed: true, taskId: match.taskId || '', message: '工作领域任务奖励已领取。' }
      } else {
        return { ok: false, message: '请至少选择一个工作领域。' }
      }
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
        ? `业务错误 ${bizError.code ?? '?'}: ${sanitizeUpstreamSnippet(bizError.message ?? '', 120)}`
        : `HTTP ${res?.status ?? '?'} code=${json?.code ?? '?'} ${sanitizeUpstreamSnippet(json?.msg ?? text, 120)}`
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

/**
 * 一键自动闭环：检查并领取所有可领任务（含 `select_work_fields`）与已达标里程碑（`500 / 2000 / 5000`），可选先跑每日签到。
 * @param {object} opts - `{ cookieHeader, ids, includeCheckin, fields, fetchImpl, preferHeadless, browserPath, headlessClaimImpl }`。
 * @returns {Promise<object>} 汇总结果。
 */
export async function claimAllPendingRewards({
  cookieHeader,
  ids = {},
  includeCheckin = false,
  fields = [],
  fetchImpl = fetch,
  preferHeadless,
  browserPath,
  headlessClaimImpl,
} = {}) {
  if (!cookieHeader) {
    return { ok: false, state: 'no_cookie', claimed: [], skipped: [], failed: [], totalReward: 0, pendingMilestones: false, message: '没有登录凭据' }
  }

  let checkinRes = null
  if (includeCheckin) {
    checkinRes = await smartPerformCheckin({
      cookieHeader,
      ids,
      fetchImpl,
      preferHeadless: preferHeadless ?? (fetchImpl === fetch),
      browserPath,
    })
  }

  const live = await queryTasks({ cookieHeader, ids, fetchImpl }).catch(() => null)
  const claimableCodes = []
  if (live?.ok) {
    for (const t of live.tasks ?? []) {
      if (!t?.code || t.code === 'daily_signin' || t.code === 'c2b_guide') continue
      if (t.status === 2 || (t.code === 'select_work_fields' && t.status === 1 && Array.isArray(fields) && fields.length > 0)) {
        claimableCodes.push(t.code)
      }
    }
    for (const m of live.milestones ?? []) {
      if (m?.code && m.claimable && !m.claimed) {
        claimableCodes.push(m.code)
      }
    }
  }

  if (!claimableCodes.length && live?.ok) {
    const checkinReward = Number(checkinRes?.after?.reward || 0)
    return {
      ok: checkinRes ? checkinRes.ok !== false : true,
      state: checkinRes?.state || 'nothing_to_claim',
      checkin: checkinRes,
      claimed: [],
      skipped: [],
      failed: [],
      totalReward: checkinRes?.state === 'signed' ? checkinReward : 0,
      pendingMilestones: false,
      message: checkinRes
        ? `${checkinRes.message}（当前无额外待领任务或里程碑）`
        : '当前没有可领取的任务或已达标里程碑。',
    }
  }

  const useHeadless = (preferHeadless ?? (fetchImpl === fetch)) !== false
    && (typeof headlessClaimImpl === 'function' || (!process.env.NODE_TEST_CONTEXT && Boolean(browserPath || findBrowser())))

  if (useHeadless) {
    const runner = headlessClaimImpl ?? browserClaimRewardsViaHeadless
    const fieldLabels = Array.isArray(fields)
      ? fields.map(f => WORK_FIELDS.find(w => w.id === f)?.label || String(f))
      : []
    const batchRes = await runner({
      cookieHeader,
      ids,
      taskCodes: claimableCodes.length ? claimableCodes : undefined,
      fields: Array.isArray(fields) ? fields : [],
      fieldLabels,
      browserPath,
    })
    return {
      ...batchRes,
      checkin: checkinRes,
    }
  }

  const claimed = []
  const skipped = []
  const failed = []
  let totalReward = 0
  for (const code of claimableCodes) {
    const r = await claimTaskReward({ cookieHeader, taskCode: code, fields, ids, fetchImpl, preferHeadless: false })
    if (r.ok && !r.alreadyClaimed) {
      totalReward += Number(r.reward || 0)
      claimed.push({ code, ok: true, reward: Number(r.reward || 0), message: r.message })
    } else if (r.alreadyClaimed) {
      skipped.push({ code, state: 'already_claimed', message: r.message })
    } else {
      failed.push({ code, state: r.state || 'failed', message: r.message })
    }
  }
  const pendingMilestones = failed.some(f => f.code.startsWith('points_milestone'))
  return {
    ok: claimed.length > 0 || failed.length === 0,
    state: claimed.length ? 'claimed' : (failed.length ? 'failed' : 'nothing_to_claim'),
    checkin: checkinRes,
    claimed,
    skipped,
    failed,
    totalReward,
    pendingMilestones,
    message: claimed.length
      ? `成功领取 ${claimed.length} 项${totalReward ? `（共 +${totalReward} 额度）` : ''}${failed.length ? `，另有 ${failed.length} 项失败` : ''}`
      : (failed.length ? failed.map(f => f.message).join('；') : '没有需要领取的奖励'),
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

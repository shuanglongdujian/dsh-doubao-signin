import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readTasks, readMilestones, queryTasks, statusLabel } from '../src/doubao-tasks.js'
import { claimTaskReward } from '../src/doubao-task-actions.js'

test('readTasks 从 detail 提取全部任务', () => {
  const detail = { data: { tasks: [
    { campaign_code: 'daily_signin', task_kind: 'daily_signin', task_status: 3, title: '每日签到', daily_checkin: { checked_in_today: true, continuous_days: 6, reward: { reward_amount: 200 } } },
    { campaign_code: 'select_work_fields', task_kind: 'select_work_fields', task_status: 1, title: '选择工作领域领取奖励' },
  ] } }
  const tasks = readTasks(detail)
  assert.equal(tasks.length, 2)
  assert.equal(tasks[0].code, 'daily_signin')
  assert.equal(tasks[0].checked, true)
  assert.equal(tasks[0].days, 6)
  assert.equal(tasks[0].reward, 200)
  assert.equal(tasks[1].status, 1)
})

test('queryTasks 用 cookie 调 detail，只查询不领取', async () => {
  let called = ''
  const fetchImpl = async (url) => {
    called = url
    return { ok: true, json: async () => ({ code: 0, data: { tasks: [{ campaign_code: 'daily_signin', title: '每日签到', task_status: 2 }], progress: { total_amount: 100 } } }) }
  }
  const r = await queryTasks({ cookieHeader: 'sessionid=x', fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.tasks.length, 1)
  assert.equal(r.progress.total_amount, 100)
  assert.ok(called.includes('/alice/ug/campaign/v3/detail/'))
})

test('queryTasks 无凭据返回失败', async () => {
  const r = await queryTasks({ cookieHeader: '' })
  assert.equal(r.ok, false)
  assert.equal(r.tasks.length, 0)
})

test('statusLabel 覆盖所有状态', () => {
  assert.equal(statusLabel(0, true), '已完成')
  assert.equal(statusLabel(2, false), '可领取')
  assert.equal(statusLabel(3, false), '已领取')
  assert.equal(statusLabel(1, false), '进行中')
})

test('queryTasks 识别登录失效与 HTTP 错误，不静默吞成空任务列表', async () => {
  const r1 = await queryTasks({
    cookieHeader: 'sessionid=x',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 710012001, msg: 'expired' }) }),
  })
  assert.equal(r1.ok, false)
  assert.equal(r1.state, 'unlogged')
  assert.match(r1.message, /过期|失效/)

  const r2 = await queryTasks({
    cookieHeader: 'sessionid=x',
    fetchImpl: async () => ({ ok: false, status: 502, text: async () => 'bad gateway' }),
  })
  assert.equal(r2.ok, false)
  assert.equal(r2.state, 'error')
  assert.match(r2.message, /502/)
})

test('readMilestones 解析并升序排列累计额度里程碑，且 claimTaskReward 支持里程碑领奖', async () => {
  const detail = {
    code: 0,
    data: {
      progress: { total_amount: 2800 },
      tasks: [],
      milestones: [
        { campaign_code: 'points_milestone_2000', milestone_threshold: 2000, task_status: 2, title: '累计 2000 点', reward_summaries: [{ reward_amount: 500 }] },
        { campaign_code: 'points_milestone_500', milestone_threshold: 500, task_status: 2, title: '累计 500 点', reward_summaries: [{ reward_amount: 200 }] },
      ],
    },
  }
  const ms = readMilestones(detail)
  assert.equal(ms.length, 2)
  assert.equal(ms[0].code, 'points_milestone_500')
  assert.equal(ms[0].claimable, true)
  assert.equal(ms[1].reward, 500)

  let postedBody = null
  const claimRes = await claimTaskReward({
    cookieHeader: 'sessionid=x',
    taskCode: 'points_milestone_500',
    fetchImpl: async (_url, init) => {
      postedBody = JSON.parse(init.body)
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { reward_amount: 200 } }) }
    },
  })
  assert.equal(claimRes.ok, true)
  assert.equal(postedBody.campaign_group_code, 'pc_incentive_task_mvp_v3')
  assert.equal(postedBody.campaign_item_code, 'points_milestone_500')
})

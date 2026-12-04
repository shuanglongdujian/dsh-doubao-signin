import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readTasks, queryTasks, statusLabel } from '../src/doubao-tasks.js'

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

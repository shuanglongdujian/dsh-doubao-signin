import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  submitWorkFields, claimTaskReward, WORK_FIELDS,
  EVENT_REPORT_PATH, REWARD_CLAIM_PATH,
} from '../src/doubao-task-actions.js'

test('逆向实证的接口路径正确', () => {
  assert.equal(EVENT_REPORT_PATH, '/alice/ug/event/report')
  assert.equal(REWARD_CLAIM_PATH, '/alice/ug/campaign/item/reward/claim/')
})

test('工作领域清单含完整 18 项', () => {
  assert.equal(WORK_FIELDS.length, 18)
  assert.ok(WORK_FIELDS.some(f => f.id === 'office'))
})

test('submitWorkFields 的 body 与抓包一致（只传 scene/campaign_item_code/params）', async () => {
  let body
  const fetchImpl = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, json: async () => ({ code: 0, data: { task_id: '63763330531504908', task_status: 2 } }) }
  }
  const r = await submitWorkFields({ cookieHeader: 'sessionid=x', fields: ['office'], fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.taskId, '63763330531504908')
  assert.deepEqual(body, {
    scene: 'client_action',
    campaign_item_code: 'select_work_fields',
    params: { work_field_ids: '["office"]' },
  })
})

test('submitWorkFields 空领域直接拒绝', async () => {
  const r = await submitWorkFields({ cookieHeader: 'x', fields: [] })
  assert.equal(r.ok, false)
})

test('claimTaskReward：工作领域任务先提交再领奖，body 只有 task_id', async () => {
  const bodies = []
  let call = 0
  const fetchImpl = async (_url, init) => {
    bodies.push(JSON.parse(init.body))
    call++
    if (call === 1) return { ok: true, json: async () => ({ code: 0, data: { task_id: '12345', task_status: 2 } }) }
    return { ok: true, json: async () => ({ code: 0, data: { reward_amount: 100 } }) }
  }
  const r = await claimTaskReward({ cookieHeader: 'x', taskCode: 'select_work_fields', fields: ['office'], fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(call, 2)
  assert.deepEqual(bodies[1], { task_id: '12345' })
})

test('claimTaskReward 缺 task_id 时报错', async () => {
  const r = await claimTaskReward({ cookieHeader: 'x' })
  assert.equal(r.ok, false)
  assert.match(r.message, /task_id/)
})

test('submitWorkFields 与 claimTaskReward 拦截 data.biz_error，不误报成功', async () => {
  const sub = await submitWorkFields({
    cookieHeader: 'x',
    fields: ['office'],
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { biz_error: { code: 2, message: '提交受限' } } }) }),
  })
  assert.equal(sub.ok, false)
  assert.match(sub.message, /提交受限/)

  const clm = await claimTaskReward({
    cookieHeader: 'x',
    taskId: '888',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { biz_error: { code: 2, message: '当前暂不符合领取条件' }, task_status: 0 } }) }),
  })
  assert.equal(clm.ok, false)
  assert.match(clm.message, /当前暂不符合领取条件/)
})

test('claimTaskReward 支持未传 taskId 时按 taskCode 自动查 task_id、空 fields 清晰提示、以及 daily_signin 分流签到', async () => {
  const emptyFields = await claimTaskReward({ cookieHeader: 'x', taskCode: 'select_work_fields', fields: [] })
  assert.equal(emptyFields.ok, false)
  assert.match(emptyFields.message, /工作领域/)

  const seenBodies = []
  let call = 0
  const autoLookup = await claimTaskReward({
    cookieHeader: 'x',
    taskCode: 'pc_task_demo',
    ids: { deviceId: '42' },
    fetchImpl: async (_url, init) => {
      call++
      seenBodies.push(JSON.parse(init.body))
      if (call === 1) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { tasks: [{ campaign_code: 'pc_task_demo', task_status: 2, task_id: 'T999', title: '体验任务' }] } }) }
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { reward_amount: 150 } }) }
    },
  })
  assert.equal(autoLookup.ok, true)
  assert.equal(autoLookup.reward, 150)
  assert.deepEqual(seenBodies[1], { task_id: 'T999' })

  const signinUrls = []
  let sCall = 0
  const signinClaim = await claimTaskReward({
    cookieHeader: 'x',
    taskCode: 'daily_signin',
    fetchImpl: async (url) => {
      signinUrls.push(url)
      sCall++
      const body = sCall === 2
        ? { code: 0, data: { checked_in: true, reward_amount: 200 } }
        : { code: 0, data: { tasks: [{ task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: sCall === 1 ? 2 : 3, daily_checkin: { checked_in_today: sCall !== 1, continuous_days: 1, reward: { reward_amount: 200 } } }] } }
      return { ok: true, status: 200, text: async () => JSON.stringify(body) }
    },
  })
  assert.equal(signinClaim.ok, true)
  assert.equal(signinClaim.state, 'signed')
  assert.ok(signinUrls.some(u => u.includes('/alice/ug/campaign/landing/checkin')))
})

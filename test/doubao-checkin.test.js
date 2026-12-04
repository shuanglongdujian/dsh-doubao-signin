/**
 * 豆包签到模块测试：钉住逆向实证的正确参数与安全性。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkinBody, checkinUrl, readSigninState, performCheckin } from '../src/doubao-checkin.js'

test('签到 body 只有 scene 一个字段（逆向实证，其他字段会导致 710010702 作废额度）', () => {
  const b = checkinBody()
  assert.deepEqual(b, { scene: 'pc_incentive_task_mvp_v3' })
  assert.equal(Object.keys(b).length, 1)
})

test('签到 URL 带 scene 所需的公共参数', () => {
  const u = new URL(checkinUrl({ deviceId: '123' }))
  assert.equal(u.pathname, '/alice/ug/campaign/landing/checkin')
  assert.equal(u.searchParams.get('aid'), '497858')
  assert.equal(u.searchParams.get('device_id'), '123')
})

test('readSigninState 正确解析已签状态', () => {
  const detail = { data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 3,
    daily_checkin: { checked_in_today: true, continuous_days: 6, reward: { reward_amount: 200 }, last_checkin_date: '2026-12-04' },
  }] } }
  const s = readSigninState(detail)
  assert.equal(s.checked, true)
  assert.equal(s.status, 3)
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

test('performCheckin：未签时调签到接口且 body 只有 scene', async () => {
  let body
  let call = 0
  const unlogged = { data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 2,
    daily_checkin: { checked_in_today: false, continuous_days: 0, reward: { reward_amount: 200 } },
  }] } }
  const signed = { data: { tasks: [{
    task_kind: 'daily_signin', campaign_code: 'daily_signin', task_status: 3,
    daily_checkin: { checked_in_today: true, continuous_days: 1, reward: { reward_amount: 200 } },
  }] } }
  const fetchImpl = async (_url, init) => {
    call++
    if (call === 1) return { ok: true, json: async () => unlogged, text: async () => JSON.stringify(unlogged) }
    if (call === 2) { body = JSON.parse(init.body); return { ok: true, json: async () => ({ code: 0, data: { checked_in: true, idempotent: false, reward_amount: 200 } }), text: async () => JSON.stringify({ code: 0, data: {} }) } }
    return { ok: true, json: async () => signed, text: async () => JSON.stringify(signed) }
  }
  const r = await performCheckin({ cookieHeader: 'sessionid=x', fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.state, 'signed')
  assert.deepEqual(body, { scene: 'pc_incentive_task_mvp_v3' })
})

/** 会话存储测试：key 稳定、conversation_id 提取/持久化。 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.DSH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-conv-'))

const {
  sessionKey, getConversationId, saveConversationId, extractConversationId, conversationDir,
} = await import('../src/conversation-store.js')

test('sessionId 优先作为会话 key', () => {
  assert.equal(sessionKey({ sessionId: 'abc', messages: [{ role: 'user', content: 'x' }] }), 'sid:abc')
})

test('无 sessionId 时用前几条用户消息生成稳定 key', () => {
  const opts = { messages: [
    { role: 'system', content: '系统' },
    { role: 'user', content: '第一轮' },
    { role: 'assistant', content: '回答' },
    { role: 'user', content: '第二轮' },
  ] }
  const k1 = sessionKey(opts)
  const k2 = sessionKey(opts)
  assert.equal(k1, k2, '同一会话 key 必须稳定')
  assert.ok(k1.startsWith('hash:'))
  // 换第一条用户消息 → key 变
  assert.notEqual(k1, sessionKey({ messages: [{ role: 'user', content: '另一会话' }] }))
})

test('conversation_id 持久化后可读回', () => {
  const key = 'sid:test-persist'
  const p = saveConversationId(key, '90000000000000002', 'doubao')
  assert.ok(fs.existsSync(p))
  assert.equal(getConversationId(key), '90000000000000002')
  assert.equal(getConversationId('sid:missing'), undefined)
})

test('从 event_type=2002 提取 conversation_id', () => {
  const events = [
    { kind: 'unknown', raw: { event_type: 2002, event_data: JSON.stringify({ conversation_id: '90000000000000002' }) } },
  ]
  assert.equal(extractConversationId(events), '90000000000000002')
})

test('从 ack_client_meta 里提取 conversation_id（client_meta 形态）', () => {
  const events = [
    { kind: 'unknown', raw: { event_type: 2002, event_data: { ack_client_meta: { conversation_id: '123456789' } } } },
  ]
  assert.equal(extractConversationId(events), '123456789')
})

test('非数字 conversation_id 不采纳，避免误存本地 UUID', () => {
  const events = [{ kind: 'unknown', raw: { event_type: 2002, event_data: { conversation_id: 'local-uuid' } } }]
  assert.equal(extractConversationId(events), undefined)
})

test.after(() => fs.rmSync(process.env.DSH_HOME, { recursive: true, force: true }))


/* ===== 真实抓包形态（决定真会话能不能存下来）===== */
test('真实抓包：SSE_ACK 的 ack_client_meta.conversation_id 能提取', () => {
  // 实测 /chat/completion 的第一帧：
  // event: SSE_ACK
  // data: {"query_list":[...],"ack_client_meta":{"conversation_id":"90000000000000001",...}}
  // 注意：这一帧没有 event_type —— 之前只认 event_type=2002 导致真会话从未生效。
  const events = [{
    kind: 'unknown',
    raw: {
      query_list: [{ question_id: '80000000000000001' }],
      ack_client_meta: {
        conversation_id: '90000000000000001',
        conversation_type: 3,
        section_id: '90000000000000099',
      },
    },
  }]
  assert.equal(extractConversationId(events), '90000000000000001')
})

test('真实抓包：conversation_info.conversation_id 也能提取', () => {
  const events = [{ kind: 'unknown', raw: { conversation_info: { conversation_id: '12345678901234567' } } }]
  assert.equal(extractConversationId(events), '12345678901234567')
})

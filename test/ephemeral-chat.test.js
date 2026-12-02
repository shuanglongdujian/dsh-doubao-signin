/**
 * 无痕（阅后即焚）测试：确认豆包里零对话记录的机制正确。
 * memory_type=2 是豆包官方字段，来自 SeiShonagon520/doubao2api 源码。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildEphemeralBody,
  parseEphemeralSse,
  parseEphemeralSseLine,
  supportsNativeEphemeral,
  MEMORY_TYPE_EPHEMERAL,
  SAMANTHA_CHAT_PATH,
} from '../src/ephemeral-chat.js'

test('无痕请求体带 memory_type=2，且不复用 conversation_id', () => {
  const body = buildEphemeralBody({ text: '你好' })
  assert.equal(body.completion_option.memory_type, MEMORY_TYPE_EPHEMERAL)
  assert.equal(body.completion_option.memory_type, 2)
  assert.equal(body.completion_option.need_create_conversation, true)
  // 无痕请求**没有** conversation_id 字段（不复用服务端会话）
  assert.equal(body.conversation_id, undefined)
  assert.ok(body.local_conversation_id)
  assert.ok(body.local_message_id)
})

test('无痕请求体用 samantha 形态：messages[].content 是 JSON 字符串', () => {
  const body = buildEphemeralBody({ text: '只回答两个字：收到' })
  assert.equal(typeof body.messages[0].content, 'string')
  assert.deepEqual(JSON.parse(body.messages[0].content), { text: '只回答两个字：收到' })
  assert.ok(body.completion_option, '用 completion_option 不是 option')
})

test('空文本报错', () => {
  assert.throws(() => buildEphemeralBody({ text: '' }), /空文本/)
})

test('解析 samantha SSE：正文 + 思考', () => {
  const sse = [
    'event: message',
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({ message: { content_type: 2008, content: JSON.stringify({ think: '想一下' }) } }),
    }),
    '',
    'event: message',
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({ message: { content_type: 2001, content: JSON.stringify({ text: '收到' }) } }),
    }),
    '',
  ].join('\n')
  const r = parseEphemeralSse(sse)
  assert.equal(r.text, '收到')
  assert.equal(r.thinking, '想一下')
  assert.equal(r.errorCode, '')
})

test('解析 samantha SSE：风控错误码 710022004', () => {
  const sse = 'data: ' + JSON.stringify({
    event_type: 2005,
    event_data: JSON.stringify({ code: 710022004, message: 'rate limited' }),
  })
  const r = parseEphemeralSse(sse)
  assert.equal(r.errorCode, '710022004')
})

test('samantha 端点路径正确', () => {
  assert.equal(SAMANTHA_CHAT_PATH, '/samantha/chat/completion')
})

test('supportsNativeEphemeral 仅对对话面模型返回 true，工作模型走自动删会话', () => {
  assert.equal(supportsNativeEphemeral('doubao'), true)
  assert.equal(supportsNativeEphemeral('doubao-expert'), true)
  assert.equal(supportsNativeEphemeral('doubao-auto'), false)
  assert.equal(supportsNativeEphemeral('deepseek-v4.1-flash'), false)
})

test('parseEphemeralSseLine：2008 content.text 归入 think，忽略 10040 状态文案与内联错误码', () => {
  const r2008 = parseEphemeralSseLine('data: ' + JSON.stringify({
    event_type: 2001,
    event_data: JSON.stringify({ message: { content_type: 2008, content: JSON.stringify({ text: '内部推理' }) } }),
  }))
  assert.deepEqual({ kind: r2008.kind, text: r2008.text }, { kind: 'think', text: '内部推理' })

  const r10040 = parseEphemeralSseLine('data: ' + JSON.stringify({
    event_type: 2001,
    event_data: JSON.stringify({ message: { content_type: 10040, content: JSON.stringify({ text: '深度思考中' }) } }),
  }))
  assert.equal(r10040.kind, 'meta')

  const rInlineErr = parseEphemeralSseLine('data: ' + JSON.stringify({
    event_data: JSON.stringify({ code: 710022004, message: 'rate limited' }),
  }))
  assert.equal(rInlineErr.kind, 'error')
  assert.equal(rInlineErr.errorCode, '710022004')
})

test('parseEphemeralSse：10040 容器的 pid 10000 子帧只进 thinking、绝不混入正文 text', () => {
  const sse = [
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({ message: { content_type: 10040, id: 'ct-1', content: JSON.stringify({ finish_title: '深度思考中' }) } }),
    }),
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({ message: { content_type: 10000, id: 'c-1', pid: 'ct-1', content: JSON.stringify({ text: '内部思考过程' }) } }),
    }),
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({ message: { content_type: 10040, id: 'ct-1', is_finish: true, content: JSON.stringify({ finish_title: '已完成思考' }) } }),
    }),
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({ message: { content_type: 10000, id: 'a-1', content: JSON.stringify({ text: '明白' }) } }),
    }),
  ].join('\n')
  const parsed = parseEphemeralSse(sse)
  assert.equal(parsed.thinking, '内部思考过程')
  assert.equal(parsed.text, '明白')
})

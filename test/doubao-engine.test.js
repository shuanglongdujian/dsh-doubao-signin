/**
 * doubao-engine.js 与 conversation-delete.js 离线测试：
 * 验证无痕分流（samantha / 自动清理）、实时流式、风控降级、工具调用边界缓冲与状态切片。
 *
 * @module test/doubao-engine.test.js
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDoubaoEngine, normalizeWireMessages } from '../src/doubao-engine.js'
import { SAMANTHA_CHAT_PATH } from '../src/ephemeral-chat.js'
import { buildChatBody, createToolCallStreamFilter, CHAT_PATH } from '../src/protocol.js'
import {
  IM_BATCH_DELETE_PATH,
  IM_CMD_BATCH_DELETE,
  buildBatchDeleteEnvelope,
  deleteDoubaoConversations,
  normalizeConversationIds,
} from '../src/conversation-delete.js'
import { REQUIRED_COOKIE_NAMES } from '../src/direct.js'

const FULL_COOKIE = REQUIRED_COOKIE_NAMES.map(n => `${n}=ok`).join('; ')
const VALID_IDENTITY = { found: true, identity: { deviceId: '7000000000000000001', fp: 'verify_7000000000000000001', webId: '7000000000000000001' } }

test('conversation-delete：过滤非服务端数字 ID、构造 cmd=4171 封包、带 encoding=utf-8 头直连清理', async () => {
  assert.deepEqual(normalizeConversationIds(['0', 'local-uuid', '90000000000000003', '90000000000000003']), ['90000000000000003'])
  const env = buildBatchDeleteEnvelope(['90000000000000003'])
  assert.equal(env.cmd, IM_CMD_BATCH_DELETE)
  assert.equal(env.uplink_body.batch_delete_user_conversation_uplink_body.delete_all, false)

  const seen = []
  const res = await deleteDoubaoConversations(['90000000000000003'], {
    cookieHeader: FULL_COOKIE,
    identity: VALID_IDENTITY.identity,
    fetchImpl: async (url, init) => {
      seen.push({ url, init })
      return Response.json({
        status_code: 0,
        downlink_body: { batch_delete_user_conversation_downlink_body: { result: { 90000000000000003: true } } },
      })
    },
  })
  assert.equal(res.ok, true)
  assert.equal(res.via, 'direct')
  assert.deepEqual(res.deleted, ['90000000000000003'])
  assert.ok(seen[0].url.includes(IM_BATCH_DELETE_PATH))
  assert.equal(seen[0].init.headers['content-type'], 'application/json; encoding=utf-8')
})

test('conversation-delete：直连失败时通过 signer.postJson 兜底清理', async () => {
  const relayCalls = []
  const res = await deleteDoubaoConversations(['90000000000000004'], {
    cookieHeader: FULL_COOKIE,
    identity: VALID_IDENTITY.identity,
    fetchImpl: async () => { throw new Error('network down') },
    signer: {
      async postJson(p, body, opts) {
        relayCalls.push({ p, body, opts })
        return { status_code: 0 }
      },
    },
  })
  assert.equal(res.ok, true)
  assert.equal(res.via, 'cdp')
  assert.equal(relayCalls[0].p, IM_BATCH_DELETE_PATH)
})

test('账号池停用或凭据失效时不使用其他浏览器中的默认身份', async () => {
  const request = { model: 'doubao', messages: [{ role: 'user', content: '账号隔离检查' }] }
  let networkCalls = 0
  let desktopCalls = 0
  const deps = {
    config: { directFirst: true, allowBridgeFallback: true, minIntervalMs: 0 },
    getIdentity: () => VALID_IDENTITY,
    listAccounts: () => [],
    ensureSigner: async () => { desktopCalls++; throw new Error('不应使用桌面账号') },
    fetchImpl: async () => { networkCalls++; return new Response('', { status: 401 }) },
  }
  const disabled = createDoubaoEngine({
    ...deps,
    cookieSource: async () => ({ header: '', ready: false, source: 'pool', blocked: true }),
  })
  await assert.rejects(disabled.chatOnce(request), /没有可用账号/)
  assert.equal(networkCalls, 0)
  const invalid = createDoubaoEngine({
    ...deps,
    listAccounts: () => [{ id: 'named' }],
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'pool', account: { id: 'named' } }),
  })
  await assert.rejects(invalid.chatOnce(request), /失效|401/)
  assert.equal(networkCalls, 1)
  assert.equal(desktopCalls, 0)
})

test('DoubaoEngine：对话面默认走原生无痕 /samantha/chat/completion (memory_type=2) 且逐字流式', async () => {
  const fetches = []
  const deleted = []
  const encoder = new TextEncoder()

  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async ids => { deleted.push(ids); return { ok: true, deleted: ids } },
    fetchImpl: async (url, init) => {
      fetches.push({ url, body: JSON.parse(init.body) })
      const body = new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(encoder.encode('data: ' + JSON.stringify({
            event_type: 2001,
            event_data: JSON.stringify({ conversation_id: '0', message: { content_type: 2008, content: JSON.stringify({ text: '思' }) } }),
          }) + '\n\n'))
          ctrl.enqueue(encoder.encode('data: ' + JSON.stringify({
            event_type: 2001,
            event_data: JSON.stringify({ conversation_id: '0', message: { content_type: 2001, content: JSON.stringify({ text: '答' }) } }),
          }) + '\n\ndata: {"event_type":2003,"event_data":"{}"}\n'))
          ctrl.close()
        },
      })
      return new Response(body, { status: 200 })
    },
  })

  const res = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '你好' }] })
  assert.ok(fetches[0].url.includes(SAMANTHA_CHAT_PATH))
  assert.equal(fetches[0].body.completion_option.memory_type, 2)
  assert.equal(res.thinking, '思')
  assert.equal(res.text, '答')
  assert.equal(deleted.length, 0)
})

test('DoubaoEngine：工作模型无痕走 /chat/completion 且在直连风控 710022004 后降级 CDP 并自动删会话', async () => {
  const deleted = []
  const cdpCalls = []
  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, allowBridgeFallback: true, minIntervalMs: 0 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async (ids, opts) => { deleted.push({ ids, viaSigner: Boolean(opts.signer) }); return { ok: true, deleted: ids } },
    fetchImpl: async () => {
      const sse = 'id: 0\nevent: SSE_HEARTBEAT\ndata: {}\n\nid: 0\nevent: STREAM_ERROR\ndata: {"error_code":710022004,"error_msg":"rate limited"}\n'
      return new Response(sse, { status: 200 })
    },
    ensureSigner: async () => ({
      async postChatStream(body, opts) {
        cdpCalls.push({ body, opts })
        return {
          getRequestId: () => 'req_cdp_123456',
          stream: (async function* () {
            yield 'event: SSE_ACK\ndata: {"ack_client_meta":{"conversation_id":"90000000000000005"}}\n\n'
            yield 'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"工作回复"}}}]}}]}\n\n'
          })(),
        }
      },
    }),
  })

  const res = await engine.chatOnce({ model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: '测试' }] })
  assert.equal(cdpCalls.length, 1)
  assert.equal(cdpCalls[0].opts.path, '/chat/completion')
  assert.equal(cdpCalls[0].body.option.model_config.model_item_key, 'person-deepseek-v4-1-flash-261017')
  assert.equal(res.text, '工作回复')
  assert.equal(res.requestId, 'req_cdp_123456')
  assert.deepEqual(deleted, [{ ids: ['90000000000000005'], viaSigner: true }])
})

test('DoubaoEngine：原账号清理失败时不会改用桌面账号删除会话', async () => {
  const deletedCalls = []
  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, allowBridgeFallback: true, minIntervalMs: 0 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async (ids, opts) => {
      deletedCalls.push({ ids, hasSigner: Boolean(opts.signer) })
      if (!opts.signer) return { ok: false, deleted: [], error: 'direct failed' }
      return { ok: true, deleted: ids, via: 'cdp' }
    },
    fetchImpl: async () => new Response([
      'id: 0',
      'event: SSE_ACK',
      'data: {"ack_client_meta":{"conversation_id":"90000000000000006"}}',
      '',
      'id: 1',
      'event: STREAM_MSG_NOTIFY',
      'data: {"content":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"7"}}}]}}',
      '',
    ].join('\n'), { status: 200 }),
    ensureSigner: async () => ({ async postJson() { return { status_code: 0 } } }),
  })

  const res = await engine.chatOnce({ model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: '7' }] })
  assert.equal(res.text, '7')
  assert.deepEqual(deletedCalls, [
    { ids: ['90000000000000006'], hasSigner: false },
  ])
})

test('toolCallStreamFilter：跨分块边界不泄露半截 <tool_call> 标签', () => {
  const f = createToolCallStreamFilter()
  const a = f.push('前文<tool_')
  const b = f.push('call>{"name":"ls","arguments":{"p":"."}}</tool')
  const c = f.push('_call>后文')
  const d = f.flush()
  assert.equal(a.emitText, '前文')
  assert.equal(b.emitText, '')
  assert.equal(c.emitText, '后文')
  assert.equal(d.emitText, '')
  assert.equal(c.calls.length, 1)
  assert.equal(c.calls[0].function.name, 'ls')
})

test('buildChatBody：真多轮切片保留最后 assistant 之后的 tool 与 user 追问', () => {
  const wire = normalizeWireMessages([
    { role: 'user', content: '第一问' },
    { role: 'assistant', content: '', tool_calls: [{ function: { name: 'calc', arguments: '{"x":1}' } }] },
    { role: 'tool', content: '42' },
    { role: 'user', content: '继续' },
  ])
  const body = buildChatBody({ model: 'doubao', conversationId: '90000000000000005', messages: wire })
  const prompt = body.messages[0].content_block[0].content.text_block.text
  assert.doesNotMatch(prompt, /第一问/)
  assert.match(prompt, /42/)
  assert.match(prompt, /继续/)
})

test('DoubaoEngine：:local 本地模式注入本地执行约束并跳过云端创作确认/轮询', async () => {
  const seenBodies = []
  let pollCalled = false
  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    fetchImpl: async (url, init) => {
      if (url.includes('latest_messagelist')) {
        pollCalled = true
        return Response.json({ data: { message_map: {} } })
      }
      seenBodies.push({ url, body: JSON.parse(init.body) })
      return new Response([
        'data: ' + JSON.stringify({
          event_type: 2001,
          event_data: JSON.stringify({
            conversation_id: '0',
            message: { content_type: 2001, content: JSON.stringify({ text: '<tool_call>{"name":"write_file","arguments":{"path":"a.pptx"}}</tool_call>' }) },
          }),
        }),
        'data: {"event_type":2003,"event_data":"{}"}',
      ].join('\n'), { status: 200 })
    },
  })

  const res = await engine.chatOnce({
    model: 'doubao:local',
    tools: [{ type: 'function', function: { name: 'write_file', description: 'write local file', parameters: { type: 'object' } } }],
    messages: [{ role: 'user', content: '帮我在本机桌面做一个 PPT 演示文稿，不要生成云端视频或云端链接' }],
  })
  assert.equal(pollCalled, false)
  assert.equal(seenBodies.length, 1)
  // :local 本机工具模式必须走 /chat/completion（工作模式 body，含 agent_mode/general_task_param），
  // 不能再走 samantha 无痕端点——后者不支持 <tool_call>，本机读写文件会失效。
  assert.ok(seenBodies[0].url.includes(CHAT_PATH), `应走 ${CHAT_PATH}，实际 ${seenBodies[0].url}`)
  const sentBody = seenBodies[0].body
  assert.ok(sentBody.messages?.[0]?.content_block, '应是 content_block 工作模式 body')
  const msgText = sentBody.messages[0].content_block[0]?.content?.text_block?.text ?? ''
  assert.match(msgText, /本地电脑执行模式/)
  // 工作模式 body 骨架（doubao-gw 逆向实证）：model_config / aggregate_params 三处模型 key 一致。
  // 注意：agent_mode 由基础模型 profile 决定（doubao 对话面=2，工作模型=1）；
  // 要用本机工具需选工作模型 + :local，这是模型选择约束，不是 body 构造错误。
  assert.ok(sentBody.option?.model_config?.model_item_key, '必须带 model_config')
  assert.ok(sentBody.option?.aggregate_params?.model_item_key, '必须带 aggregate_params')
  assert.equal(
    sentBody.option?.model_config?.model_item_key,
    sentBody.option?.aggregate_params?.model_item_key,
    'model_config 与 aggregate_params 的模型 key 必须一致（否则静默降级）',
  )
  assert.equal(res.toolCalls.length, 1)
  assert.equal(res.toolCalls[0].function.name, 'write_file')
  assert.ok(res.notes.some(n => /本地操控/.test(n)))
})

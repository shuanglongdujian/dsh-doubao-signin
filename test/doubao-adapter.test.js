/**
 * doubao-adapter.js 的离线测试：StreamChunk 序列必须符合 dsh-llm 契约。
 *
 * 契约要点（dsh-llm/src/index.ts + llm-adapter.zh.md）：
 * - block-start / block-end 成对，index 递增；
 * - usage 必须在 finish 之前；
 * - finish 必须是最后一个 chunk；
 * - 工具调用要产出 tool-call 块并以 finish tool-calls 收尾。
 *
 * @module test/doubao-adapter.test.js
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDoubaoAdapter, PROVIDER } from '../src/doubao-adapter.js'

/**
 * 造一个 adapter，注入固定 SSE。
 * @param {string} sse - SSE 原文。
 * @param {object} [opts] - 覆盖。
 * @returns {{adapter: object, calls: object[]}} adapter 与调用记录。
 */
function makeAdapter(sse, opts = {}) {
  const calls = []
  const adapter = createDoubaoAdapter({
    config: { defaultModel: 'doubao', directFirst: false, ephemeral: false, includeWorkModels: true, ...opts.config },
    getIdentity: () => ({ found: false }),
    cookieSource: async () => ({ header: '', source: 'none', ready: false }),
    ensureSigner: async () => ({
      postChat: async (body, signal) => { calls.push({ body, signal }); return sse },
      cookieHeader: async () => '',
    }),
    log: () => {},
  })
  return { adapter, calls }
}

/**
 * 把异步流收集成数组。
 * @param {AsyncIterable<object>} it - 流。
 * @returns {Promise<object[]>} 事件数组。
 */
async function collect(it) {
  const out = []
  for await (const chunk of it) out.push(chunk)
  return out
}

test('PROVIDER id 正确', () => {
  assert.equal(PROVIDER, 'doubao')
})

test('providerInfo 返回合法的 id/name', () => {
  const { adapter } = makeAdapter('')
  const info = adapter.providerInfo('doubao')
  assert.equal(info.id, 'doubao')
  assert.ok(info.name.length > 0)
})

test('listModels 非空且 provider 匹配（空数组会被选择器过滤）', async () => {
  const { adapter } = makeAdapter('')
  const models = await adapter.listModels('doubao')
  assert.ok(models.length >= 15)
  for (const m of models) {
    assert.equal(m.provider, 'doubao')
    assert.ok(m.id && m.name)
  }
  // v0.8.5 纠正：账号有「免费体验」会员（has_active_subscription=true），
  // 工作模式模型默认也应出现在选择器里；v0.8.3 误判为无会员而隐藏 13 个模型。
  assert.ok(models.some(m => m.id === 'doubao'))
  assert.ok(models.some(m => m.id === 'doubao-auto'), '工作模式模型默认应出现在选择器里')
})

test('includeWorkModels: false 才隐藏工作模式模型', async () => {
  const { adapter } = makeAdapter('', { config: { includeWorkModels: false } })
  const models = await adapter.listModels('doubao')
  assert.ok(!models.some(m => m.id === 'doubao-auto'), '关闭后应隐藏工作模式模型')
  assert.ok(models.some(m => m.id === 'doubao'), '对话面模型始终保留')
  assert.ok(models.length === 2)
})

test('hiddenModels：被隐藏的模型不进选择器（云端与 :local 一起隐藏），设置页目录仍列出', async () => {
  const { adapter } = makeAdapter('', { config: { includeLocalModels: true, hiddenModels: ['doubao-auto', 'doubao-image'] } })
  const models = await adapter.listModels('doubao')
  assert.ok(!models.some(m => m.id === 'doubao-auto'), '隐藏的云端模型不应出现')
  assert.ok(!models.some(m => m.id === 'doubao-auto:local'), '隐藏模型的 :local 也不应出现')
  assert.ok(!models.some(m => m.id === 'doubao-image'), '隐藏的创作模型不应出现')
  assert.ok(models.some(m => m.id === 'doubao'), '未隐藏的模型仍保留')
  assert.ok(models.some(m => m.id === 'doubao:local'), '未隐藏模型的 :local 仍保留')
  // 设置页的目录（describeEffectiveCatalog）不过滤，用户仍可重新打开
  const { describeEffectiveCatalog } = await import('../src/discovery.js')
  assert.ok(describeEffectiveCatalog().models.some(m => m.id === 'doubao-auto'))
})

test('resolveModel 给上下文窗口', async () => {
  const { adapter } = makeAdapter('')
  const r = await adapter.resolveModel('doubao', 'doubao')
  assert.equal(r.provider, 'doubao')
  assert.equal(r.id, 'doubao')
  assert.ok(r.context.contextWindow >= 32768)
})

test('stream：普通对话产出 text 块，usage 在 finish 前，finish 最后', async () => {
  const sse = [
    'data: {"message_id":"80000000000000001","patch_op":[{"patch_object":1,"patch_type":1,"patch_value":{"content_block":[{"block_type":10000,"block_id":"blk_test_1","content":{"text_block":{"text":"好"}},"is_finish":false,"patch_type":1}]}}]}',
    '',
  ].join('\n')
  const { adapter } = makeAdapter(sse)
  const chunks = await collect(adapter.stream({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }] }))

  assert.ok(chunks.length >= 4)
  assert.equal(chunks[chunks.length - 1].type, 'finish')
  assert.equal(chunks[chunks.length - 1].reason.kind, 'stop')
  const usageIdx = chunks.findIndex(c => c.type === 'usage')
  const finishIdx = chunks.findIndex(c => c.type === 'finish')
  assert.ok(usageIdx >= 0 && usageIdx < finishIdx, 'usage 必须在 finish 之前')

  // block-start / block-end 成对
  const starts = chunks.filter(c => c.type === 'block-start').map(c => c.index)
  const ends = chunks.filter(c => c.type === 'block-end').map(c => c.index)
  assert.deepEqual(starts, ends, 'block-start 与 block-end 的 index 必须成对')
  // 文本内容完整
  const text = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
  assert.equal(text, '好')
})

test('stream：思考内容产出 reasoning 块', async () => {
  const sse = [
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040,"content":{"text_block":{"text":"想一下"}}}]}}]}',
    '',
    'data: {"message_id":"80000000000000001","patch_op":[{"patch_object":1,"patch_type":1,"patch_value":{"content_block":[{"block_type":10000,"block_id":"blk_test_1","content":{"text_block":{"text":"好"}},"is_finish":false,"patch_type":1}]}}]}',
    '',
  ].join('\n')
  const { adapter } = makeAdapter(sse)
  const chunks = await collect(adapter.stream({ model: 'doubao', messages: [] }))
  assert.ok(chunks.some(c => c.type === 'reasoning-delta'))
  assert.ok(chunks.some(c => c.type === 'block-start' && c.blockType === 'reasoning'))
})

test('stream：工具调用产出 tool-call 块并以 tool-calls 收尾', async () => {
  // 真实帧形态：补丁里的 text_block.text 带 <tool_call> 标记
  const marker = '<tool_call>{"name":"shell","arguments":{"cmd":"ls"}}</tool_call>'
  const sse = [
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":' + JSON.stringify(marker) + '}}}]}}]}',
    '',
  ].join('\n')
  const { adapter } = makeAdapter(sse)
  const chunks = await collect(adapter.stream({
    model: 'doubao',
    messages: [{ role: 'user', content: '列文件' }],
    tools: [{ name: 'shell', description: 'run', parameters: { type: 'object', properties: {} } }],
  }))
  assert.ok(chunks.some(c => c.type === 'tool-call-delta'))
  const last = chunks[chunks.length - 1]
  assert.equal(last.type, 'finish')
  assert.equal(last.reason.kind, 'tool-calls')
  const starts = chunks.filter(c => c.type === 'block-start').map(c => c.index)
  const ends = chunks.filter(c => c.type === 'block-end').map(c => c.index)
  assert.deepEqual(starts, ends)
})

test('stream：风控错误 710022004 抛出可读异常', async () => {
  const sse = 'event: STREAM_ERROR\ndata: {"error_code":710022004,"error_msg":"rate limited"}\n'
  const { adapter } = makeAdapter(sse)
  await assert.rejects(
    () => collect(adapter.stream({ model: 'doubao', messages: [] })),
    /710022004|人机验证/,
  )
})

test('stream：保留后续上游帧里的错误码，不回显内部响应内容', async () => {
  const { adapter } = makeAdapter([
    'data: {"meta":"initial"}',
    'data: {"data":{"error_code":710099999,"error_msg":"internal fixture detail"}}',
    'data: [DONE]',
  ].join('\n'))
  await assert.rejects(
    () => collect(adapter.stream({ model: 'doubao', messages: [] })),
    err => {
      assert.equal(err.code, 'SERVER')
      assert.equal(err.failure?.code, 'SERVER')
      assert.equal(err.engineCode, 'DOUBAO_UPSTREAM_ERROR')
      assert.equal(err.message, '豆包上游返回错误码 710099999。')
      return true
    },
  )
})

test('stream：system 消息被前置进 messages', async () => {
  const { adapter, calls } = makeAdapter('data: [DONE]\n')
  await collect(adapter.stream({
    model: 'doubao',
    system: '你是助手',
    messages: [{ role: 'user', content: 'hi' }],
  }))
  const sent = calls[0].body.messages[0].content_block[0].content.text_block.text
  assert.ok(sent.includes('你是助手'), 'system 应进入请求体')
  assert.ok(sent.includes('hi'))
})

test('stream：未知模型回落到默认模型', async () => {
  const { adapter, calls } = makeAdapter('data: [DONE]\n')
  await collect(adapter.stream({ model: 'not-a-model', messages: [] }))
  assert.ok(calls[0].body, '应仍然发出请求')
})


/* ===== 风控文案：不得混入「没会员」的错误推断 ===== */
test('风控 710022004 不追加工作会员猜测，且有可行动指引', async () => {
  // 工作模式模型 + 明确的风控错误码：只报风控，不能说「账号没开通会员」
  const frame = 'data: {"error_code":710022004,"error_msg":"需要验证"}'
  const { adapter } = makeAdapter(frame, { config: { includeWorkModels: true } })
  await assert.rejects(
    () => collect(adapter.stream({ model: 'doubao-auto', messages: [] })),
    error => {
      assert.ok(!/没开通|需要工作会员额度/.test(error.message), '风控时不应猜没会员')
      assert.match(error.message, /710022004/)
      assert.match(error.message, /人机验证|滑块|冷却/)
      return true
    },
  )
})

test('stream：交替 think/text 块关闭后各自清零累加器', async () => {
  const sse = [
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040,"content":{"text_block":{"text":"思考1"}}}]}}]}',
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"正文1"}}}]}}]}',
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040,"content":{"text_block":{"text":"思考2"}}}]}}]}',
    'data: [DONE]',
  ].join('\n')
  const { adapter } = makeAdapter(sse)
  const chunks = await collect(adapter.stream({ model: 'doubao', messages: [] }))
  const ends = chunks.filter(c => c.type === 'block-end').map(c => c.block)
  assert.deepEqual(ends, [
    { type: 'reasoning', text: '思考1' },
    { type: 'text', text: '正文1' },
    { type: 'reasoning', text: '思考2' },
  ])
})

test('listModels 区分云端与本地双选项，并带 badge 标签', async () => {
  const { adapter } = makeAdapter('', { config: { includeWorkModels: true } })
  const models = await adapter.listModels('doubao')
  const cloud = models.find(m => m.id === 'doubao')
  const local = models.find(m => m.id === 'doubao:local')
  assert.ok(cloud && local)
  assert.equal(cloud.badge?.text?.zh, '云端')
  assert.equal(local.badge?.text?.zh, '本地')
  assert.match(cloud.name, /云端/)
  assert.match(local.name, /本地/)

  const resolvedLocal = await adapter.resolveModel('doubao', 'doubao:local')
  assert.equal(resolvedLocal.id, 'doubao:local')
  assert.match(resolvedLocal.name, /本地/)
  assert.ok(resolvedLocal.context.contextWindow >= 32768)
})

test('circuit.open 保留风控冷却剩余秒数与恢复路径，不被通用 710022004 覆盖', async () => {
  const { createDoubaoEngine } = await import('../src/doubao-engine.js')
  const logs = []
  const engine = createDoubaoEngine({
    config: { defaultModel: 'doubao', directFirst: false, ephemeral: false, minIntervalMs: 0 },
    getIdentity: () => ({ found: false }),
    cookieSource: async () => ({ header: '', source: 'none', ready: false }),
    ensureSigner: async () => ({
      postChat: async () => 'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"已恢复"}}}]}}]}\n\ndata: [DONE]\n',
      cookieHeader: async () => '',
    }),
    log: m => logs.push(m),
  })
  const adapter = createDoubaoAdapter({ config: { defaultModel: 'doubao' }, engine, log: () => {} })

  engine.circuit.trip()
  await assert.rejects(
    () => collect(adapter.stream({ model: 'doubao', messages: [{ role: 'user', content: '什么意思' }] })),
    error => {
      assert.equal(error.code, 'ACCOUNT_RATE_LIMIT')
      assert.equal(error.engineCode, 'DOUBAO_CIRCUIT_OPEN')
      assert.match(error.message, /熔断冷却中/)
      assert.match(error.message, /解除风控冷却/)
      return true
    },
  )
  assert.ok(logs.some(m => m.includes('风控熔断冷却中')), '熔断拦截必须写日志以便排查')

  engine.circuit.reset()
  const chunks = await collect(adapter.stream({ model: 'doubao', messages: [{ role: 'user', content: '什么意思' }] }))
  const text = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
  assert.equal(text, '已恢复')
})

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { CREATIVE_MODELS, MODELS } from '../src/protocol.js'

const TEST_KEY = 'test-gateway-key'

function makeFakeEngine(onStream) {
  return {
    async *streamChat(opts) {
      yield* onStream(opts)
    },
    async chatOnce(opts) {
      let text = ''
      let thinking = ''
      const toolCalls = []
      for await (const ev of onStream(opts)) {
        if (ev.type === 'text') text += ev.text
        else if (ev.type === 'think') thinking += ev.text
        else if (ev.type === 'tool-calls') toolCalls.push(...ev.calls)
      }
      return { text: text.trim(), thinking, toolCalls, model: opts.model, unknownFrames: 0, notes: [] }
    },
  }
}

async function startGateway(t, { engine, key = TEST_KEY, modelIds = [], includeWorkModels = true } = {}) {
  const server = createOpenAIGateway({ engine, key, modelIds, includeWorkModels })
  t.after(() => { server.close(); server.closeAllConnections() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    origin,
    baseV1: origin + '/v1',
    headers: key ? { authorization: 'Bearer ' + key, 'content-type': 'application/json' } : { 'content-type': 'application/json' },
  }
}

test('网关要求有效 engine 且校验回环安全闸门与 API Key', async t => {
  assert.throws(() => createOpenAIGateway({}), /DoubaoEngine/)
  const { origin, baseV1, headers } = await startGateway(t, {
    engine: makeFakeEngine(async function* () { yield { type: 'text', text: 'ok' } }),
  })

  // /health 对本机回环可读，返回模型总数与鉴权标记
  const health = await fetch(origin + '/health')
  assert.equal(health.status, 200)
  const hj = await health.json()
  assert.equal(hj.ok, true)
  const expectedModels = Object.keys(MODELS).length * 2 + Object.keys(CREATIVE_MODELS).length
  assert.equal(hj.models, expectedModels)
  assert.equal(hj.authRequired, true)

  // /v1/models 需要 Key，且拒外部 Origin
  assert.equal((await fetch(baseV1 + '/models')).status, 401)
  assert.equal((await fetch(baseV1 + '/models', { headers: { ...headers, origin: 'https://evil.example' } })).status, 403)

  const listing = await fetch(baseV1 + '/models', { headers })
  assert.equal(listing.status, 200)
  const listJson = await listing.json()
  assert.equal(listJson.data.length, expectedModels)
  assert.ok(listJson.data.some(m => m.id === 'doubao-image' && m.mode === 'cloud'))
  assert.ok(listJson.data.some(m => m.id === 'doubao-video' && m.mode === 'cloud'))
  assert.ok(listJson.data.some(m => m.id === 'muse-image' && m.owned_by === 'muse'))
  assert.ok(listJson.data.every(m => ['doubao', 'muse', 'gpt-image'].includes(m.owned_by) && m.context_window > 0))
  assert.ok(listJson.data.some(m => m.id === 'doubao' && m.mode === 'cloud'))
  assert.ok(listJson.data.some(m => m.id === 'doubao:local' && m.mode === 'local'))
})

test('OpenAI /v1/chat/completions 支持模型别名、非流式工具调用与未知模型 404', async t => {
  const seen = []
  const { baseV1, headers } = await startGateway(t, {
    key: '',
    engine: makeFakeEngine(async function* (opts) {
      seen.push(opts)
      yield { type: 'think', text: '考虑一下' }
      yield { type: 'text', text: '收到' }
      yield { type: 'tool-calls', calls: [{ id: 'call_1', type: 'function', function: { name: 'shell', arguments: '{"cmd":"pwd"}' } }] }
    }),
  })

  assert.equal((await fetch(baseV1 + '/chat/completions', {
    method: 'POST', headers, body: JSON.stringify({ model: 'gpt-nonexistent', messages: [{ role: 'user', content: 'hi' }] }),
  })).status, 404)

  const res = await fetch(baseV1 + '/chat/completions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: 'doubao-pro-chat',
      reasoning_effort: 'high',
      tools: [{ type: 'function', function: { name: 'shell', parameters: { type: 'object' } } }],
      messages: [{ role: 'developer', content: 'sys' }, { role: 'user', content: 'hi' }],
    }),
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(seen[0].model, 'doubao')
  assert.equal(seen[0].messages[0].role, 'system')
  assert.equal(seen[0].reasoningEffort, 'high')
  assert.equal(body.model, 'doubao-pro-chat')
  assert.equal(body.choices[0].message.content, '收到')
  assert.equal(body.choices[0].message.reasoning_content, '考虑一下')
  assert.equal(body.choices[0].message.tool_calls[0].function.name, 'shell')
  assert.equal(body.choices[0].finish_reason, 'tool_calls')
})

test('OpenAI /v1/chat/completions 真实分块转发 SSE、usage 与上游错误', async t => {
  let failNext = false
  const { baseV1, headers } = await startGateway(t, {
    engine: makeFakeEngine(async function* () {
      yield { type: 'think', text: '思' }
      await new Promise(r => setTimeout(r, 15))
      if (failNext) throw Object.assign(new Error('710022004 风控'), { code: 'DOUBAO_UPSTREAM_ERROR' })
      yield { type: 'text', text: '答' }
    }),
  })

  const streamRes = await fetch(baseV1 + '/chat/completions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: 'doubao-auto',
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: 'hi' }],
    }),
  })
  assert.equal(streamRes.status, 200)
  assert.match(streamRes.headers.get('content-type'), /^text\/event-stream/)
  const text = await streamRes.text()
  assert.match(text, /"reasoning_content":"思"/)
  assert.match(text, /"content":"答"/)
  assert.match(text, /"finish_reason":"stop"/)
  assert.match(text, /"usage":\{"prompt_tokens":[1-9]\d*,"completion_tokens":[1-9]\d*,"total_tokens":[1-9]\d*/)
  assert.match(text, /"reasoning_tokens":1/)
  assert.match(text, /data: \[DONE\]/)

  failNext = true
  const errRes = await fetch(baseV1 + '/chat/completions', {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: 'doubao-auto', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })
  const errText = await errRes.text()
  assert.match(errText, /710022004 风控/)
  assert.match(errText, /data: \[DONE\]/)
})

test('Anthropic /v1/messages 支持 x-api-key、工具历史翻译与 SSE 输出', async t => {
  const seen = []
  const { baseV1 } = await startGateway(t, {
    engine: makeFakeEngine(async function* (opts) {
      seen.push(opts)
      yield { type: 'think', text: '先查' }
      yield { type: 'text', text: '完成' }
      yield { type: 'tool-calls', calls: [{ id: 'toolu_1', type: 'function', function: { name: 'read', arguments: '{"path":"a.txt"}' } }] }
    }),
  })

  const anthropicHeaders = { 'x-api-key': TEST_KEY, 'content-type': 'application/json' }
  const payload = {
    model: 'deepseek-v4.1-flash',
    system: [{ type: 'text', text: '系统指令' }],
    thinking: { type: 'enabled' },
    tools: [{ name: 'read', description: 'read file', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: '读文件' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_prev', name: 'read', input: { path: 'x' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_prev', content: '文件内容' }] },
    ],
  }

  // 非流式
  const jsonRes = await fetch(baseV1 + '/messages', { method: 'POST', headers: anthropicHeaders, body: JSON.stringify(payload) })
  assert.equal(jsonRes.status, 200)
  const msg = await jsonRes.json()
  assert.equal(seen[0].system, '系统指令')
  assert.equal(seen[0].reasoningEffort, 'high')
  assert.equal(seen[0].messages.some(m => m.role === 'tool' && m.content.includes('文件内容')), true)
  assert.equal(msg.stop_reason, 'tool_use')
  assert.equal(msg.content[0].type, 'thinking')
  assert.equal(msg.content[1].type, 'text')
  assert.deepEqual(msg.content[2], { type: 'tool_use', id: 'toolu_1', name: 'read', input: { path: 'a.txt' } })

  // 流式
  const sseRes = await fetch(baseV1 + '/messages', {
    method: 'POST',
    headers: anthropicHeaders,
    body: JSON.stringify({ ...payload, stream: true }),
  })
  assert.equal(sseRes.status, 200)
  const sseText = await sseRes.text()
  assert.match(sseText, /event: message_start/)
  assert.match(sseText, /event: content_block_start/)
  assert.match(sseText, /"thinking":"先查"/)
  assert.match(sseText, /"text":"完成"/)
  assert.match(sseText, /"partial_json":"\{\\"path\\":\\"a\.txt\\"\}"/)
  assert.match(sseText, /event: message_delta/)
  assert.match(sseText, /event: message_stop/)

  // :local 模型向引擎透传 executionMode: 'local'
  const localRes = await fetch(baseV1 + '/messages', {
    method: 'POST',
    headers: anthropicHeaders,
    body: JSON.stringify({ ...payload, model: 'doubao:local', stream: false }),
  })
  assert.equal(localRes.status, 200)
  assert.equal(seen.at(-1).model, 'doubao')
  assert.equal(seen.at(-1).executionMode, 'local')
})

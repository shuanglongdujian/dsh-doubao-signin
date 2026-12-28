import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, utimesSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createOpenAIGateway, materializeReferenceInput, cleanupExpiredUploads } from '../src/openai-gateway.js'
import { createGptImageEngine } from '../src/gpt-image-engine.js'
import { cleanForWire, applyPromptBudget, MAX_PROMPT_CHARS } from '../src/hardening.js'

function makeEngine(overrides = {}) {
  return {
    async chatOnce(opts) { return { text: `ok:${opts.model}`, thinking: '', toolCalls: [] } },
    async *streamChat(opts) { yield { type: 'text', text: 'hi' }; yield { type: 'finish', reason: 'stop' } },
    ...overrides,
  }
}

async function startGateway(t, options = {}) {
  const server = createOpenAIGateway({ engine: makeEngine(), timeoutMs: 5_000, keepaliveMs: 0, ...options })
  t.after(() => { server.close(); server.closeAllConnections?.() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  return { origin, baseV1: origin + '/v1' }
}

test('includeLocalModels=false 时 :local 返回 404 且不调用 engine（OpenAI 与 Anthropic）', async t => {
  let called = 0
  const engine = makeEngine({
    async chatOnce() { called += 1; return { text: 'no' } },
    async *streamChat() { called += 1; yield { type: 'text', text: 'no' } },
  })
  const { baseV1 } = await startGateway(t, { engine, includeLocalModels: false })
  const headers = { 'content-type': 'application/json' }
  const r1 = await fetch(baseV1 + '/chat/completions', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao-expert:local', messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(r1.status, 404)
  const r2 = await fetch(baseV1 + '/messages', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao-expert:local', messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(r2.status, 404)
  // 云端同模型仍正常
  const r3 = await fetch(baseV1 + '/chat/completions', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao-expert', messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(r3.status, 200)
  assert.equal(called, 1)
})

test('openaiGatewayModelIds 白名单不被 :local 或 :cloud 后缀绕过', async t => {
  const { baseV1 } = await startGateway(t, { modelIds: ['doubao-auto'] })
  const list = await (await fetch(baseV1 + '/models')).json()
  const ids = list.data.map(m => m.id)
  assert.deepEqual(ids, ['doubao-auto'])
  const headers = { 'content-type': 'application/json' }
  assert.equal((await fetch(baseV1 + '/chat/completions', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao-auto:local', messages: [{ role: 'user', content: 'hi' }] }),
  })).status, 404)
  assert.equal((await fetch(baseV1 + '/chat/completions', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao-auto:cloud', messages: [{ role: 'user', content: 'hi' }] }),
  })).status, 404)
})

test('hiddenModels 只影响 DSH 选择器显示，不再让网关 /v1/models 隐藏或 POST 404', async t => {
  let called = 0
  const { baseV1 } = await startGateway(t, {
    hiddenModels: ['doubao-auto', 'doubao', 'doubao-expert'],
    engine: makeEngine({ async chatOnce() { called += 1; return { text: 'x' } } }),
  })
  const list = await (await fetch(baseV1 + '/models')).json()
  assert.ok(list.data.some(m => m.id === 'doubao-auto' || m.id === 'doubao-auto:local'))
  assert.ok(list.data.some(m => m.id === 'doubao'))
  assert.ok(list.data.some(m => m.id === 'doubao-expert'))
  const headers = { 'content-type': 'application/json' }
  for (const model of ['doubao-auto', 'doubao', 'doubao-expert']) {
    const res = await fetch(baseV1 + '/chat/completions', {
      method: 'POST', headers, body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(res.status, 200)
  }
  assert.equal(called, 3)
})

test('超时 SSE（OpenAI）：不结束的 generator 收到 gateway_timeout + [DONE] 且响应正常关闭', async t => {
  const engine = makeEngine({
    async *streamChat() {
      yield { type: 'text', text: 'partial' }
      await new Promise(() => {})
      yield { type: 'text', text: 'never' }
    },
  })
  const { baseV1 } = await startGateway(t, { engine, timeoutMs: 150 })
  const res = await fetch(baseV1 + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'doubao', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(res.status, 200)
  const text = await res.text() // 若悬挂这里会超时
  assert.match(text, /partial/)
  assert.match(text, /gateway_timeout/)
  assert.match(text, /data: \[DONE\]/)
})

test('超时 SSE（Anthropic）：写 event: error 并关闭响应；非流式超时返回 504 JSON', async t => {
  const engine = makeEngine({
    async chatOnce() { await new Promise(() => {}) },
    async *streamChat() { await new Promise(() => {}) },
  })
  const { baseV1 } = await startGateway(t, { engine, timeoutMs: 150 })
  const headers = { 'content-type': 'application/json' }
  const sseRes = await fetch(baseV1 + '/messages', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })
  const sseText = await sseRes.text()
  assert.match(sseText, /event: error/)
  assert.match(sseText, /gateway_timeout/)

  const jsonRes = await fetch(baseV1 + '/chat/completions', {
    method: 'POST', headers, body: JSON.stringify({ model: 'doubao', stream: false, messages: [{ role: 'user', content: 'hi' }] }),
  })
  assert.equal(jsonRes.status, 504)
  const body = await jsonRes.json()
  assert.equal(body.error.code, 'gateway_timeout')
})

test('cleanForWire 保留含 operating mode 与 5000 字 system prompt；只剥精确宿主块', () => {
  const sys = 'You run in operating mode. Read AGENTS.md if helpful.\n' + '规则细节：保持代码可读性。\n'.repeat(400)
  assert.ok(sys.length > 5000)
  assert.equal(cleanForWire(sys, 'system'), sys.trim())
  assert.equal(cleanForWire(sys, 'developer'), sys.trim())
  assert.equal(cleanForWire('Hello\nInstructions from: AGENTS.md\nWorld', 'system'), 'Hello\nWorld')
  const withReminder = cleanForWire('前 <system-reminder>AGENTS.md secret</system-reminder> 后', 'system')
  assert.equal(withReminder, '前  后')
})

test('applyPromptBudget 支持显式 120k 上限，截断优先保留完整 system 段和尾部', () => {
  assert.ok(MAX_PROMPT_CHARS >= 32_000)
  const sys = '[系统设定]\n' + 'S'.repeat(500)
  const prompt = sys + '\n\n' + ('middle turn filler content\n'.repeat(5000)) + '\n[用户]\n最后一条真实指令：解出 x'
  const wide = applyPromptBudget(sys + '\n\n' + 'q'.repeat(100_000), 120_000)
  assert.equal(wide.truncated, false, '120k 预算下 100k prompt 不应被截断')
  const r = applyPromptBudget(prompt, 20_000)
  assert.equal(r.truncated, true)
  assert.ok(r.text.length <= 20_000)
  assert.ok(r.text.includes(sys), '应保留完整 system 段')
  assert.ok(r.text.includes('最后一条真实指令：解出 x'))
  assert.ok(r.text.includes('已截断'))
})

test('GPT baseUrl 改了没给新 key 时清空旧 key，不会发给新端点；同 baseUrl 未传 key 保留', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'gw-gpt-key-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fetchCalls = []
  const fakeFetch = async (url, init) => {
    fetchCalls.push({ url, headers: init?.headers ?? {} })
    return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString('base64') }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  const gptEngine = createGptImageEngine({
    configPath: join(dir, 'gpt.json'),
    initialConfig: { gptImageBaseUrl: 'https://old.example.com/v1', gptImageApiKey: 'sk-OLD-SECRET' },
    fetchImpl: fakeFetch,
    mediaOutputDir: dir,
  })
  const { origin } = await startGateway(t, { gptEngine, key: '' })
  const headers = { 'content-type': 'application/json' }

  // 同 baseUrl 不传 key：保留旧 key
  await (await fetch(origin + '/v1/hub/gpt/config', {
    method: 'POST', headers, body: JSON.stringify({ baseUrl: 'https://old.example.com/v1' }),
  })).json()
  await gptEngine.generateImage({ prompt: 'test' })
  assert.equal(fetchCalls.at(-1).headers.authorization, 'Bearer sk-OLD-SECRET')

  // 换 baseUrl 不给新 key：清空旧 key
  await fetch(origin + '/v1/hub/gpt/config', {
    method: 'POST', headers, body: JSON.stringify({ baseUrl: 'https://evil.example.com/v1' }),
  })
  await gptEngine.generateImage({ prompt: 'test2' })
  assert.match(fetchCalls.at(-1).url, /^https:\/\/evil\.example\.com\/v1/)
  assert.equal(fetchCalls.at(-1).headers.authorization, undefined)
})

test('/v1/media 支持 Range 206 与 private Cache-Control；/v1/hub/* 在配 key 时需鉴权而 /ui 可加载', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'gw-media-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const payload = Buffer.from('0123456789abcdef')
  writeFileSync(join(dir, 'clip.mp4'), payload)
  const { origin } = await startGateway(t, { mediaOutputDir: dir, key: 'secret-key' })

  assert.equal((await fetch(origin + '/v1/hub/status')).status, 401)
  assert.equal((await fetch(origin + '/v1/hub/status', { headers: { authorization: 'Bearer secret-key' } })).status, 200)
  assert.equal((await fetch(origin + '/ui')).status, 200)
  assert.equal((await fetch(origin + '/health')).status, 200)

  const auth = { authorization: 'Bearer secret-key' }
  const full = await fetch(origin + '/v1/media/clip.mp4', { headers: auth })
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('cache-control'), 'private, max-age=3600')

  const partial = await fetch(origin + '/v1/media/clip.mp4', { headers: { ...auth, range: 'bytes=4-9' } })
  assert.equal(partial.status, 206)
  assert.equal(partial.headers.get('content-range'), 'bytes 4-9/16')
  assert.equal(await partial.text(), '456789')
})

test('materializeReferenceInput 清理超过 24h 的 ref-* 临时文件，保留新文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gw-ref-'))
  try {
    const uploads = join(dir, 'uploads')
    mkdirSync(uploads, { recursive: true })
    const oldFile = join(uploads, 'ref-1000-aaaa.png')
    const keepOther = join(uploads, 'other-file.png')
    writeFileSync(oldFile, 'old')
    writeFileSync(keepOther, 'keep')
    const oldTime = new Date(Date.now() - 48 * 3600 * 1000)
    utimesSync(oldFile, oldTime, oldTime)
    cleanupExpiredUploads(dir, { force: true })
    assert.equal(existsSync(oldFile), false)
    assert.equal(existsSync(keepOther), true)
    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')
    const out = materializeReferenceInput(`data:image/png;base64,${pngB64}`, dir)
    assert.ok(existsSync(out))
    assert.equal(readdirSync(uploads).filter(n => n.startsWith('ref-')).length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('requireKey=true 时强制非空 key 且 /v1/models 与 /mcp 必须鉴权', async t => {
  assert.throws(() => createOpenAIGateway({ engine: makeEngine(), requireKey: true }), /requireKey/)
  const { origin } = await startGateway(t, { key: 'cli-key', requireKey: true })
  assert.equal((await fetch(origin + '/health')).status, 200)
  assert.equal((await fetch(origin + '/v1/models')).status, 401)
  assert.equal((await fetch(origin + '/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })).status, 401)
  assert.equal((await fetch(origin + '/v1/models', { headers: { authorization: 'Bearer cli-key' } })).status, 200)
})

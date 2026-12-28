/**
 * engine-fixes.test.js —— 引擎 / 适配器 / 直连 / 签名 / 账号池 / 签到 修复项离线测试。
 *
 * 全部使用本地 mock、自定义 ReadableStream 或 127.0.0.1 本地 HTTP 服务；
 * 绝不向豆包 / Muse 发起真实请求，也不打印任何凭据值。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { createDoubaoEngine, classifyDoubaoLlmFailure, toLlmFailureError } from '../src/doubao-engine.js'
import { directChatStream, directPostJson, REQUIRED_COOKIE_NAMES } from '../src/direct.js'
import { runToolLocalResponder } from '../src/tool-local.js'
import { ClientSigner } from '../src/signer.js'
import {
  addAccount, clearAccountCooldowns, markAccountFailed, markAccountOk,
  pickAccount, preferAccount, setAccountEnabled, withAccountFailover,
} from '../src/account-pool.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FULL_COOKIE = REQUIRED_COOKIE_NAMES.map(n => `${n}=ok`).join('; ')
const VALID_IDENTITY = {
  found: true,
  identity: { deviceId: '7000000000000000001', fp: 'verify_7000000000000000001', webId: '7000000000000000001' },
}
const HOST_DEFAULT_RETRYABLE = new Set([
  'EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'MALFORMED_RESPONSE', 'QUOTA', 'RATE_LIMIT',
  'SERVER', 'STREAM_CLOSED', 'TIMEOUT', 'TRANSPORT',
])

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-fixes-'))
after(() => {
  clearAccountCooldowns()
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function assertHostFailure(err, expectedCode) {
  assert.ok(err instanceof Error)
  assert.ok(Object.prototype.hasOwnProperty.call(err, 'code'), 'code 必须是 own 属性')
  assert.ok(Object.prototype.hasOwnProperty.call(err, 'failure'), 'failure 必须是 own 属性')
  assert.equal(err.code, expectedCode)
  assert.equal(err.failure.code, err.code)
  assert.ok(typeof err.failure.message === 'string' && err.failure.message.length > 0)
}

/* ==================== 1. 宿主 LLM 失败分类 ==================== */

test('toLlmFailureError：分类码、own failure 快照与 retryableCodes 对齐', () => {
  const cases = [
    [Object.assign(new Error('请求超时'), { name: 'TimeoutError', code: 'ETIMEDOUT' }), 'TIMEOUT', true],
    [Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), 'TRANSPORT', true],
    [new Error('fetch failed'), 'TRANSPORT', true],
    [Object.assign(new Error('上游 503'), { status: 503 }), 'SERVER', true],
    [Object.assign(new Error('上游失败'), { code: 'DOUBAO_UPSTREAM_ERROR' }), 'SERVER', true],
    [Object.assign(new Error('访问频繁 710022002'), { code: '710022002' }), 'RATE_LIMIT', true],
    [new Error('空响应'), 'EMPTY_RESPONSE', true],
    [Object.assign(new Error('not login 710012001'), { code: 'DOUBAO_UPSTREAM_ERROR', upstreamCode: '710012001' }), 'ACCOUNT_SIGN_IN_REQUIRED', false],
    [Object.assign(new Error('710022004 风控'), { code: 'DOUBAO_RISK_VERIFY' }), 'ACCOUNT_RATE_LIMIT', false],
  ]
  for (const [err, expected, hostDefaultRetry] of cases) {
    const out = toLlmFailureError(err)
    assertHostFailure(out, expected)
    assert.equal(HOST_DEFAULT_RETRYABLE.has(out.code), hostDefaultRetry, `${expected} 重试属性不符合预期`)
  }

  // 710022004 / ACCOUNT_RATE_LIMIT 不在适配器与宿主默认可重试码中
  const adapter = createDoubaoAdapter({ engine: { async *streamChat() {}, async chatOnce() { return { text: '' } } } })
  const policy = adapter.providerRetryPolicy('doubao')
  assert.equal(policy.retryableCodes.includes('ACCOUNT_RATE_LIMIT'), false)
  assert.equal(HOST_DEFAULT_RETRYABLE.has('ACCOUNT_RATE_LIMIT'), false)
  assert.equal(policy.retryableCodes.includes('RATE_LIMIT'), false, 'RATE_LIMIT 不进自动重试集以防加深风控')
  assert.ok(policy.retryableCodes.includes('STREAM_CLOSED'))

  // 调用方主动取消 -> ABORTED，而不是 TIMEOUT
  const ctrl = new AbortController()
  ctrl.abort(new Error('user stop'))
  const aborted = toLlmFailureError(new Error('aborted'), ctrl.signal)
  assertHostFailure(aborted, 'ABORTED')
})

/* ==================== 2. 适配器 usage 与 doubao-smart 归类 ==================== */

test('adapter.stream：交替 think/text 关闭块后估算 usage.outputTokens > 0', async () => {
  const sse = [
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040,"content":{"text_block":{"text":"先思考一下这个问题"}}}]}}]}',
    '',
    'data: {"message_id":"80000000000000001","patch_op":[{"patch_object":1,"patch_type":1,"patch_value":{"content_block":[{"block_type":10000,"block_id":"b1","content":{"text_block":{"text":"第一段回答内容，长度足够统计。"}},"is_finish":false,"patch_type":1}]}}]}',
    '',
    'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10040,"content":{"text_block":{"text":"再补充一点推理过程"}}}]}}]}',
    '',
    'data: {"message_id":"80000000000000002","patch_op":[{"patch_object":1,"patch_type":1,"patch_value":{"content_block":[{"block_type":10000,"block_id":"b2","content":{"text_block":{"text":"第二段回答收尾。"}},"is_finish":false,"patch_type":1}]}}]}',
    '',
    'data: [DONE]',
    '',
  ].join('\n')
  const adapter = createDoubaoAdapter({
    config: { defaultModel: 'doubao', directFirst: false, ephemeral: false },
    getIdentity: () => ({ found: false }),
    ensureSigner: async () => ({ async postChatStream() { return { stream: (async function* () { yield sse })() } } }),
    log: () => {},
  })
  const chunks = []
  for await (const c of adapter.stream({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }] })) chunks.push(c)
  const usageChunk = chunks.find(c => c.type === 'usage')
  assert.ok(usageChunk, '应输出 usage 块')
  assert.ok(usageChunk.usage.outputTokens > 0, `outputTokens 应大于 0，实际 ${usageChunk.usage.outputTokens}`)
  assert.ok(usageChunk.usage.reasoningTokens > 0 || usageChunk.usage.outputTokens > 0)
})

test('adapter.listModels/resolveModel：doubao-smart 归对话、模态一致、不重复；includeWorkModels=false 兼容旧契约', async () => {
  const make = cfg => createDoubaoAdapter({
    config: cfg,
    engine: { async *streamChat() {}, async chatOnce() { return { text: 'ok' } } },
  })
  const full = await make({}).listModels('doubao')
  const smartItems = full.filter(m => m.id === 'doubao-smart')
  assert.equal(smartItems.length, 1, 'doubao-smart 只出现一次')
  assert.equal(smartItems[0].badge?.text?.zh, '省流')
  assert.deepEqual(smartItems[0].inputModalities, ['text'])
  assert.ok(!full.some(m => m.id === 'doubao-smart:local'), '不为 doubao-smart 生成 :local')

  const resolved = await make({}).resolveModel('doubao', 'doubao-smart')
  assert.deepEqual(resolved.inputModalities, ['text'])

  const chatOnly = await make({ includeWorkModels: false }).listModels('doubao')
  assert.equal(chatOnly.length, 2)
  assert.deepEqual(chatOnly.map(m => m.id).sort(), ['doubao', 'doubao-expert'])
})

test('adapter.stream 错误出口带宿主标准 code/failure 快照', async () => {
  const sse = 'data: {"data":{"error_code":710099999,"error_msg":"internal"}}\n\ndata: [DONE]\n'
  const adapter = createDoubaoAdapter({
    config: { defaultModel: 'doubao', directFirst: false, ephemeral: false },
    getIdentity: () => ({ found: false }),
    ensureSigner: async () => ({ async postChatStream() { return { stream: (async function* () { yield sse })() } } }),
    log: () => {},
  })
  await assert.rejects(async () => {
    for await (const _ of adapter.stream({ model: 'doubao', messages: [] })) void _
  }, err => {
    assertHostFailure(err, 'SERVER')
    assert.equal(err.message, '豆包上游返回错误码 710099999。')
    return true
  })
})

/* ==================== 3. 引擎超时、主动取消、Pacer 锁释放 ==================== */

function hangingFetch(onSignal) {
  return (url, init = {}) => new Promise((resolve, reject) => {
    onSignal?.(init.signal)
    const sig = init.signal
    const fail = () => reject(sig.reason ?? Object.assign(new Error('aborted'), { name: 'AbortError' }))
    if (sig?.aborted) return fail()
    sig?.addEventListener('abort', fail, { once: true })
  })
}

function makeDirectEngine(extra = {}, deps = {}) {
  return createDoubaoEngine({
    config: {
      ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0,
      listEnabledAccounts: undefined, ...extra,
    },
    listAccounts: () => [],
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    getIdentity: () => VALID_IDENTITY,
    ensureSigner: async () => { throw new Error('测试中禁止启动 CDP 签名') },
    log: () => {},
    ...deps,
  })
}

test('引擎 streamChat/chatOnce：超时映射 TIMEOUT、用户主动取消映射 ABORTED', async () => {
  // 1) 超时（非原生无痕走 /chat/completion，首包 fetch 挂起直到 signal abort）
  const timeoutEngine = makeDirectEngine({ timeoutMs: 60 })
  await assert.rejects(
    () => timeoutEngine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 60 }),
    err => { assertHostFailure(err, 'TIMEOUT'); return true },
  )

  // 2) 用户主动取消（即使 timeoutMs 很长也应立刻 ABORTED）
  const userEngine = makeDirectEngine({ timeoutMs: 60_000 })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error('user cancelled')), 30)
  try {
    await assert.rejects(
      () => userEngine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }], signal: ctrl.signal }),
      err => { assertHostFailure(err, 'ABORTED'); return true },
    )
  } finally {
    clearTimeout(timer)
  }
})

test('引擎 Pacer 可取消且迟到 release 立即调用不泄漏', async () => {
  let pendingResolve
  let releaseCalls = 0
  const fakePacer = {
    begin() {
      return new Promise(resolve => { pendingResolve = resolve })
    },
  }
  const engine = makeDirectEngine({}, { pacer: fakePacer })
  const ctrl = new AbortController()
  const p = (async () => {
    for await (const _ of engine.streamChat({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }], signal: ctrl.signal })) void _
  })()
  const assertion = assert.rejects(p, err => { assertHostFailure(err, 'ABORTED'); return true })
  await new Promise(r => setTimeout(r, 20))
  ctrl.abort(new Error('cancel while pacer queued'))
  await assertion

  // 取消后才轮到锁：release 必须立刻被执行，防后续请求死锁
  let lateReleaseCalled = 0
  pendingResolve?.(() => { lateReleaseCalled += 1 })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(lateReleaseCalled, 1, '迟到的 pacer release 必须被立即调用')
  assert.equal(releaseCalls, 0)
})

/* ==================== 4. 原生无痕 SSE 错误码与立即失败 ==================== */

test('原生无痕 /samantha SSE 携带 710012001 立即抛出 ACCOUNT_SIGN_IN_REQUIRED（不等 EOF）', async () => {
  const encoder = new TextEncoder()
  let cancelCalled = 0
  let pullsAfterError = 0
  const fetchImpl = async () => new Response(new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(encoder.encode('data: {"code":710012001,"message":"not login"}\n\n'))
    },
    pull() {
      pullsAfterError += 1
      // 如果代码不立即抛出，就会继续 pull 并挂住直到超时
      return new Promise(() => {})
    },
    cancel() { cancelCalled += 1 },
  }), { status: 200 })

  const engine = makeDirectEngine({ ephemeral: true, timeoutMs: 2_000 }, { fetchImpl })
  const startedAt = Date.now()
  await assert.rejects(
    () => engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 2_000 }),
    err => { assertHostFailure(err, 'ACCOUNT_SIGN_IN_REQUIRED'); return true },
  )
  assert.ok(Date.now() - startedAt < 1800, '应在超时前立即失败而不是等 EOF/超时（留出并发跑测的 CPU 调度余量）')
  // ReadableStream 内部会预取（highWaterMark 默认 1），因此用“返回首块后不再产出新块”的计数判断没有继续消费后续流：
  // 若代码等 EOF，就会卡在 pull 永不 resolve 直到 2000ms 超时并拿到 TIMEOUT（上面 assertHostFailure 已验证非 TIMEOUT）
  assert.ok(cancelCalled >= 1, '提前退出应取消底层 reader')
})

test('普通 /chat/completion SSE 中途 710012001 立即抛出且 reader.cancel 被调用', async () => {
  const encoder = new TextEncoder()
  let cancelCalled = 0
  const fetchImpl = async () => new Response(new ReadableStream({
    start(ctrl) {
      // 先给足够长正文让首包预读通过（含 text_block），再发 710012001 错误帧且不结束流
      const textBlock = 'x'.repeat(2100)
      ctrl.enqueue(encoder.encode(`data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"${textBlock}"}}}]}}]}\n\n`))
      ctrl.enqueue(encoder.encode('data: {"error_code":710012001,"error_msg":"not login"}\n\n'))
    },
    pull() { return new Promise(() => {}) },
    cancel() { cancelCalled += 1 },
  }), { status: 200 })

  const engine = makeDirectEngine({ ephemeral: false, timeoutMs: 2_000 }, { fetchImpl })
  await assert.rejects(
    () => engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 2_000 }),
    err => { assertHostFailure(err, 'ACCOUNT_SIGN_IN_REQUIRED'); return true },
  )
  assert.ok(cancelCalled >= 1)
})

/* ==================== 5. direct.js 取消 reader 与超时 ==================== */

test('directChatStream：消费者提前 break 触发底层 reader.cancel()', async () => {
  let cancelled = 0
  const encoder = new TextEncoder()
  const fetchImpl = async () => new Response(new ReadableStream({
    start(ctrl) {
      const t = '正文内容 '.repeat(120)
      ctrl.enqueue(encoder.encode(`data: {"text_block":{"text":"${t}"}}\n\n`))
    },
    pull() { return new Promise(() => {}) },
    cancel() { cancelled += 1 },
  }), { status: 200 })

  const res = await directChatStream({
    body: { messages: [] }, identity: VALID_IDENTITY.identity, getCookie: async () => FULL_COOKIE, fetchImpl,
  })
  assert.equal(res.ok, true)
  for await (const chunk of res.stream) {
    assert.ok(chunk.length > 0)
    break
  }
  assert.equal(cancelled, 1, '提前 break 必须 cancel 底层 reader')
})

test('directPostJson / directChatStream：timeoutMs 生效抛出 TimeoutError，主动取消抛 ABORTED', async () => {
  await assert.rejects(
    directPostJson({
      path: '/im/test', body: {}, identity: VALID_IDENTITY.identity, getCookie: async () => FULL_COOKIE,
      timeoutMs: 40, fetchImpl: hangingFetch(),
    }),
    err => err?.name === 'TimeoutError' && err?.code === 'ETIMEDOUT',
  )

  const ctrl = new AbortController()
  setTimeout(() => ctrl.abort(new Error('bye')), 20)
  await assert.rejects(
    directChatStream({
      body: {}, identity: VALID_IDENTITY.identity, getCookie: async () => FULL_COOKIE,
      signal: ctrl.signal, timeoutMs: 5_000, fetchImpl: hangingFetch(),
    }),
    err => err?.name === 'AbortError' && err?.code === 'ABORTED',
  )
})

/* ==================== 6. tool-local 收尾补查与可中断 sleep ==================== */

test('runToolLocalResponder：isStreamDone 且 seq=0 仍做收尾补查并受 maxPostStreamPolls 限制', async () => {
  let polls = 0
  await runToolLocalResponder({
    uniqueKey: 'uk', deviceId: 'dev1',
    isStreamDone: () => true,
    pollIntervalMs: 5,
    maxPostStreamPolls: 3,
    postJson: async () => { polls += 1; return { ok: true, data: { code: 0, data: { msgs: [] } } } },
  })
  assert.equal(polls, 3, '应恰好做 maxPostStreamPolls 次补查，不因 seq===0 提前退出')

  const ctrl = new AbortController()
  let abortedPolls = 0
  const start = Date.now()
  await runToolLocalResponder({
    uniqueKey: 'uk', deviceId: 'dev1',
    isStreamDone: () => false,
    signal: ctrl.signal,
    pollIntervalMs: 10_000,
    postJson: async () => {
      abortedPolls += 1
      setTimeout(() => ctrl.abort(), 20)
      return { ok: true, data: { code: 0, data: { msgs: [] } } }
    },
  })
  assert.equal(abortedPolls, 1)
  assert.ok(Date.now() - start < 1000, 'sleep 应被 signal abort 立即唤醒')
})

/* ==================== 7. account-pool 内存冷却与换号去重 ==================== */

test('account-pool：失败冷却跳过（含 preferred 与全冷却兜底）、markAccountOk 清除、failover 不重复试号', async t => {
  const prevHome = process.env.DSH_HOME
  const home = fs.mkdtempSync(path.join(tmpRoot, 'pool-'))
  process.env.DSH_HOME = home
  clearAccountCooldowns()
  t.after(() => {
    clearAccountCooldowns()
    process.env.DSH_HOME = prevHome
  })

  const seed = (label, dirName) => addAccount({
    label, dirName,
    cookies: [
      { name: 'sessionid', value: 'v-' + dirName },
      { name: 'sessionid_ss', value: 'v-' + dirName },
      { name: 'sid_tt', value: 'v-' + dirName },
      { name: 'uid_tt', value: 'u-' + dirName },
    ],
  })
  const a = seed('A', 'a1')
  const b = seed('B', 'b1')
  assert.ok(a?.id && b?.id)
  preferAccount(a.id)

  markAccountFailed(a.id, 'auth 710012001', false)
  const picked = pickAccount([a, b])
  assert.equal(picked?.id, b.id, 'preferred 在冷却中时应跳过选非冷却账号')

  // 全冷却兜底：选冷却结束最早者（此处只有 a、b 均冷却，a 的冷却到期更早或较晚只要求返回非空且仍在列表中）
  markAccountFailed(b.id, 'timeout', false)
  const fallback = pickAccount([a, b])
  assert.ok(fallback && [a.id, b.id].includes(fallback.id))

  markAccountOk(a.id)
  assert.equal(pickAccount([a, b])?.id, a.id, 'markAccountOk 应立即解除冷却')

  // withAccountFailover：auth 失败换号，每个账号最多调用一次
  markAccountOk(b.id)
  const calls = []
  const res = await withAccountFailover({
    accounts: [{ ...a, enabled: true }, { ...b, enabled: true }],
    call: async (_cookie, account) => {
      calls.push(account.id)
      return { ok: false, kind: 'auth', message: 'expired' }
    },
  })
  assert.equal(res.ok, false)
  assert.deepEqual([...calls].sort(), [a.id, b.id].sort(), '两个账号各试一次且不重复')
})

/* ==================== 8. signer：HttpOnly cookie、提前取消与 postJson signal ==================== */

function fakeReadyEvaluate(expr) {
  if (expr.includes('readyState')) {
    return JSON.stringify({ href: 'https://www.doubao.com/chat/', readyState: 'complete', composer: true, bodyLen: 500 })
  }
  if (expr.includes('localStorage')) {
    return JSON.stringify({ fp: 'verify_123', webId: '123' })
  }
  if (expr.includes('__tea_cache_tokens') || expr.includes('s_v_web_id')) {
    return JSON.stringify({ fp: 'verify_123', webId: '123' })
  }
  return true
}

test('signer.cookieHeader：用 Network.getCookies 读取 HttpOnly sessionid；缺失 sessionid 拒绝返回残缺串', async () => {
  const signer = new ClientSigner()
  signer.conn = {
    isOpen: true,
    async call(method) {
      if (method === 'Network.getCookies') {
        return { cookies: [{ name: 'sessionid', value: 'http-only-val' }, { name: 'uid_tt', value: 'u1' }] }
      }
      return {}
    },
    async evaluate(expr) {
      if (expr === 'document.cookie') return 'uid_tt=u1'
      return fakeReadyEvaluate(expr)
    },
  }
  const header = await signer.cookieHeader()
  assert.ok(/sessionid=http-only-val/.test(header))
  assert.ok(/uid_tt=u1/.test(header))

  signer.conn = {
    isOpen: true,
    async call(method) {
      if (method === 'Network.getCookies') return { cookies: [{ name: 'uid_tt', value: 'u1' }] }
      return {}
    },
    async evaluate(expr) {
      if (expr === 'document.cookie') return 'uid_tt=u1'
      return fakeReadyEvaluate(expr)
    },
  }
  await assert.rejects(() => signer.cookieHeader(), /sessionid/)
})

test('signer.postChatStream 完整链路：通过 binding 回调推流，提前 break 调 __dshDoubaoAbort', async () => {
  let bindingHandler = null
  let streamId = ''
  const abortExprs = []
  const signer = new ClientSigner()
  signer.bindingReady = true
  signer.conn = {
    isOpen: true,
    onEvent(_name, fn) { bindingHandler = fn; return () => { bindingHandler = null } },
    async call() { return {} },
    async evaluate(expr) {
      if (typeof expr === 'string' && expr.includes('__dshDoubaoAbort')) {
        abortExprs.push(expr)
        return true
      }
      return fakeReadyEvaluate(expr)
    },
    async evaluateAsync(expr) {
      const m = /const sid = "([^"]+)"/.exec(expr)
      streamId = m?.[1] ?? ''
      setTimeout(() => {
        bindingHandler?.({
          name: '__dshDoubaoStream',
          payload: JSON.stringify({ id: streamId, type: 'chunk', data: 'hello-chunk' }),
        })
      }, 20)
      return ''
    },
  }

  const { stream } = await signer.postChatStream({ messages: [] }, { timeoutMs: 5_000 })
  const seen = []
  for await (const c of stream) {
    seen.push(c)
    break
  }
  assert.deepEqual(seen, ['hello-chunk'])
  await new Promise(r => setTimeout(r, 10))
  assert.ok(abortExprs.some(e => e.includes(streamId)), '提前退出 finally 必须调用页面 __dshDoubaoAbort')
})

test('signer.postJson：已 aborted 的 signal 立即拒绝且不发送页面 fetch', async () => {
  const signer = new ClientSigner()
  signer.conn = {
    isOpen: true,
    async evaluate(expr) { return fakeReadyEvaluate(expr) },
    async evaluateAsync() { throw new Error('不应执行页面 fetch') },
  }
  const ctrl = new AbortController()
  ctrl.abort(new Error('stop now'))
  await assert.rejects(
    () => signer.postJson('/im/test', {}, { signal: ctrl.signal, timeoutMs: 1000 }),
    err => err?.name === 'AbortError' || err?.code === 'ABORTED',
  )
})

/* ==================== 9. checkin.js：页面级 CDP URL 与 WebSocket 无泄漏 ==================== */

class MockWebSocket {
  static instances = []
  constructor(url) {
    this.url = url
    this.readyState = 0
    this.listeners = new Map()
    this.closed = false
    MockWebSocket.instances.push(this)
    queueMicrotask(() => {
      this.readyState = 1
      this.emit('open', {})
    })
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(fn)
  }
  emit(type, data) {
    for (const fn of this.listeners.get(type) ?? []) fn(data)
  }
  send(raw) {
    const msg = JSON.parse(raw)
    queueMicrotask(() => {
      if (this.closed) return
      if (msg.method === 'Runtime.evaluate') {
        const value = msg.params?.expression?.includes('__dsh') || /hasCard|rewarded|loginWall/.test(msg.params?.expression ?? '')
          ? { hasCard: true, rewarded: true, canSign: false }
          : { hasCard: true, rewarded: true, canSign: false }
        this.emit('message', { data: JSON.stringify({ id: msg.id, result: { result: { value } } }) })
      } else {
        this.emit('message', { data: JSON.stringify({ id: msg.id, result: {} }) })
      }
    })
  }
  close() {
    this.closed = true
    this.readyState = 3
  }
}

async function startMockCdpServer(targetsByCall) {
  let calls = 0
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/json/list')) {
      const list = typeof targetsByCall === 'function' ? targetsByCall(calls) : targetsByCall
      calls += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(list))
      return
    }
    res.writeHead(404)
    res.end('{}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return { port, close: () => new Promise(resolve => server.close(resolve)), calls: () => calls }
}

test('runCheckin：直接复用 agent-explore 页面级 webSocketDebuggerUrl，结束关闭连接不泄漏', async () => {
  const origWS = globalThis.WebSocket
  globalThis.WebSocket = MockWebSocket
  MockWebSocket.instances = []
  const fakeExe = path.join(tmpRoot, 'Doubao.exe')
  fs.writeFileSync(fakeExe, 'mock')
  const wsUrl = 'ws://127.0.0.1:1/devtools/page/AGENT-EXPLORE'
  const srv = await startMockCdpServer([{ type: 'page', url: 'https://www.doubao.com/agent-explore', webSocketDebuggerUrl: wsUrl }])
  try {
    const { runCheckin } = await import('../src/checkin.js')
    const res = await runCheckin({ port: srv.port, exePath: fakeExe, dryRun: true, timeoutMs: 3_000 })
    assert.equal(res.state, 'already', `实际状态: ${JSON.stringify(res)}`)
    assert.equal(MockWebSocket.instances.length, 1)
    assert.equal(MockWebSocket.instances[0].url, wsUrl, '必须使用页面级 webSocketDebuggerUrl 构造 CdpClient')
    assert.equal(MockWebSocket.instances[0].closed, true, '结束后 WebSocket 必须 close')
  } finally {
    globalThis.WebSocket = origWS
    await srv.close()
  }
})

test('runCheckin：导航后 target 更换 wsUrl 时新旧连接都在 finally 关闭', async () => {
  const origWS = globalThis.WebSocket
  globalThis.WebSocket = MockWebSocket
  MockWebSocket.instances = []
  const fakeExe = path.join(tmpRoot, 'Doubao.exe')
  fs.writeFileSync(fakeExe, 'mock')
  const firstUrl = 'ws://127.0.0.1:1/devtools/page/FIRST'
  const navUrl = 'ws://127.0.0.1:1/devtools/page/NAVIGATED'
  const srv = await startMockCdpServer(n =>
    n === 0 || n === 1
      ? [{ type: 'page', url: 'https://www.doubao.com/chat/', webSocketDebuggerUrl: firstUrl }]
      : [{ type: 'page', url: 'https://www.doubao.com/agent-explore', webSocketDebuggerUrl: navUrl }],
  )
  try {
    const { runCheckin } = await import('../src/checkin.js')
    const res = await runCheckin({ port: srv.port, exePath: fakeExe, dryRun: true, timeoutMs: 3_000 })
    assert.equal(res.state, 'already')
    assert.equal(MockWebSocket.instances.length, 2)
    assert.deepEqual(MockWebSocket.instances.map(w => w.url), [firstUrl, navUrl])
    assert.ok(MockWebSocket.instances.every(w => w.closed), '所有 CDP WebSocket 都必须关闭')
  } finally {
    globalThis.WebSocket = origWS
    await srv.close()
  }
})

test('checkin.js 源码不再存在无参 new CdpClient()', async () => {
  const src = await readFile(path.join(ROOT, 'src', 'checkin.js'), 'utf8')
  assert.equal(/new\s+CdpClient\s*\(\s*\)/.test(src), false)
})

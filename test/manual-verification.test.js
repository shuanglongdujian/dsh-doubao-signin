import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Circuit } from '../src/hardening.js'
import { verifyDesktop, waitForManualCheck, VERIFY_HINTS } from '../src/manual-verification.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'

const page = { id: 'active', type: 'page', url: 'https://www.doubao.com/chat/', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/active' }

function fakeClient() {
  return {
    isOpen: true, commands: [], hints: [],
    async connect() {},
    async evaluate(script) { this.hints.push(script) },
    async call(method) { this.commands.push(method) },
    close() { this.isOpen = false },
  }
}

test('客户端验证定位原页面，看到验证提示后等待聊天框稳定，绝不代发或关闭客户端', async () => {
  const c = fakeClient()
  const states = ['composer', 'challenge', 'composer', 'loading', 'composer', 'composer']
  const messages = []
  let shown = 0
  const result = await verifyDesktop({
    port: 9222, targetId: 'active', interval: 1, inspect: async () => states.shift(),
    onProgress: msg => messages.push(msg),
  }, {
    targets: async () => [{ ...page, id: 'other' }, page],
    connect: () => c, show: async () => { shown++ },
  })
  assert.equal(result.ok, true)
  assert.equal(shown, 1)
  assert.equal(states.length, 0)
  assert.deepEqual(c.commands, ['Page.bringToFront'])
  assert.ok(messages.includes(VERIFY_HINTS.challenge))
  assert.ok(messages.includes(VERIFY_HINTS.composer))
  assert.ok(!c.hints.some(s => /Input\.|\.submit\(|\.click\(|fetch\(/.test(s)))
  assert.equal(c.isOpen, false)
})

test('无滑块、页面要求重新登录或用户取消都不能当成已通过', async () => {
  for (const frames of [['composer'], ['challenge', 'login', 'composer', 'composer'], ['challenge']]) {
    const c = fakeClient()
    const controller = new AbortController()
    const result = await waitForManualCheck(c, {
      deadline: Date.now() + 3000, signal: controller.signal, interval: 1,
      inspect: async () => {
        if (!frames.length) controller.abort()
        return frames.shift() ?? 'composer'
      },
    })
    assert.equal(result.ok, false)
    assert.match(result.message, /取消/)
    assert.equal(c.isOpen, true)
  }
})

test('原窗口不在或来源不正确时不打开其他账号', async () => {
  for (const pages of [[], [{ ...page, id: 'wrong' }], [{ ...page, url: 'https://www.doubao.com.invalid/' }], [{ ...page, webSocketDebuggerUrl: 'ws://example.org/' }]]) {
    const result = await verifyDesktop({ port: 9222, targetId: 'active' }, {
      targets: async () => pages, show: () => assert.fail(), connect: () => assert.fail(),
    })
    assert.equal(result.ok, false)
  }
})

test('访问频繁和验证分开记录，重载和手动重置不会残留错误原因', t => {
  const path = mkdtempSync(join(tmpdir(), 'dsh-cooldown-'))
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 3 }))
  const opts = { stateFile: join(path, 'state.json') }
  const initial = new Circuit(opts)
  initial.trip('710022002', 'cdp')
  const restored = new Circuit(opts)
  assert.equal(restored.reasonCode, 710022002)
  assert.equal(restored.via, 'cdp')
  restored.trip(710022004, 'direct')
  assert.equal(new Circuit(opts).reasonCode, 710022004)
  restored.reset()
  assert.equal(new Circuit(opts).reasonCode, 0)
})

test('客户端收到 710022002 时进入频率冷却，下一次调用不会提示滑块或重新请求', async () => {
  let calls = 0
  const engine = createDoubaoEngine({
    config: { directFirst: false, minIntervalMs: 0, ephemeral: false },
    cookieSource: async () => ({ header: '' }),
    ensureSigner: async () => ({
      async postChatStream() {
        calls++
        return { stream: (async function* () { yield 'data: {"error_code":710022002}\n\n' })() }
      },
    }),
  })
  const req = { model: 'deepseek-v4.1-flash:local', messages: [{ role: 'user', content: 'test' }] }
  await assert.rejects(engine.chatOnce(req), /710022002/)
  assert.equal(engine.circuit.reasonCode, 710022002)
  assert.equal(engine.circuit.via, 'cdp')
  await assert.rejects(engine.chatOnce(req), /访问频繁/)
  assert.equal(calls, 1)
})

test('原页面出现一对新消息但未出现滑块时，结束等待并保留拦截状态', async () => {
  const client = fakeClient()
  const circuit = new Circuit()
  circuit.trip(710022004, 'cdp')
  const frames = [[1, 1], [1, 1], [2, 1], [2, 2], [2, 2], [2, 2]]
  const result = await waitForManualCheck(client, {
    interval: 1, deadline: Date.now() + 2000,
    inspect: async () => {
      const [sent, received] = frames.shift()
      return { state: 'composer', sent, received }
    },
  })
  assert.equal(frames.length, 0)
  assert.equal(result.ok, false)
  assert.equal(result.noChallenge, true)
  assert.match(result.message, /未出现滑块/)
  assert.equal(circuit.open, true)
  assert.equal(client.commands.length, 0)
  assert.ok(client.hints.at(-1).includes(VERIFY_HINTS.noChallenge))
})

test('已有回复框或只有发送框增加时，不能推断本次已收到回复', async () => {
  const controller = new AbortController()
  let calls = 0
  const result = await waitForManualCheck(fakeClient(), {
    signal: controller.signal, interval: 1, deadline: Date.now() + 2000,
    inspect: async () => {
      if (++calls > 6) controller.abort()
      return { state: 'composer', sent: calls > 1 ? 4 : 3, received: 3 }
    },
  })
  assert.equal(result.ok, false)
  assert.equal(result.noChallenge, undefined)
  assert.match(result.message, /取消/)
})

test('发消息后稍晚显示验证框时优先提示人工验证', async () => {
  const before = { state: 'composer', sent: 0, received: 0 }
  const after = { state: 'composer', sent: 1, received: 1 }
  const frames = [before, after, after, 'challenge', after, after]
  const result = await waitForManualCheck(fakeClient(), {
    interval: 1, deadline: Date.now() + 2000,
    inspect: async () => frames.shift(),
  })
  assert.equal(result.ok, true)
  assert.equal(result.noChallenge, undefined)
})

test('验证任务向设置页报告单独的无滑块状态，不能误报验证通过', async () => {
  const { createLoginSession } = await import('../src/account-pool.js')
  const job = createLoginSession({
    purpose: 'verify',
    login: async () => ({ ok: false, noChallenge: true, message: VERIFY_HINTS.noChallenge }),
  })
  job.start()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(job.poll(), { phase: 'no_challenge', ok: false, message: VERIFY_HINTS.noChallenge })
})

test('Qwen 本地工具请求被拦截后，换豆包 Lite 仍报告首次拦截，且不会再次请求上游', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-verify-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  let calls = 0
  const deps = {
    config: { directFirst: false, minIntervalMs: 0, ephemeral: true },
    riskStateFile: join(dir, 'cooldown.json'),
    cookieSource: async () => ({ header: '' }),
    ensureSigner: async () => ({
      async postChatStream() {
        calls++
        return { stream: (async function* () { yield 'event: STREAM_ERROR\ndata: {"error_code":710022004}\n\n' })() }
      },
    }),
  }
  const engine = createDoubaoEngine(deps)
  const messages = [{ role: 'user', content: 'test' }]
  await assert.rejects(engine.chatOnce({ model: 'qwen4-max:local', messages }), /710022004/)
  const { circuit } = engine
  const deadline = circuit.openUntil
  circuit.markNoChallenge(deadline - 1)
  assert.equal(circuit.noChallenge, false)
  circuit.markNoChallenge(deadline)
  const restored = createDoubaoEngine(deps)
  assert.equal(restored.circuit.openUntil, deadline)
  await assert.rejects(restored.chatOnce({ model: 'doubao-2.1-lite:local', messages }), err => {
    assert.equal(err.code, 'ACCOUNT_RATE_LIMIT')
    assert.equal(err.engineCode, 'DOUBAO_CIRCUIT_OPEN')
    assert.match(err.failure.message, /未向豆包发请求.*710022004.*未出现滑块.*共用冷却/)
    return true
  })
  assert.equal(calls, 1)
  restored.circuit.trip(710022002, 'cdp')
  assert.equal(restored.circuit.noChallenge, false)
  restored.circuit.markNoChallenge(restored.circuit.openUntil)
  assert.equal(restored.circuit.noChallenge, false)
})

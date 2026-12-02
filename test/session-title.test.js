/**
 * 标题本地化 + 工作模型默认隐藏的测试。
 *
 * 核心保证：DSH 的自动标题请求**永不发往豆包**（零对话记录、零额度），
 * 且普通对话不受影响。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localSessionTitle } from '../src/session-title.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'

/** 造一个 adapter，记录所有网络调用。 */
function makeAdapter() {
  const calls = []
  const adapter = createDoubaoAdapter({
    config: { defaultModel: 'doubao', directFirst: false, includeWorkModels: false },
    getIdentity: () => ({ found: false }),
    cookieSource: async () => ({ header: '' }),
    ensureSigner: async () => {
      calls.push('signer')
      return { postChat: async () => 'data: {"patch_op":[]}' }
    },
    log: () => {},
  })
  return { adapter, calls }
}

const TITLE_PROMPT = (msgs) =>
  'Generate the session title from this JSON array of human messages:\n' + JSON.stringify(msgs)

test('localSessionTitle 识别首轮标题模板并产出标题', () => {
  const r = localSessionTitle({
    messages: [{ role: 'user', content: TITLE_PROMPT(['帮我写一个 Python 爬虫脚本', '第二句']) }],
  })
  assert.equal(r, '帮我写一个 Python 爬虫脚本')
})

test('localSessionTitle 识别更新标题模板', () => {
  const r = localSessionTitle({
    messages: [{
      role: 'user',
      content: 'Update the session title from this JSON object:\n' + JSON.stringify({
        currentTitle: '旧标题',
        messages: ['新的话题内容'],
      }),
    }],
  })
  assert.equal(r, '新的话题内容')
})

test('localSessionTitle 不误伤普通对话', () => {
  assert.equal(localSessionTitle({ messages: [{ role: 'user', content: '你好' }] }), undefined)
  // 标题模板出现在任意位置都应识别（DSH 新版会带历史）
  assert.equal(localSessionTitle({ messages: [{ role: 'user', content: TITLE_PROMPT(['x']) }, { role: 'user', content: '另一条' }] }), 'x')
  // 模板头在但 payload 不是合法 JSON → 不接管
  assert.equal(localSessionTitle({ messages: [{ role: 'user', content: 'Generate the session title from this JSON array of human messages:\nnot-json' }] }), undefined)
})

test('标题请求本地返回 StreamChunk，且零网络调用', async () => {
  const { adapter, calls } = makeAdapter()
  const chunks = []
  for await (const chunk of adapter.stream({
    model: 'doubao',
    messages: [{ role: 'user', content: TITLE_PROMPT(['测试标题内容']) }],
  })) {
    chunks.push(chunk)
  }
  assert.equal(calls.length, 0, '标题请求绝不能发往豆包')
  assert.equal(chunks.at(-1).type, 'finish')
  const text = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
  assert.equal(text, '测试标题内容')
})

test('普通对话仍走网络', async () => {
  const { adapter, calls } = makeAdapter()
  for await (const _ of adapter.stream({ model: 'doubao', messages: [{ role: 'user', content: '你好' }] })) { /* drain */ }
  assert.ok(calls.length > 0, '普通对话应走网络')
})

test('includeWorkModels 默认 false 时只列 2 个对话面模型', async () => {
  const { adapter } = makeAdapter()
  const models = await adapter.listModels('doubao')
  assert.equal(models.length, 2)
  assert.deepEqual(models.map(m => m.id), ['doubao', 'doubao-expert'])
})


/* ===== 实测回归：DSH 新版标题请求带历史（消息数 > 1）===== */
test('多消息标题请求（历史+标题模板）必须本地拦截，不串进主对话', () => {
  const titlePrompt = 'Generate the session title from this JSON array of human messages:\n' + JSON.stringify(['我不好', '你好'])
  const opts = {
    messages: [
      { role: 'user', content: '我不好' },
      { role: 'assistant', content: '怎么了？' },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '你好呀' },
      { role: 'user', content: titlePrompt },
    ],
  }
  const r = localSessionTitle(opts)
  assert.ok(r, '必须识别出这是标题请求')
  assert.ok(!/我将优化|标题/.test(r), '标题内容不能是"我将优化标题"那种模型废话')
})

test('更新标题模板在多消息里也能识别', () => {
  const prompt = 'Update the session title from this JSON object:\n' + JSON.stringify({ currentTitle: '旧', messages: ['困惑的日常对话'] })
  assert.equal(localSessionTitle({ messages: [
    { role: 'user', content: '前文' },
    { role: 'user', content: prompt },
  ] }), '困惑的日常对话')
})

test('真实 DSH 数组形态 content（[{ type: text, text }]）也能在本地拦截', () => {
  const prompt = 'Generate the session title from this JSON array of human messages:\n'
    + JSON.stringify([{ seq: 9, text: '美女跳舞' }, { seq: 28, text: '确认' }])
  const title = localSessionTitle({
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
  })
  assert.equal(title, '美女跳舞')
})

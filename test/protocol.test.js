/**
 * 离线单测：协议层与签到状态机。不碰网络、不碰客户端。
 *
 * 跑：node --test
 */
import assert from 'node:assert/strict'
import { test, describe } from 'node:test'

import { lines } from '../src/signer.js'
import {
  MODELS,
  buildChatBody,
  collectStream,
  extractToolCalls,
  flattenMessages,
  parseSseLine,
  renderToolPrompt,
} from '../src/protocol.js'
import { DAILY_REWARD_CODE, clickExpression, decideState, probeExpression } from '../src/checkin.js'

describe('flattenMessages', () => {
  test('给每个角色加标签', () => {
    const out = flattenMessages([
      { role: 'system', content: '你是助手' },
      { role: 'user', content: '你好' },
    ])
    assert.match(out, /\[系统设定\]/)
    assert.match(out, /\[用户\]/)
    assert.match(out, /你好/)
  })

  test('多模态只取文本分片', () => {
    const out = flattenMessages([
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图' },
          { type: 'image_url', image_url: { url: 'http://x/y.png' } },
        ],
      },
    ])
    assert.match(out, /看图/)
    assert.doesNotMatch(out, /y\.png/)
  })

  test('跳过空内容', () => {
    const out = flattenMessages([{ role: 'user', content: '   ' }, { role: 'assistant', content: '' }])
    assert.equal(out, '')
  })
})

describe('buildChatBody', () => {
  test('用 content_block 块结构（豆包网关只认这个形态）', () => {
    const body = buildChatBody({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }] })
    assert.ok(Array.isArray(body.messages))
    assert.equal(body.messages[0].content_block[0].block_type, 10000)
    assert.equal(body.messages[0].content_block[0].content.text_block.text, '[用户]\nhi')
    assert.equal(body.messages[0].content_block[0].parent_id, '')
    assert.equal(body.messages[0].message_status, 0)
    // 早先的 content 字符串形态会被网关回 710020202，这里钉死不再回退
    assert.equal(body.messages[0].content, undefined)
  })

  test('模型形态四元组取自模型档案（modeId/agentMode/convMode/effort）', () => {
    const body = buildChatBody({ model: 'doubao-auto', messages: [{ role: 'user', content: 'hi' }] })
    // 五元组在三处一致：conversation_init_ext / model_config / aggregate_params
    assert.equal(body.option.conversation_init_ext.mode_id, '3')
    assert.equal(body.option.aggregate_params.mode_id, '3')
    assert.equal(body.option.agent_mode, 1)
    assert.equal(body.ext.agent_mode, '1')
    assert.equal(body.option.conversation_mode, 3)
    assert.equal(body.option.aggregate_params.conversation_mode, '3')
    assert.equal(body.option.conversation_init_ext.model_item_key, '9')
    assert.equal(body.option.model_config.model_item_key, '9')
    assert.equal(body.option.aggregate_params.model_item_key, '9')
  })

  test('豆包自动的工作任务请求按模型目录映射低中高档位', () => {
    for (const [reasoningEffort, expected] of [[undefined, '3'], ['low', '3'], ['medium', '8'], ['high', '5'], [8, '8'], ['max', '3']]) {
      const body = buildChatBody({ model: 'doubao-auto', messages: [], reasoningEffort })
      assert.deepEqual(body.option.conversation_init_ext, { model_item_key: '9', mode_id: '3', reasoning_effort: expected })
      assert.equal(body.option.aggregate_params.reasoning_effort, expected)
      assert.equal(body.option.model_config.reasoning_effort, Number(expected))
    }
  })

  test('各模型只接受自己支持的思考档位', () => {
    assert.equal(buildChatBody({ model: 'doubao-2.1-pro', messages: [], reasoningEffort: 'medium' }).option.conversation_init_ext.reasoning_effort, '4')
    assert.equal(buildChatBody({ model: 'glm-5.3', messages: [], reasoningEffort: 'max' }).option.conversation_init_ext.reasoning_effort, '7')
    assert.equal(buildChatBody({ model: 'glm-5.3', messages: [], reasoningEffort: 'medium' }).option.conversation_init_ext.reasoning_effort, '3')
  })

  test('对话面模型用 mode 1 / agent_mode 2', () => {
    const body = buildChatBody({ model: 'doubao', messages: [] })
    assert.equal(body.option.conversation_init_ext.mode_id, '1')
    assert.equal(body.option.agent_mode, 2)
    assert.equal(body.option.conversation_mode, 1)
    assert.equal(body.option.conversation_init_ext.model_item_key, '0')
  })

  test('model_extra_params 原样转发到 option.model_config（缺它会被静默降级）', () => {
    const body = buildChatBody({ model: 'kimi-k3', messages: [] })
    assert.deepEqual(body.option.model_config.model_extra_params, { memory_profile: '300k_230', total_window_size: '300000' })
    // 成熟实现要求 model_config / aggregate_params 必须在 option 内、三处键值一致
    assert.ok(body.option.model_config && body.option.aggregate_params, '缺一个都会静默降级成普通模型')
  })

  test('没有 conversationId 时要求新建会话', () => {
    const body = buildChatBody({ model: 'doubao', messages: [] })
    assert.equal(body.option.need_create_conversation, true)
    assert.equal(body.conversation_id, '', '新会话时留空，让服务端创建')
  })

  test('给了 conversationId 就复用，且只发最后一条用户消息（真会话，不压平历史）', () => {
    const body = buildChatBody({
      model: 'doubao',
      conversationId: '90000000000000002',
      messages: [
        { role: 'user', content: '第一轮问题' },
        { role: 'assistant', content: '第一轮回答' },
        { role: 'user', content: '第二轮追问' },
      ],
    })
    assert.equal(body.option.need_create_conversation, false)
    assert.equal(body.conversation_id, '90000000000000002')
    assert.equal(body.client_meta.conversation_id, '90000000000000002')
    const text = body.messages[0].content_block[0].content.text_block.text
    assert.ok(text.includes('第二轮追问'), '只发最新一条')
    assert.ok(!text.includes('第一轮问题'), '历史不再压平粘贴')
    assert.ok(!text.includes('第一轮回答'))
  })

  test('toolPrompt 拼到 prompt 前面', () => {
    const body = buildChatBody({ model: 'doubao', messages: [{ role: 'user', content: 'hi' }], toolPrompt: 'TOOLS' })
    const text = body.messages[0].content_block[0].content.text_block.text
    assert.ok(text.startsWith('TOOLS'))
    assert.ok(text.includes('hi'))
  })

  test('未知模型抛错', () => {
    assert.throws(() => buildChatBody({ model: 'nope', messages: [] }), /model_not_found/)
  })
})

describe('parseSseLine', () => {
  test('纯文本事件', () => {
    const ev = parseSseLine('data: {"event_data": "{\\"message\\":{\\"content\\":\\"你好\\"}}"}')
    assert.equal(ev.kind, 'text')
    assert.equal(ev.text, '你好')
  })

  test('嵌套 event_data 对象', () => {
    const payload = { event_type: 2001, event_data: JSON.stringify({ message: { content: '分块' } }) }
    const ev = parseSseLine(`data: ${JSON.stringify(payload)}`)
    assert.equal(ev.kind, 'text')
    assert.equal(ev.text, '分块')
  })

  test('思考内容走 think', () => {
    const payload = { event_data: JSON.stringify({ message: { content: '思考中', content_type: 2006 } }) }
    const ev = parseSseLine(`data: ${JSON.stringify(payload)}`)
    assert.equal(ev.kind, 'think')
  })

  test('[DONE] 是 done', () => {
    assert.equal(parseSseLine('data: [DONE]').kind, 'done')
  })

  test('心跳与 event 头返回 null', () => {
    assert.equal(parseSseLine(': keep-alive'), null)
    assert.equal(parseSseLine('event: message'), null)
    assert.equal(parseSseLine(''), null)
    assert.equal(parseSseLine('data:'), null)
  })

  test('认不出来的帧标 unknown，不丢', () => {
    const ev = parseSseLine('data: {"event_type": 9999, "weird": true}')
    assert.equal(ev.kind, 'unknown')
    assert.ok(ev.raw)
  })

  test('坏 JSON 当文本，不当崩溃', () => {
    const ev = parseSseLine('data: 这不是JSON')
    assert.equal(ev.kind, 'text')
    assert.equal(ev.text, '这不是JSON')
  })
})

describe('extractToolCalls', () => {
  test('单个调用', () => {
    const { text, calls } = extractToolCalls('先看天气\n<tool_call>{"name":"get_weather","arguments":{"city":"上海"}}</tool_call>')
    assert.equal(text, '先看天气')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].function.name, 'get_weather')
    assert.equal(JSON.parse(calls[0].function.arguments).city, '上海')
  })

  test('多个调用并存', () => {
    const src = '<tool_call>{"name":"a","arguments":{}}</tool_call><tool_call>{"name":"b","arguments":{"x":1}}</tool_call>'
    const { calls } = extractToolCalls(src)
    assert.equal(calls.length, 2)
    assert.deepEqual(calls.map(c => c.function.name), ['a', 'b'])
  })

  test('坏 JSON 原样留在文本里', () => {
    const { text, calls } = extractToolCalls('<tool_call>{not json}</tool_call>')
    assert.equal(calls.length, 0)
    assert.match(text, /\{not json\}/)
  })

  test('未闭合的块留在文本里', () => {
    const { text, calls } = extractToolCalls('<tool_call>{"name":"a","arguments":{')
    assert.equal(calls.length, 0)
    assert.match(text, /<tool_call>/)
  })

  test('缺 name 的块原样保留', () => {
    const { text, calls } = extractToolCalls('<tool_call>{"arguments":{"x":1}}</tool_call>')
    assert.equal(calls.length, 0)
    assert.match(text, /<tool_call>/)
  })

  test('arguments 是字符串时透传', () => {
    const { calls } = extractToolCalls('<tool_call>{"name":"f","arguments":"{\\"a\\":1}"}</tool_call>')
    assert.equal(calls[0].function.arguments, '{"a":1}')
  })

  test('每个调用有唯一 id', () => {
    const { calls } = extractToolCalls('<tool_call>{"name":"a","arguments":{}}</tool_call><tool_call>{"name":"b","arguments":{}}</tool_call>')
    assert.notEqual(calls[0].id, calls[1].id)
  })
})

describe('renderToolPrompt', () => {
  test('包含工具名与 schema', () => {
    const out = renderToolPrompt([{ type: 'function', function: { name: 'f', description: 'd', parameters: { type: 'object' } } }])
    assert.match(out, /- f: d/)
    assert.match(out, /<tool_call>/)
  })

  test('空数组也成文', () => {
    assert.equal(typeof renderToolPrompt([]), 'string')
  })
})

describe('collectStream', () => {
  test('拼文本并忽略 done 之后', async () => {
    async function* gen() {
      yield { kind: 'text', text: 'a' }
      yield { kind: 'think', text: '想' }
      yield { kind: 'text', text: 'b' }
      yield { kind: 'done' }
      yield { kind: 'text', text: '不会到' }
    }
    const { text, thinking } = await collectStream(gen())
    assert.equal(text, 'ab')
    assert.equal(thinking, '想')
  })

  test('unknown 交给回调', async () => {
    let count = 0
    async function* gen() {
      yield { kind: 'unknown', raw: {} }
      yield { kind: 'unknown', raw: {} }
    }
    await collectStream(gen(), () => { count += 1 })
    assert.equal(count, 2)
  })
})

describe('decideState', () => {
  test('有卡片且能点 = 未签到', () => {
    const r = decideState({ hasCard: true, canSign: true })
    assert.equal(r.state, 'not_signed')
    assert.equal(r.ok, true)
  })

  test('按钮不可用时无法确认签到，有领取标记才判定已签到', () => {
    const unknown = decideState({ hasCard: true, canSign: false })
    assert.equal(unknown.state, 'unknown')
    assert.equal(unknown.ok, false)
    assert.equal(decideState({ hasCard: true, rewarded: true }).state, 'already')
  })

  test('登录墙', () => {
    const r = decideState({ hasCard: false, loginWall: true })
    assert.equal(r.state, 'unlogged')
    assert.equal(r.ok, false)
  })

  test('没有卡片 = 活动换期', () => {
    assert.equal(decideState({ hasCard: false, loginWall: false }).state, 'no_card')
  })

  test('空探针不崩溃', () => {
    assert.equal(decideState({}).state, 'no_card')
  })
})

describe('页面脚本', () => {
  test('探针脚本带上活动锚点', () => {
    assert.match(probeExpression(), new RegExp(DAILY_REWARD_CODE))
    assert.match(probeExpression(), /data-reward-code/)
  })

  test('点击脚本限定在签到卡片内', () => {
    assert.match(clickExpression(), new RegExp(DAILY_REWARD_CODE))
    assert.match(clickExpression(), /PointerEvent/)
  })

  test('探针脚本是只读的', () => {
    const src = probeExpression()
    assert.doesNotMatch(src, /\.click\(|dispatchEvent|\.remove\(|innerText\s*=/)
  })
})
/* ===== 真实 SSE 帧（2026-11-25 用真凭据抓的响应） ===== */
describe('真实帧解析', () => {
  const REAL_SSE = [
    'id: 0',
    'event: SSE_HEARTBEAT',
    'data: {}',
    '',
    'id: 4',
    'event: STREAM_MSG_NOTIFY',
    'data: {"content":{"content_block":[{"block_type":10000,"block_id":"blk_test_1","content":{"text_block":{"text":"你"}},"is_finish":false,"patch_type":1}],"content_status":100}}',
    '',
    'id: 6',
    'event: STREAM_CHUNK',
    'data: {"message_id":"80000000000000001","patch_op":[{"patch_object":1,"patch_type":1,"patch_value":{"content_block":[{"block_type":10000,"block_id":"blk_test_1","content":{"text_block":{"text":"好"}},"is_finish":false,"patch_type":1}]}}]}',
    '',
    'id: 12',
    'event: STREAM_CHUNK',
    'data: {"message_id":"80000000000000001","patch_op":[{"patch_object":50,"patch_type":1,"patch_value":{"ext":{"finish_reason_chat":"succeed:completion"}}}]}',
    '',
  ].join('\n')

  test('lines() 只产出 data 行（id:/event: 行不是数据）', async () => {
    const got = []
    for await (const line of lines(REAL_SSE)) got.push(line)
    assert.equal(got.length, 4)
    assert.ok(got.every(l => l.startsWith('{')), '只应是 JSON 数据行')
    assert.ok(!got.some(l => l.startsWith('id:')), 'id: 行不能进解析器')
  })

  test('STREAM_MSG_NOTIFY 的 content.content_block 解析出正文', () => {
    const ev = parseSseLine(
      'data: {"content":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"你"}}}]}}',
    )
    assert.equal(ev.kind, 'text')
    assert.equal(ev.text, '你')
  })

  test('STREAM_CHUNK 的 patch_op 解析出正文增量', () => {
    const ev = parseSseLine(
      'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"好"}}}]}}]}',
    )
    assert.equal(ev.kind, 'text')
    assert.equal(ev.text, '好')
  })

  test('真实流拼起来得到完整回答', async () => {
    let text = ''
    for await (const line of lines(REAL_SSE)) {
      const ev = parseSseLine(line)
      if (ev?.kind === 'text') text += ev.text
    }
    assert.equal(text, '你好')
  })

  test('空的 text_block（is_finish 帧）不产出空文本', () => {
    const ev = parseSseLine(
      'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{}},"is_finish":true}]}}]}',
    )
    assert.ok(ev === null || ev.kind !== 'text' || ev.text === '')
  })

  test('跳过 SSE 元数据行 id: / retry:，且将 10040 容器的 10000 子块归入思考流', () => {
    assert.equal(parseSseLine('id: 0'), null)
    assert.equal(parseSseLine('retry: 3000'), null)
    const state = { thinkingIds: new Set() }
    const open = parseSseLine('data: ' + JSON.stringify({
      content: { content_block: [{ block_type: 10040, block_id: 'think-parent-1', content: { thinking_block: { finish_title: '思考' } } }] },
    }), state)
    assert.equal(open.kind, 'unknown')
    const thinkChild = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_value: { content_block: [{ block_type: 10000, block_id: 'child-1', parent_id: 'think-parent-1', content: { text_block: { text: '先算一步' } } }] } }],
    }), state)
    assert.deepEqual({ kind: thinkChild.kind, text: thinkChild.text }, { kind: 'think', text: '先算一步' })
    const answer = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_value: { content_block: [{ block_type: 10000, block_id: 'ans-1', content: { text_block: { text: '391' } } }] } }],
    }), state)
    assert.deepEqual({ kind: answer.kind, text: answer.text }, { kind: 'text', text: '391' })
  })
})


/* ===== 正文三通道（doubao-gw 逆向实证 2026-12）=====
 * ① patch_object=111 的 tts_content 是完整正文（主通道）
 * ② patch_object=1 的 text_block.text 会大量丢字（备用）
 * ③ CHUNK_DELTA 缺开头；SSE_REPLY_END 的 brief 是兜底全文
 */
describe('SSE 正文三通道', () => {
  test('tts_content 主通道：逐帧增量输出，且接管后丢弃备用 text_block', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set() }
    const t1 = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 1, patch_value: { content_block: [{ block_type: 10000, content: { text_block: { text: '残缺' } } }] } }],
    }), state)
    assert.equal(t1.text, '残缺') // 主通道未出现前，备用照常输出（兼容老行为）
    const t2 = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '完整正文第一段' } }],
    }), state)
    assert.equal(t2.text, '完整正文第一段')
    assert.equal(state.textMode, 'tts')
    const t3 = parseSseLine('data: ' + JSON.stringify({
      patch_op: [
        { patch_object: 111, patch_value: { tts_content: '第二段' } },
        { patch_object: 1, patch_value: { content_block: [{ block_type: 10000, content: { text_block: { text: '应被丢弃' } } }] } },
      ],
    }), state)
    assert.equal(t3.text, '第二段') // 主通道已接管，备用正文被丢弃
    assert.ok(!t3.text.includes('应被丢弃'))
  })

  test('tts_content 只有一条时正常工作', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set() }
    const t = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '唯一完整回答' } }],
    }), state)
    assert.equal(t.kind, 'text')
    assert.equal(t.text, '唯一完整回答')
  })

  test('SSE_REPLY_END brief 兜底：主通道缺席时用完整全文', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set() }
    const t = parseSseLine('data: ' + JSON.stringify({
      end_type: 1,
      msg_finish_attr: { brief: '去掉markdown的完整回答全文' },
    }), state)
    assert.equal(t.kind, 'text')
    assert.equal(t.text, '去掉markdown的完整回答全文')
  })

  test('tts 已接管时，brief 不再重复补发', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set(), textMode: 'tts' }
    parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '完整' } }],
    }), state)
    const end = parseSseLine('data: ' + JSON.stringify({
      end_type: 1, msg_finish_attr: { brief: '不该重复的完整' },
    }), state)
    // tts 主通道已输出，brief 只做结束标记，不重复补全文
    assert.ok(!end || !end.text || !end.text.includes('不该重复的完整'))
  })
})


describe('tts_content 帧间重叠去重', () => {
  test('重叠帧只输出一次（实测"一二三四"+"三四五六..."）', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set() }
    const a = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '一二三四' } }],
    }), state)
    const b = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '三四五六七八九十' } }],
    }), state)
    assert.equal(a.text, '一二三四')
    assert.equal(b.text, '五六七八九十')
    assert.equal(a.text + b.text, '一二三四五六七八九十')
  })

  test('无重叠时正常拼接', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set() }
    const a = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '你好' } }],
    }), state)
    const b = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '世界' } }],
    }), state)
    assert.equal(a.text + b.text, '你好世界')
  })

  test('整帧都是重叠时不吞掉（可能真是重复内容）', () => {
    const state = { thinkingIds: new Set(), seenMedia: new Set() }
    parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '哈哈哈' } }],
    }), state)
    const b = parseSseLine('data: ' + JSON.stringify({
      patch_op: [{ patch_object: 111, patch_value: { tts_content: '哈哈哈' } }],
    }), state)
    assert.equal(b.text, '哈哈哈')
  })
})

test('流式回答只补未发的后缀，摘要优先于残缺增量，结束后不再重发', () => {
  const state = {}
  const read = obj => parseSseLine(JSON.stringify(obj), state)?.text ?? ''
  const block = text => ({ content_block: [{ block_type: 10000, content: { text_block: { text } } }] })
  const end = { end_type: 1, msg_finish_attr: { brief: '完整内容' } }
  assert.equal(read({ event_type: 'CHUNK_DELTA', text: '内容' }), '')
  assert.equal(read(block('完整')), '完整')
  assert.equal(read(end), '内容')
  assert.equal(read(end), '')
  assert.equal(read(block('完整内容')), '')
  assert.equal(read({ patch_op: [{ patch_object: 111, patch_value: { tts_content: '完整内容' } }] }), '')
  const fallback = {}
  parseSseLine(JSON.stringify({ event_type: 'CHUNK_DELTA', text: '内容' }), fallback)
  assert.equal(parseSseLine(JSON.stringify(end), fallback).text, '完整内容')
})

test('相邻流式帧保留单字重复', () => {
  const state = {}
  const piece = text => parseSseLine(JSON.stringify({ patch_op: [{ patch_object: 111, patch_value: { tts_content: text } }] }), state).text
  assert.equal(piece('看') + piece('看这里'), '看看这里')
})

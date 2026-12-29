/**
 * 异步生图/生视频补抓回归测试：
 * 豆包 SSE 首轮只回文字（"已生成……"），真正的图片稍后才出现在会话消息列表里。
 * 引擎必须在流结束后按完成话术触发消息列表轮询，把媒体抓回来；
 * 同时澄清话术（"你想生成什么内容"）不得触发轮询。
 *
 * 全部使用本地 mock fetch，绝不向豆包发起真实请求。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isCreationCompletedNotice } from '../src/media.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'

const FULL_COOKIE = [
  'sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'uid_tt',
  'ttwid', 'odin_tt', 'passport_csrf_token', 's_v_web_id',
].map(n => `${n}=ok`).join('; ')

const VALID_IDENTITY = {
  found: true,
  identity: { deviceId: '7000000000000000001', fp: 'verify_7000000000000000001', webId: '7000000000000000001' },
}

function sseResponse(frames) {
  const body = frames.map(f => `data: ${f}`).join('\n\n') + '\n\n'
  return new Response(body, { status: 200 })
}

function makeEngine({ fetchImpl }) {
  return createDoubaoEngine({
    config: {
      ephemeral: true,
      directFirst: true,
      allowBridgeFallback: false,
      minIntervalMs: 0,
      riskCooldownMs: 0,
    },
    listAccounts: () => [],
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    getIdentity: () => VALID_IDENTITY,
    ensureSigner: async () => { throw new Error('测试禁止启动 CDP 签名') },
    fetchImpl,
    log: () => {},
  })
}

function collect(stream) {
  const events = []
  const done = (async () => {
    for await (const ev of stream) events.push(ev)
  })()
  return { events, done }
}

test('isCreationCompletedNotice 认得完成话术、放过澄清话术', () => {
  assert.equal(isCreationCompletedNotice('已生成一张中式园林背景的写实人像。需要换成古风、街拍或证件照风格吗？'), true)
  assert.equal(isCreationCompletedNotice('我先为你生成一张人像。\n\n已生成清新自然的成年中国女性人像。'), true)
  assert.equal(isCreationCompletedNotice('视频已生成完成，点击查看。'), true)
  assert.equal(isCreationCompletedNotice('你想生成什么内容的图片？把主题、风格或参考图发我，我马上生成。'), false)
  assert.equal(isCreationCompletedNotice('你好呀！有什么我可以帮你的吗？'), false)
  assert.equal(isCreationCompletedNotice(''), false)
})

test('engine：完成话术触发消息列表轮询并抓回异步生成的图片', async () => {
  const calls = []
  let pollCount = 0
  const imageMessage = {
    role: 'assistant',
    create_time: Date.now(),
    content: JSON.stringify({ text: '已生成一张中式园林背景的写实人像。' }),
    creations: [{ image: 'https://p3-sign.doubao.com/obj/abc123~cgen_wm0.png?x-expires=1' }],
  }
  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    calls.push(u)
    if (u.includes('/chat/completion') && !u.includes('latest_messagelist')) {
      return sseResponse([
        JSON.stringify({ ack_client_meta: { conversation_id: '90000000000000001' } }),
        JSON.stringify({ patch_op: [{ patch_object: 1, patch_value: { content_block: [
          { block_type: 10000, content: { text_block: { text: '已生成一张中式园林背景的写实人像。需要换成古风、街拍或证件照风格吗？' } } },
        ] } }] }),
        '[DONE]',
      ])
    }
    if (u.includes('/alice/conversation/latest_messagelist')) {
      pollCount += 1
      const payload = pollCount >= 2
        ? { data: { message_map: { '90000000000000001': [imageMessage] } } }
        : { data: { message_map: { '90000000000000001': [] } } }
      return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }

  const engine = makeEngine({ fetchImpl })
  const { events, done } = collect(engine.streamChat({
    model: 'doubao-image',
    messages: [{ role: 'user', content: '中国美女' }],
    mediaPollTimeoutMs: 5000,
    mediaPollIntervalMs: 20,
  }))
  await done

  const text = events.filter(e => e.type === 'text').map(e => e.text).join('')
  assert.match(text, /已生成一张中式园林背景的写实人像/)
  const mediaEvents = events.filter(e => e.type === 'media')
  assert.equal(mediaEvents.length, 1, `应从消息列表抓回 1 条媒体，实际 ${mediaEvents.length}`)
  assert.equal(mediaEvents[0].media.kind, 'image')
  assert.match(mediaEvents[0].media.url, /cgen_wm0\.png/)
  assert.ok(pollCount >= 2, `应至少轮询两次（第一次空、第二次出图），实际 ${pollCount}`)
  assert.ok(calls.some(u => u.includes('/alice/conversation/latest_messagelist')), '应请求 latest_messagelist')
})

test('engine：澄清话术不触发轮询，流结束即返回', async () => {
  let pollCount = 0
  const fetchImpl = async url => {
    const u = String(url)
    if (u.includes('/chat/completion') && !u.includes('latest_messagelist')) {
      return sseResponse([
        JSON.stringify({ ack_client_meta: { conversation_id: '90000000000000002' } }),
        JSON.stringify({ patch_op: [{ patch_object: 1, patch_value: { content_block: [
          { block_type: 10000, content: { text_block: { text: '你想生成什么内容的图片？把主题、风格或参考图发我，我马上生成。' } } },
        ] } }] }),
        '[DONE]',
      ])
    }
    if (u.includes('/alice/conversation/latest_messagelist')) pollCount += 1
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }

  const engine = makeEngine({ fetchImpl })
  const startedAt = Date.now()
  const { events, done } = collect(engine.streamChat({
    model: 'doubao-image',
    messages: [{ role: 'user', content: '图片' }],
    mediaPollTimeoutMs: 4000,
    mediaPollIntervalMs: 20,
  }))
  await done
  const elapsed = Date.now() - startedAt

  const text = events.filter(e => e.type === 'text').map(e => e.text).join('')
  assert.match(text, /你想生成什么内容的图片/)
  assert.equal(events.filter(e => e.type === 'media').length, 0)
  assert.equal(pollCount, 0, '澄清话术不得触发消息列表轮询')
  assert.ok(elapsed < 3000, `不应空等轮询超时，实际 ${elapsed}ms`)
})

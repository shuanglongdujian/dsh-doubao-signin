/**
 * 图片与视频生成提取、异步任务跟进（async/stream + latest_messagelist）及网关/适配器输出测试。
 *
 * @module test/media.test.js
 */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import {
  ASYNC_STREAM_PATH,
  LATEST_MESSAGELIST_PATH,
  decodeMediaUrl,
  extractMediaFromMessageList,
  formatMediaMarkdown,
  isGeneratingMediaNotice,
} from '../src/media.js'
import { CHAT_PATH, parseSseLine } from '../src/protocol.js'
import { parseEphemeralSse, parseEphemeralSseLine } from '../src/ephemeral-chat.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { REQUIRED_COOKIE_NAMES } from '../src/direct.js'

const FULL_COOKIE = REQUIRED_COOKIE_NAMES.map(n => `${n}=ok`).join('; ')
const VALID_IDENTITY = { found: true, identity: { deviceId: '7000000000000000001', fp: 'verify_7000000000000000001', webId: '7000000000000000001' } }

test('decodeMediaUrl：支持直链、协议相对地址与 Base64 编码链接，拒绝非 URL 文本', () => {
  assert.equal(decodeMediaUrl('https://cdn.example.com/a.mp4?k=1'), 'https://cdn.example.com/a.mp4?k=1')
  assert.equal(decodeMediaUrl('//cdn.example.com/img.png'), 'https://cdn.example.com/img.png')
  const rawMp4 = 'https://v3-doubao.example.com/video/123.mp4?sign=xyz'
  const b64 = Buffer.from(rawMp4, 'utf8').toString('base64')
  assert.equal(decodeMediaUrl(b64), rawMp4)
  assert.equal(decodeMediaUrl('not-a-valid-url-blob'), '')
})

test('parseSseLine：提取 block_type=2074 无水印原图（image_ori_raw 优先）并流级去重', () => {
  const state = { thinkingIds: new Set(), seenMedia: new Set() }
  const chunkLine = 'data: ' + JSON.stringify({
    patch_op: [{
      patch_value: {
        content_block: [{
          block_type: 2074,
          block_id: 'blk_img_1',
          content: {
            creation_block: {
              creations: [{
                status: 2,
                image: {
                  image_ori_raw: { url: 'https://cdn.example.com/ori-raw.png', width: 1024, height: 1024 },
                  image_ori: { url: 'https://cdn.example.com/ori-watermark.png' },
                },
              }],
            },
          },
        }],
      },
    }],
  })
  const ev1 = parseSseLine(chunkLine, state)
  assert.equal(ev1.kind, 'media')
  assert.equal(ev1.media.length, 1)
  assert.equal(ev1.media[0].kind, 'image')
  assert.equal(ev1.media[0].url, 'https://cdn.example.com/ori-raw.png')

  // 重复帧不再重复吐同一张图
  const evDup = parseSseLine(chunkLine, state)
  assert.equal(evDup.media, undefined)
})

test('parseEphemeralSseLine & parseEphemeralSse：不丢 event_type=2003 中的 fin_reason.async_task.id 并支持 2021 视频结果', () => {
  const sse = [
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({
        conversation_id: '0',
        message: { content_type: 2001, content: JSON.stringify({ text: '正在为你生成视频，请稍候。' }) },
      }),
    }),
    'data: ' + JSON.stringify({
      event_type: 2003,
      event_data: JSON.stringify({
        fin_reason: { async_task: { id: 'async_vid_9988' } },
      }),
    }),
    'data: ' + JSON.stringify({
      event_type: 2001,
      event_data: JSON.stringify({
        message: {
          content_type: 2021,
          content: JSON.stringify({
            video: {
              video_url: 'https://v-cdn.example.com/out.mp4',
              poster_url: 'https://p-cdn.example.com/cover.jpg',
            },
          }),
        },
      }),
    }),
  ].join('\n')

  const parsed = parseEphemeralSse(sse)
  assert.equal(parsed.text, '正在为你生成视频，请稍候。')
  assert.equal(parsed.asyncTaskId, 'async_vid_9988')
  assert.equal(parsed.media.length, 1)
  assert.equal(parsed.media[0].kind, 'video')
  assert.equal(parsed.media[0].url, 'https://v-cdn.example.com/out.mp4')
  assert.equal(parsed.media[0].posterUrl, 'https://p-cdn.example.com/cover.jpg')
})

test('extractMediaFromMessageList：解析 latest_messagelist 中的 Base64 video_model.video_list.video_1.main_url', () => {
  const realUrl = 'https://v-hd.example.com/720p/final.mp4?token=abc'
  const b64Url = Buffer.from(realUrl, 'utf8').toString('base64')
  const payload = {
    data: {
      message_map: {
        '90000000000000010': [
          {
            role: 'assistant',
            content: [{
              block_type: 2074,
              content: JSON.stringify({
                creation_block: {
                  creations: [{
                    status: 2,
                    type: 'video',
                    video: {
                      video_model: {
                        video_list: {
                          video_1: { main_url: b64Url, vwidth: 1280, vheight: 720, duration: 5 },
                        },
                      },
                    },
                  }],
                },
              }),
            }],
          },
        ],
      },
    },
  }
  const res = extractMediaFromMessageList(payload, '90000000000000010', { seenMedia: new Set() })
  assert.equal(res.pending, false)
  assert.equal(res.media.length, 1)
  assert.equal(res.media[0].kind, 'video')
  assert.equal(res.media[0].url, realUrl)
  assert.equal(res.media[0].width, 1280)
  assert.equal(res.media[0].durationMs, 5000)
})

test('DoubaoEngine：遇到 async_task.id 时自动跟进 /samantha/chat/async/stream 返回视频并格式化', async () => {
  const seenUrls = []
  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    fetchImpl: async (url, init) => {
      seenUrls.push({ url, body: JSON.parse(init.body) })
      if (url.includes(ASYNC_STREAM_PATH)) {
        return new Response([
          'data: ' + JSON.stringify({
            event_type: 2001,
            event_data: JSON.stringify({
              message: {
                content_type: 2021,
                content: JSON.stringify({
                  video: { main_url: 'https://v-async.example.com/cat.mp4' },
                }),
              },
            }),
          }),
          'data: {"event_type":2003,"event_data":"{}"}',
        ].join('\n'), { status: 200 })
      }
      return new Response([
        'data: ' + JSON.stringify({
          event_type: 2001,
          event_data: JSON.stringify({
            conversation_id: '0',
            message: { content_type: 2001, content: JSON.stringify({ text: '好的，马上生成。' }) },
          }),
        }),
        'data: ' + JSON.stringify({
          event_type: 2003,
          event_data: JSON.stringify({ fin_reason: { async_task: { id: 'task_cat_1' } } }),
        }),
      ].join('\n'), { status: 200 })
    },
  })

  const res = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '帮我生成一只小猫跑过的视频' }] })
  assert.ok(seenUrls.some(u => u.url.includes(ASYNC_STREAM_PATH) && u.body.task_id === 'task_cat_1'))
  assert.equal(res.media?.length, 1)
  assert.equal(res.media[0].kind, 'video')
  assert.equal(res.media[0].url, 'https://v-async.example.com/cat.mp4')
  assert.match(res.text, /https:\/\/v-async\.example\.com\/cat\.mp4/)
})

test('DoubaoEngine：无痕视频请求改走可轮询会话，等 latest_messagelist 产成视频后再删会话', async () => {
  const deleted = []
  let pollCount = 0
  const videoUrl = 'https://v-final.example.com/dog.mp4'
  const b64Video = Buffer.from(videoUrl, 'utf8').toString('base64')

  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0, mediaPollIntervalMs: 5, mediaPollTimeoutMs: 500 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async ids => { deleted.push(ids); return { ok: true, deleted: ids } },
    fetchImpl: async url => {
      if (url.includes(CHAT_PATH)) {
        return new Response([
          'event: SSE_ACK',
          'data: {"ack_client_meta":{"conversation_id":"90000000000000011"}}',
          'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"正在为你生成视频"}}},{"block_type":2074,"content":{"creation_block":{"status":1,"creations":[{"status":1,"type":"video"}]}}}]}}]}',
        ].join('\n'), { status: 200 })
      }
      if (url.includes(LATEST_MESSAGELIST_PATH)) {
        pollCount += 1
        // 必须在删除临时会话之前完成轮询
        assert.equal(deleted.length, 0)
        if (pollCount === 1) {
          return Response.json({
            data: {
              message_map: {
                '90000000000000011': [{
                  role: 'assistant',
                  content: [{ block_type: 2074, content: { creation_block: { status: 1, creations: [{ status: 1, type: 'video' }] } } }],
                }],
              },
            },
          })
        }
        return Response.json({
          data: {
            message_map: {
              '90000000000000011': [{
                role: 'assistant',
                content: [{
                  block_type: 2074,
                  content: {
                    creation_block: {
                      status: 2,
                      creations: [{
                        status: 2,
                        type: 'video',
                        video: { video_model: { video_list: { video_1: { main_url: b64Video } } } },
                      }],
                    },
                  },
                }],
              }],
            },
          },
        })
      }
      throw new Error('unexpected url: ' + url)
    },
  })

  const res = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '生成一段小狗奔跑视频' }] })
  assert.equal(pollCount, 2)
  assert.equal(res.media?.length, 1)
  assert.equal(res.media[0].url, videoUrl)
  assert.match(res.text, /https:\/\/v-final\.example\.com\/dog\.mp4/)
  assert.deepEqual(deleted, [['90000000000000011']])
})

test('OpenAIGateway 与 DoubaoAdapter：流式正确输出图片与视频链接到客户端', async t => {
  const fakeEngine = {
    async *streamChat() {
      yield { type: 'text', text: '已为你做好：' }
      yield { type: 'media', media: { kind: 'image', url: 'https://img.example.com/1.png' } }
      yield { type: 'media', media: { kind: 'video', url: 'https://vid.example.com/2.mp4' } }
      yield { type: 'done' }
    },
    async chatOnce() {
      const media = [
        { kind: 'image', url: 'https://img.example.com/1.png' },
        { kind: 'video', url: 'https://vid.example.com/2.mp4' },
      ]
      return {
        text: '已为你做好：' + formatMediaMarkdown(media, { hasLeadingText: true }),
        thinking: '',
        toolCalls: [],
        media,
        model: 'doubao',
        unknownFrames: 0,
        notes: [],
      }
    },
  }

  // 1) DSH LLM adapter
  const adapter = createDoubaoAdapter({ engine: fakeEngine })
  const chunks = []
  for await (const c of adapter.stream({ model: 'doubao', messages: [{ role: 'user', content: '画图做视频' }] })) {
    chunks.push(c)
  }
  const adapterText = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
  assert.match(adapterText, /!\[生成图片\]\(https:\/\/img\.example\.com\/1\.png\)/)
  assert.match(adapterText, /https:\/\/vid\.example\.com\/2\.mp4/)

  // 2) 本机 OpenAI / Anthropic 网关（含 stream:true）
  const server = createOpenAIGateway({ engine: fakeEngine, key: '', keepaliveMs: 0 })
  t.after(() => { server.close(); server.closeAllConnections() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port

  const oaStreamRes = await fetch(origin + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'doubao', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
  })
  const oaSse = await oaStreamRes.text()
  assert.match(oaSse, /https:\/\/img\.example\.com\/1\.png/)
  assert.match(oaSse, /https:\/\/vid\.example\.com\/2\.mp4/)

  const antStreamRes = await fetch(origin + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'doubao', stream: true, max_tokens: 1024, messages: [{ role: 'user', content: 'hi' }] }),
  })
  const antSse = await antStreamRes.text()
  assert.match(antSse, /https:\/\/img\.example\.com\/1\.png/)
  assert.match(antSse, /https:\/\/vid\.example\.com\/2\.mp4/)
})

test('extractMediaFromMessageList：字符串化 video_model + download_url + 已去重媒体不会误判 pending', () => {
  const seenState = { seenMedia: new Set() }
  const realMp4 = 'https://v26-vdl.example.com/video/cat-720p.mp4'
  const b64Mp4 = Buffer.from(realMp4, 'utf8').toString('base64')
  const payload = {
    data: {
      message_map: {
        '90000000000000012': [{
          role: 'assistant',
          status: 1,
          content: JSON.stringify([
            {
              block_type: 2074,
              is_finish: true,
              content: JSON.stringify({
                creations: [{
                  type: 2,
                  video: {
                    status: 3,
                    download_url: 'https://v26-vdl.example.com/fallback.mp4',
                    cover: { image_preview: { url: 'https://p-cdn.example.com/poster.jpg' } },
                    video_model: JSON.stringify({
                      video_list: {
                        video_2: { main_url: b64Mp4, vwidth: 1280, vheight: 720, bitrate: 1923577 },
                      },
                    }),
                  },
                }],
              }),
            },
          ]),
        }],
      },
    },
  }

  const first = extractMediaFromMessageList(payload, '90000000000000012', seenState)
  assert.equal(first.pending, false)
  assert.equal(first.media.length, 1)
  assert.equal(first.media[0].url, realMp4)
  assert.equal(first.media[0].posterUrl, 'https://p-cdn.example.com/poster.jpg')

  // 第二次用同一个 seenState 扫描同一批已完成的块，不应把去重后的块误判成 pending=true
  const second = extractMediaFromMessageList(payload, '90000000000000012', seenState)
  assert.equal(second.pending, false)
  assert.equal(second.media.length, 0)
})

test('DoubaoEngine：遇到 is_creation_clarifying 自动续发确认，拿到视频后再清理会话', async () => {
  const deleted = []
  let chatCount = 0
  let pollCount = 0
  const finalMp4 = 'https://v26-vdl.example.com/final-cat.mp4'

  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0, mediaPollIntervalMs: 5, mediaPollTimeoutMs: 500 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async ids => { deleted.push(ids); return { ok: true, deleted: ids } },
    fetchImpl: async url => {
      if (url.includes(CHAT_PATH)) {
        chatCount += 1
        if (chatCount === 1) {
          return new Response([
            'event: SSE_ACK',
            'data: {"ack_client_meta":{"conversation_id":"90000000000000013"}}',
            'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"视频生成参数确认，确认后我再开始生成视频。"}}}],"ext":{"is_creation_clarifying":"1"}}}]}',
          ].join('\n'), { status: 200 })
        }
        return new Response([
          'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"我将为你生成一段 4 秒短视频，大约需要 1-3 分钟。"}}}]}}]}',
        ].join('\n'), { status: 200 })
      }
      if (url.includes(LATEST_MESSAGELIST_PATH)) {
        pollCount += 1
        assert.equal(deleted.length, 0)
        return Response.json({
          data: {
            message_map: {
              '90000000000000013': [{
                role: 'assistant',
                status: 1,
                content: JSON.stringify([{
                  block_type: 2074,
                  is_finish: true,
                  content: JSON.stringify({
                    creations: [{
                      type: 2,
                      video: { status: 3, download_url: finalMp4 },
                    }],
                  }),
                }]),
              }],
            },
          },
        })
      }
      throw new Error('unexpected url: ' + url)
    },
  })

  const res = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '帮我生成一段小猫跑步的视频' }] })
  assert.equal(chatCount, 2)
  assert.equal(pollCount, 1)
  assert.equal(res.media?.length, 1)
  assert.equal(res.media[0].url, finalMp4)
  assert.match(res.text, /https:\/\/v26-vdl\.example\.com\/final-cat\.mp4/)
  assert.deepEqual(deleted, [['90000000000000013']])
})

test('DoubaoEngine：普通拒答/非生成响应不触发 180 秒盲目轮询', async () => {
  let pollCount = 0
  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0, mediaPollIntervalMs: 5, mediaPollTimeoutMs: 500 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async ids => ({ ok: true, deleted: ids }),
    fetchImpl: async url => {
      if (url.includes(LATEST_MESSAGELIST_PATH)) {
        pollCount += 1
        return Response.json({ data: { message_map: {} } })
      }
      return new Response([
        'event: SSE_ACK',
        'data: {"ack_client_meta":{"conversation_id":"90000000000000014"}}',
        'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"抱歉，当前账号暂不支持该视频内容。"}}}],"ext":{}}}]}',
      ].join('\n'), { status: 200 })
    },
  })

  const res = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '帮我生成一个视频' }] })
  assert.equal(pollCount, 0)
  assert.match(res.text, /暂不支持/)
})

test('parseSseLine：提取 block_type=10020 file_block（xlsx/docx/pptx/pdf），忽略 10019 内部操作日志', () => {
  const state = { thinkingIds: new Set(), seenMedia: new Set() }
  const opLine = 'data: ' + JSON.stringify({
    patch_op: [{
      patch_value: {
        content_block: [{
          block_type: 10019,
          block_id: 'blk_op_1',
          content: {
            file_operation_block: {
              operation_type: 1,
              header: { summary: '正在读取技能', icon_url: 'https://cdn.example.com/icon.png' },
            },
          },
        }],
      },
    }],
  })
  const evOp = parseSseLine(opLine, state)
  assert.equal(evOp.media, undefined)

  const fileLine = 'data: ' + JSON.stringify({
    patch_op: [{
      patch_value: {
        content_block: [{
          block_type: 10020,
          block_id: 'blk_file_1',
          content: {
            file_block: {
              type: 'xlsx',
              name: '成绩表.xlsx',
              url: 'https://p9-flow-sign.example.com/rc/score.xlsx?sign=1',
              size: '5038',
            },
          },
        }],
      },
    }],
  })
  const evFile = parseSseLine(fileLine, state)
  assert.equal(evFile.kind, 'media')
  assert.equal(evFile.media.length, 1)
  assert.equal(evFile.media[0].kind, 'file')
  assert.equal(evFile.media[0].name, '成绩表.xlsx')
  assert.equal(evFile.media[0].fileType, 'xlsx')
  assert.equal(evFile.media[0].size, 5038)
  assert.equal(evFile.media[0].url, 'https://p9-flow-sign.example.com/rc/score.xlsx?sign=1')
})

test('extractMediaFromMessageList & formatMediaMarkdown：跳过 user_type=1 并格式化云端文件与音频', () => {
  const payload = {
    data: {
      message_map: {
        '90000000000000015': [
          {
            user_type: 1,
            content: JSON.stringify([{
              block_type: 10052,
              content: { attachment_block: { attachments: [{ name: 'input.pdf', url: 'https://user-upload.example.com/input.pdf' }] } },
            }]),
          },
          {
            user_type: 2,
            content: JSON.stringify([{
              block_type: 10020,
              content: JSON.stringify({
                type: 'pptx',
                name: '汇报.pptx',
                url: 'https://cdn.example.com/deck.pptx',
                size: 20480,
              }),
            }, {
              block_type: 10020,
              content: {
                file_block: {
                  type: 'mp3',
                  name: '配音.mp3',
                  url: 'https://cdn.example.com/voice.mp3',
                  size: 102400,
                },
              },
            }]),
          },
        ],
      },
    },
  }
  const res = extractMediaFromMessageList(payload, '90000000000000015', { seenMedia: new Set() })
  assert.equal(res.pending, false)
  assert.equal(res.media.length, 2)
  assert.equal(res.media[0].kind, 'file')
  assert.equal(res.media[0].name, '汇报.pptx')
  assert.equal(res.media[1].kind, 'audio')
  assert.equal(res.media[1].name, '配音.mp3')

  const md = formatMediaMarkdown(res.media, { hasLeadingText: true })
  assert.match(md, /📎 \*\*生成文件\*\*：\[汇报\.pptx\]\(https:\/\/cdn\.example\.com\/deck\.pptx\) \(20\.0 KB\)/)
  assert.match(md, /🎵 \*\*生成音频\*\*：\[配音\.mp3\]\(https:\/\/cdn\.example\.com\/voice\.mp3\) \(100\.0 KB\)/)
})

test('DoubaoEngine：doubao-video 短词自动确认参数，且轮询超时未出片时保留会话不删、也不长期锁死 pacer', async () => {
  const deleted = []
  let chatCount = 0
  const engine = createDoubaoEngine({
    config: { ephemeral: true, directFirst: true, minIntervalMs: 0, mediaPollIntervalMs: 10, mediaPollTimeoutMs: 60 },
    getIdentity: () => VALID_IDENTITY,
    cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
    listAccounts: () => [],
    deleteConversations: async ids => { deleted.push(ids); return { ok: true, deleted: ids } },
    fetchImpl: async url => {
      if (url.includes('/samantha/chat/completion')) {
        return new Response(
          'data: ' + JSON.stringify({
            event_type: 2001,
            event_data: JSON.stringify({ message: { content_type: 2001, content: JSON.stringify({ text: '并发对话不被阻塞' }) } }),
          }) + '\n\n',
          { status: 200 },
        )
      }
      if (url.includes(CHAT_PATH)) {
        chatCount += 1
        if (chatCount === 1) {
          return new Response([
            'event: SSE_ACK',
            'data: {"ack_client_meta":{"conversation_id":"90000000000000099"}}',
            'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"我将为你生成一条美女跳舞的竖屏短视频，请先确认参数：确认后我再开始生成视频。"}}}],"ext":{}}}]}',
          ].join('\n'), { status: 200 })
        }
        return new Response([
          'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"预计等待 10 分钟。视频生成好后，我会主动发送给你。"}}}],"ext":{}}}]}',
        ].join('\n'), { status: 200 })
      }
      if (url.includes(LATEST_MESSAGELIST_PATH)) {
        await new Promise(r => setTimeout(r, 15))
        return Response.json({
          data: {
            message_map: {
              '90000000000000099': [{
                role: 'assistant',
                status: 1,
                content: JSON.stringify([{ block_type: 10040, content_v2: JSON.stringify({ thinking_block: { finish_title: '视频生成已提交' } }) }]),
              }],
            },
          },
        })
      }
      throw new Error('unexpected url: ' + url)
    },
  })

  const videoPromise = engine.chatOnce({
    model: 'doubao-video',
    messages: [{ role: 'user', content: '美女跳舞' }],
  })
  await new Promise(r => setTimeout(r, 25))
  const concurrentChat = await engine.chatOnce({
    model: 'doubao',
    messages: [{ role: 'user', content: '你好' }],
  })
  assert.equal(concurrentChat.text, '并发对话不被阻塞')

  const res = await videoPromise
  assert.equal(chatCount, 2, '短词「美女跳舞」在 doubao-video 下应触发自动确认')
  assert.match(res.text, /已保留该豆包对话/)
  assert.match(res.text, /90000000000000099/)
  assert.equal(deleted.length, 0, '视频未出片超时时绝不能无痕删掉云端对话')
  assert.equal(isGeneratingMediaNotice('我将为你生成一条视频，请先确认参数：确认后我再开始生成视频。'), false)
})

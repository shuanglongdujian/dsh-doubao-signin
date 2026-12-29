/**
 * 2026-12 豆包新版图片/视频内容块解析回归测试：
 * - block_type 10084 的 content 是 JSON 字符串 {"media":[{"creation":{"image":{...}}}]}
 * - block_type 10010 的 content 是 JSON 字符串 {"images":[{"full_size_url":["..."],"thumb_url":"..."}]}
 * 旧解析器只认 creation_block.creations[]，导致真实生图响应媒体=0。
 * 全部离线测试，不访问网络。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { extractMediaFromMessageList, extractMediaFromObject } from '../src/media.js'
import { parseSseLine } from '../src/protocol.js'

const RAW_URL = 'https://p3-flow-imagex-sign.byteimg.com/tos-cn-i-test/rc_gen_image/abc123.jpeg~tplv-test-image_raw.png?x-expires=9999999999&x-signature=raw'
const LWM_URL = 'https://p3-flow-imagex-sign.byteimg.com/tos-cn-i-test/rc_gen_image/abc123.jpeg~tplv-test-cgen_lwm3.png?x-expires=9999999999&x-signature=lwm'
const THUMB_URL = 'https://p3-flow-imagex-sign.byteimg.com/tos-cn-i-test/rc_gen_image/abc123.jpeg~tplv-test-cthumb_lwm3.png?x-expires=9999999999&x-signature=thumb'
const DOWN_WM_URL = 'https://p11-flow-imagex-sign.byteimg.com/tos-cn-i-test/rc_gen_image/abc123.jpeg~tplv-test-downsize_watermark_1_5_b.png?x-expires=9999999999&x-signature=down'

function block10084() {
  return {
    block_id: 'b10084', block_type: 10084, parent_block_id: '',
    content: JSON.stringify({
      media: [{
        creation: {
          id: '40746809668322050',
          image: {
            image_ori: { height: 2048, width: 2048, url: LWM_URL },
            image_ori_raw: { height: 2048, width: 2048, url: RAW_URL },
            image_preview: { height: 2048, width: 2048, url: LWM_URL },
            image_thumb: { height: 384, width: 384, url: THUMB_URL },
            key: 'tos-cn-i-test/rc_gen_image/abc123.jpeg',
            status: 2,
          },
          type: 1,
        },
        type: 6,
      }],
    }),
  }
}

function block10010() {
  return {
    block_id: 'b10010', block_type: 10010, parent_block_id: '',
    content: JSON.stringify({
      summary: '已完成图片生成',
      tool_name: 'image_gen',
      images: [{ full_size_url: [DOWN_WM_URL], thumb_url: DOWN_WM_URL, uri: DOWN_WM_URL }],
    }),
  }
}

test('extractMediaFromObject：10084 单数 creation 对象能提取无水印原图', () => {
  const r = extractMediaFromObject(block10084())
  assert.equal(r.media.length, 1)
  assert.equal(r.media[0].kind, 'image')
  assert.equal(r.media[0].url, RAW_URL)
  assert.equal(r.media[0].watermarkFree, true)
  assert.equal(r.media[0].width, 2048)
})

test('extractMediaFromObject：10010 full_size_url 数组也能提取', () => {
  const r = extractMediaFromObject(block10010())
  assert.equal(r.media.length, 1)
  assert.equal(r.media[0].kind, 'image')
  assert.equal(r.media[0].url, DOWN_WM_URL)
})

test('extractMediaFromMessageList：新版 content_block 数组（10010 + 10084）去重后保留无水印原图', () => {
  const payload = {
    code: 0, msg: '',
    data: {
      message_map: {
        '38462544850204162': [{
          role: 'assistant',
          content_block: [
            { block_type: 10000, content: JSON.stringify({ text: '橘猫来啦，窗边暖光版。' }) },
            block10010(),
            block10084(),
          ],
        }],
      },
    },
  }
  const r = extractMediaFromMessageList(payload, '38462544850204162', { seenMedia: new Set(), seenImageScores: new Map() })
  assert.equal(r.media.length, 1, `应去重为 1 张图，实际 ${r.media.length}`)
  assert.equal(r.media[0].url, RAW_URL, '同内容的多版本 URL 应择优保留无水印原图')
  assert.equal(r.pending, false)
})

test('parseSseLine：新版 10084 content_block 在 patch_op 里能产出 media 事件', () => {
  const state = { thinkingIds: new Set(), seenMedia: new Set(), seenImageScores: new Map() }
  // 真实 SSE 里 content 是对象，外套 rich_media_layout_block / gen_image_block 包装
  const media = JSON.parse(block10084().content).media
  const sseBlock = { block_id: 'b10084', block_type: 10084, content: { rich_media_layout_block: { media } } }
  const genImageBlock = { block_id: 'b10010', block_type: 10010, content: { gen_image_block: { summary: '已完成图片生成', images: [{ uri: DOWN_WM_URL, thumb_url: DOWN_WM_URL }] } } }
  const frame = { patch_op: [{ patch_object: 1, patch_value: { content_block: [genImageBlock, sseBlock] } }] }
  const ev = parseSseLine('data: ' + JSON.stringify(frame), state)
  assert.equal(ev.kind, 'media')
  assert.equal(ev.media.length, 1)
  assert.equal(ev.media[0].url, RAW_URL)
})

test('extractMediaFromObject：单数 creation 里的视频对象可提取', () => {
  const r = extractMediaFromObject({
    media: [{ creation: { id: 'vid1', video: { url: 'https://cdn.example.com/v/out.mp4', width: 1280, height: 720 } } }],
  })
  assert.equal(r.media.length, 1)
  assert.equal(r.media[0].kind, 'video')
  assert.equal(r.media[0].url, 'https://cdn.example.com/v/out.mp4')
})

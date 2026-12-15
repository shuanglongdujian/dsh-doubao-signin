import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

import {
  Pacer,
  createThinkingLoopGuard,
  readJsonSafeWithBackup,
  thinkingGuardEnabled,
} from '../src/hardening.js'
import {
  extractImageContentKey,
  extractMediaFromObject,
  imageUrlQualityScore,
  isIgnoredUiImageUrl,
  pickImageUrl,
} from '../src/media.js'
import {
  STYLE_PRESETS,
  buildImagePromptText,
  buildVideoPromptText,
  resolveStyleHint,
} from '../src/media-jobs.js'
import { parseQuotaSummary, renderQuota } from '../src/quota.js'
import { createActivityLog } from '../src/activity-log.js'
import { deleteConversationId, getConversationId, saveConversationId, sessionKey } from '../src/conversation-store.js'
import { BREAK_STREAM_PATH, createDoubaoEngine } from '../src/doubao-engine.js'
import {
  ACTIVITY_ROUTE_PATH,
  CHECKIN_ALL_ROUTE_PATH,
  QUOTA_ROUTE_PATH,
  STATUS_ROUTE_PATH,
  registerQuotaRoute,
} from '../src/routes.js'

test('thinkingGuardEnabled defaults true and supports explicit falsy opt-out', () => {
  assert.equal(thinkingGuardEnabled(undefined), true)
  assert.equal(thinkingGuardEnabled(''), true)
  assert.equal(thinkingGuardEnabled('1'), true)
  assert.equal(thinkingGuardEnabled('0'), false)
  assert.equal(thinkingGuardEnabled('false'), false)
  assert.equal(thinkingGuardEnabled('OFF'), false)
  assert.equal(thinkingGuardEnabled('no'), false)
})

test('createThinkingLoopGuard ignores varied reasoning and trips on sustained repetition', () => {
  const guard = createThinkingLoopGuard({
    windowChars: 800,
    minLines: 8,
    maxDistinctCharRatio: 0.35,
    minLoopChars: 200,
  })
  // Varied lines should never trip
  for (let i = 0; i < 20; i += 1) {
    assert.equal(guard.observe(`第 ${i + 1} 步：分析不同模块 ${Math.random().toString(36)}\n`), false)
  }
  assert.equal(guard.detected, false)

  // Sustained repeated lines should trip exactly once
  let trips = 0
  for (let i = 0; i < 40; i += 1) {
    if (guard.observe('重新检查当前文件结构并验证导出接口是否完整。\n')) trips += 1
  }
  assert.equal(trips, 1)
  assert.equal(guard.detected, true)
  assert.ok(guard.diagnostics.distinctCharRatio < 0.35)
})

test('readJsonSafeWithBackup renames corrupt JSON to .broken-<ts> and returns fallback', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-broken-'))
  try {
    const file = path.join(tmpDir, 'state.json')
    fs.writeFileSync(file, '{not valid json', 'utf8')
    const res = readJsonSafeWithBackup(file, { accounts: [] })
    assert.equal(res.corrupted, true)
    assert.deepEqual(res.value, { accounts: [] })
    assert.ok(res.backedUpPath && fs.existsSync(res.backedUpPath))
    assert.match(path.basename(res.backedUpPath), /^state\.json\.broken-\d+$/)
    assert.equal(fs.existsSync(file), false)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('Pacer supports optional randomized jitterMs', async () => {
  const pacer = new Pacer({ minIntervalMs: 25, jitterMs: 25, random: () => 1 })
  const r1 = await pacer.begin()
  r1()
  const t0 = Date.now()
  const r2 = await pacer.begin()
  const elapsed = Date.now() - t0
  r2()
  assert.ok(elapsed >= 35, `expected jittered gap >= 35ms, got ${elapsed}ms`)
})

test('media URL filters UI icons/-cthumb and prefers watermark-free cgen_wm0 over cgen_lwm3 by /rc_gen_image/<hash>', () => {
  assert.equal(isIgnoredUiImageUrl('https://p3.doubao.com/rc_gen_image/abc123~tplv-a9rns2rl98-cthumb.webp'), true)
  assert.equal(isIgnoredUiImageUrl('https://p3.doubao.com/rc/icon/skill.png'), true)
  assert.equal(isIgnoredUiImageUrl('https://p3.doubao.com/rc_gen_image/abc123~tplv-a9rns2rl98-cgen_wm0.png'), false)

  const lwm = 'https://p3.doubao.com/rc_gen_image/deadbeef99~tplv-a9rns2rl98-cgen_lwm3.webp?x=1'
  const wm0 = 'https://p3.doubao.com/rc_gen_image/deadbeef99~tplv-a9rns2rl98-cgen_wm0.png?x=2'
  assert.equal(extractImageContentKey(lwm), 'rc_gen_image:deadbeef99')
  assert.equal(extractImageContentKey(wm0), 'rc_gen_image:deadbeef99')
  assert.ok(imageUrlQualityScore(wm0) > imageUrlQualityScore(lwm))

  const picked = pickImageUrl({ image_ori: lwm, image_preview: wm0 })
  assert.equal(picked?.url, wm0)
  assert.equal(picked?.watermarkFree, true)

  const extracted = extractMediaFromObject({
    images: [
      'https://p3.doubao.com/rc_gen_image/deadbeef99~tplv-cthumb.webp',
      lwm,
      wm0,
    ],
  })
  assert.equal(extracted.media.length, 1)
  assert.equal(extracted.media[0].url, wm0)
})

test('STYLE_PRESETS and resolveStyleHint expand preset IDs/labels in image and video prompts', () => {
  assert.ok(STYLE_PRESETS.length >= 8)
  assert.equal(resolveStyleHint('auto'), '')
  assert.match(resolveStyleHint('cyberpunk'), /赛博朋克/)
  assert.match(resolveStyleHint('国风水墨'), /宣纸纹理/)
  assert.equal(resolveStyleHint('复古油画'), '复古油画')

  const imgPrompt = buildImagePromptText({ prompt: '雨夜橘猫', aspectRatio: '16:9', style: 'cyberpunk' })
  assert.match(imgPrompt, /^生成图片：雨夜橘猫/)
  assert.match(imgPrompt, /比例 16:9/)
  assert.match(imgPrompt, /霓虹未来主义/)

  const vidPrompt = buildVideoPromptText({ prompt: '海边日落', style: 'cinematic-cg', duration: 5 })
  assert.match(vidPrompt, /^生成视频：海边日落/)
  assert.match(vidPrompt, /Octane Render/)
})

test('parseQuotaSummary computes 7-day expiringSoon on incentive_quota_section without breaking legacy payloads', () => {
  const nowSec = Math.floor(Date.now() / 1000)
  const in3Days = nowSec + 3 * 86400
  const in20Days = nowSec + 20 * 86400
  const parsed = parseQuotaSummary({
    data: {
      quota_remaining_amount: '1,200',
      window_limit_section: {
        window_limit_groups: [{
          window_limits: [{ window_type: 4, total_amount: 1000, used_amount: 200, end_time: in3Days }],
        }],
      },
      incentive_quota_section: {
        window_limit_groups: [{
          window_limits: [
            { window_type: 3, total_amount: 500, used_amount: 100, end_time: in3Days },
            { window_type: 3, total_amount: 300, used_amount: 0, end_time: in20Days },
          ],
        }],
      },
    },
  })
  assert.equal(parsed.total, 1200)
  assert.equal(parsed.expiringSoon, 400)
  const rendered = renderQuota(parsed.windows, parsed.total, parsed.expiringSoon)
  assert.match(rendered, /7 天内即将到期: 400/)

  const plain = parseQuotaSummary({ data: { quota_remaining_amount: '500' } })
  assert.deepEqual(plain, { total: 500, windows: [] })
})

test('createActivityLog groups by Beijing day, filters errorsOnly, redacts secrets and caps at 200', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-act-'))
  try {
    const filePath = path.join(tmpDir, 'activity-log.json')
    const store = createActivityLog({ filePath })
    store.record({
      action: 'checkin',
      status: 'ok',
      summary: '签到成功\ncookie: sessionid=SUPER_SECRET_123\n+200 积分',
      accountId: 'main',
      accountLabel: '主号',
    })
    store.record({
      action: 'login',
      status: 'error',
      summary: 'Authorization: Bearer SECRET_TOKEN\n扫码超时',
    })

    const all = store.list()
    assert.equal(all.total, 2)
    assert.equal(all.errorCount, 1)
    assert.equal(all.days.length, 1)
    assert.ok(!JSON.stringify(all).includes('SUPER_SECRET_123'))
    assert.ok(!JSON.stringify(all).includes('SECRET_TOKEN'))

    const errs = store.list({ errorsOnly: true })
    assert.equal(errs.entries.length, 1)
    assert.equal(errs.entries[0].action, 'login')

    // Reload from disk and verify persistence + 200 cap
    for (let i = 0; i < 210; i += 1) {
      store.record({ action: 'ping', status: 'ok', summary: `item ${i}` })
    }
    const reloaded = createActivityLog({ filePath })
    assert.equal(reloaded.stats().total, 200)

    const cleared = reloaded.clear()
    assert.equal(cleared.total, 0)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

const TEST_COOKIE = 'sessionid=s1; sessionid_ss=s2; sid_tt=s3; sid_guard=s4; uid_tt=u1; ttwid=t1; odin_tt=o1; passport_csrf_token=p1; s_v_web_id=v1'

function makeSseResponse(lines) {
  const enc = new TextEncoder()
  const stream = new ReadableStream({
    start(ctrl) {
      for (const l of lines) ctrl.enqueue(enc.encode(l + '\n'))
      ctrl.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

test('DoubaoEngine thinking loop guard suppresses repetitive thinking while preserving final answer', async () => {
  const repeatedThinkFrames = Array.from({ length: 30 }, () =>
    `data: ${JSON.stringify({
      patch_op: [{
        patch_value: {
          content_block: [{ block_type: 10040, content: { text_block: { text: '一直重复检查这一行逻辑是否正确。\n' } } }],
        },
      }],
    })}`,
  )
  const finalTextFrame = `data: ${JSON.stringify({
    patch_op: [{
      patch_value: {
        content_block: [{ block_type: 10000, content: { text_block: { text: '最终结论：修复已完成。' } } }],
      },
    }],
  })}`

  const engine = createDoubaoEngine({
    config: { ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0, persistRiskState: false },
    cookieSource: async () => ({ header: TEST_COOKIE, source: 'saved', ready: true }),
    getIdentity: () => ({ found: true, identity: { deviceId: '1234567890', webId: '1234567890', aid: '582478' } }),
    listAccounts: () => [],
    fetchImpl: async () => makeSseResponse([...repeatedThinkFrames, finalTextFrame, 'data: [DONE]']),
    log: () => {},
  })

  let thinkCount = 0
  let answer = ''
  let notes = []
  for await (const ev of engine.streamChat({
    model: 'doubao-2.1-pro',
    messages: [{ role: 'user', content: '检查一下' }],
    ephemeral: false,
    thinkingLoopGuardOptions: { windowChars: 600, minLines: 6, maxDistinctCharRatio: 0.35, minLoopChars: 120 },
  })) {
    if (ev.type === 'think') thinkCount += 1
    if (ev.type === 'text') answer += ev.text
    if (ev.type === 'meta') notes = ev.notes
  }
  assert.ok(thinkCount < repeatedThinkFrames.length, `expected suppressed think frames, got ${thinkCount}/${repeatedThinkFrames.length}`)
  assert.equal(answer, '最终结论：修复已完成。')
  assert.ok(notes.some(n => n.includes('重复思考循环保护')))
})

test('DoubaoEngine recovers once from stale stateful continuation 710020202 by clearing conversationId', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-710020202-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmpHome
  try {
    const opts = { model: 'doubao-2.1-pro', sessionId: 'stale-sess-1', messages: [{ role: 'user', content: '继续' }], ephemeral: false }
    const key = sessionKey(opts)
    saveConversationId(key, '90000000000000123', 'doubao-2.1-pro')
    assert.equal(getConversationId(key), '90000000000000123')

    const seenBodies = []
    let calls = 0
    const engine = createDoubaoEngine({
      config: { ephemeral: false, statefulChat: true, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0, persistRiskState: false },
      cookieSource: async () => ({ header: TEST_COOKIE, source: 'saved', ready: true }),
      getIdentity: () => ({ found: true, identity: { deviceId: '1234567890', webId: '1234567890', aid: '582478' } }),
      listAccounts: () => [],
      fetchImpl: async (_url, init) => {
        calls += 1
        seenBodies.push(JSON.parse(init.body))
        if (calls === 1) {
          return makeSseResponse([
            `data: ${JSON.stringify({ code: 710020202, msg: 'common invalid param' })}`,
          ])
        }
        return makeSseResponse([
          `data: ${JSON.stringify({ ack_client_meta: { conversation_id: '90000000000000999' } })}`,
          `data: ${JSON.stringify({
            patch_op: [{
              patch_value: { content_block: [{ block_type: 10000, content: { text_block: { text: '已自动新建会话恢复成功' } } }] },
            }],
          })}`,
        ])
      },
      log: () => {},
    })

    const res = await engine.chatOnce(opts)
    assert.equal(calls, 2)
    assert.equal(seenBodies[0].conversation_id, '90000000000000123')
    assert.notEqual(seenBodies[1].conversation_id, '90000000000000123')
    assert.equal(res.text, '已自动新建会话恢复成功')
    assert.ok(res.notes.some(n => n.includes('710020202')))
    assert.equal(getConversationId(key), '90000000000000999')
    deleteConversationId(key)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
})

test('DoubaoEngine sends bounded break_stream_msg when consumer exits early after ACK', async () => {
  const breakCalls = []
  const engine = createDoubaoEngine({
    config: { ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0, persistRiskState: false },
    cookieSource: async () => ({ header: TEST_COOKIE, source: 'saved', ready: true }),
    getIdentity: () => ({ found: true, identity: { deviceId: '1234567890', webId: '1234567890', aid: '582478' } }),
    listAccounts: () => [],
    fetchImpl: async (url, init) => {
      if (String(url).includes(BREAK_STREAM_PATH)) {
        breakCalls.push(JSON.parse(init.body))
        return new Response(JSON.stringify({ code: 0 }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return makeSseResponse([
        `data: ${JSON.stringify({ ack_client_meta: { conversation_id: '90000000000000777', reply_msg_id: '8888888888' } })}`,
        `data: ${JSON.stringify({
          patch_op: [{ patch_value: { content_block: [{ block_type: 10000, content: { text_block: { text: '第一段' } } }] } }],
        })}`,
        `data: ${JSON.stringify({
          patch_op: [{ patch_value: { content_block: [{ block_type: 10000, content: { text_block: { text: '第二段' } } }] } }],
        })}`,
      ])
    },
    log: () => {},
  })

  for await (const ev of engine.streamChat({
    model: 'doubao-2.1-pro',
    messages: [{ role: 'user', content: '写一篇长文' }],
    ephemeral: false,
  })) {
    if (ev.type === 'text') break // Consumer stops early before stream finishes
  }

  assert.equal(breakCalls.length, 1)
  assert.equal(breakCalls[0].cmd, 2240)
  assert.equal(breakCalls[0].uplink_body.break_stream_msg_uplink_body.conversation_id, '90000000000000777')
  assert.equal(breakCalls[0].uplink_body.break_stream_msg_uplink_body.reply_msg_id, '8888888888')
})

test('routes expose /activity, /checkin/all, /quota expiringSoon and /status theme', async () => {
  const handlers = new Map()
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    const h = handlers.get(pathname)
    if (!h) { res.writeHead(404); res.end(); return }
    void h(req, res)
  })
  const ctx = {
    effect(fn) { fn() },
    webServer: {
      register(entry) { handlers.set(entry.path, entry.handler); return () => handlers.delete(entry.path) },
    },
  }
  const act = createActivityLog({ persist: false })
  act.record({ action: 'checkin', status: 'ok', summary: 'ok' })
  act.record({ action: 'login', status: 'error', summary: 'timeout' })

  registerQuotaRoute(ctx, {
    readQuota: async () => ({ ok: true, total: 900, expiringSoon: 150, windows: [], source: 'saved' }),
    readStatus: async () => ({ ephemeral: true, directFirst: true, theme: 'dark' }),
    readActivity: q => act.list(q),
    clearActivity: () => act.clear(),
    runBatchCheckin: async () => ({
      ok: true,
      total: 2,
      succeeded: 1,
      already: 1,
      failed: 0,
      message: '全号签到完成',
      results: [{ id: 'a1', ok: true, state: 'signed' }, { id: 'a2', ok: true, state: 'already' }],
    }),
  })

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  try {
    const q = await fetch(`${base}${QUOTA_ROUTE_PATH}`).then(r => r.json())
    assert.equal(q.total, 900)
    assert.equal(q.expiringSoon, 150)

    const st = await fetch(`${base}${STATUS_ROUTE_PATH}`).then(r => r.json())
    assert.equal(st.theme, 'dark')

    const batch = await fetch(`${base}${CHECKIN_ALL_ROUTE_PATH}`, { method: 'POST' }).then(r => r.json())
    assert.equal(batch.ok, true)
    assert.equal(batch.total, 2)
    assert.equal(batch.succeeded, 1)

    const actErr = await fetch(`${base}${ACTIVITY_ROUTE_PATH}?errorsOnly=1`).then(r => r.json())
    assert.equal(actErr.entries.length, 1)
    assert.equal(actErr.entries[0].action, 'login')

    const cleared = await fetch(`${base}${ACTIVITY_ROUTE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'clear' }),
    }).then(r => r.json())
    assert.equal(cleared.total, 0)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})

test('GitHub & DSH market showcase files exist and are packaged in package.json', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  for (const rel of ['screenshots.json', 'SECURITY.md', 'README.en.md', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} should exist`)
    assert.ok(pkg.files.includes(rel), `${rel} should be included in package.json files`)
  }
  const shots = JSON.parse(fs.readFileSync(path.join(root, 'screenshots.json'), 'utf8'))
  assert.ok(Array.isArray(shots) && shots.length >= 4)
  for (const s of shots) {
    assert.ok(fs.existsSync(path.join(root, s)), `screenshot ${s} should exist`)
  }
})

test('parseQuotaSummary deduplicates identical windows across sections so expiringSoon never double-counts', () => {
  const in2Days = Math.floor(Date.now() / 1000) + 2 * 86400
  const dupWindow = { window_type: 3, total_amount: 500, used_amount: 100, end_time: in2Days }
  const parsed = parseQuotaSummary({
    data: {
      quota_remaining_amount: '400',
      window_limit_section: { window_limit_groups: [{ window_limits: [dupWindow] }] },
      incentive_quota_section: { window_limit_groups: [{ window_limits: [dupWindow] }] },
    },
  })
  assert.equal(parsed.windows.length, 1)
  assert.equal(parsed.expiringSoon, 400)
})

test('DoubaoEngine chatOnce upgrades cross-frame cgen_lwm3 image to watermark-free cgen_wm0 without duplicates', async () => {
  const lwm = 'https://p3.doubao.com/rc_gen_image/hash9988~tplv-a9rns2rl98-cgen_lwm3.webp'
  const wm0 = 'https://p3.doubao.com/rc_gen_image/hash9988~tplv-a9rns2rl98-cgen_wm0.png'
  const engine = createDoubaoEngine({
    config: { ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0, persistRiskState: false },
    cookieSource: async () => ({ header: TEST_COOKIE, source: 'saved', ready: true }),
    getIdentity: () => ({ found: true, identity: { deviceId: '1234567890', webId: '1234567890', aid: '582478' } }),
    listAccounts: () => [],
    fetchImpl: async () => makeSseResponse([
      `data: ${JSON.stringify({ patch_op: [{ patch_value: { content_block: [{ block_type: 2074, content: { creation_block: { creations: [{ image: { image_ori: { url: lwm } } }] } } }] } }] })}`,
      `data: ${JSON.stringify({ patch_op: [{ patch_value: { content_block: [{ block_type: 2074, content: { creation_block: { creations: [{ image: { image_ori_raw: { url: wm0 } } }] } } }] } }] })}`,
      'data: [DONE]',
    ]),
    log: () => {},
  })

  const res = await engine.chatOnce({
    model: 'doubao-image',
    messages: [{ role: 'user', content: '画一只橘猫' }],
    ephemeral: false,
  })
  assert.equal(res.media.length, 1)
  assert.equal(res.media[0].url, wm0)
})

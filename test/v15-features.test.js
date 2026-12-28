import test from 'node:test'
import pluginPackage from '../package.json' with { type: 'json' }
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  VISION_MODES,
  analyzeVision,
  buildVisionPrompt,
  clearVisionMemoryCache,
  computeVisionCacheKey,
  normalizeVisionImages,
  validateVisionImageSource,
} from '../src/doubao-vision.js'
import { buildVideoPromptText, createMediaStudio } from '../src/media-jobs.js'
import { buildMuseVideoPrompt } from '../src/muse-engine.js'
import { BUILTIN_RECIPES } from '../src/recipes.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { QUOTA_ROUTE_PATH, VISION_ANALYZE_ROUTE_PATH, DOCTOR_ROUTE_PATH, GPT_CONFIG_ROUTE_PATH, registerQuotaRoute } from '../src/routes.js'
import { alreadyRanToday, runAutoCheckin } from '../src/auto-checkin.js'
import { claimAllPendingRewards, claimTaskReward } from '../src/doubao-task-actions.js'
import { buildWebhookPayload, notifyDailyDigest } from '../src/notify.js'
import { renderHubDashboardHtml } from '../src/hub-dashboard.js'
import { fetchVideoNoWatermarkUrl, pickVideoInfo } from '../src/media.js'
import { buildChatBody, isGptImageModel } from '../src/protocol.js'
import { resolveMediaSourceBytes, sniffImageMagic } from '../src/upload.js'
import { sanitizeUpstreamSnippet } from '../src/hardening.js'
import { createGptImageEngine } from '../src/gpt-image-engine.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { runDoctor } from '../src/doctor.js'
import { formatDoctorTerminal } from '../scripts/doctor.mjs'

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const TINY_PNG_URI = `data:image/png;base64,${TINY_PNG_B64}`

test('doubao-vision: normalizeVisionImages 与 validateVisionImageSource 正确处理多源输入', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vision-test-'))
  const imgFile = path.join(tmpDir, 'sample.png')
  fs.writeFileSync(imgFile, Buffer.from(TINY_PNG_B64, 'base64'))

  try {
    const list = normalizeVisionImages({
      imagePath: imgFile,
      images: [imgFile, TINY_PNG_URI, 'https://example.com/a.png'],
    })
    assert.equal(list.length, 3)
    assert.equal(validateVisionImageSource(imgFile).ok, true)
    assert.equal(validateVisionImageSource(TINY_PNG_URI).kind, 'data')
    assert.equal(validateVisionImageSource('https://example.com/a.png').kind, 'url')
    assert.equal(validateVisionImageSource(path.join(tmpDir, 'missing.png')).ok, false)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('doubao-vision: 8 种预设模式、SHA-256 缓存命中与 dryRun / Doubao / Muse 路由均正常', async () => {
  clearVisionMemoryCache()
  assert.deepEqual(Object.keys(VISION_MODES).sort(), ['debug', 'diff', 'extract_json', 'general', 'ocr', 'reverse_prompt', 'translate', 'ui'])
  const p = buildVisionPrompt({ mode: 'debug', prompt: '这是什么报错？', imageCount: 2 })
  assert.equal(p.mode, 'debug')
  assert.match(p.text, /2 张图片/)
  assert.match(p.text, /这是什么报错？/)

  const dry = await analyzeVision({}, { imagePath: TINY_PNG_URI, mode: 'ocr', dryRun: true })
  assert.equal(dry.ok, true)
  assert.equal(dry.dryRun, true)
  assert.equal(dry.mode, 'ocr')
  assert.ok(dry.cacheKey)

  let seenDoubao = null
  let callCount = 0
  const fakeEngine = {
    async chatOnce(opts) {
      callCount += 1
      seenDoubao = opts
      return { text: `图中显示 HTTP 500 错误 #${callCount}`, model: 'doubao', notes: [] }
    },
  }
  const dbRes = await analyzeVision({ engine: fakeEngine }, {
    images: [TINY_PNG_URI],
    mode: 'debug',
    prompt: '帮我诊断',
  })
  assert.equal(dbRes.ok, true)
  assert.equal(dbRes.cached, false)
  assert.equal(dbRes.via, 'doubao')
  assert.equal(seenDoubao.ephemeral, true)
  assert.deepEqual(seenDoubao.referenceImages, [TINY_PNG_URI])

  // 相同图片 + 模式 + 问题应直接命中 SHA-256 缓存，不重复调用上游
  const cachedRes = await analyzeVision({ engine: fakeEngine }, {
    images: [TINY_PNG_URI],
    mode: 'debug',
    prompt: '帮我诊断',
  })
  assert.equal(cachedRes.cached, true)
  assert.equal(callCount, 1)
  assert.equal(cachedRes.text, dbRes.text)

  // noCache=true 时强制穿透缓存
  const freshRes = await analyzeVision({ engine: fakeEngine }, {
    images: [TINY_PNG_URI],
    mode: 'debug',
    prompt: '帮我诊断',
    noCache: true,
  })
  assert.equal(freshRes.cached, false)
  assert.equal(callCount, 2)

  assert.equal(
    computeVisionCacheKey({ images: [TINY_PNG_URI], mode: 'reverse_prompt' }),
    computeVisionCacheKey({ images: [TINY_PNG_URI], mode: 'reverse_prompt' }),
  )

  let seenMuse = null
  const museRes = await analyzeVision({
    museEngine: {
      async chatOnce(opts) {
        seenMuse = opts
        return { text: 'Muse 识别结果', model: 'muse-spark' }
      },
    },
  }, {
    images: [TINY_PNG_URI],
    model: 'muse-spark',
    mode: 'ui',
  })
  assert.equal(museRes.ok, true)
  assert.equal(museRes.via, 'muse')
  assert.equal(seenMuse.messages[0].content[1].type, 'image_url')
})

test('Seedance 2.0 专业分镜配方与首尾帧视频提示词完整生效', async () => {
  const ids = new Set(BUILTIN_RECIPES.map(r => r.id))
  for (const requiredId of [
    'seedance-ecommerce-douyin',
    'seedance-tvc-brand',
    'seedance-fight-choreo',
    'seedance-realperson-vlog',
    'seedance-first-last-morph',
  ]) {
    assert.equal(ids.has(requiredId), true, `missing recipe ${requiredId}`)
  }

  const dbPrompt = buildVideoPromptText({
    prompt: '镜头从清晨推进到夜晚',
    hasReferenceImage: true,
    hasEndFrame: true,
    aspectRatio: '16:9',
    duration: 5,
  })
  assert.match(dbPrompt, /首帧/)
  assert.match(dbPrompt, /尾帧/)

  const musePrompt = buildMuseVideoPrompt({
    prompt: '无缝日夜转场',
    hasReference: true,
    hasEndFrame: true,
    aspectRatio: '16:9',
  })
  assert.match(musePrompt, /首帧/)
  assert.match(musePrompt, /尾帧/)

  const studio = createMediaStudio({
    engine: { async *streamChat() {} },
    persist: false,
  })
  const dry = await studio.startVideoJob({
    prompt: '时空转场',
    imagePath: '/tmp/start.png',
    endImagePath: '/tmp/end.png',
    dryRun: true,
  })
  assert.equal(dry.hasEndFrame, true)
  assert.equal(dry.referenceCount, 2)
  assert.match(dry.summary, /尾帧参考图/)
})

test('OpenAI 网关新增 /v1/vision/analyze、MCP doubao_vision 与 /v1/videos end_image', async () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-gw-v15-'))
  let videoCall = null
  const mockEngine = {
    async chatOnce(opts) {
      return { text: `VISION_OK:${opts.referenceImages?.length ?? 0}`, model: 'doubao', notes: [] }
    },
    async *streamChat() {},
  }
  const mockStudio = {
    listJobs: () => [],
    getDailyStats: () => ({}),
    async startVideoJob(opts) {
      videoCall = opts
      return { id: 'vid_1', status: 'queued', model: opts.model || 'doubao', summary: 'queued' }
    },
  }
  const server = createOpenAIGateway({
    engine: mockEngine,
    mediaStudio: mockStudio,
    mediaOutputDir: tmpMedia,
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`

  try {
    const vRes = await fetch(`${base}/v1/vision/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image_base64: TINY_PNG_B64, mode: 'ocr', prompt: '读字' }),
    })
    assert.equal(vRes.status, 200)
    const vJson = await vRes.json()
    assert.equal(vJson.ok, true)
    assert.equal(vJson.text, 'VISION_OK:1')

    const listRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    const listJson = await listRes.json()
    const toolNames = listJson.result.tools.map(t => t.name)
    assert.equal(toolNames.includes('doubao_vision'), true)

    const callRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'doubao_vision', arguments: { imagePath: TINY_PNG_URI, mode: 'general', dryRun: true } },
      }),
    })
    const callJson = await callRes.json()
    assert.equal(callJson.result.structuredContent.dryRun, true)

    const vidRes = await fetch(`${base}/v1/videos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        prompt: '首尾帧过渡',
        image_base64: TINY_PNG_B64,
        end_image_base64: TINY_PNG_B64,
      }),
    })
    assert.equal(vidRes.status, 202)
    assert.ok(videoCall.imagePath)
    assert.ok(videoCall.endImagePath)
  } finally {
    server.close()
    server.closeAllConnections?.()
    fs.rmSync(tmpMedia, { recursive: true, force: true })
  }
})

test('routes.js: 接入 DSH 宿主 connection.requestRejection 双层鉴权', async () => {
  const routes = new Map()
  let rejectCode = 401
  const ctx = {
    get(name) {
      if (name === 'connection') {
        return { requestRejection: () => rejectCode }
      }
      return undefined
    },
    effect(fn) { fn() },
    webServer: {
      register(entry) {
        routes.set(entry.path, entry.handler)
        return () => routes.delete(entry.path)
      },
    },
  }
  registerQuotaRoute(ctx, { readQuota: async () => ({ ok: true, total: 888, windows: [] }) })
  const handler = routes.get(QUOTA_ROUTE_PATH)
  assert.ok(handler)

  const invoke = async () => {
    let status = 0
    let body = ''
    await handler(
      { method: 'GET', url: QUOTA_ROUTE_PATH, headers: { host: '127.0.0.1:3000' }, socket: { localAddress: '127.0.0.1' } },
      {
        writeHead(code) { status = code },
        end(chunk) { body += String(chunk ?? '') },
      },
    )
    return { status, json: JSON.parse(body) }
  }

  const blocked = await invoke()
  assert.equal(blocked.status, 401)
  assert.equal(blocked.json.error, 'unauthorized')

  rejectCode = false
  const allowed = await invoke()
  assert.equal(allowed.status, 200)
  assert.equal(allowed.json.total, 888)
})

test('auto-checkin: 里程碑/部分项 skipped 不锁死当日状态，到点自动补领', async () => {
  const prevHome = process.env.DSH_HOME
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-checkin-partial-'))
  process.env.DSH_HOME = tmpHome
  try {
    const t0 = Date.UTC(2026, 11, 8, 2, 0, 0) // 2026-12-08 10:00 UTC+8
    const out1 = await runAutoCheckin({
      delayMs: 0,
      staggerMs: 0,
      nowMs: t0,
      partialRetryDelayMs: 60_000,
      accounts: () => [{ id: 'a1', label: '主号' }],
      runOne: async () => ({ ok: true, state: 'signed', pendingMilestones: true, message: '已签，里程碑待补领' }),
    })
    assert.equal(out1.ran, true)
    assert.equal(out1.partialPending, true)
    assert.equal(out1.nextRetryAt, t0 + 60_000)
    assert.equal(alreadyRanToday(undefined, t0 + 10_000), true)
    assert.equal(alreadyRanToday(undefined, t0 + 61_000), false)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
})

test('media-jobs: 双引擎 A/B 对比 (Seedream vs Muse) 与批量 count 生图', async () => {
  let dbRounds = 0
  const studio = createMediaStudio({
    engine: {
      async chatOnce() {
        dbRounds += 1
        return {
          text: 'ok',
          model: 'doubao-image',
          media: [{ kind: 'image', url: `https://example.com/db-${dbRounds}.png` }],
        }
      },
    },
    museEngine: {
      async generateMedia() {
        return {
          ok: true,
          model: 'muse-image',
          items: [{ kind: 'image', url: 'https://example.com/muse-1.png' }],
          summary: 'muse ok',
        }
      },
    },
    downloadMedia: async url => ({ path: `/tmp/${path.basename(url)}`, kind: 'image', bytes: 64, ext: 'png' }),
    persist: false,
  })

  const batch = await studio.generateImage({ prompt: '一只戴墨镜的橘猫', count: 2 })
  assert.equal(batch.ok, true)
  assert.equal(batch.items.length, 2)
  assert.equal(dbRounds, 2)

  const cmp = await studio.compareDualEngineImage({ prompt: '赛博朋克雨夜' })
  assert.equal(cmp.ok, true)
  assert.equal(cmp.compare, true)
  assert.equal(cmp.items.length, 2)
  assert.deepEqual(cmp.items.map(i => i.engine).sort(), ['doubao-image', 'muse-image'])
})

test('doubao-task-actions: c2b_guide 外部识别、select_work_fields 直领与 claimAllPendingRewards 闭环', async () => {
  const ext = await claimTaskReward({ cookieHeader: 'sid_tt=1', taskCode: 'c2b_guide', preferHeadless: false })
  assert.equal(ext.ok, false)
  assert.equal(ext.state, 'external_guide')

  let seenHeadlessCodes = null
  const all = await claimAllPendingRewards({
    cookieHeader: 'sid_tt=1',
    includeCheckin: false,
    preferHeadless: true,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        code: 0,
        data: {
          progress: { total_amount: 3000 },
          tasks: [
            { campaign_code: 'c2b_guide', task_status: 0 },
            { campaign_code: 'select_work_fields', task_status: 2, task_id: '123' },
            { campaign_code: 'daily_signin', task_status: 3, daily_checkin: { checked_in_today: true } },
          ],
          milestones: [
            { campaign_code: 'points_milestone_500', milestone_threshold: 500, task_status: 2, reward_summaries: [{ reward_amount: 200 }] },
            { campaign_code: 'points_milestone_2000', milestone_threshold: 2000, task_status: 2, reward_summaries: [{ reward_amount: 500 }] },
          ],
        },
      }),
    }),
    headlessClaimImpl: async opts => {
      seenHeadlessCodes = opts.taskCodes
      return {
        ok: true,
        state: 'claimed',
        via: 'headless_browser',
        claimed: opts.taskCodes.map(c => ({ code: c, ok: true, reward: 200 })),
        skipped: [],
        failed: [],
        totalReward: 600,
        pendingMilestones: false,
        message: '成功领取 3 项（共 +600 额度）',
      }
    },
  })
  assert.equal(all.ok, true)
  assert.deepEqual(seenHeadlessCodes, ['select_work_fields', 'points_milestone_500', 'points_milestone_2000'])
  assert.equal(all.totalReward, 600)
})

test('notify.js + hub-dashboard.js + routes.js: 日报多平台 Webhook 适配、/ui 新面板与视觉路由', async () => {
  assert.equal(buildWebhookPayload('https://open.feishu.cn/open-apis/bot/v2/hook/x', 'T', 'B').msg_type, 'text')
  assert.equal(buildWebhookPayload('https://oapi.dingtalk.com/robot/send?access_token=x', 'T', 'B').msgtype, 'text')
  assert.equal(buildWebhookPayload('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x', 'T', 'B').msgtype, 'text')
  assert.equal(typeof buildWebhookPayload('https://api.telegram.org/botX/sendMessage', 'T', 'B').text, 'string')

  let webhookBody = null
  const dig = await notifyDailyDigest(
    { date: '2026-12-09', checkinSummary: '签到成功 +200', rewardAdded: 200, quotaTotal: 3200, museUsableCount: 2 },
    {
      desktop: false,
      webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/demo',
      fetchImpl: async (_url, init) => {
        webhookBody = JSON.parse(init.body)
        return { ok: true, status: 200 }
      },
    },
  )
  assert.equal(dig.webhookSent, true)
  assert.equal(webhookBody.msg_type, 'text')
  assert.match(webhookBody.content.text, /3,200/)

  const html = renderHubDashboardHtml({ version: '1.5.0', port: 8793 })
  assert.match(html, /v1\.5\.0/)
  assert.match(html, /豆包之眼/)
  assert.match(html, /多引擎同屏对比/)
  assert.match(html, /gpt-image/)
  assert.match(html, /一键领完/)
  assert.match(html, /pg-ref-end/)

  // 验证 /plugins/dsh-doubao-signin/vision/analyze 路由挂载
  const routes = new Map()
  registerQuotaRoute(
    { effect(fn) { fn() }, webServer: { register(e) { routes.set(e.path, e.handler); return () => {} } } },
    { readQuota: async () => ({ ok: true }), analyzeVisionRoute: async () => ({ ok: true, text: 'REVERSED' }) },
  )
  assert.ok(routes.has(VISION_ANALYZE_ROUTE_PATH))
})

test('豆包视频真无水印直链 (get_without_watermark) 与图生视频双消息协议', async () => {
  const picked = pickVideoInfo({
    vid: 'v0200fg10000demo',
    download_url: 'https://cdn.example.com/watermarked.mp4',
  })
  assert.equal(picked.vid, 'v0200fg10000demo')

  let seenBody = null
  const nowm = await fetchVideoNoWatermarkUrl('v0200fg10000demo', {
    cookieHeader: 'sessionid=demo',
    fetchImpl: async (_url, init) => {
      seenBody = JSON.parse(init.body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          code: 0,
          data: {
            download_video: {
              v0200fg10000demo: {
                download_url: 'https://cdn.example.com/unwatermarked.mp4',
                duration: 5,
              },
            },
          },
        }),
      }
    },
  })
  assert.deepEqual(seenBody, { vid: ['v0200fg10000demo'] })
  assert.equal(nowm.url, 'https://cdn.example.com/unwatermarked.mp4')

  // 图生视频（videoGen + imageAttachments）必须拆成两条 messages（先 10052 附件、后 10000 文本）
  const vidBody = buildChatBody({
    model: 'doubao-video',
    skill: 'videoGen',
    prompt: '让画面中的人物微笑挥手',
    imageAttachments: [{ uri: 'tos-cn-i-demo/1', cdnUrl: 'https://cdn.example.com/1.png', width: 512, height: 512, format: 'png' }],
  })
  assert.equal(vidBody.messages.length, 2)
  assert.equal(vidBody.messages[0].content_block[0].block_type, 10052)
  assert.equal(vidBody.messages[1].content_block[0].block_type, 10000)

  // 普通图文对话保持单 message 向后兼容
  const imgBody = buildChatBody({
    model: 'doubao-image',
    skill: 'imageGen',
    prompt: '画一只猫',
    imageAttachments: [{ uri: 'tos-cn-i-demo/1', cdnUrl: 'https://cdn.example.com/1.png', width: 512, height: 512, format: 'png' }],
  })
  assert.equal(imgBody.messages.length, 1)
})

test('安全边界加固：参考图魔数/体积校验、same-site/Origin:null 拦截、错误行级脱敏', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-sec-test-'))
  const fakePng = path.join(tmpDir, 'id_rsa.png')
  const realPng = path.join(tmpDir, 'real.png')
  fs.writeFileSync(fakePng, '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET\n')
  fs.writeFileSync(realPng, Buffer.from(TINY_PNG_B64, 'base64'))

  try {
    assert.equal(sniffImageMagic(fs.readFileSync(realPng)), 'png')
    assert.equal(sniffImageMagic(fs.readFileSync(fakePng)), '')
    await assert.rejects(() => resolveMediaSourceBytes(fakePng, { requireImage: true }), /魔数校验未通过/)
    await assert.rejects(() => resolveMediaSourceBytes(realPng, { requireImage: true, maxBytes: 10 }), /超过上限/)
    assert.equal(validateVisionImageSource(fakePng).ok, false)
    assert.equal(validateVisionImageSource(realPng).ok, true)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }

  // 行级凭据脱敏
  const redacted = sanitizeUpstreamSnippet([
    'Gateway error 502',
    'Authorization: Bearer sk-secret-123',
    'sessionid_ss=deadbeef12345678',
    'sid_guard=secret_cookie_val',
    'Please retry later',
  ].join('\n'))
  assert.match(redacted, /Gateway error 502/)
  assert.match(redacted, /Please retry later/)
  assert.doesNotMatch(redacted, /sk-secret-123|deadbeef12345678|secret_cookie_val/)

  // 路由安全：same-site 与 Origin: null 均 403，same-origin 与桌面桥（缺双头+宿主鉴权过）均 200
  const routes = new Map()
  registerQuotaRoute(
    {
      get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: fn => fn(),
      webServer: { register: e => { routes.set(e.path, e.handler); return () => {} } },
    },
    { readQuota: async () => ({ ok: true, total: 100, windows: [] }) },
  )
  const handler = routes.get(QUOTA_ROUTE_PATH)
  const callWith = async headers => {
    let status = 0
    let body = ''
    await handler(
      { method: 'GET', url: QUOTA_ROUTE_PATH, headers: { host: '127.0.0.1:3000', ...headers }, socket: { localAddress: '127.0.0.1' } },
      { writeHead(c) { status = c }, end(d) { body += String(d ?? '') } },
    )
    return { status, body: JSON.parse(body) }
  }
  assert.equal((await callWith({ 'sec-fetch-site': 'same-site' })).status, 403)
  assert.equal((await callWith({ origin: 'null' })).status, 403)
  assert.equal((await callWith({ 'sec-fetch-site': 'same-origin' })).status, 200)
  assert.equal((await callWith({})).status, 200)
})

test('第三引擎 gpt-image 与三引擎 A/B/C 并发对比 (Seedream vs Muse vs GPT)', async () => {
  assert.equal(isGptImageModel('gpt-image'), true)
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-gpt-img-'))
  try {
    const gptEngine = createGptImageEngine({
      configPath: '',
      initialConfig: { gptImageBaseUrl: 'https://api.example.com/v1', gptImageApiKey: 'sk-demo', gptImageModel: 'gpt-image-1' },
      mediaOutputDir: tmpOut,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ b64_json: TINY_PNG_B64 }] }),
      }),
    })
    assert.equal(gptEngine.isReady(), true)

    const studio = createMediaStudio({
      engine: {
        async chatOnce() {
          return { text: 'ok', model: 'doubao-image', media: [{ kind: 'image', url: 'https://example.com/db.png' }] }
        },
      },
      museEngine: {
        async generateMedia() {
          return { ok: true, model: 'muse-image', items: [{ kind: 'image', url: 'https://example.com/muse.png' }], summary: 'ok' }
        },
      },
      gptEngine,
      downloadMedia: async url => ({ path: path.join(tmpOut, path.basename(url)), kind: 'image', bytes: 64, ext: 'png' }),
      persist: false,
    })

    const directGpt = await studio.generateImage({ model: 'gpt-image', prompt: '极简玻璃花瓶', outputDir: tmpOut })
    assert.equal(directGpt.ok, true)
    assert.equal(directGpt.via, 'gpt-api')
    assert.equal(fs.existsSync(directGpt.localPaths[0]), true)

    const cmp3 = await studio.compareDualEngineImage({ prompt: '三引擎同台对比', outputDir: tmpOut })
    assert.equal(cmp3.ok, true)
    assert.equal(cmp3.items.length, 3)
    assert.deepEqual(cmp3.items.map(i => i.engine).sort(), ['doubao-image', 'gpt-image', 'muse-image'])
    assert.match(cmp3.summary, /三引擎 A\/B\/C 对比/)
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true })
  }
})

test('回归修复: adapter 与网关 gpt-image 路由、/v1/hub/status v1.5.0、same-site/null Origin 防护、/ui XSS 转义与胶囊状态', async () => {
  // 1. doubao-adapter 选中 gpt-image 时必须走 mediaStudio.generateImage 而非落到豆包聊天引擎
  let doubaoCalled = false
  let studioCalledWith = null
  const adapter = createDoubaoAdapter({
    engine: {
      async *streamChat() {
        doubaoCalled = true
        yield { type: 'text', text: 'wrong' }
      },
      async chatOnce() {
        doubaoCalled = true
        return { text: 'wrong' }
      },
    },
    mediaStudio: {
      async generateImage(opts) {
        studioCalledWith = opts
        return {
          ok: true,
          items: [{ kind: 'image', url: 'https://cdn.example.com/gpt.png', localPath: '/tmp/gpt.png' }],
        }
      },
    },
  })
  const evs = []
  for await (const ev of adapter.stream({ model: 'gpt-image', messages: [{ role: 'user', content: '一只柴犬' }] })) {
    evs.push(ev)
  }
  assert.equal(doubaoCalled, false)
  assert.equal(studioCalledWith?.model, 'gpt-image')
  assert.equal(studioCalledWith?.prompt, '一只柴犬')
  assert.ok(evs.some(e => e.type === 'finish'))

  // 2. gpt-image 内存模式 saveConfig 不丢状态 + 克制默认模型选择器（未配扩展不刷屏，配完自动解锁）
  const memGpt = createGptImageEngine({
    configPath: '',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: TINY_PNG_B64 }] }) }),
  })
  assert.equal(memGpt.isReady(), false)
  const restrainedAdapter = createDoubaoAdapter({
    engine: { async *streamChat() {}, async chatOnce() { return { text: '' } } },
    museEngine: { async generateMedia() { return { items: [] } } },
    gptEngine: memGpt,
    isMuseReady: () => false,
    isGptReady: () => memGpt.isReady(),
  })
  const minimalModels = await restrainedAdapter.listModels('doubao')
  assert.ok(minimalModels.some(m => m.id === 'doubao-image') && minimalModels.some(m => m.id === 'doubao-video'))
  assert.ok(!minimalModels.some(m => m.id === 'muse-image'), '未配 Muse 时模型选择器不应展示 muse-image')
  assert.ok(!minimalModels.some(m => m.id === 'gpt-image'), '未配 gpt-image 时模型选择器不应展示 gpt-image')

  const saved = memGpt.saveConfig({ baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'gpt-image-1' })
  assert.equal(saved.ready, true)
  assert.equal(memGpt.isReady(), true)
  const unlockedModels = await restrainedAdapter.listModels('doubao')
  assert.ok(unlockedModels.some(m => m.id === 'gpt-image'), '配置完 gpt-image 后应自动解锁进模型选择器')

  // 3. 网关: /v1/chat/completions model="gpt-image"、/v1/hub/status v1.5.0、same-site & Origin: null 拦截
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-gw-reg-'))
  let gwDoubaoCalled = false
  const server = createOpenAIGateway({
    engine: {
      async chatOnce() { gwDoubaoCalled = true; return { text: 'wrong' } },
      async *streamChat() { gwDoubaoCalled = true; yield { type: 'text', text: 'wrong' } },
    },
    gptEngine: memGpt,
    mediaOutputDir: tmpMedia,
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  try {
    const st = await fetch(`http://127.0.0.1:${port}/v1/hub/status`).then(r => r.json())
    assert.equal(st.version, pluginPackage.version)
    assert.equal(st.gptImageAvailable, true)
    assert.ok(st.creativeModels.includes('gpt-image'))
    assert.equal(st.endpoints.vision, '/v1/vision/analyze')
    assert.equal(st.endpoints.gptConfig, '/v1/hub/gpt/config')

    const chatRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-image', messages: [{ role: 'user', content: '极简建筑' }] }),
    })
    assert.equal(chatRes.status, 200)
    const chatJson = await chatRes.json()
    assert.equal(gwDoubaoCalled, false)
    assert.match(chatJson.choices[0].message.content, /!\[.*\]\(http:\/\/127\.0\.0\.1:/)

    const blockedSameSite = await fetch(`http://127.0.0.1:${port}/v1/hub/status`, {
      headers: { 'sec-fetch-site': 'same-site' },
    })
    assert.equal(blockedSameSite.status, 403)
    const blockedNullOrigin = await fetch(`http://127.0.0.1:${port}/v1/hub/status`, {
      headers: { origin: 'null' },
    })
    assert.equal(blockedNullOrigin.status, 403)
  } finally {
    server.close()
    server.closeAllConnections?.()
    fs.rmSync(tmpMedia, { recursive: true, force: true })
  }

  // 4. doubao-engine: I2V 双消息拆分时仍正确读取第二条消息中的 text_block 并生效预算截断
  let capturedBody = null
  const i2vEngine = createDoubaoEngine({
    config: { ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0 },
    listAccounts: () => [],
    cookieSource: async () => ({
      header: 'sessionid=1; sessionid_ss=1; sid_tt=1; sid_guard=1; uid_tt=1; ttwid=1; odin_tt=1; passport_csrf_token=1; s_v_web_id=1',
      source: 'test',
      ready: true,
    }),
    uploadImage: async () => ({
      uri: 'tos-cn-i-demo/first.png',
      cdnUrl: 'https://cdn.example.com/first.png',
      name: 'first.png',
      format: 'png',
      width: 512,
      height: 512,
    }),
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(init.body)
      return new Response('event: message\ndata: {"event_type":2003,"event_data":"{}"}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  await i2vEngine.chatOnce({
    model: 'doubao-video',
    skill: 'videoGen',
    ephemeral: false,
    messages: [{ role: 'user', content: '风吹麦浪'.repeat(25_000) + '\n镜头缓慢推近。' }],
    referenceImages: [TINY_PNG_URI],
  })
  assert.equal(capturedBody?.messages?.length, 2)
  assert.equal(capturedBody.messages[0].content_block[0].block_type, 10052)
  const msg1Text = capturedBody.messages[1].content_block[0].content.text_block.text
  assert.ok(msg1Text.includes('镜头缓慢推近'), '默认预算下 10 万字 prompt 不应再被 32K 旧上限砍尾')
  assert.ok(msg1Text.length > 90_000, '默认预算应容纳 10 万字符而不再误截断')

  // 显式配置 promptMaxChars 时仍应按预算截断并保留结尾
  capturedBody = null
  const cappedEngine = createDoubaoEngine({
    config: { ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0, promptMaxChars: 30_000 },
    listAccounts: () => [],
    cookieSource: async () => ({
      header: 'sessionid=1; sessionid_ss=1; sid_tt=1; sid_guard=1; uid_tt=1; ttwid=1; odin_tt=1; passport_csrf_token=1; s_v_web_id=1',
      source: 'test',
      ready: true,
    }),
    uploadImage: async () => ({
      uri: 'tos-cn-i-demo/first.png',
      cdnUrl: 'https://cdn.example.com/first.png',
      name: 'first.png',
      format: 'png',
      width: 512,
      height: 512,
    }),
    log: () => {},
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(init.body)
      return new Response('event: message\ndata: {"event_type":2003,"event_data":"{}"}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })
  await cappedEngine.chatOnce({
    model: 'doubao-video',
    skill: 'videoGen',
    ephemeral: false,
    messages: [{ role: 'user', content: '风吹麦浪'.repeat(25_000) + '\n镜头缓慢推近。' }],
    referenceImages: [TINY_PNG_URI],
  })
  const cappedText = capturedBody.messages[1].content_block[0].content.text_block.text
  assert.match(cappedText, /已截断/)
  assert.match(cappedText, /镜头缓慢推近/)
  assert.ok(cappedText.length < 40_000, '显式配置 promptMaxChars=30000 时应截断到预算附近')

  // 5. /ui XSS 转义 + 一键体检 + client/doubao-card.js 胶囊状态校验
  const uiHtml = renderHubDashboardHtml({ version: '1.5.0', port: 8793 })
  assert.match(uiHtml, /const escHtml =/)
  assert.match(uiHtml, /const safeMediaSrc =/)
  assert.match(uiHtml, /escHtml\(it\.title \|\| it\.code\)/)
  assert.match(uiHtml, /\/v1\/hub\/doctor/)

  const cardSrc = fs.readFileSync(path.resolve('client/doubao-card.js'), 'utf8')
  assert.match(cardSrc, /snap\.checkinState === 'claimable'/)
  assert.match(cardSrc, /'already'/)
  assert.ok(!cardSrc.includes('GalleryWorkspacePanel'))
})

test('一键体检 Doctor：准确诊断阻断/提醒/正常项，并接入插件路由与 /v1/hub/doctor', async () => {
  const broken = await runDoctor({
    cookieSource: async () => ({ header: '' }),
    listAccounts: () => [],
    resolveIdentity: () => ({}),
    detectBrowser: () => '',
    readCircuit: () => ({ open: true, remainingSec: 120 }),
    readCheckinStatus: async () => ({ ok: false, state: 'unlogged', message: 'Cookie 失效' }),
    readMuseStatus: () => ({ usableCount: 0 }),
    readGatewayStatus: () => ({ gatewayEnabled: false, gatewayPort: 8793, gatewayListening: false }),
    readGptStatus: () => ({ ready: false, mode: 'api' }),
  })
  assert.equal(broken.ok, false)
  assert.ok(broken.counts.fail >= 2)
  assert.equal(broken.checks.find(c => c.id === 'cookie')?.fixAction, 'login')
  assert.equal(broken.checks.find(c => c.id === 'risk')?.fixAction, 'reset_circuit')

  const healthy = await runDoctor({
    cookieSource: async () => ({ header: 'sid_tt=1', source: 'saved' }),
    listAccounts: () => [{ id: 'a1' }],
    resolveIdentity: () => ({ deviceId: '1234567890', desktopRegistered: true }),
    detectBrowser: () => 'C:\\Edge\\msedge.exe',
    readCircuit: () => ({ open: false, remainingSec: 0 }),
    readCheckinRisk: () => ({ attemptsToday: 0, limit: 2, blocked: false }),
    readCheckinStatus: async () => ({ ok: true, state: 'claimable', message: '今日可签 +200' }),
    readMuseStatus: () => ({ usableCount: 1 }),
    readGatewayStatus: () => ({ gatewayEnabled: true, gatewayPort: 8793, gatewayListening: true }),
    readGptStatus: () => ({ ready: true, mode: 'api' }),
  })
  assert.equal(healthy.ok, true)
  assert.equal(healthy.counts.fail, 0)
  assert.equal(healthy.checks.find(c => c.id === 'checkin')?.fixAction, 'checkin')

  const routes = new Map()
  const memGpt2 = createGptImageEngine({ configPath: '' })
  registerQuotaRoute(
    {
      effect: fn => fn(),
      webServer: { register: e => { routes.set(e.path, e.handler); return () => {} } },
    },
    {
      readQuota: async () => ({ ok: true, total: 100, windows: [] }),
      readDoctor: async () => healthy,
      readGptConfig: () => memGpt2.getStatus(),
      saveGptConfig: body => memGpt2.saveConfig(body),
    },
  )
  const docHandler = routes.get(DOCTOR_ROUTE_PATH)
  assert.ok(docHandler, '应注册 /plugins/dsh-doubao-signin/doctor')
  let st = 0
  let raw = ''
  await docHandler(
    { method: 'GET', url: DOCTOR_ROUTE_PATH, headers: { host: '127.0.0.1:3000' }, socket: { localAddress: '127.0.0.1' } },
    { writeHead(c) { st = c }, end(b) { raw += String(b ?? '') } },
  )
  assert.equal(st, 200)
  assert.equal(JSON.parse(raw).ok, true)

  // CLI Doctor 终端格式化输出校验
  const termOut = formatDoctorTerminal(broken, { color: false })
  assert.match(termOut, /dsh-doubao-signin 一键体检报告/)
  assert.match(termOut, /修复建议/)

  // 插件 gpt/config 路由 GET + POST 读写一致（与 /ui 单一真相来源）
  const gptHandler = routes.get(GPT_CONFIG_ROUTE_PATH)
  assert.ok(gptHandler, '应注册 /plugins/dsh-doubao-signin/gpt/config')
  let gptSt = 0
  let gptRaw = ''
  await gptHandler(
    {
      method: 'POST',
      url: GPT_CONFIG_ROUTE_PATH,
      headers: { host: '127.0.0.1:3000', 'content-type': 'application/json' },
      socket: { localAddress: '127.0.0.1' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify({ mode: 'api', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-1', model: 'gpt-image-1' }))
      },
    },
    { writeHead(c) { gptSt = c }, end(b) { gptRaw += String(b ?? '') } },
  )
  assert.equal(gptSt, 200)
  assert.equal(JSON.parse(gptRaw).ready, true)
  assert.equal(memGpt2.isReady(), true)
})

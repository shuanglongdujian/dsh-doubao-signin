import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { explainError, formatDiagnosticMarkdown } from '../src/error-advisor.js'
import { buildPromptEnhancerMessages, selectSmartModel } from '../src/smart-router.js'
import { VISION_MODES, analyzeVision, clearVisionMemoryCache, getVisionCacheStats } from '../src/doubao-vision.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { renderHubDashboardHtml } from '../src/hub-dashboard.js'
import { renderSetupGuide } from '../scripts/setup.mjs'
import { isSmartModel } from '../src/protocol.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import {
  addAccount,
  clearAccountError,
  listPoolAccounts,
  pickAccount,
  preferAccount,
  removeAccount,
  renameAccount,
  setAccountEnabled,
} from '../src/account-pool.js'
import {
  ACCOUNTS_ACTION_ROUTE_PATH,
  ACCOUNTS_ROUTE_PATH,
  LOGIN_START_ROUTE_PATH,
  registerQuotaRoute,
} from '../src/routes.js'

const TINY_PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('error-advisor: 精准翻译常见错误码并导出 100% 脱敏 Markdown 诊断报告', () => {
  assert.equal(explainError(new Error('710012001 Cookie 失效')).code, 'AUTH_EXPIRED')
  assert.equal(explainError(new Error('code 710010702 risk_blocked')).code, 'CHECKIN_RISK_710010702')
  assert.equal(explainError(new Error('遇到 Cloudflare Turnstile 验证')).code, 'HUMAN_VERIFICATION')
  assert.equal(explainError(new Error('710022002 访问频繁')).code, 'RATE_LIMITED')
  const paused = explainError(new Error('豆包处于风控熔断冷却中。上次插件请求被豆包拦截（710022004）。原窗口未出现滑块。'))
  assert.equal(paused.code, 'CIRCUIT_OPEN')
  assert.equal(paused.retryable, false)
  assert.equal(explainError(new Error('DOUBAO_CIRCUIT_OPEN')).code, 'CIRCUIT_OPEN')
  assert.equal(explainError(new Error('allowSpend=false')).code, 'SPEND_GUARD_BLOCKED')
  assert.equal(explainError(new Error('connect ECONNREFUSED 127.0.0.1:8793')).code, 'NETWORK_ERROR')
  assert.equal(explainError(new Error('listen EADDRINUSE :::8793')).code, 'PORT_IN_USE')
  assert.equal(explainError(new Error('魔数校验未通过')).code, 'INVALID_MEDIA_INPUT')
  assert.equal(explainError(new Error('some random failure')).code, 'UNKNOWN_ERROR')

  const md = formatDiagnosticMarkdown({
    ok: true,
    summary: '全部健康',
    checkedAt: '2026-12-09T15:00:00.000Z',
    checks: [
      { id: 'identity', title: '设备指纹', status: 'ok', summary: '已绑定', detail: 'device_id=1234567890 路径 C:\\Users\\alice\\AppData\\foo' },
      { id: 'browser', title: '浏览器', status: 'ok', summary: '可用', detail: '/Users/bob/bin/chrome' },
    ],
  }, { version: '1.5.0', platform: 'win32', arch: 'x64', nodeVersion: '24.15.0' })
  assert.match(md, /### dsh-doubao-signin 脱敏体检报告/)
  assert.doesNotMatch(md, /alice|bob|1234567890/)
  assert.match(md, /<USER_HOME>/)
  assert.match(md, /device_id=<REDACTED>/)
})

test('smart-router: 按意图、上下文长度与剩余额度自动省流路由 + 扩写分镜模板', () => {
  const shortQa = selectSmartModel({ messages: [{ role: 'user', content: '你好，帮我翻译 hello' }] })
  assert.equal(shortQa.model, 'doubao')
  assert.equal(shortQa.estimatedRate, '0x')

  const codeRich = selectSmartModel({
    messages: [{ role: 'user', content: '帮我重构这段 TypeScript async function 解决 TypeError 报错' }],
    remainingCredits: 5000,
  })
  assert.equal(codeRich.model, 'deepseek-v4-pro')

  const codeSave = selectSmartModel({
    messages: [{ role: 'user', content: '帮我调试这段 Python 代码里的 bug' }],
    remainingCredits: 120,
    minCreditsToKeep: 100,
  })
  assert.equal(codeSave.model, 'deepseek-v4.1-flash')
  assert.equal(codeSave.estimatedRate, '0.01x')

  const longCtx = selectSmartModel({
    messages: [{ role: 'user', content: '日志行\n'.repeat(12_000) }],
    conserveCredits: false,
  })
  assert.equal(longCtx.model, 'qwen4-max')
  assert.equal(longCtx.tier, 'long_context')

  const imgPrompt = buildPromptEnhancerMessages({ prompt: '雨夜橘猫', kind: 'image', aspectRatio: '16:9' })
  assert.match(imgPrompt.system, /Seedream/)
  assert.match(imgPrompt.messages[0].content, /雨夜橘猫/)

  const vidPrompt = buildPromptEnhancerMessages({ prompt: '女孩回头微笑', kind: 'video', language: 'en' })
  assert.match(vidPrompt.system, /Seedance 2\.0/)
  assert.match(vidPrompt.system, /English/)
})

test('doubao-vision: 新增 translate / extract_json 模式共 8 种 + 缓存统计 API', async () => {
  assert.equal(Object.keys(VISION_MODES).length, 8)
  assert.ok(VISION_MODES.translate && VISION_MODES.extract_json)
  clearVisionMemoryCache()

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vis-stats-'))
  const cacheFile = path.join(tmpDir, 'vision-cache.json')
  try {
    const res = await analyzeVision(
      { engine: { async chatOnce() { return { text: '{"total":99}', model: 'doubao' } } } },
      { image: TINY_PNG_URI, mode: 'extract_json', cachePath: cacheFile },
    )
    assert.equal(res.ok, true)
    const stats = getVisionCacheStats(cacheFile)
    assert.ok(stats.memoryEntries >= 1 && stats.diskEntries >= 1 && stats.ttlHours === 24)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('网关升级: /v1/prompt/enhance、MCP doubao_enhance_prompt、/v1/hub/history、脱敏 Doctor 与结构化 error.advice', async () => {
  const tmpMedia = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-gw-next-'))
  const sampleImg = path.join(tmpMedia, 'demo.png')
  fs.writeFileSync(sampleImg, Buffer.from(TINY_PNG_URI.split(',')[1], 'base64'))

  const server = createOpenAIGateway({
    engine: {
      async chatOnce(opts) {
        if (opts?.messages?.[0]?.content?.includes('霓虹雨夜')) {
          return { text: '广角低机位电影镜头，雨夜霓虹反射在湿润柏油路面上，赛博质感细节丰富', model: 'doubao' }
        }
        return { text: 'ok', model: 'doubao', media: [{ kind: 'image', url: 'https://example.com/a.png' }] }
      },
      async *streamChat() {
        yield { type: 'text', text: 'ok' }
      },
    },
    mediaOutputDir: tmpMedia,
    hubActions: {
      readDoctor: async () => ({
        ok: true,
        summary: '全部健康（5 项正常）',
        checks: [{ id: 'cookie', title: '豆包登录凭据', status: 'ok', summary: '已就绪', detail: 'saved' }],
      }),
    },
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  try {
    const base = `http://127.0.0.1:${port}`

    // 1. /v1/prompt/enhance
    const enh = await fetch(`${base}/v1/prompt/enhance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: '霓虹雨夜', kind: 'image', aspect_ratio: '16:9' }),
    }).then(r => r.json())
    assert.equal(enh.ok, true)
    assert.match(enh.enhanced, /电影镜头/)

    // 2. MCP tools/list & doubao_enhance_prompt
    const mcpList = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }).then(r => r.json())
    assert.ok(mcpList.result.tools.some(t => t.name === 'doubao_enhance_prompt'))

    const mcpCall = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'doubao_enhance_prompt', arguments: { prompt: '霓虹雨夜', kind: 'video' } },
      }),
    }).then(r => r.json())
    assert.equal(mcpCall.result.structuredContent.ok, true)

    // 3. /v1/hub/doctor 带脱敏 markdown 报告 + /v1/hub/history + /v1/hub/status 新端点
    const doc = await fetch(`${base}/v1/hub/doctor`).then(r => r.json())
    assert.equal(doc.ok, true)
    assert.match(doc.markdown, /脱敏体检报告/)

    const hist = await fetch(`${base}/v1/hub/history`).then(r => r.json())
    assert.equal(hist.ok, true)
    assert.ok(Array.isArray(hist.data))

    const st = await fetch(`${base}/v1/hub/status`).then(r => r.json())
    assert.equal(st.endpoints.enhance, '/v1/prompt/enhance')
    assert.equal(st.endpoints.history, '/v1/hub/history')
    assert.ok(st.visionCache && typeof st.visionCache.ttlHours === 'number')

    // 4. 400 错误响应包含结构化 error.advice
    const badRes = await fetch(`${base}/v1/prompt/enhance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: '' }),
    })
    assert.equal(badRes.status, 400)
    const badJson = await badRes.json()
    assert.ok(badJson.error?.advice?.action)

    // 5. /ui HTML 包含 AI 扩写、历史条、新识图模式与拖拽上传 + setup.mjs 渲染
    const ui = renderHubDashboardHtml({ version: '1.5.0', port })
    assert.match(ui, /btn-enhance/)
    assert.match(ui, /btn-doctor-copy/)
    assert.match(ui, /pg-history/)
    assert.match(ui, /value="translate"/)
    assert.match(ui, /value="extract_json"/)
    assert.match(ui, /addEventListener\('drop'/)

    const guide = renderSetupGuide({ dsh: { found: true, profileDir: 'C:\\demo' }, port: 8793 })
    assert.match(guide, /30 秒极速接入清单/)
    assert.match(guide, /npm run doctor -- --markdown/)
  } finally {
    server.close()
    server.closeAllConnections?.()
    fs.rmSync(tmpMedia, { recursive: true, force: true })
  }
})

test('doubao-smart 智能省流模型：模型选择器、引擎按意图/低余额路由与 OpenAI 网关端到端打通', async () => {
  assert.equal(isSmartModel('doubao-smart'), true)
  assert.equal(isSmartModel('doubao'), false)

  const adapter = createDoubaoAdapter({
    engine: { async *streamChat() {}, async chatOnce() { return { text: 'ok' } } },
  })
  const fullModels = await adapter.listModels('doubao')
  const smartEntry = fullModels.find(m => m.id === 'doubao-smart')
  assert.ok(smartEntry, '默认模型选择器应展示 doubao-smart')
  assert.equal(smartEntry.badge?.text?.zh, '省流')
  assert.deepEqual(smartEntry.inputModalities, ['text'])

  // 引擎层动态按意图与余额选模型
  const seenUrls = []
  let mockCredits = 100
  const smartEngine = createDoubaoEngine({
    config: { ephemeral: false, directFirst: true, allowBridgeFallback: false, minIntervalMs: 0, minCreditsToKeep: 100 },
    listAccounts: () => [],
    getRemainingCredits: () => mockCredits,
    cookieSource: async () => ({
      header: 'sessionid=1; sessionid_ss=1; sid_tt=1; sid_guard=1; uid_tt=1; ttwid=1; odin_tt=1; passport_csrf_token=1; s_v_web_id=1',
      source: 'test',
      ready: true,
    }),
    fetchImpl: async (url, init) => {
      seenUrls.push({ url: String(url), body: JSON.parse(init.body) })
      return new Response('event: message\ndata: {"event_type":2003,"event_data":"{}"}\n\n', {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    },
  })

  // 低余额 + 代码排错 -> 自动切 0.01x deepseek-v4.1-flash
  const lowCodeRes = await smartEngine.chatOnce({
    model: 'doubao-smart',
    ephemeral: false,
    messages: [{ role: 'user', content: '请帮我调试这段 TypeScript async function 的 bug' }],
  })
  assert.equal(lowCodeRes.model, 'deepseek-v4.1-flash')
  assert.equal(lowCodeRes.smartRoute?.estimatedRate, '0.01x')

  // 短平快问答 -> 自动切 0x doubao
  mockCredits = 5000
  const qaRes = await smartEngine.chatOnce({
    model: 'doubao-smart',
    ephemeral: false,
    messages: [{ role: 'user', content: '你好' }],
  })
  assert.equal(qaRes.model, 'doubao')
  assert.equal(qaRes.smartRoute?.estimatedRate, '0x')
  assert.equal(seenUrls.length, 2)

  // OpenAI 网关允许直接传 model: "doubao-smart"
  const gw = createOpenAIGateway({
    engine: {
      async chatOnce(opts) { return { text: `routed:${opts.model}`, model: 'doubao' } },
      async *streamChat(opts) { yield { type: 'text', text: `routed:${opts.model}` } },
    },
  })
  await new Promise(r => gw.listen(0, '127.0.0.1', r))
  const { port } = gw.address()
  try {
    const modelsRes = await fetch(`http://127.0.0.1:${port}/v1/models`).then(r => r.json())
    assert.ok(modelsRes.data.some(m => m.id === 'doubao-smart'))
    const chatRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'doubao-smart', messages: [{ role: 'user', content: 'hi' }] }),
    }).then(r => r.json())
    assert.equal(chatRes.choices[0].message.content, 'routed:doubao-smart')
  } finally {
    gw.close()
    gw.closeAllConnections?.()
  }
})

test('多账号池可视化管理：优先主力择号、启停、重命名、安全删除、脱敏列表路由与登录标签透传', async () => {
  const prevHome = process.env.DSH_HOME
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-acct-ui-'))
  process.env.DSH_HOME = tmpHome
  try {
    const validCookies = [
      { name: 'sessionid', value: 'sec_a' },
      { name: 'sessionid_ss', value: 'sec_b' },
      { name: 'sid_tt', value: 'sec_c' },
      { name: 'sid_guard', value: 'sec_d' },
      { name: 'uid_tt', value: 'sec_e' },
      { name: 'ttwid', value: 'sec_f' },
      { name: 'odin_tt', value: 'sec_g' },
      { name: 'passport_csrf_token', value: 'sec_h' },
      { name: 's_v_web_id', value: 'sec_i' },
    ]
    const a1 = addAccount({ label: '主力号', cookies: validCookies, dirName: 'main_1' })
    const a2 = addAccount({ label: '备用号', cookies: validCookies, dirName: 'alt_2' })

    const listed = listPoolAccounts()
    assert.equal(listed.totalCount, 2)
    assert.equal(listed.enabledCount, 2)
    assert.ok(!JSON.stringify(listed).includes('sec_a'), '脱敏账号清单绝不能泄露 Cookie 明文')

    // 设为优先主力：pickAccount 必须优先命中 preferred=true 的账号
    preferAccount(a2.id)
    const picked = pickAccount(listPoolAccounts().accounts.map(a => ({ ...a, quota: { total: a.id === a1.id ? 9999 : 100 } })))
    assert.equal(picked.id, a2.id)

    // 重命名、停用、清错恢复、删除
    assert.equal(renameAccount(a2.id, '视频专用号').account.label, '视频专用号')
    assert.equal(setAccountEnabled(a2.id, false).enabledCount, 1)
    assert.equal(clearAccountError(a2.id).enabledCount, 2)
    assert.equal(removeAccount(a1.id).totalCount, 1)

    // 路由层校验：GET /accounts、POST /accounts/action、POST /login/start 透传 label
    const routes = new Map()
    let seenLoginOpts = null
    registerQuotaRoute(
      {
        effect: fn => fn(),
        webServer: { register: e => { routes.set(e.path, e.handler); return () => {} } },
      },
      {
        readQuota: async () => ({ ok: true, total: 100, windows: [] }),
        readAccounts: () => listPoolAccounts(),
        actionAccount: body => (body.action === 'disable' ? setAccountEnabled(body.id, false) : { ok: false }),
        startLogin: async opts => { seenLoginOpts = opts; return { phase: 'waiting', message: 'scan' } },
      },
    )

    const callRoute = async (routePath, method, body) => {
      let status = 0
      let raw = ''
      await routes.get(routePath)(
        {
          method,
          url: routePath,
          headers: { host: '127.0.0.1:3000', ...(body ? { 'content-type': 'application/json' } : {}) },
          socket: { localAddress: '127.0.0.1' },
          async *[Symbol.asyncIterator]() {
            if (body) yield Buffer.from(JSON.stringify(body))
          },
        },
        { writeHead(c) { status = c }, end(d) { raw += String(d ?? '') } },
      )
      return { status, json: JSON.parse(raw) }
    }

    const rList = await callRoute(ACCOUNTS_ROUTE_PATH, 'GET')
    assert.equal(rList.status, 200)
    assert.equal(rList.json.totalCount, 1)

    const rAct = await callRoute(ACCOUNTS_ACTION_ROUTE_PATH, 'POST', { action: 'disable', id: a2.id })
    assert.equal(rAct.status, 200)
    assert.equal(rAct.json.enabledCount, 0)

    const rLogin = await callRoute(LOGIN_START_ROUTE_PATH, 'POST', { label: '新小号' })
    assert.equal(rLogin.status, 200)
    assert.equal(seenLoginOpts?.label, '新小号')

    // 回归校验：纯中文标签不传 dirName 时绝不碰撞覆盖
    const zh1 = addAccount({ label: '主号', cookies: validCookies })
    const zh2 = addAccount({ label: '备用号', cookies: validCookies })
    assert.notEqual(zh1.id, zh2.id, '不同中文标签应生成独立账号目录，不得都变成 "_" 相互覆盖')
    assert.ok(!zh1.id.startsWith('_') && !zh2.id.startsWith('_'))

    // 前端 bundle 校验包含多账号池路由、doubao-smart、正确回调 runCheckinAction 与成功态继续加号入口
    const cardSrc = fs.readFileSync(path.resolve('client/doubao-card.js'), 'utf8')
    assert.ok(cardSrc.includes(ACCOUNTS_ROUTE_PATH))
    assert.ok(cardSrc.includes(ACCOUNTS_ACTION_ROUTE_PATH))
    assert.ok(cardSrc.includes('doubao-smart'))
    assert.doesNotMatch(cardSrc, /\bawait runCheckin\(\)/, 'Doctor 修复按钮必须调用 runCheckinAction 而非未定义的 runCheckin')
    assert.ok(cardSrc.includes('login-add-more'), '登录成功后仍应允许继续扫码添加下一个账号入池')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
})

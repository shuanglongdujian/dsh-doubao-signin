/**
 * Free Media Hub（豆包 + Muse 多模态算力中台）专项测试：
 * - Base64 参考图自动落盘（供 ComfyUI / Toonflow / 远程客户端直传）
 * - /v1/hub/status 与 MCP doubao_hub_status 工具
 * - allowRemote 强制密钥鉴权边界
 * - scripts/mcp-stdio.mjs 端到端 JSON-RPC 2.0 握手
 */
import pluginPackage from '../package.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createOpenAIGateway, materializeReferenceInput } from '../src/openai-gateway.js'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
// 最小合法 1x1 透明 PNG
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

function stubEngine() {
  return {
    async *streamChat() { yield { type: 'text', text: 'ok' } },
    async chatOnce() { return { text: 'ok', media: [] } },
  }
}

test('materializeReferenceInput 支持 data:image/png;base64 解码落盘并保留普通路径', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hub-ref-'))
  try {
    assert.equal(materializeReferenceInput('/tmp/a.png', tmp), '/tmp/a.png')
    assert.equal(materializeReferenceInput('https://example.com/a.jpg', tmp), 'https://example.com/a.jpg')
    const out = materializeReferenceInput(`data:image/png;base64,${TINY_PNG_B64}`, tmp)
    assert.ok(out.endsWith('.png') && fs.existsSync(out))
    const bytes = fs.readFileSync(out)
    assert.equal(bytes[0], 0x89)
    assert.equal(bytes[1], 0x50)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Free Media Hub：/v1/hub/status、Base64 参考图生图/生视频、allowRemote 密钥鉴权与 stdio MCP 端到端握手', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hub-e2e-'))
  const outImg = path.join(tmp, 'gen.png')
  fs.writeFileSync(outImg, Buffer.from(TINY_PNG_B64, 'base64'))

  const seenImageCalls = []
  const seenVideoCalls = []
  const stubStudio = {
    async generateImage(opts) {
      seenImageCalls.push(opts)
      return { ok: true, items: [{ localPath: outImg, kind: 'image' }], summary: '生图完成' }
    },
    async startVideoJob(opts) {
      seenVideoCalls.push(opts)
      return { id: 'vid_hub_1', status: 'queued', model: opts.model || 'doubao-video' }
    },
    listJobs() { return [] },
    getDailyStats() { return { date: '2026-12-06', stats: { images: 1, videos: 0 } } },
  }

  // allowRemote: true 且未设 key 必须拒绝启动
  assert.throws(
    () => createOpenAIGateway({ engine: stubEngine(), mediaStudio: stubStudio, allowRemote: true, key: '' }),
    /API Key/,
  )

  const server = createOpenAIGateway({
    engine: stubEngine(),
    museEngine: { close: async () => {} },
    mediaStudio: stubStudio,
    mediaOutputDir: tmp,
    allowRemote: true,
    key: 'sk-hub-secret',
  })

  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`

  try {
    // 1) 未带 key 应返回 401
    const unauth = await fetch(`${base}/v1/hub/status`)
    assert.equal(unauth.status, 401)

    // 2) 带 Bearer key 读 /v1/hub/status
    const stRes = await fetch(`${base}/v1/hub/status`, {
      headers: { authorization: 'Bearer sk-hub-secret' },
    })
    assert.equal(stRes.status, 200)
    const st = await stRes.json()
    assert.equal(st.role, 'free-media-hub')
    assert.equal(st.museAvailable, true)
    assert.equal(st.allowRemote, true)
    assert.ok(st.creativeModels.includes('doubao-image') && st.creativeModels.includes('muse-video'))

    // 3) /v1/images/generations 传 Base64 参考图 + 要求 b64_json 返回
    const imgRes = await fetch(`${base}/v1/images/generations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-hub-secret',
      },
      body: JSON.stringify({
        model: 'muse-image',
        prompt: 'cyberpunk rainy street',
        aspect_ratio: '16:9',
        response_format: 'b64_json',
        images: [`data:image/png;base64,${TINY_PNG_B64}`],
        images_base64: [TINY_PNG_B64],
      }),
    })
    assert.equal(imgRes.status, 200)
    const imgJson = await imgRes.json()
    assert.equal(imgJson.data[0].b64_json, TINY_PNG_B64)
    assert.equal(seenImageCalls[0].model, 'muse-image')
    assert.equal(seenImageCalls[0].referenceImages.length, 2)
    assert.ok(seenImageCalls[0].referenceImages.every(p => fs.existsSync(p) && p.endsWith('.png')))

    // 4) /v1/videos 传 image_base64 首帧图
    const vidRes = await fetch(`${base}/v1/videos`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-hub-secret',
      },
      body: JSON.stringify({
        model: 'doubao-video',
        prompt: 'camera dolly in',
        image_base64: TINY_PNG_B64,
        wait: 'none',
      }),
    })
    assert.equal(vidRes.status, 202)
    assert.ok(seenVideoCalls[0].imagePath && fs.existsSync(seenVideoCalls[0].imagePath))

    // 5) 端到端测试 scripts/mcp-stdio.mjs（initialize + tools/list + doubao_hub_status）
    const child = spawn(
      process.execPath,
      [path.join(ROOT, 'scripts', 'mcp-stdio.mjs'), '--url', `${base}/mcp`, '--key', 'sk-hub-secret', '--no-autostart'],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    )
    const lines = []
    let buf = ''
    child.stdout.on('data', chunk => {
      buf += chunk.toString('utf8')
      let nl
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (line) lines.push(JSON.parse(line))
      }
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n')
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n')
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'doubao_hub_status', arguments: {} } }) + '\n')
    child.stdin.end()

    await new Promise((resolveExit, rejectExit) => {
      const timer = setTimeout(() => rejectExit(new Error('mcp-stdio timeout')), 10_000)
      child.once('exit', () => { clearTimeout(timer); resolveExit() })
    })

    assert.equal(lines.length, 3)
    assert.equal(lines[0].result.serverInfo.version, pluginPackage.version)
    assert.ok(lines[1].result.tools.some(t => t.name === 'doubao_hub_status'))
    assert.ok(lines[1].result.tools.some(t => t.name === 'doubao_vision'))
    assert.equal(lines[2].result.structuredContent.role, 'free-media-hub')
  } finally {
    server.close()
    server.closeAllConnections?.()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('Free Media Hub：GET /ui 独立 Web 控制台与 /v1/hub/* 控制接口（同源放行、跨站拒绝）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hub-ui-'))
  const server = createOpenAIGateway({
    engine: stubEngine(),
    mediaOutputDir: tmp,
    hubActions: {
      readQuota: async () => ({ ok: true, total: 2800, windows: [] }),
      readCheckinStatus: async () => ({ ok: true, state: 'claimable', message: '今日可签到 +200' }),
      runCheckin: async () => ({ ok: true, state: 'signed', message: '签到成功 +200' }),
      resetCheckinRisk: () => ({ ok: true, cleared: 2, message: '已清除 2 次' }),
      readTasks: async () => ({ ok: true, tasks: [], milestones: [{ code: 'points_milestone_500', claimable: true, reward: 200 }], progress: { total_amount: 2800 } }),
      claimTask: async body => ({ ok: true, taskCode: body.taskCode, message: '里程碑领取成功 +200' }),
    },
  })
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}`
  try {
    const uiRes = await fetch(`${base}/ui`)
    assert.equal(uiRes.status, 200)
    const html = await uiRes.text()
    assert.match(html, /Doubao \+ Muse Free Media Hub/)
    assert.match(html, /\/v1\/hub\/checkin/)

    // 同源浏览器 POST 放行，跨站 Origin / Sec-Fetch-Site 严格拒绝 403
    const sameOriginOk = await fetch(`${base}/v1/hub/checkin`, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(sameOriginOk.status, 200)
    assert.equal((await sameOriginOk.json()).state, 'signed')

    const crossOrigin = await fetch(`${base}/v1/hub/checkin`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(crossOrigin.status, 403)

    const crossSite = await fetch(`${base}/v1/hub/quota`, {
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(crossSite.status, 403)

    const quota = await (await fetch(`${base}/v1/hub/quota`)).json()
    assert.equal(quota.total, 2800)

    const tasks = await (await fetch(`${base}/v1/hub/tasks`)).json()
    assert.equal(tasks.milestones[0].code, 'points_milestone_500')

    const claim = await (await fetch(`${base}/v1/hub/tasks/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ taskCode: 'points_milestone_500' }),
    })).json()
    assert.equal(claim.ok, true)

    const reset = await (await fetch(`${base}/v1/hub/checkin/reset-risk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })).json()
    assert.equal(reset.cleared, 2)
  } finally {
    server.close()
    server.closeAllConnections?.()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('ComfyUI 预设工作流 JSON 合法且 install-comfyui.mjs 可一键安装/卸载', async () => {
  const { runComfyInstaller, SOURCE_PACK_DIR, NODE_PACK_NAME } = await import('../scripts/install-comfyui.mjs')
  const wfDir = path.join(SOURCE_PACK_DIR, 'workflows')
  const wfFiles = fs.readdirSync(wfDir).filter(f => f.endsWith('.json'))
  assert.equal(wfFiles.length, 3)
  for (const f of wfFiles) {
    const parsed = JSON.parse(fs.readFileSync(path.join(wfDir, f), 'utf8'))
    assert.ok(Array.isArray(parsed.nodes) && parsed.nodes.length >= 4, `${f} 应含有效节点`)
    assert.ok(parsed.nodes.some(n => n.type === 'DoubaoMuseHubConfig'), `${f} 应含 DoubaoMuseHubConfig`)
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-comfy-inst-'))
  try {
    fs.mkdirSync(path.join(tmp, 'custom_nodes'), { recursive: true })
    const res = runComfyInstaller({ comfyui: tmp, uninstall: false, dryRun: false })
    assert.equal(res.action, 'install')
    assert.ok(fs.existsSync(path.join(tmp, 'custom_nodes', NODE_PACK_NAME, 'nodes.py')))
    assert.ok(fs.existsSync(path.join(tmp, 'custom_nodes', NODE_PACK_NAME, 'workflows', '01-prompt-enhance-and-image.json')))

    const un = runComfyInstaller({ comfyui: tmp, uninstall: true, dryRun: false })
    assert.equal(un.action, 'uninstall')
    assert.equal(fs.existsSync(path.join(tmp, 'custom_nodes', NODE_PACK_NAME)), false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('auto-checkin：遇 710010702 安排冷却后静默补签 1 次，且限制单日最多补签 1 次', async () => {
  const { runAutoCheckin, alreadyRanToday, loadAutoCheckinState } = await import('../src/auto-checkin.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-autock-retry-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmp
  try {
    const t0 = Date.UTC(2026, 11, 8, 2, 0, 0) // 北京时间 10:00
    let calls = 0
    const r1 = await runAutoCheckin({
      delayMs: 0,
      staggerMs: 0,
      riskRetryDelayMs: 4 * 3600_000,
      nowMs: t0,
      accounts: () => [{ id: 'a1' }, { id: 'a2' }],
      runOne: async acct => {
        calls++
        return acct.id === 'a1'
          ? { ok: false, state: 'risk_blocked', message: '710010702' }
          : { ok: true, state: 'signed', message: '+200' }
      },
    })
    assert.equal(r1.ran, true)
    assert.equal(calls, 2)
    assert.equal(r1.nextRetryAt, t0 + 4 * 3600_000)
    assert.equal(alreadyRanToday(loadAutoCheckinState(), t0 + 2 * 3600_000), true, '冷却未满不提前重跑')
    assert.equal(alreadyRanToday(loadAutoCheckinState(), t0 + 4 * 3600_000 + 1000), false, '冷却满后允许补签 1 次')

    const r2 = await runAutoCheckin({
      delayMs: 0,
      staggerMs: 0,
      riskRetryDelayMs: 4 * 3600_000,
      nowMs: t0 + 4 * 3600_000 + 1000,
      accounts: () => [{ id: 'a1' }],
      runOne: async () => ({ ok: false, state: 'risk_blocked', message: '710010702' }),
    })
    assert.equal(r2.ran, true)
    assert.equal(r2.nextRetryAt, null, '单日补签达到上限后不再继续排程')
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

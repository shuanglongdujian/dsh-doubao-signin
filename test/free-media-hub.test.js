/**
 * Free Media Hub（豆包 + Muse 多模态算力中台）专项测试：
 * - Base64 参考图自动落盘（供 ComfyUI / Toonflow / 远程客户端直传）
 * - /v1/hub/status 与 MCP doubao_hub_status 工具
 * - allowRemote 强制密钥鉴权边界
 * - scripts/mcp-stdio.mjs 端到端 JSON-RPC 2.0 握手
 */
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
    assert.equal(lines[0].result.serverInfo.version, '1.3.0')
    assert.ok(lines[1].result.tools.some(t => t.name === 'doubao_hub_status'))
    assert.equal(lines[2].result.structuredContent.role, 'free-media-hub')
  } finally {
    server.close()
    server.closeAllConnections?.()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

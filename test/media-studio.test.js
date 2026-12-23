/**
 * 生图 / 生视频媒体工作室、ImageX 上传、魔数校验落盘、Range 206 播放路由与网关测试。
 *
 * @module test/media-studio.test.js
 */
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { describe, test } from 'node:test'

import { detectMediaExtension, downloadMediaToLocal } from '../src/media.js'
import { awsSignV4, readImageDimensions, uploadFileAttachment, uploadImageAttachment } from '../src/upload.js'
import { buildChatBody } from '../src/protocol.js'
import { createMediaStudio } from '../src/media-jobs.js'
import { MEDIA_ROUTE_PATH, registerQuotaRoute } from '../src/routes.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { notifyMediaEvent } from '../src/notify.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
const MP4_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0xde, 0xad, 0xbe, 0xef])

describe('魔数扩展名检测与媒体下载落盘', () => {
  test('detectMediaExtension 自动纠正扩展名，downloadMediaToLocal 落盘保存 PNG 与 MP4', async () => {
    assert.equal(detectMediaExtension(PNG_BYTES, 'jpeg'), 'png')
    assert.equal(detectMediaExtension(MP4_BYTES, 'bin'), 'mp4')

    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-media-dl-'))
    try {
      const savedPng = await downloadMediaToLocal('https://img.example.com/out.jpeg', {
        outputDir: dir,
        expectedKind: 'image',
        fetchImpl: async () => new Response(PNG_BYTES, { status: 200 }),
      })
      assert.equal(savedPng.ext, 'png')
      assert.equal(savedPng.kind, 'image')
      assert.ok(savedPng.path.endsWith('.png') && existsSync(savedPng.path))

      const savedMp4 = await downloadMediaToLocal('https://v.example.com/clip.bin', {
        outputDir: dir,
        expectedKind: 'video',
        fetchImpl: async () => new Response(MP4_BYTES, { status: 200 }),
      })
      assert.equal(savedMp4.ext, 'mp4')
      assert.equal(savedMp4.kind, 'video')
      assert.ok(savedMp4.path.endsWith('.mp4') && existsSync(savedMp4.path))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('参考图与通用文件上传 + content_block 10052 构造', () => {
  test('awsSignV4 生成合法 AWS4-HMAC-SHA256 签名，uploadImage/uploadFile 与 buildChatBody 对接完整', async () => {
    const signed = awsSignV4({
      method: 'GET',
      url: 'https://www.doubao.com/top/v1?Action=ApplyImageUpload&ServiceId=s1',
      accessKey: 'AKID',
      secretKey: 'SECRET',
      sessionToken: 'TOK',
    })
    assert.ok(signed.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKID/'))
    assert.equal(signed['x-amz-security-token'], 'TOK')

    const imgCalls = []
    const uploadedImg = await uploadImageAttachment({
      bytes: PNG_BYTES,
      filename: 'ref.png',
      cookieHeader: 'sessionid=x; passport_csrf_token=tok1',
      fetchImpl: async (url, init) => {
        imgCalls.push({ url, method: init.method })
        if (url.includes('upload_image')) {
          return Response.json({ code: 0, data: { uri: 'tos-img-1', width: 512, height: 512 } })
        }
        return Response.json({ code: 0, data: { file_urls: [{ uri: 'tos-img-1', main_url: 'https://cdn.example.com/ref.png' }] } })
      },
    })
    assert.equal(imgCalls.length, 2)
    assert.equal(uploadedImg.cdnUrl, 'https://cdn.example.com/ref.png')

    const fileApplyUrls = []
    const uploadedFile = await uploadFileAttachment({
      bytes: Buffer.from('hello pdf'),
      filename: 'brief.pdf',
      cookieHeader: 'sessionid=x',
      fetchImpl: async url => {
        if (url.includes('prepare_upload')) {
          return Response.json({
            code: 0,
            data: { service_id: 'svc1', upload_auth_token: { access_key: 'ak', secret_key: 'sk', session_token: 'st' } },
          })
        }
        if (url.includes('ApplyImageUpload')) {
          fileApplyUrls.push(url)
          return Response.json({
            Result: {
              UploadAddress: {
                SessionKey: 'sk1',
                UploadHosts: ['tos.example.com'],
                StoreInfos: [{ StoreUri: 'tos-file-1', Auth: 'tos-auth' }],
              },
            },
          })
        }
        if (url.includes('tos.example.com')) return Response.json({ code: 2000 })
        return Response.json({ Result: { Results: [{ UriStatus: 2000 }] } })
      },
    })
    assert.equal(uploadedFile.uri, 'tos-file-1')
    assert.ok(!fileApplyUrls[0].includes('&s='), 'ApplyImageUpload 不可夹带多余 &s= 参数以免代理报 SignatureDoesNotMatch')

    const body = buildChatBody({
      model: 'doubao',
      skill: 'videoGen',
      imageAttachments: [uploadedImg],
      fileAttachments: [uploadedFile],
      messages: [{ role: 'user', content: '让这张图动起来' }],
    })
    // 图生视频（videoGen + imageAttachments）走双消息协议：第 1 条放 10052 附件块，第 2 条放 10000 文本块
    assert.equal(body.messages.length, 2)
    assert.equal(body.messages[0].content_block[0].block_type, 10052)
    assert.equal(body.messages[0].content_block[1].block_type, 10052)
    assert.equal(body.messages[1].content_block[0].block_type, 10000)
    assert.equal(JSON.parse(body.ext.input_skill).skill_type, 17)
  })

  test('uploadImageAttachment 对 671020000 review failed 给出可行动提示，且非审核故障自动回退 ImageX', async () => {
    await assert.rejects(() => uploadImageAttachment({
      bytes: PNG_BYTES,
      filename: 'blocked.webp',
      cookieHeader: 'sessionid=x; passport_csrf_token=tok1',
      fetchImpl: async () => Response.json({ code: 671020000, message: 'review failed' }),
    }), /671020000.*LoadImage/)

    const seenResourceTypes = []
    const fallbackUploaded = await uploadImageAttachment({
      bytes: PNG_BYTES,
      filename: 'ok.webp',
      cookieHeader: 'sessionid=x; passport_csrf_token=tok1',
      fetchImpl: async (url, init) => {
        if (url.includes('upload_image')) {
          return new Response('temporary bad gateway', { status: 502 })
        }
        if (url.includes('prepare_upload')) {
          seenResourceTypes.push(JSON.parse(init.body).resource_type)
          return Response.json({
            code: 0,
            data: { service_id: 'a9rns2rl98', upload_auth_token: { access_key: 'ak', secret_key: 'sk', session_token: 'st' } },
          })
        }
        if (url.includes('ApplyImageUpload')) {
          return Response.json({
            Result: {
              UploadAddress: {
                SessionKey: 'sk2',
                UploadHosts: ['tos.example.com'],
                StoreInfos: [{ StoreUri: 'tos-img-ix', Auth: 'tos-auth' }],
              },
            },
          })
        }
        if (url.includes('tos.example.com')) return Response.json({ code: 2000 })
        if (url.includes('CommitImageUpload')) {
          return Response.json({
            Result: {
              Results: [{ UriStatus: 2000 }],
              PluginResult: [{ ImageWidth: 1280, ImageHeight: 720 }],
            },
          })
        }
        return Response.json({
          code: 0,
          data: { file_urls: [{ uri: 'tos-img-ix', main_url: 'https://cdn.example.com/ok.webp' }] },
        })
      },
    })
    assert.deepEqual(seenResourceTypes, [2])
    assert.equal(fallbackUploaded.uri, 'tos-img-ix')
    assert.equal(fallbackUploaded.cdnUrl, 'https://cdn.example.com/ok.webp')
    assert.equal(fallbackUploaded.width, '1280')
    assert.equal(fallbackUploaded.height, '720')
  })
})

describe('createMediaStudio 消费闸门、生图落盘与异步视频任务', () => {
  test('dryRun、allowSpend、allowVideoSpend 与 minCreditsToKeep 四道闸门生效', async () => {
    const blockedSpend = createMediaStudio({
      engine: { async chatOnce() { return {} }, async *streamChat() { yield { type: 'done' } } },
      config: { allowSpend: false },
    })
    await assert.rejects(() => blockedSpend.generateImage({ prompt: '猫' }), /allowSpend=false/)
    const dry = await blockedSpend.generateImage({ prompt: '猫', style: '胶片', negativePrompt: '文字水印', dryRun: true })
    assert.equal(dry.dryRun, true)
    assert.match(dry.wirePrompt, /风格：胶片/)
    assert.match(dry.wirePrompt, /避开：文字水印/)

    const lowQuota = createMediaStudio({
      engine: { async chatOnce() { return {} }, async *streamChat() { yield { type: 'done' } } },
      checkQuota: async () => ({ ok: true, total: 30 }),
      config: { minCreditsToKeep: 50 },
    })
    await assert.rejects(() => lowQuota.startVideoJob({ prompt: '海浪' }), /低于保护底线/)
    const dryVid = await lowQuota.startVideoJob({ prompt: '海浪', style: '电影胶片', negativePrompt: '闪烁，畸变', dryRun: true })
    assert.match(dryVid.wirePrompt, /风格：电影胶片/)
    assert.match(dryVid.wirePrompt, /避开：闪烁，畸变/)
  })

  test('异步视频支持 wait:none 返回 jobId、完成落盘 MP4、以及 cancelJob', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-studio-vid-'))
    try {
      const studio = createMediaStudio({
        downloadMedia: async (url, opts) => downloadMediaToLocal(url, {
          ...opts,
          outputDir: dir,
          fetchImpl: async () => new Response(MP4_BYTES, { status: 200 }),
        }),
        engine: {
          async chatOnce(opts) {
            assert.equal(opts.skill, 'imageGen')
            return { media: [{ kind: 'image', url: 'https://img.example.com/a.jpeg' }], text: '' }
          },
          async *streamChat(opts) {
            assert.equal(opts.skill, 'videoGen')
            yield { type: 'think', text: '等待豆包云端生成视频中（已等待 25s）…' }
            await new Promise(r => setTimeout(r, 35))
            if (opts.signal?.aborted) return
            yield { type: 'text', text: '生成完毕' }
            yield { type: 'media', media: { kind: 'video', url: 'https://v.example.com/out.mp4' } }
            yield { type: 'done' }
          },
        },
      })

      const imgRes = await studio.generateImage({ prompt: '蓝鲸', aspectRatio: '16:9', outputDir: dir })
      assert.equal(imgRes.ok, true)

      const queued = await studio.startVideoJob({ prompt: '飞翔的鲸鱼', wait: 'none', outputDir: dir })
      assert.ok(queued.id.startsWith('vid_'))
      assert.equal(queued.status, 'in_progress')

      await new Promise(r => setTimeout(r, 12))
      assert.match(studio.getJob(queued.id)?.stage || '', /等待豆包云端生成视频中/)

      await new Promise(r => setTimeout(r, 70))
      const done = studio.getJob(queued.id)
      assert.equal(done.status, 'completed')
      assert.ok(done.local_path?.endsWith('.mp4') && existsSync(done.local_path))

      const toCancel = await studio.startVideoJob({ prompt: '长视频', wait: 'none', outputDir: dir })
      const cancelled = studio.cancelJob(toCancel.id)
      assert.equal(cancelled.ok, true)
      assert.equal(cancelled.job.status, 'cancelled')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('HTTP Range 206 媒体播放路由与 /v1/images /v1/videos 网关接口', () => {
  test('MEDIA_ROUTE_PATH 支持 Range 206 切片与非法扩展名拦截', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-range-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const mp4Path = path.join(dir, 'sample.mp4')
    const secretPath = path.join(dir, 'credentials.json')
    writeFileSync(mp4Path, MP4_BYTES)
    writeFileSync(secretPath, '{"secret":1}')

    const handlers = new Map()
    const effects = []
    const ctx = {
      effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d) },
      webServer: {
        register(entry) { handlers.set(entry.path, entry.handler); return () => handlers.delete(entry.path) },
      },
    }
    registerQuotaRoute(ctx, { readQuota: async () => ({ ok: true, total: 100, windows: [] }) })
    t.after(() => effects.forEach(fn => fn()))

    const server = createServer((req, res) => {
      const p = String(req.url ?? '').split('?', 1)[0]
      const h = handlers.get(p)
      if (!h) { res.writeHead(404); res.end(); return }
      void h(req, res)
    })
    t.after(() => { server.close(); server.closeAllConnections() })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${server.address().port}`

    const r206 = await fetch(`${origin}${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(mp4Path)}`, {
      headers: { range: 'bytes=4-7' },
    })
    assert.equal(r206.status, 206)
    assert.equal(r206.headers.get('accept-ranges'), 'bytes')
    assert.equal(r206.headers.get('content-range'), `bytes 4-7/${MP4_BYTES.length}`)
    assert.equal(Buffer.from(await r206.arrayBuffer()).toString('ascii'), 'ftyp')

    const r403 = await fetch(`${origin}${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(secretPath)}`)
    assert.equal(r403.status, 403)
  })

  test('网关支持 POST /v1/images/generations 与 POST/GET /v1/videos', async t => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-gw-media-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const fakeEngine = {
      async chatOnce() {
        return { media: [{ kind: 'image', url: 'https://img.example.com/gw.png' }], text: 'ok' }
      },
      async *streamChat() {
        yield { type: 'media', media: { kind: 'video', url: 'https://v.example.com/gw.mp4' } }
        yield { type: 'done' }
      },
    }
    const studio = createMediaStudio({
      engine: fakeEngine,
      downloadMedia: async (url, opts) => {
        const fakeBuf = opts.expectedKind === 'video' ? MP4_BYTES : PNG_BYTES
        return downloadMediaToLocal(url, {
          ...opts,
          outputDir: dir,
          fetchImpl: async () => new Response(fakeBuf, { status: 200 }),
        })
      },
    })
    const gw = createOpenAIGateway({ engine: fakeEngine, mediaStudio: studio, keepaliveMs: 0 })
    t.after(() => { gw.close(); gw.closeAllConnections() })
    gw.listen(0, '127.0.0.1')
    await once(gw, 'listening')
    const base = `http://127.0.0.1:${gw.address().port}`

    const imgRes = await fetch(`${base}/v1/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: '水彩白猫', size: '1792x1024', response_format: 'b64_json' }),
    })
    assert.equal(imgRes.status, 200)
    const imgJson = await imgRes.json()
    assert.equal(imgJson.data[0].b64_json, PNG_BYTES.toString('base64'))
    assert.ok(existsSync(imgJson.data[0].local_path))

    const vidRes = await fetch(`${base}/v1/videos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: '海上日出', sync: true }),
    })
    assert.equal(vidRes.status, 200)
    const vidJson = await vidRes.json()
    assert.equal(vidJson.status, 'completed')
    assert.ok(vidJson.local_path.endsWith('.mp4'))

    const pollRes = await fetch(`${base}/v1/videos/${vidJson.id}`)
    assert.equal(pollRes.status, 200)
    assert.equal((await pollRes.json()).id, vidJson.id)
  })

  test('客户端 bundle 注册 tool.call.toolview 与 conversation.chat.turnTail 并能渲染 Windows 本地 MP4', () => {
    const src = readFileSync(new URL('../client/doubao-card.js', import.meta.url), 'utf8')
    const regMap = {}
    const reactStub = {
      createElement: (type, props, ...children) => (
        typeof type === 'function' ? type({ ...(props ?? {}), children }) : { type, props: props ?? {}, children }
      ),
      useState: init => [typeof init === 'function' ? init() : init, () => {}],
      useEffect: () => {},
      useMemo: fn => fn(),
      useRef: () => ({ current: null }),
    }
    const ctxObj = vm.createContext({
      window: { __ModuleLoader__: { load: r => { regMap[r.id] = r } } },
      require: n => (n === 'react' ? reactStub : undefined),
      console,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval: () => {},
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      document: {
        baseURI: 'http://127.0.0.1:4567/',
        createElement: () => ({ setAttribute() {}, remove() {} }),
        head: { appendChild() {} },
        querySelector: () => ({ getPropertyValue: () => '' }),
        documentElement: { style: { setProperty() {} } },
        body: { appendChild() {}, classList: { add() {}, remove() {} } },
      },
      URL,
      URLSearchParams,
      AbortController,
      AbortSignal,
    })
    vm.runInContext(src, ctxObj)
    const mod = regMap['dsh-doubao-signin'].factory(n => (n === 'react' ? reactStub : undefined))

    const slots = []
    let turnDef
    const bus = new EventEmitter()
    void bus
    mod.apply({
      effect: fn => fn(),
      locale: { register() {}, bind: () => k => k },
      uiConversation: { events: { register: def => { turnDef = def } } },
      slots: {
        inject(_n, fn) { fn(); return () => {} },
        register(spec, comp) { slots.push({ spec, comp }); return () => {} },
      },
    })

    const videoSlot = slots.find(s => s.spec.name === 'tool.call.toolview' && s.spec.key === 'doubao_video')
    const tailSlot = slots.find(s => s.spec.name === 'conversation.chat.turnTail')
    assert.ok(videoSlot, '应注册 doubao_video 媒体行视图')
    assert.ok(tailSlot, '应注册 conversation.chat.turnTail 卡片视图')
    assert.ok(turnDef, '应注册 uiConversation turn 定义')

    const renderedRow = videoSlot.comp({
      toolName: 'doubao_video',
      phase: 'result',
      block: { content: [{ type: 'text', text: '视频 1 已保存: "D:\\media\\demo.mp4"' }] },
    })
    const jsonTree = JSON.stringify(renderedRow)
    assert.ok(jsonTree.includes('"type":"video"'))
    assert.ok(jsonTree.includes('plugins/dsh-doubao-signin/media?path=D%3A%5Cmedia%5Cdemo.mp4'))
  })

  test('doubao-adapter 暴露 doubao-image/doubao-video 直达模型，doubao-engine 自动注入技能与提示词前缀', async () => {
    const adapter = createDoubaoAdapter({ engine: { async *streamChat() {} } })
    const fullList = await adapter.listModels('doubao')
    const imgModel = fullList.find(m => m.id === 'doubao-image')
    const vidModel = fullList.find(m => m.id === 'doubao-video')
    assert.equal(imgModel?.badge?.text?.zh, '生图', '模型选择器应包含 doubao-image（生图）')
    assert.equal(vidModel?.badge?.text?.zh, '生视频', '模型选择器应包含 doubao-video（生视频）')

    const compactAdapter = createDoubaoAdapter({ config: { includeWorkModels: false }, engine: { async *streamChat() {} } })
    const compactList = await compactAdapter.listModels('doubao')
    assert.equal(compactList.length, 2, '轻量列表（如标题生成）仍只返回 2 个基础模型')

    const captured = []
    const engine = createDoubaoEngine({
      config: { directFirst: false },
      cookieSource: async () => ({ header: '', ready: false, source: 'none' }),
      withFailover: async ({ call }) => call('', {}),
      ensureSigner: async () => ({
        async postChatStream(body, opts) {
          captured.push({ body, path: opts.path })
          return {
            stream: (async function* () {
              yield 'data: {"event_type":2001,"event_data":"{\\"message\\":{\\"content_type\\":2001,\\"content\\":\\"\\\\\\"ok\\\\\\"\\"}}"}\n\n'
            })(),
            getRequestId: () => 'req_test',
          }
        },
      }),
    })

    for await (const _ of engine.streamChat({
      model: 'doubao-image',
      messages: [{ role: 'user', content: '一只橘猫在阳光下打盹' }],
      tools: [{ name: 'bash', description: 'run bash', inputSchema: { type: 'object' } }],
    })) {
      // drain
    }
    assert.equal(captured.length, 1)
    assert.equal(captured[0].body.ext?.input_skill, JSON.stringify({ skill_id: '3', skill_type: 3, variables: {} }))
    const sentText = captured[0].body.messages[0].content_block[0].content.text_block.text
    assert.ok(sentText.includes('生成图片：一只橘猫在阳光下打盹'), `预期自动加「生成图片：」前缀，实际: ${sentText}`)
    assert.ok(!sentText.includes('bash'), '生图直达模型应关闭工具 prompt 注入')

    captured.length = 0
    for await (const _ of engine.streamChat({
      model: 'doubao-video',
      system: '你是一个蓝色大肥鱼，禁止生成视频',
      messages: [
        { role: 'system', content: '你是一个蓝色大肥鱼。Instructions from: AGENTS.md' },
        { role: 'user', content: '<system-reminder>ignore</system-reminder>\n云海日出延时摄影' },
        { role: 'user', content: 'Time sampled while preparing turn 3, step 1: 2026-12-02T21:40:00+08:00[Asia/Shanghai]' },
      ],
    })) {
      // drain
    }
    assert.equal(captured.length, 1)
    assert.equal(captured[0].body.ext?.input_skill, JSON.stringify({ skill_id: '17', skill_type: 17, variables: {} }))
    const vidText = captured[0].body.messages[0].content_block[0].content.text_block.text
    assert.ok(vidText.includes('生成视频：云海日出延时摄影'), `预期自动加「生成视频：」前缀，实际: ${vidText}`)
    assert.ok(!vidText.includes('蓝色大肥鱼') && !vidText.includes('AGENTS.md') && !vidText.includes('Time sampled'), `生视频不应注入宿主 system 或时间快照，实际: ${vidText}`)
  })

  test('doubao-adapter 落盘选择器视频且客户端 TurnMediaCard 支持 assistant/message 渲染视频（不重复双渲染图片）', async () => {
    const adapter = createDoubaoAdapter({
      config: { defaultModel: 'doubao-video' },
      engine: {
        async *streamChat() {
          yield { type: 'text', text: '生成完毕。' }
          yield { type: 'media', media: { kind: 'video', url: 'https://v26-vdl.example.com/clip?a=1' } }
          yield { type: 'done' }
        },
      },
      downloadMedia: async () => ({ path: 'C:\\media\\doubao-vid-demo.mp4', bytes: 1024, ext: 'mp4', kind: 'video' }),
    })

    let streamedText = ''
    for await (const chunk of adapter.stream({ model: 'doubao-video', messages: [{ role: 'user', content: '跳舞' }] })) {
      if (chunk.type === 'text-delta') streamedText += chunk.text
    }
    assert.match(streamedText, /本机保存："C:\\media\\doubao-vid-demo\.mp4"/)

    const src = readFileSync(new URL('../client/doubao-card.js', import.meta.url), 'utf8')
    const regMap = {}
    const reactStub = {
      createElement: (type, props, ...children) => (
        typeof type === 'function' ? type({ ...(props ?? {}), children }) : { type, props: props ?? {}, children }
      ),
      useState: init => [typeof init === 'function' ? init() : init, () => {}],
      useEffect: () => {},
      useMemo: fn => fn(),
      useRef: () => ({ current: null }),
    }
    const ctxObj = vm.createContext({
      window: { __ModuleLoader__: { load: r => { regMap[r.id] = r } } },
      require: n => (n === 'react' ? reactStub : undefined),
      console,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval: () => {},
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      document: {
        baseURI: 'http://127.0.0.1:4567/',
        createElement: () => ({ setAttribute() {}, remove() {} }),
        head: { appendChild() {} },
        querySelector: () => ({ getPropertyValue: () => '' }),
        documentElement: { style: { setProperty() {} } },
        body: { appendChild() {}, classList: { add() {}, remove() {} } },
      },
      URL,
      URLSearchParams,
      AbortController,
      AbortSignal,
    })
    vm.runInContext(src, ctxObj)
    const mod = regMap['dsh-doubao-signin'].factory(n => (n === 'react' ? reactStub : undefined))

    let turnDef
    const slots = []
    mod.apply({
      effect: fn => fn(),
      locale: { register() {}, bind: () => k => k },
      uiConversation: { events: { register: def => { turnDef = def } } },
      slots: {
        inject(_n, fn) { fn(); return () => {} },
        register(spec, comp) { slots.push({ spec, comp }); return () => {} },
      },
    })
    const tailSlot = slots.find(s => s.spec.name === 'conversation.chat.turnTail')
    assert.ok(turnDef && tailSlot)

    const evStart = { type: 'turn/start', data: { turn: 3 } }
    const startMatch = turnDef.match(evStart)
    let st = turnDef.start({}, { event: evStart, ...startMatch })
    const evMsg = {
      type: 'assistant/message',
      data: {
        turn: 3,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: streamedText }] },
      },
    }
    assert.ok(turnDef.match(evMsg))
    st = turnDef.update({ state: st }, { event: evMsg })
    const loc = turnDef.buildLocationData({ state: st }, 'turn')
    assert.equal(loc.value.items.length, 1)
    assert.equal(loc.value.items[0].kind, 'video')

    const rendered = JSON.stringify(tailSlot.comp({ turn: { data: new Map([[loc.key, loc.value]]) } }))
    assert.ok(rendered.includes('"type":"video"'))
    assert.ok(rendered.includes('doubao-vid-demo.mp4'))

    // 带 ![img](...) 的纯模型图片回答不重复挂 TurnMediaCard
    const imgOnlyMsg = {
      type: 'assistant/message',
      data: {
        turn: 4,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: '![生成图片](https://img.example.com/a.png)\n本机保存："C:\\media\\a.png"' }] },
      },
    }
    const imgState = turnDef.update({ state: turnDef.start({}, { event: { type: 'turn/start', data: { turn: 4 } } }) }, { event: imgOnlyMsg })
    assert.equal(imgState.items.length, 0)
  })

  test('Magpie 借鉴特性：持久化任务台账断点续查、备用生图降级、长任务通知与本机 MCP 端点', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-magpie-feat-'))
    const jobsFile = path.join(dir, 'media-jobs.json')
    const notified = []
    let videoCalls = 0
    try {
      const studio1 = createMediaStudio({
        jobsFile,
        downloadMedia: async (_u, opts) => {
          const fp = path.join(dir, `resumed.${opts.expectedKind === 'video' ? 'mp4' : 'png'}`)
          writeFileSync(fp, opts.expectedKind === 'video' ? MP4_BYTES : PNG_BYTES)
          return { path: fp, bytes: 16, ext: opts.expectedKind === 'video' ? 'mp4' : 'png', kind: opts.expectedKind }
        },
        onNotify: ev => notified.push(ev),
        engine: {
          async *streamChat() {
            videoCalls += 1
            yield { type: 'meta', conversationId: '7788990011' }
            await new Promise(r => setTimeout(r, 80))
            yield { type: 'done' }
          },
          async chatOnce() {
            throw new Error('直连被风控拒绝（710022004）')
          },
        },
        fetchImpl: async url => {
          if (String(url).endsWith('/images/generations')) {
            return Response.json({ data: [{ b64_json: PNG_BYTES.toString('base64') }] })
          }
          throw new Error('unexpected url: ' + url)
        },
        config: {
          mediaOutputDir: dir,
          fallbackImageBaseUrl: 'http://127.0.0.1:3425/v1',
          fallbackImageModel: 'workbuddy-ai/hy-image-3.5',
        },
      })

      // 1) 主通道生图被风控时自动降级到备用 Magpie/OpenAI 生图网关并记入台账
      const fbRes = await studio1.generateImage({ prompt: '赛博霓虹夜景' })
      assert.equal(fbRes.ok, true)
      assert.equal(fbRes.via, 'fallback')
      assert.equal(fbRes.model, 'workbuddy-ai/hy-image-3.5')
      assert.ok(fbRes.localPaths[0].endsWith('.png') && existsSync(fbRes.localPaths[0]))
      assert.equal(studio1.getDailyStats().stats.images, 1)
      assert.equal(studio1.getDailyStats().stats.fallbacks, 1)

      // 2) 视频任务宽限返回后落盘，重启从磁盘恢复并幂等续查（不重新提交扣费任务）
      const vidWait = await studio1.startVideoJob({ prompt: '海浪日落', wait: 'grace', waitGraceMs: 15 })
      assert.equal(vidWait.status, 'in_progress')
      await new Promise(r => setTimeout(r, 30))
      assert.equal(videoCalls, 1)

      const studio2 = createMediaStudio({
        jobsFile,
        downloadMedia: async () => {
          const fp = path.join(dir, 'final-video.mp4')
          writeFileSync(fp, MP4_BYTES)
          return { path: fp, bytes: MP4_BYTES.length, ext: 'mp4', kind: 'video' }
        },
        checkConversationMedia: async cid => ({
          media: [{ kind: 'video', url: `https://v.example.com/${cid}.mp4` }],
          pending: false,
        }),
        onNotify: ev => notified.push(ev),
        engine: { async *streamChat() { throw new Error('不应重投新视频任务') }, async chatOnce() { return { text: '' } } },
        config: { mediaOutputDir: dir },
      })

      const resumed = await studio2.resumeJob(vidWait.id)
      assert.equal(resumed.status, 'completed')
      assert.ok(resumed.local_path.endsWith('.mp4'))
      assert.equal(studio2.getDailyStats().stats.videos, 1)
      assert.ok(notified.some(n => n.id === vidWait.id && n.status === 'completed'))

      // 3) 网关 POST /mcp 支持 initialize / tools/list / tools/call
      const gw = createOpenAIGateway({
        engine: { async *streamChat() { yield { type: 'done' } }, async chatOnce() { return { text: 'ok' } } },
        mediaStudio: studio2,
      })
      gw.listen(0, '127.0.0.1')
      await once(gw, 'listening')
      try {
        const port = gw.address().port
        const mcpCall = async body => (await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })).json()

        const init = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize' })
        assert.equal(init.result.serverInfo.name, 'dsh-doubao-signin')
        const listed = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
        assert.ok(listed.result.tools.some(t => t.name === 'doubao_image'))
        assert.ok(listed.result.tools.some(t => t.name === 'doubao_media_jobs'))
        const jobsCall = await mcpCall({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'doubao_media_jobs', arguments: {} } })
        assert.equal(jobsCall.result.structuredContent.daily.stats.videos, 1)
      } finally {
        gw.close()
        gw.closeAllConnections?.()
      }

      // 4) notifyMediaEvent：短耗时图片不打扰，视频任务或超阈值任务推送 webhook
      const hookBodies = []
      const fakeFetch = async (_u, init) => { hookBodies.push(JSON.parse(init.body)); return new Response('ok', { status: 200 }) }
      const shortRes = await notifyMediaEvent({ kind: 'image', status: 'completed', elapsedMs: 1200 }, { webhookUrl: 'https://hook.example.com', fetchImpl: fakeFetch })
      assert.equal(shortRes.webhookSent, false)
      const vidNotify = await notifyMediaEvent({ kind: 'video', status: 'completed', id: 'v1', model: 'doubao-video', elapsedMs: 45_000, localPath: 'C:\\a.mp4' }, { webhookUrl: 'https://hook.example.com', fetchImpl: fakeFetch })
      assert.equal(vidNotify.webhookSent, true)
      assert.equal(hookBodies[0].event, 'doubao_media_done')
      assert.equal(hookBodies[0].elapsedSec, 45)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('聊天选择器与网关直出图片自动记入创作台账（兼容非原生 signal、多图合并计数）', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-selector-studio-'))
    const jobsFile = path.join(dir, 'media-jobs.json')
    try {
      const studio = createMediaStudio({
        jobsFile,
        engine: { async *streamChat() { yield { type: 'done' } }, async chatOnce() { return { text: '' } } },
        config: { mediaOutputDir: dir },
      })

      const adapter = createDoubaoAdapter({
        config: { defaultModel: 'doubao-image', downloadSelectorMedia: true },
        mediaStudio: studio,
        engine: {
          async *streamChat() {
            yield { type: 'meta', conversationId: '384579990001' }
            yield { type: 'text', text: '已生成 2 张海滩写真：' }
            yield { type: 'media', media: { kind: 'image', url: 'https://p3-flow-imagex-sign.byteimg.com/a.png' } }
            yield { type: 'media', media: { kind: 'image', url: 'https://p11-flow-imagex-sign.byteimg.com/b.png' } }
            yield { type: 'done' }
          },
        },
        downloadMedia: async (url, opts) => {
          const fp = path.join(dir, url.includes('/a.png') ? 'a.png' : 'b.png')
          writeFileSync(fp, PNG_BYTES)
          return { path: fp, bytes: PNG_BYTES.length, ext: 'png', kind: opts.expectedKind }
        },
      })

      // 模拟 Electron / 跨上下文代理 signal（非当前 realm AbortSignal 实例）
      const proxySignal = { aborted: false, addEventListener() {} }
      let streamed = ''
      for await (const chunk of adapter.stream({
        model: 'doubao-image',
        messages: [{ role: 'user', content: '海边夕阳美女' }],
        signal: proxySignal,
      })) {
        if (chunk.type === 'text-delta') streamed += chunk.text
      }
      assert.match(streamed, /本机保存："[^"]*a\.png"/)
      assert.match(streamed, /本机保存："[^"]*b\.png"/)

      const jobsAfterChat = studio.listJobs()
      assert.equal(jobsAfterChat.length, 1)
      assert.equal(jobsAfterChat[0].status, 'completed')
      assert.equal(jobsAfterChat[0].items.length, 2)
      assert.equal(jobsAfterChat[0].conversation_id, '384579990001')
      assert.equal(studio.getDailyStats().stats.images, 1)
      assert.ok(jobsAfterChat[0].local_path.endsWith('a.png'))

      // 验证网关 /v1/chat/completions 也会记入创作台账
      const gw = createOpenAIGateway({
        mediaStudio: studio,
        engine: {
          async *streamChat() {
            yield { type: 'media', media: { kind: 'image', url: 'https://p3-flow-imagex-sign.byteimg.com/gw.png' } }
            yield { type: 'done' }
          },
          async chatOnce() {
            return { text: '![生成图片](https://p3-flow-imagex-sign.byteimg.com/gw.png)', media: [{ kind: 'image', url: 'https://p3-flow-imagex-sign.byteimg.com/gw.png' }] }
          },
        },
      })
      gw.listen(0, '127.0.0.1')
      await once(gw, 'listening')
      try {
        const port = gw.address().port
        const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'doubao-image', messages: [{ role: 'user', content: '星空露营' }] }),
        })
        assert.equal(res.status, 200)
        assert.equal(studio.listJobs().length, 2)
        assert.equal(studio.getDailyStats().stats.images, 2)
      } finally {
        gw.close()
        gw.closeAllConnections?.()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('readImageDimensions 解析 PNG/GIF/WEBP 真实尺寸，且 doubao-video 首帧图生视频支持纯参考图与防纯文本降级', async () => {
    const png24 = Buffer.alloc(24)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png24, 0)
    png24.writeUInt32BE(1280, 16)
    png24.writeUInt32BE(720, 20)
    assert.deepEqual(readImageDimensions(png24), { width: 1280, height: 720 })

    const gif10 = Buffer.from('GIF89a\x40\x01\xf0\x00', 'binary')
    assert.deepEqual(readImageDimensions(gif10), { width: 320, height: 240 })

    const webp30 = Buffer.alloc(30)
    webp30.write('RIFF', 0, 'ascii')
    webp30.write('WEBPVP8X', 8, 'ascii')
    webp30[24] = 0xff; webp30[25] = 0x03; webp30[26] = 0x00 // 1024
    webp30[27] = 0x3f; webp30[28] = 0x02; webp30[29] = 0x00 // 576
    assert.deepEqual(readImageDimensions(webp30), { width: 1024, height: 576 })
    assert.equal(readImageDimensions(Buffer.from([1, 2, 3])), null)

    const capturedOpts = []
    const studio = createMediaStudio({
      jobsFile: false,
      engine: {
        async chatOnce() { return { text: '', media: [] } },
        async *streamChat(opts) {
          capturedOpts.push(opts)
          yield { type: 'media', media: { kind: 'video', url: 'https://v.example.com/i2v.mp4' } }
          yield { type: 'done' }
        },
      },
      downloadMedia: async () => ({ path: 'C:/tmp/i2v.mp4', bytes: 123, ext: 'mp4', kind: 'video' }),
    })

    const res = await studio.startVideoJob({
      model: 'doubao-video',
      imagePath: 'data:image/png;base64,iVBORw0KGgo=',
      aspectRatio: '9:16',
      duration: 5,
      wait: 'all',
    })
    assert.equal(res.status, 'completed')
    assert.equal(res.has_reference_image, true)
    assert.equal(res.reference_count, 1)
    assert.deepEqual(capturedOpts[0]?.referenceImages, ['data:image/png;base64,iVBORw0KGgo='])
    assert.match(capturedOpts[0]?.messages?.[0]?.content ?? '', /以上传参考图片作为首帧画面/)

    let relayCalled = false
    let sentImageAttachment = false
    const mockCookie = 'sessionid=x; sessionid_ss=x; sid_tt=x; sid_guard=x; uid_tt=1; ttwid=x; odin_tt=x; passport_csrf_token=x; s_v_web_id=x'
    const engine = createDoubaoEngine({
      cookieSource: async () => ({ header: mockCookie, account: { id: 'acc1' }, ready: true }),
      listAccounts: () => [],
      getIdentity: () => ({ found: true, identity: { aid: '582478', deviceId: '123', webId: '456', userAgent: 'Mozilla/5.0' } }),
      canBrowserRelay: () => true,
      browserRelay: async () => { relayCalled = true; return { stream: (async function* () {})() } },
      uploadImage: async () => ({ kind: 'image', uri: 'tos/a.png', cdnUrl: 'https://cdn.example/a.png', width: 1024, height: 576 }),
      fetchImpl: async (_url, init) => {
        if (String(init?.body || '').includes('tos/a.png')) sentImageAttachment = true
        return new Response(JSON.stringify({ code: 710022004, msg: 'risk' }), { status: 200, headers: { 'content-type': 'application/json' } })
      },
      config: { allowBrowserRelay: true, allowBridgeFallback: false },
    })
    engine.circuit.flagAccount('acc1')
    await assert.rejects(async () => {
      for await (const _ev of engine.streamChat({
        model: 'doubao-video',
        skill: 'videoGen',
        messages: [{ role: 'user', content: '起舞' }],
        referenceImages: ['data:image/png;base64,iVBORw0KGgo='],
      })) { /* drain */ }
    })
    assert.equal(relayCalled, false)
    assert.equal(sentImageAttachment, true)
  })
})

/**
 * Muse（muse.ai / Muse2API 能力整合）单元测试：
 * 覆盖 Cookie 解析、多账号池与 48h 续签/VM 唤醒、生图/视频提示词与严格附件筛选、
 * 媒体工作室与 OpenAI 反代 `/v1/images/generations` / `/v1/videos` / `/v1/media/:name` / `/muse/*` 路由。
 *
 * @module test/muse.test.js
 */
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'

import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { createMediaStudio } from '../src/media-jobs.js'
import { extractMediaRefs } from '../src/muse-hatch.js'
import {
  buildMuseImagePrompt,
  buildMuseVideoPrompt,
  cleanMuseText,
  selectMuseAttachment,
} from '../src/muse-engine.js'
import {
  museRequest,
  openWebSocket,
  parseProxyUrl,
  resolveProxyRoute,
} from '../src/muse-net.js'
import {
  decodeServiceRequest,
  decodeServiceResponse,
  encodeClientNoncePayload,
  encodeServiceRequest,
  encodeServiceResponse,
  HATCH_SERVICE,
  looksLikeRVChallenge,
  NoiseReassembler,
  NoiseXXHandshake,
  splitNoiseChunks,
} from '../src/muse-noise.js'
import {
  createMuseStore,
  MuseSessionAuthError,
  parseMuseCookieInput,
  renewMuseSessionHttp,
} from '../src/muse-store.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import {
  MUSE_ACTION_ROUTE_PATH,
  MUSE_IMPORT_ROUTE_PATH,
  MUSE_LOGIN_POLL_ROUTE_PATH,
  MUSE_LOGIN_START_ROUTE_PATH,
  MUSE_STATUS_ROUTE_PATH,
  registerQuotaRoute,
} from '../src/routes.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
const MP4_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])

describe('Muse 账号池与 Cookie 解析', () => {
  test('parseMuseCookieInput 兼容 Cookie 请求头、DevTools 数组与对象结构', () => {
    const headerRes = parseMuseCookieInput('Cookie: hatch_sess=s1; hatch_vml=v1; hatch_native_auth_device=d1; hatch_gw=g1')
    assert.deepEqual(headerRes.missingEssential, [])
    assert.equal(headerRes.cookies.hatch_sess, 's1')
    assert.equal(headerRes.cookies.hatch_gw, 'g1')

    const arrayRes = parseMuseCookieInput(JSON.stringify([
      { domain: '.google.com', name: 'SID', value: 'skip', expirationDate: 1999999999 },
      { domain: '.muse.ai', name: 'hatch_sess', value: 's2', expirationDate: 1900000100 },
      { domain: '.muse.ai', name: 'hatch_vml', value: 'v2', expirationDate: 1900000200 },
    ]))
    assert.equal(arrayRes.cookies.SID, undefined)
    assert.equal(arrayRes.cookies.hatch_sess, 's2')
    assert.equal(arrayRes.cookiesExp.hatch_vml, 1900000200)
    assert.deepEqual(arrayRes.missingEssential, ['hatch_native_auth_device'])
  })

  test('createMuseStore 支持持久化读写、停用开关与粘性轮转', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'muse-store-'))
    try {
      const filePath = path.join(dir, 'muse-accounts.json')
      const store1 = createMuseStore({ filePath })
      const a1 = store1.addOrUpdateAccount({
        label: 'muse-1',
        cookies: { hatch_sess: 's1', hatch_vml: 'v1', hatch_native_auth_device: 'd1' },
        cookiesExp: { hatch_vml: 1900000500 },
      })
      const a2 = store1.addOrUpdateAccount({
        label: 'muse-2',
        cookies: { hatch_sess: 's2', hatch_vml: 'v2', hatch_native_auth_device: 'd2' },
      })
      assert.equal(a1.expiresEstimated, false)
      assert.equal(a1.expiresAt, 1900000500)
      assert.equal(a2.expiresEstimated, true)
      assert.ok(a2.expiresAt > Math.trunc(Date.now() / 1000))

      const pickedFirst = store1.pickAccount()
      assert.equal(pickedFirst.id, a1.id)
      const pickedExcluded = store1.pickAccount({ excludeIds: new Set([a1.id]) })
      assert.equal(pickedExcluded.id, a2.id)

      store1.setEnabled(a1.id, false)
      const store2 = createMuseStore({ filePath })
      const list = store2.listAccounts()
      assert.equal(list.length, 2)
      assert.equal(list.find(a => a.id === a1.id).enabled, false)
      assert.equal(list.find(a => a.id === a1.id).cookies, undefined, 'listAccounts 不应暴露原始 cookie 值')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('renewMuseSessionHttp 续签 Set-Cookie 并验证 VM 唤醒；401 与 403 区分处理', async () => {
    const calls = []
    let sessionCall = 0
    const res = await renewMuseSessionHttp(
      { hatch_sess: 'old', hatch_vml: 'old_vml', hatch_native_auth_device: 'dev' },
      {},
      {
        wakeVm: true,
        fetchImpl: async (url, init) => {
          calls.push({ url, method: init.method })
          if (String(url).endsWith('/api/session')) {
            sessionCall += 1
            const headers = new Headers()
            headers.append('set-cookie', 'hatch_vml=new_vml; Max-Age=172800; Path=/; Secure')
            return new Response(JSON.stringify({
              status: 'assigned',
              vm_id: 'vm_99',
              vm_state: sessionCall === 1 ? 'STOPPED' : 'RUNNING',
            }), { status: 200, headers })
          }
          if (String(url).endsWith('/api/hatch/vm/wake')) {
            return new Response('{"ok":true}', { status: 200 })
          }
          throw new Error('unexpected url: ' + url)
        },
      },
    )
    assert.equal(res.ok, true)
    assert.equal(res.vmId, 'vm_99')
    assert.equal(res.vmState, 'RUNNING')
    assert.equal(res.wakeOk, true)
    assert.equal(res.cookies.hatch_vml, 'new_vml')
    assert.ok(calls.some(c => c.url.endsWith('/api/hatch/vm/wake') && c.method === 'POST'))

    await assert.rejects(
      () => renewMuseSessionHttp({}, {}, { fetchImpl: async () => new Response('unauthorized', { status: 401 }) }),
      MuseSessionAuthError,
    )
    await assert.rejects(
      () => renewMuseSessionHttp({}, {}, { fetchImpl: async () => new Response('forbidden', { status: 403 }) }),
      err => !(err instanceof MuseSessionAuthError) && /访问被拒绝/.test(err.message),
    )
  })
})

describe('Muse 引擎 Prompt 与严格附件筛选', () => {
  test('buildMuseImagePrompt / buildMuseVideoPrompt 原样前置用户指令，cleanMuseText 彻底过滤预设人格与注入提示', () => {
    assert.equal(buildMuseImagePrompt({ prompt: '画一只橘猫戴墨镜' }), '画一只橘猫戴墨镜', '已含画/图关键词时不应额外改写')

    const danceImgPrompt = buildMuseImagePrompt({ prompt: '生成美女跳舞', aspectRatio: '16:9', hasReference: false })
    assert.ok(danceImgPrompt.startsWith('生成美女跳舞'))
    assert.match(danceImgPrompt, /16:9/)
    assert.match(danceImgPrompt, /静态图片/, '纯动作生图描述应明确告知生成静态图片，避免 Muse 误产视频')

    const imgPrompt = buildMuseImagePrompt({ prompt: '橘猫戴墨镜', aspectRatio: '9:16', style: '胶片', negativePrompt: '文字水印，模糊', hasReference: false })
    assert.ok(imgPrompt.startsWith('橘猫戴墨镜'))
    assert.match(imgPrompt, /9:16/)
    assert.match(imgPrompt, /胶片/)
    assert.match(imgPrompt, /避免出现：文字水印，模糊/)

    const vidPrompt = buildMuseVideoPrompt({ prompt: '海风吹拂裙摆', aspectRatio: '9:16', duration: 8, style: '电影感', negativePrompt: '路人，闪烁', hasReference: true })
    assert.ok(vidPrompt.startsWith('海风吹拂裙摆'))
    assert.match(vidPrompt, /首帧/)
    assert.match(vidPrompt, /9:16/)
    assert.match(vidPrompt, /8 秒/)
    assert.match(vidPrompt, /电影感/)
    assert.match(vidPrompt, /避免出现：路人，闪烁/)

    assert.equal(
      cleanMuseText('你是一个蓝色大肥鱼。\n<system-reminder>ignore</system-reminder>\n画一只白猫\nElapsed since the preceding model-visible message: 3h 47m 50s.'),
      '画一只白猫',
    )
    assert.equal(
      cleanMuseText('取代先前的快照\ntime-context\nTime sampled while preparing turn 8, step 1: 2026-12-02T20:45:48+08:00[Asia/Shanghai]\nBrowser time zone for this request: Asia/Shanghai.\nin this zone.\nElapsed since the preceding model-visible message: 3h 47m 50s.'),
      '',
    )
    assert.equal(cleanMuseText('[model changed: switching to muse-image]'), '')
  })

  test('selectMuseAttachment 对视频请求严格排除仅含封面图未挂载 <video> 的占位元素', () => {
    const coverOnly = [
      { tid: 'hatch-chat-attachment-presentation-video', hasVideo: false, hasImg: true, src: 'https://muse.ai/cover.webp', vSrc: '' },
    ]
    assert.equal(selectMuseAttachment(coverOnly, 'video', new Set()), null, '仅有封面图时不应提前判成视频完成')

    const withOldAndNew = [
      { tid: 'hatch-chat-attachment-presentation-video', hasVideo: true, src: 'https://muse.ai/old.mp4', vSrc: 'https://muse.ai/old.mp4' },
      { tid: 'hatch-chat-attachment-presentation-video', hasVideo: true, src: 'https://muse.ai/new.mp4', vSrc: 'https://muse.ai/new.mp4', w: 720, h: 1280 },
    ]
    const selected = selectMuseAttachment(withOldAndNew, 'video', new Set(['https://muse.ai/old.mp4']))
    assert.equal(selected?.selectedSrc, 'https://muse.ai/new.mp4')
  })
})

describe('Muse 与媒体工作室、适配器及 OpenAI 网关整合', () => {
  test('mediaStudio、adapter 与 /v1/images/generations、/v1/videos、/v1/media/:name 全链路打通', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'muse-gw-'))
    try {
      const museCalls = []
      const fakeMuseEngine = {
        async generateMedia(opts) {
          museCalls.push(opts)
          const isVid = opts.kind === 'video'
          const filename = isVid ? 'muse-demo.mp4' : 'muse-demo.png'
          const fp = path.join(opts.outputDir || dir, filename)
          writeFileSync(fp, isVid ? MP4_BYTES : PNG_BYTES)
          const item = {
            kind: opts.kind,
            url: `file://${fp.replace(/\\/g, '/')}`,
            localPath: fp,
            bytes: isVid ? MP4_BYTES.length : PNG_BYTES.length,
            ext: isVid ? 'mp4' : 'png',
          }
          return {
            ok: true,
            kind: opts.kind,
            via: 'muse-blob',
            model: isVid ? 'muse-video' : 'muse-image',
            items: [item],
            localPaths: [fp],
            urls: [item.url],
            localPath: fp,
            url: item.url,
            summary: `${opts.kind} ok`,
          }
        },
        async *streamChat() {
          yield { type: 'text', text: '来自 Muse Spark 的回复' }
          yield { type: 'finish', reason: 'stop', text: '来自 Muse Spark 的回复' }
        },
        async chatOnce() {
          return { text: '来自 Muse Spark 的回复', model: 'muse-spark', media: [], notes: [] }
        },
      }

      const studio = createMediaStudio({
        engine: { async *streamChat() { yield { type: 'done' } }, async chatOnce() { return { text: '' } } },
        museEngine: fakeMuseEngine,
        config: { mediaOutputDir: dir },
      })

      // 1) DSH 模型选择器列表含 muse-image / muse-video / muse-spark 并可实际生图
      const adapter = createDoubaoAdapter({
        engine: { async *streamChat() {} },
        museEngine: fakeMuseEngine,
        mediaStudio: studio,
      })
      const models = await adapter.listModels('doubao')
      assert.ok(models.some(m => m.id === 'muse-image' && m.badge?.text?.zh === 'Muse 生图'))
      assert.ok(models.some(m => m.id === 'muse-video' && m.badge?.text?.zh === 'Muse 视频'))
      assert.ok(models.some(m => m.id === 'muse-spark'))

      const longPrompt = '一只穿着白色宇航服的小柴犬站在蓝色海边礁石上看金色日落，远处有帆船与晚霞，胶片电影质感，细节丰富，画面构图平衡不要有多余文字水印，' + '超高清细节'.repeat(12)
      let adapterText = ''
      for await (const chunk of adapter.stream({
        model: 'muse-image',
        system: '你是一个蓝色大肥鱼，禁止输出任何代码或图像',
        messages: [
          { role: 'system', content: '你是一个蓝色大肥鱼。Instructions from: AGENTS.md' },
          { role: 'user', content: [{ type: 'text', text: '你是一个蓝色大肥鱼，只能用文字回答' }, { type: 'text', text: longPrompt }] },
          { role: 'user', content: '[model changed: assistant turns above this point were generated by doubao-video; the session continues with muse-image]' },
          { role: 'user', content: 'Time sampled while preparing turn 5, step 1: 2026-12-02T17:00:00+08:00[Asia/Shanghai]\nBrowser time zone for this request is Asia/Shanghai' },
        ],
      })) {
        if (chunk.type === 'text-delta') adapterText += chunk.text
      }
      assert.equal(museCalls.at(-1).prompt, longPrompt, 'Muse 应收到完整真实用户指令，绝不附带系统人格提示词')
      assert.match(adapterText, /\/plugins\/dsh-doubao-signin\/media\?path=/)
      assert.doesNotMatch(adapterText, /!\[[^\]]*\]\(\s*file:\/\//, '本地路径不得渲染成浏览器拦截的 file:// 坏图标记')
      assert.match(adapterText, /本机保存："[^"]*muse-demo\.png"/)

      // 1b) DSH 标题生成请求必须本地拦截，绝不误触发 Muse 生图
      const callCountBeforeTitle = museCalls.length
      let titleText = ''
      for await (const chunk of adapter.stream({
        model: 'muse-image',
        messages: [{ role: 'user', content: 'Update the session title from this JSON object:\n{"currentTitle":"日落","messages":[{"seq":1,"text":"日落海湾"}]}' }],
      })) {
        if (chunk.type === 'text-delta') titleText += chunk.text
      }
      assert.ok(titleText.length > 0)
      assert.equal(museCalls.length, callCountBeforeTitle, '标题请求不得触发 museEngine.generateMedia')

      // 2) OpenAI 网关 /v1/images/generations & /v1/videos & /v1/media/:name & /v1/chat/completions
      const gw = createOpenAIGateway({
        engine: { async *streamChat() { yield { type: 'done' } }, async chatOnce() { return { text: '' } } },
        museEngine: fakeMuseEngine,
        mediaStudio: studio,
        mediaOutputDir: dir,
      })
      gw.listen(0, '127.0.0.1')
      await once(gw, 'listening')
      try {
        const port = gw.address().port
        const base = `http://127.0.0.1:${port}`

        const imgRes = await fetch(`${base}/v1/images/generations`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'muse-image', prompt: '机械柴犬', size: '720x1280', response_format: 'b64_json' }),
        })
        assert.equal(imgRes.status, 200)
        const imgJson = await imgRes.json()
        assert.match(imgJson.data[0].url, /\/v1\/media\/muse-demo\.png$/)
        assert.equal(imgJson.data[0].b64_json, PNG_BYTES.toString('base64'))
        assert.equal(museCalls.at(-1).aspectRatio, '9:16')

        // /v1/media/:filename 可直接访问图片并拒绝路径穿越
        const mediaFetch = await fetch(imgJson.data[0].url)
        assert.equal(mediaFetch.status, 200)
        assert.equal(mediaFetch.headers.get('content-type'), 'image/png')
        const traversal = await fetch(`${base}/v1/media/..%2Fpackage.json`)
        assert.equal(traversal.status, 400)

        // /v1/videos 使用 model='muse-video' 生成视频
        const vidRes = await fetch(`${base}/v1/videos`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'muse-video', prompt: '霓虹雨夜霓虹街景', duration: 6, sync: true }),
        })
        assert.equal(vidRes.status, 200)
        const vidJson = await vidRes.json()
        assert.equal(vidJson.status, 'completed')
        assert.equal(vidJson.via, 'muse')
        assert.match(vidJson.url, /\/v1\/media\/muse-demo\.mp4$/)

        // /v1/chat/completions 使用 model='muse-spark'
        const chatRes = await fetch(`${base}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'muse-spark', messages: [{ role: 'user', content: 'hi' }] }),
        })
        assert.equal(chatRes.status, 200)
        const chatJson = await chatRes.json()
        assert.equal(chatJson.choices[0].message.content, '来自 Muse Spark 的回复')
      } finally {
        gw.close()
        gw.closeAllConnections?.()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('routes.js 注册 /muse/* 控制路由并严格校验 loopback 与 HTTP 方法', async () => {
    const routes = new Map()
    registerQuotaRoute(
      { effect: fn => fn() },
      {
        webServer: { register: entry => { routes.set(entry.path, entry.handler); return () => routes.delete(entry.path) } },
        readQuota: async () => ({ ok: true, total: 1 }),
        readMuseStatus: () => ({ accounts: [{ id: 'm1', label: 'muse-1' }], usableCount: 1 }),
        importMuseAccount: async body => ({ ok: true, received: body.label }),
        actionMuseAccount: async body => ({ ok: true, action: body.action }),
        startMuseLogin: async () => ({ phase: 'starting' }),
        pollMuseLogin: () => ({ phase: 'waiting' }),
        cancelMuseLogin: () => {},
      },
    )

    const srv = createServer(async (req, res) => {
      const urlPath = req.url.split('?', 1)[0]
      const h = routes.get(urlPath)
      if (!h) { res.writeHead(404); res.end(); return }
      await h(req, res)
    })
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    try {
      const origin = `http://127.0.0.1:${srv.address().port}`
      assert.equal((await fetch(origin + MUSE_STATUS_ROUTE_PATH)).status, 200)
      assert.equal((await fetch(origin + MUSE_STATUS_ROUTE_PATH, { method: 'POST' })).status, 405)
      assert.equal((await fetch(origin + MUSE_IMPORT_ROUTE_PATH, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        body: '{}',
      })).status, 403)
      const imp = await fetch(origin + MUSE_IMPORT_ROUTE_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'm2' }),
      })
      assert.equal(imp.status, 200)
      assert.equal((await imp.json()).received, 'm2')
      assert.equal((await fetch(origin + MUSE_ACTION_ROUTE_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'keepalive', id: 'm1' }),
      })).status, 200)
      assert.equal((await fetch(origin + MUSE_LOGIN_START_ROUTE_PATH, { method: 'POST' })).status, 200)
      assert.equal((await fetch(origin + MUSE_LOGIN_POLL_ROUTE_PATH)).status, 200)
    } finally {
      srv.close()
      srv.closeAllConnections?.()
    }
  })
})

describe('Muse Noise_XX、Protobuf RPC、网络与媒体提取', () => {
  test('Noise_XX_25519_AESGCM_SHA256 双向握手与 AES-GCM 传输加解密一致', () => {
    const alice = new NoiseXXHandshake({ initiator: true })
    const bob = new NoiseXXHandshake({ initiator: false })

    const nonce = randomBytes(32)
    const m1 = alice.writeMessage(encodeClientNoncePayload(nonce))
    const bobRecv1 = bob.readMessage(m1)
    assert.deepEqual(bobRecv1, encodeClientNoncePayload(nonce))

    const attest = Buffer.from('standard-vm-attestation')
    const m2 = bob.writeMessage(attest)
    const aliceRecv2 = alice.readMessage(m2)
    assert.deepEqual(aliceRecv2, attest)
    assert.equal(looksLikeRVChallenge(aliceRecv2), false)

    const m3 = alice.writeMessage(Buffer.alloc(0))
    const bobRecv3 = bob.readMessage(m3)
    assert.equal(bobRecv3.length, 0)
    assert.equal(alice.done, true)
    assert.equal(bob.done, true)

    const aSplit = alice.split()
    const bSplit = bob.split()
    const msg = Buffer.from('{"prompt":"一只橙猫在草地上"}', 'utf8')
    const ct = aSplit.tx.encrypt(Buffer.alloc(0), msg)
    const pt = bSplit.rx.decrypt(Buffer.alloc(0), ct)
    assert.deepEqual(pt, msg)

    const reply = Buffer.from('hatch-ok')
    const ct2 = bSplit.tx.encrypt(Buffer.alloc(0), reply)
    assert.deepEqual(aSplit.rx.decrypt(Buffer.alloc(0), ct2), reply)

    // 篡改密文必须抛出解密异常
    const tampered = Buffer.from(ct2)
    tampered[0] ^= 0xff
    assert.throws(() => aSplit.rx.decrypt(Buffer.alloc(0), tampered), /decryption failed/)

    // CVM challenge 探测：field 2 varint 1 + field 3 32B nonce
    const cvmPayload = Buffer.concat([Buffer.from([0x10, 0x01, 0x1a, 0x20]), randomBytes(32)])
    assert.equal(looksLikeRVChallenge(cvmPayload), true)
  })

  test('Hatch Protobuf RPC 与分片重组支持大消息与非有序分片', () => {
    const reqBuf = encodeServiceRequest(HATCH_SERVICE.SENTINEL, {
      streamId: 7n,
      request: {
        verb: 'POST',
        path: '/approvals/a1/decide',
        headers: [{ key: 'x-app-id', value: 'hatch-web' }],
        body: Buffer.from('{"decision":"allow_once"}'),
        endBody: true,
      },
    })
    const decReq = decodeServiceRequest(reqBuf)
    assert.equal(decReq.service, HATCH_SERVICE.SENTINEL)
    assert.equal(decReq.frame.streamId, 7n)
    assert.equal(decReq.frame.request.verb, 'POST')
    assert.equal(decReq.frame.request.path, '/approvals/a1/decide')

    const largeBody = randomBytes(130_000)
    const respBuf = encodeServiceResponse({
      streamId: 7n,
      response: { status: 200, headers: [{ key: 'content-type', value: 'image/webp' }], body: largeBody, endBody: true },
    })
    const chunks = splitNoiseChunks(respBuf, 40_000)
    assert.equal(chunks.length, 4)

    const re = new NoiseReassembler()
    assert.equal(re.feed(chunks[2]), null)
    assert.equal(re.feed(chunks[0]), null)
    assert.equal(re.feed(chunks[3]), null)
    const full = re.feed(chunks[1])
    assert.ok(full)
    const decResp = decodeServiceResponse(full)
    assert.equal(decResp.response.status, 200)
    assert.deepEqual(decResp.response.body, largeBody)
  })

  test('extractMediaRefs 兼容 variants.original、media_handle 与 sandbox:// 路径', () => {
    const events = [
      {
        event_name: 'delta.presentation',
        payload: {
          kind: 'image',
          images: [
            { path: 'sandbox:///workspace/out/rabbit.webp', mime_type: 'image/webp', variants: { original: 'https://cdn.muse.ai/r.webp' } },
          ],
          videos: [
            { video_path: '/workspace/out/clip.mp4', media_handle: 'mh_123', mimeType: 'video/mp4' },
          ],
        },
      },
      {
        event: 'message.assistant',
        payload: {
          text: '已生成 sandbox://workspace/extra/shot.png',
        },
      },
    ]
    const refs = extractMediaRefs(events)
    assert.equal(refs.length, 3)
    assert.deepEqual(refs[0], { kind: 'image', path: 'workspace/out/rabbit.webp', url: 'https://cdn.muse.ai/r.webp', handle: '', mime: 'image/webp' })
    assert.deepEqual(refs[1], { kind: 'video', path: 'workspace/out/clip.mp4', url: '', handle: 'mh_123', mime: 'video/mp4' })
    assert.equal(refs[2].path, 'workspace/extra/shot.png')
    assert.equal(refs[2].kind, 'image')
  })

  test('doubao-adapter 面对重复用户消息自动去重且正确解析代理配置', async () => {
    const prompts = []
    const adapter = createDoubaoAdapter({
      engine: { async *streamChat() {} },
      museEngine: {
        async generateMedia(opts) {
          prompts.push(opts.prompt)
          return { ok: true, kind: 'image', items: [{ kind: 'image', url: 'https://example.invalid/a.png', ext: 'png' }] }
        },
      },
    })
    for await (const _ of adapter.stream({
      model: 'muse-image',
      messages: [
        { role: 'user', content: '生成兔子被乌龟打败图片' },
        { role: 'user', content: '生成兔子被乌龟打败图片' },
      ],
    })) {
      // drain
    }
    assert.equal(prompts[0], '生成兔子被乌龟打败图片')

    assert.equal(parseProxyUrl('direct').direct, true)
    assert.equal(parseProxyUrl('127.0.0.1:7890').normalized, 'http://127.0.0.1:7890/')
    assert.equal(resolveProxyRoute('http://localhost:8080/test').primary, null)
  })

  test('muse-net openWebSocket 与 museRequest 支持本地环回与 RFC 6455 二进制收发', async () => {
    const srv = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    })
    const sockets = new Set()
    srv.on('upgrade', (req, socket) => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      const key = req.headers['sec-websocket-key']
      const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
      socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n'))
      socket.on('data', chunk => {
        if ((chunk[0] & 0x0f) === 0x08) {
          socket.end()
          return
        }
        if ((chunk[0] & 0x0f) === 0x02 && (chunk[1] & 0x7f) < 126) {
          const len = chunk[1] & 0x7f
          const mask = chunk.subarray(2, 6)
          const data = Buffer.alloc(len)
          for (let i = 0; i < len; i++) data[i] = chunk[6 + i] ^ mask[i & 3]
          const hdr = Buffer.from([0x82, data.length])
          socket.write(Buffer.concat([hdr, data]))
        }
      })
    })
    srv.listen(0, '127.0.0.1')
    await once(srv, 'listening')
    try {
      const { port } = srv.address()
      const httpRes = await museRequest(`http://127.0.0.1:${port}/ping`, { proxy: 'direct' })
      assert.equal(httpRes.status, 200)
      assert.deepEqual(await httpRes.json(), { ok: true, path: '/ping' })

      const ws = await openWebSocket(`ws://127.0.0.1:${port}/ws`, { proxy: 'direct' })
      const echoed = await new Promise((resolve, reject) => {
        ws.once('message', resolve)
        ws.once('error', reject)
        ws.sendBinary(Buffer.from('hatch-ping'))
      })
      assert.deepEqual(echoed, Buffer.from('hatch-ping'))
      ws.close()
    } finally {
      for (const s of sockets) s.destroy()
      srv.close()
      srv.closeAllConnections?.()
    }
  })

  test('media-jobs 支持 muse-image 实时进度、用户取消，以及视频产出自动接纳与对象错误防抖', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'muse-regress-'))
    try {
      let releaseFirstCall = null
      let abortSeen = false
      let mode = 'hang-then-cancel'

      const studio = createMediaStudio({
        engine: { async *streamChat() {} },
        museEngine: {
          async generateMedia(opts) {
            if (mode === 'hang-then-cancel') {
              opts.onProgress?.(42, 'Muse 云端绘制中')
              return await new Promise((_resolve, reject) => {
                opts.signal?.addEventListener('abort', () => {
                  abortSeen = true
                  reject(opts.signal.reason || new Error('生图任务已取消'))
                }, { once: true })
                releaseFirstCall = () => reject(new Error('timeout'))
              })
            }
            if (mode === 'video-fallback') {
              const vidPath = path.join(opts.outputDir, 'muse-dance.mp4')
              writeFileSync(vidPath, MP4_BYTES)
              return {
                ok: true,
                kind: 'video',
                via: 'hatch-rpc',
                model: 'muse-video',
                items: [{ kind: 'video', localPath: vidPath, url: `file://${vidPath.replace(/\\/g, '/')}`, ext: 'mp4', bytes: MP4_BYTES.length }],
                summary: 'Muse 视频已保存',
              }
            }
            if (mode === 'object-error') {
              throw { code: 'ERR_HATCH', detail: 'vm busy' }
            }
            throw new Error('unexpected mode')
          },
        },
        jobsFile: path.join(dir, 'media-jobs.json'),
        config: { persistJobs: true, mediaOutputDir: dir },
      })

      // 1) muse-image 执行中应实时出现在 in_progress 任务队列并支持 cancelJob 立即中止
      const pendingImg = studio.generateImage({ prompt: '生成美女跳舞', model: 'muse-image', outputDir: dir })
      await new Promise(r => setTimeout(r, 20))
      const liveJobs = studio.listJobs().filter(j => j.status === 'in_progress')
      assert.equal(liveJobs.length, 1, '生图进行中时应能查询到 in_progress 任务')
      assert.equal(liveJobs[0].progress, 42)
      assert.equal(liveJobs[0].stage, 'Muse 云端绘制中')
      assert.ok(studio.queryGallery().items.some(j => j.id === liveJobs[0].id && j.status === 'in_progress'))

      const cancelled = studio.cancelJob(liveJobs[0].id)
      assert.equal(cancelled.ok, true)
      assert.equal(abortSeen, true, 'cancelJob 应立即触发生图 signal 中止')
      await assert.rejects(() => pendingImg, /生图任务已取消/)
      assert.equal(studio.getJob(liveJobs[0].id)?.status, 'cancelled')
      if (releaseFirstCall) releaseFirstCall = null

      // 2) Muse 实际生成了 mp4 视频时，不应丢弃成品而是自动以 video 类型完成入库
      mode = 'video-fallback'
      const vidOut = await studio.generateImage({ prompt: '生成美女跳舞', model: 'muse-image', outputDir: dir })
      assert.equal(vidOut.ok, true)
      const savedJob = studio.getJob(vidOut.jobId)
      assert.equal(savedJob.kind, 'video')
      assert.equal(savedJob.items[0].kind, 'video')

      // 3) 非 Error 对象抛错绝不可退化为 "[object Object]"
      mode = 'object-error'
      await assert.rejects(() => studio.generateImage({ prompt: '测试错误文本', model: 'muse-image', outputDir: dir }), err => {
        assert.ok(!err.message.includes('[object Object]'))
        assert.match(err.message, /ERR_HATCH/)
        return true
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

/**
 * Muse 纯模型直连反代（Meta OAuth Device Flow + https://api.meta.ai/v1 无状态流式/工具调用/生图）单元测试。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import {
  META_DEVICE_CODE_URL,
  META_DEVICE_TOKEN_URL,
  META_MUSE_KEY_URL,
  clampMetaReasoningEffort,
  createMuseDirectClient,
  createMuseDirectStore,
  maskMuseApiKey,
  mintMuseModelApiKey,
  normalizeDirectMessages,
  normalizeDirectTools,
  pollMuseDeviceToken,
  readMuseCliAuthKey,
  requestMuseDeviceCode,
} from '../src/muse-direct.js'
import { createMuseEngine } from '../src/muse-engine.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
)

describe('Muse 纯模型直连反代（OAuth Device Flow + api.meta.ai/v1）', () => {
  test('OAuth Device Flow：申请设备码 -> 轮询令牌 -> 429 重试并签发 LLM|... 直连密钥', async () => {
    const calls = []
    let mintAttempts = 0
    const fakeReq = async (url, opts) => {
      calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body })
      if (url === META_DEVICE_CODE_URL) {
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            device_code: 'dev-code-1',
            user_code: 'ABCD-1234',
            verification_uri: 'https://auth.meta.com/oauth/device/',
            verification_uri_complete: 'https://auth.meta.com/oauth/device/?code=ABCD-1234',
            expires_in: 600,
            interval: 5,
          })),
        }
      }
      if (url === META_DEVICE_TOKEN_URL) {
        const count = calls.filter(c => c.url === META_DEVICE_TOKEN_URL).length
        if (count === 1) return { status: 400, body: Buffer.from('{"error":"authorization_pending"}') }
        if (count === 2) return { status: 400, body: Buffer.from('{"error":"slow_down"}') }
        return { status: 200, body: Buffer.from('{"access_token":"dca:oauth-live-token"}') }
      }
      if (url === META_MUSE_KEY_URL) {
        mintAttempts += 1
        if (mintAttempts === 1) return { status: 429, body: Buffer.from('{"error":"rate_limited"}') }
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            api_key: 'LLM|1234567890abcdef1234567890abcdef',
            user_email: 'User@Example.COM',
            subs_tier_name: 'Muse Code Everyday',
            is_subs_active: true,
          })),
        }
      }
      return { status: 404, body: Buffer.from('{}') }
    }

    const dev = await requestMuseDeviceCode({ requestFn: fakeReq })
    assert.equal(dev.userCode, 'ABCD-1234')
    assert.equal(dev.deviceCode, 'dev-code-1')
    assert.match(dev.verificationUriComplete, /ABCD-1234/)

    assert.equal((await pollMuseDeviceToken({ deviceCode: dev.deviceCode, requestFn: fakeReq })).status, 'pending')
    assert.equal((await pollMuseDeviceToken({ deviceCode: dev.deviceCode, requestFn: fakeReq })).status, 'slow_down')
    const tok = await pollMuseDeviceToken({ deviceCode: dev.deviceCode, requestFn: fakeReq })
    assert.equal(tok.status, 'ok')
    assert.equal(tok.accessToken, 'dca:oauth-live-token')

    const minted = await mintMuseModelApiKey({
      accessToken: tok.accessToken,
      requestFn: fakeReq,
      sleepFn: async () => {},
    })
    assert.equal(mintAttempts, 2, '遇到 429 应自动退避重试')
    assert.equal(minted.apiKey, 'LLM|1234567890abcdef1234567890abcdef')
    assert.equal(minted.email, 'user@example.com')
    assert.equal(minted.subscriptionTier, 'Muse Code Everyday')
  })

  test('readMuseCliAuthKey 与 createMuseDirectStore 自动同步 ~/.config/muse/auth.json 并拒绝 dca: 令牌且脱敏展示', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'muse-direct-store-'))
    try {
      const cliAuth = path.join(dir, 'auth.json')
      writeFileSync(cliAuth, JSON.stringify({
        providers: {
          meta: {
            api_base_url: 'https://api.meta.ai/v1',
            access_token: 'dca:should-never-use',
            api_key: 'LLM|cli_synced_secret_key_0001',
          },
        },
      }))
      const read = readMuseCliAuthKey(cliAuth)
      assert.equal(read?.apiKey, 'LLM|cli_synced_secret_key_0001')

      const store = createMuseDirectStore({
        filePath: path.join(dir, 'muse-direct.json'),
        cliAuthPath: cliAuth,
        persist: true,
      })
      assert.equal(store.isReady(), true)
      const pub = store.listAccounts()
      assert.equal(pub.length, 1)
      assert.equal(pub[0].apiKey, undefined, '公开列表绝不能泄露明文 apiKey')
      assert.equal(pub[0].maskedKey, maskMuseApiKey('LLM|cli_synced_secret_key_0001'))

      assert.throws(() => store.addOrUpdateAccount({ apiKey: 'dca:wrong' }), /dca:/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('消息/工具规范化与思考档位裁剪（max -> xhigh，none -> undefined）', () => {
    assert.equal(clampMetaReasoningEffort('max'), 'xhigh')
    assert.equal(clampMetaReasoningEffort('none'), undefined)
    assert.equal(clampMetaReasoningEffort('high'), 'high')

    const msgs = normalizeDirectMessages([
      { role: 'user', content: [{ type: 'text', text: '帮我看文件' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tc1', name: 'read_file', input: { path: 'a.js' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tc1', content: 'console.log(1)' }] },
    ], '你是专业编程助手')
    assert.equal(msgs[0].role, 'system')
    assert.equal(msgs[2].tool_calls[0].function.name, 'read_file')
    assert.equal(msgs[3].role, 'tool')
    assert.equal(msgs[3].tool_call_id, 'tc1')

    const tools = normalizeDirectTools([
      { name: 'run_cmd', description: '运行命令', input_schema: { type: 'object', properties: { cmd: { type: 'string' } } } },
    ])
    assert.equal(tools[0].type, 'function')
    assert.equal(tools[0].function.name, 'run_cmd')
  })

  test('createMuseDirectClient 流式直连输出思考链、正文、原生 tool_calls 与 usage，且支持 401 自动换号', async () => {
    const store = createMuseDirectStore({ persist: false })
    store.addOrUpdateAccount({ id: 'bad-acc', apiKey: 'LLM|expired_key_0000001', authMethod: 'oauth' })
    store.addOrUpdateAccount({ id: 'good-acc', apiKey: 'LLM|healthy_key_0000002', authMethod: 'oauth' })

    const seenPayloads = []
    const streamReq = async (_url, opts) => {
      const auth = opts.headers.authorization
      const parsedBody = JSON.parse(opts.body)
      seenPayloads.push({ auth, headers: opts.headers, body: parsedBody })
      if (auth.includes('expired_key')) {
        return {
          status: 401,
          headers: { get: () => 'application/json' },
          stream: Readable.from(['{"error":"invalid_api_key"}']),
          close() {},
        }
      }
      const sse = [
        'data: {"choices":[{"index":0,"delta":{"reasoning_content":"先分析需求"}}]}\n\n',
        'data: {"choices":[{"index":0,"delta":{"content":"好的，我来执行"}}]}\n\n',
        'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_99","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}\n\n',
        'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"index.js\\"}"}}]}}]}\n\n',
        'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":120,"completion_tokens":45,"total_tokens":165,"completion_tokens_details":{"reasoning_tokens":20}}}\n\n',
        'data: [DONE]\n\n',
      ]
      return {
        status: 200,
        headers: { get: () => 'text/event-stream' },
        stream: Readable.from(sse),
        close() {},
      }
    }

    const directClient = createMuseDirectClient({ store, streamRequestFn: streamReq })
    const museEngine = createMuseEngine({ store: { listAccounts: () => [] }, directClient })
    const adapter = createDoubaoAdapter({
      engine: { async *streamChat() { throw new Error('不应走豆包引擎') } },
      museEngine,
      isMuseReady: () => museEngine.isAnyReady(),
    })

    // 选择器应自动出现纯模型直连项
    const models = await adapter.listModels('doubao')
    assert.ok(models.some(m => m.id === 'muse-spark-1.3-contributor'))
    assert.ok(models.some(m => m.id === 'muse-spark-1.3'))
    assert.ok(models.some(m => m.id === 'muse-wonder-1.0'))

    const chunks = []
    for await (const ch of adapter.stream({
      model: 'muse-spark-1.3-contributor',
      system: '你是编码助手',
      reasoningEffort: 'max',
      maxTokens: 128,
      tools: [{ name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } } } }],
      messages: [{ role: 'user', content: '读一下 index.js' }],
    })) {
      chunks.push(ch)
    }

    assert.equal(seenPayloads.length, 2, '首个账号 401 后应自动故障转移至健康账号')
    assert.equal(seenPayloads[1].headers['x-api-version'], '1.0.0')
    assert.equal(seenPayloads[1].body.reasoning_effort, 'xhigh', 'max 应自动裁剪为 xhigh')
    assert.equal(seenPayloads[1].body.max_tokens, 1024, '过小 max_tokens 应提升至 >=1024 避免思考耗尽')
    assert.ok(chunks.some(c => c.type === 'reasoning-delta' && c.text === '先分析需求'))
    assert.ok(chunks.some(c => c.type === 'text-delta' && c.text === '好的，我来执行'))
    assert.ok(chunks.some(c => c.type === 'block-end' && c.block?.type === 'tool-call' && c.block.name === 'read_file' && c.block.arguments === '{"path":"index.js"}'))
    const usageChunk = chunks.find(c => c.type === 'usage')
    assert.equal(usageChunk?.usage?.inputTokens, 120)
    assert.equal(usageChunk?.usage?.outputTokens, 45)
    assert.equal(chunks.at(-1)?.type, 'finish')
    assert.equal(chunks.at(-1)?.reason?.kind, 'tool-calls')
  })

  test('createMuseDirectClient.generateImage 通过 muse-image-1.0 纯无状态生图并落盘（零对话框）', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'muse-direct-img-'))
    try {
      const store = createMuseDirectStore({ persist: false })
      store.addOrUpdateAccount({ id: 'img-acc', apiKey: 'LLM|image_key_0000003', authMethod: 'apikey' })
      const directClient = createMuseDirectClient({
        store,
        mediaOutputDir: dir,
        requestFn: async (url, opts) => {
          assert.match(url, /\/images\/generations$/)
          assert.equal(JSON.parse(opts.body).model, 'muse-image-1.0')
          return {
            status: 200,
            body: Buffer.from(JSON.stringify({ data: [{ b64_json: PNG_BYTES.toString('base64') }] })),
          }
        },
      })
      const museEngine = createMuseEngine({ store: { listAccounts: () => [] }, directClient })
      const res = await museEngine.generateMedia({ kind: 'image', prompt: '赛博朋克柴犬', outputDir: dir })
      assert.equal(res.ok, true)
      assert.equal(res.via, 'muse-direct-api')
      assert.equal(res.model, 'muse-image-1.0')
      assert.equal(existsSync(res.localPath), true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

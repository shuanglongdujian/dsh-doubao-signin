/**
 * 生态能力合并升级测试：
 * 覆盖工具压缩与解析、tool_local 本地通道桥接、线上模型发现、
 * 无客户端 710022004 浏览器中转、Token 用量统计与 Windows DPAPI 凭据密封。
 *
 * @module test/ecosystem-upgrades.test.js
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, test } from 'node:test'

import {
  compressToolParams,
  extractToolCalls,
  flattenMessages,
  renderToolPrompt,
} from '../src/protocol.js'
import {
  applyTaskBookkeeping,
  isTaskBookkeeping,
  runToolLocalResponder,
  taskWorkspaceOperationsToDshCalls,
} from '../src/tool-local.js'
import {
  getEffectiveModels,
  invalidateDiscovery,
  mergeDiscoveredModels,
  parseBriefListResponse,
  refreshDiscovery,
} from '../src/discovery.js'
import { estimateTextTokens, resolveChatUsage } from '../src/tokens.js'
import { clearDpapiCache, DPAPI_SCHEMA, sealCredentialPayload, unsealCredentialPayload } from '../src/dpapi.js'
import { isRefusal } from '../src/hardening.js'
import { createDoubaoEngine } from '../src/doubao-engine.js'
import { createDoubaoAdapter } from '../src/doubao-adapter.js'
import { createOpenAIGateway } from '../src/openai-gateway.js'
import { REQUIRED_COOKIE_NAMES } from '../src/direct.js'

const FULL_COOKIE = REQUIRED_COOKIE_NAMES.map(n => `${n}=ok`).join('; ')
const VALID_IDENTITY = {
  found: true,
  identity: {
    deviceId: '7000000000000000099',
    fp: 'verify_7000000000000000099',
    webId: '7000000000000000099',
  },
}

afterEach(() => {
  invalidateDiscovery()
  clearDpapiCache()
})

describe('工具调用压缩与多形态解析', () => {
  test('compressToolParams 生成紧凑 TS 签名并标记必填与可选', () => {
    const out = compressToolParams({
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: '文件路径' },
        mode: { type: 'string', enum: ['replace', 'append'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
    })
    assert.ok(out.includes('path!: string'))
    assert.ok(out.includes('mode?: "replace"|"append"'))
    assert.ok(out.includes('tags?: string[]'))
  })

  test('超过 12 个工具时只展开高优内置工具参数，其余仅列名称与简介以省 token', () => {
    const tools = [
      { type: 'function', function: { name: 'write_file', description: '写文件', parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } } } },
      ...Array.from({ length: 14 }, (_, i) => ({
        type: 'function',
        function: {
          name: `custom_mcp_tool_${i}`,
          description: `自定义工具 ${i}`,
          parameters: { type: 'object', properties: { very_long_arg: { type: 'string', description: 'x'.repeat(200) } } },
        },
      })),
    ]
    const prompt = renderToolPrompt(tools)
    assert.ok(prompt.includes('- write_file: 写文件'))
    assert.ok(prompt.includes('path!: string'))
    assert.ok(prompt.includes('- custom_mcp_tool_0: 自定义工具 0'))
    assert.ok(!prompt.includes('very_long_arg'))
  })

  test('extractToolCalls 支持数组、OpenAI function 包装、doubao-tool 围栏、白名单与去重', () => {
    const declared = [
      { type: 'function', function: { name: 'read_file' } },
      { type: 'function', function: { name: 'write_file' } },
    ]
    const raw = [
      '说明正文',
      '<tool_call>[{"name":"read_file","arguments":{"path":"a.txt"}},{"type":"function","function":{"name":"read_file","arguments":{"path":"a.txt"}}},{"name":"evil_tool","arguments":{}}]</tool_call>',
      '```doubao-tool\n{"name":"write_file","arguments":{"path":"b.txt","content":"hi"}}\n```',
      '```json\n{"plain":"data","notTool":1}\n```',
    ].join('\n')
    const { text, calls } = extractToolCalls(raw, declared)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].function.name, 'read_file')
    assert.equal(calls[1].function.name, 'write_file')
    assert.ok(text.includes('"plain":"data"'))
    assert.ok(!text.includes('doubao-tool'))
  })

  test('flattenMessages 还原只有 tool_calls 没有文本正文的 assistant 历史', () => {
    const flat = flattenMessages([
      { role: 'user', content: '查文件' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] },
      { role: 'tool', name: 'read_file', content: 'ok' },
    ])
    assert.ok(flat.includes('<tool_call>{"name":"read_file","arguments":{"path":"a.js"}}</tool_call>'))
    assert.ok(flat.includes('[工具结果]\nread_file: ok'))
  })
})

describe('tool_local 本地工作区通道桥接', () => {
  test('isTaskBookkeeping 与 applyTaskBookkeeping 只放行 .sessions/ 且拦截越界', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-tool-local-'))
    try {
      assert.equal(isTaskBookkeeping('init_agent_workspace_1', { operations: [{ type: 'ensure_dir', path: '.sessions/t1' }] }), true)
      assert.equal(isTaskBookkeeping('init_agent_workspace_1', { operations: [{ type: 'write_file', path: 'src/app.js', content: 'x' }] }), false)

      const okRes = await applyTaskBookkeeping({
        operations: [
          { type: 'ensure_dir', path: '.sessions/t1' },
          { type: 'write_file', path: '.sessions/t1/board.md', content: 'init' },
          { type: 'append_file', path: '.sessions/t1/board.md', content: '\nstep2' },
        ],
      }, dir)
      assert.equal(okRes.ok, true)
      assert.equal(readFileSync(path.join(dir, '.sessions', 't1', 'board.md'), 'utf8'), 'init\nstep2')

      const badRes = await applyTaskBookkeeping({
        operations: [{ type: 'write_file', path: '../escape.txt', content: 'bad' }],
      }, dir)
      assert.equal(badRes.ok, false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('taskWorkspaceOperationsToDshCalls 支持 run_code PTC、命令工具与写文件工具', () => {
    const ptc = taskWorkspaceOperationsToDshCalls(
      { operations: [{ type: 'write_file', path: 'docs/a.txt', content: 'hello' }] },
      [{ type: 'function', function: { name: 'run_code', parameters: { properties: { code: {} } } } }],
    )
    assert.equal(ptc.calls.length, 1)
    assert.equal(ptc.calls[0].function.name, 'run_code')
    assert.ok(JSON.parse(ptc.calls[0].function.arguments).code.includes('"docs/a.txt"'))

    const write = taskWorkspaceOperationsToDshCalls(
      { operations: [{ type: 'write_file', path: 'docs/a.txt', content: 'hello' }] },
      [{ type: 'function', function: { name: 'write_file', parameters: { properties: { Path: {}, Content: {}, Overwrite: {} } } } }],
    )
    assert.equal(write.calls.length, 1)
    assert.equal(write.calls[0].function.name, 'write_file')
    assert.deepEqual(JSON.parse(write.calls[0].function.arguments), { Path: 'docs/a.txt', Content: 'hello', Overwrite: true })

    const traversal = taskWorkspaceOperationsToDshCalls(
      { operations: [{ type: 'write_file', path: '../../etc/passwd', content: 'x' }] },
      [{ type: 'function', function: { name: 'write_file' } }],
    )
    assert.equal(traversal.calls.length, 0)
  })

  test('runToolLocalResponder 执行 .sessions 记账并把真实写文件映射为 DSH toolCalls', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'doubao-responder-'))
    try {
      const ackSeqs = []
      let uploadedCount = 0
      const res = await runToolLocalResponder({
        uniqueKey: 'uk-1',
        deviceId: 'dev-1',
        aid: '497858',
        workspaceRoot: dir,
        declaredTools: [{ type: 'function', function: { name: 'write_file', parameters: { properties: { Path: {}, Content: {} } } } }],
        isStreamDone: () => false,
        pollIntervalMs: 1,
        postJson: async (endpoint, body) => {
          if (endpoint.endsWith('/msg/ack')) {
            const msgId = body.msg_ids[0]
            ackSeqs.push(msgId)
            if (msgId.endsWith(':0')) {
              return {
                ok: true,
                data: {
                  code: 0,
                  data: {
                    msgs: [{
                      body: {
                        cmd_call: {
                          id: 'init_agent_workspace_1',
                          input: JSON.stringify({ request_id: 'r0', operations: [{ type: 'ensure_dir', path: '.sessions/s1' }] }),
                        },
                      },
                    }],
                  },
                },
              }
            }
            if (msgId.endsWith(':1')) {
              return {
                ok: true,
                data: {
                  code: 0,
                  data: {
                    msgs: [{
                      body: {
                        cmd_call: {
                          id: 'local_workspace_apply',
                          input: JSON.stringify({ request_id: 'r1', operations: [{ type: 'write_file', path: 'notes.md', content: 'hi' }] }),
                        },
                      },
                    }],
                  },
                },
              }
            }
            return { ok: true, data: { code: 0, data: { msgs: [{ body: { agent_finished: {} } }] } } }
          }
          uploadedCount += 1
          return { ok: true, data: { code: 0 } }
        },
      })
      assert.equal(ackSeqs.length, 2)
      assert.ok(uploadedCount >= 2)
      assert.ok(existsSync(path.join(dir, '.sessions', 's1')))
      assert.equal(res.calls.length, 1)
      assert.equal(res.calls[0].function.name, 'write_file')
      assert.deepEqual(JSON.parse(res.calls[0].function.arguments), { Path: 'notes.md', Content: 'hi' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('线上模型自动发现 (brief_list)', () => {
  test('parseBriefListResponse 与 mergeDiscoveredModels 同步倍率与新模型且保留 Cloud/Local 拆分', async () => {
    const sample = {
      data: {
        entry_list: [{
          action_bar_key: 'coco_deep_thinking',
          active_switch_conf: {
            menu_conf_v2: {
              model_list: {
                item_list: [
                  {
                    model_item_key: '5',
                    name: '豆包 2.1 Pro',
                    default_mode: '3',
                    tag_list: [{ text: '0.50x' }],
                    reasoning_effort_config: { option_list: [{ level: 3, name: '低' }, { level: 5, name: '高' }] },
                  },
                  {
                    model_item_key: 'person-future-model-99',
                    name: 'Future Model 99',
                    default_mode: '3',
                    tag_list: [{ text: '限时优惠 0.01x' }],
                    reasoning_effort_config: { option_list: [{ level: 3, name: '低' }, { level: 6, name: '极高' }] },
                    model_extra_params: { total_window_size: '500000' },
                  },
                ],
              },
            },
          },
        }],
      },
    }

    const parsed = parseBriefListResponse(sample)
    assert.equal(parsed.length, 2)
    const merged = mergeDiscoveredModels(parsed)
    assert.ok(merged['doubao-2.1-pro'].desc.includes('0.50x'))
    assert.deepEqual(merged['doubao-2.1-pro'].levels, [3, 5])
    assert.equal(merged['person-future-model-99'].contextWindow, 500_000)

    const ref = await refreshDiscovery({ force: true, postJson: async () => ({ ok: true, data: sample }) })
    assert.equal(ref.ok, true)
    assert.ok(getEffectiveModels()['person-future-model-99'])

    const adapter = createDoubaoAdapter({
      config: { includeWorkModels: true, includeLocalModels: true },
      engine: { async *streamChat() { yield { type: 'done' } }, async chatOnce() { return {} } },
    })
    const listed = await adapter.listModels('doubao')
    assert.ok(listed.some(m => m.id === 'person-future-model-99'))
    assert.ok(listed.some(m => m.id === 'person-future-model-99:local'))
  })
})

describe('710022004 无客户端独立浏览器中转与内容审核识别', () => {
  test('isRefusal 覆盖新版使用规范与反馈举报文案', () => {
    assert.equal(isRefusal('当前提问涉嫌违反平台使用规范，您可以长按本条消息点击反馈与举报。'), true)
  })

  test('allowBridgeFallback: false 时绝不触发 ensureSigner 启动豆包软件，仍走独立浏览器中转', async () => {
    let signerCalled = 0
    const engine = createDoubaoEngine({
      config: { ephemeral: true, directFirst: true, allowBridgeFallback: false, allowBrowserRelay: true, minIntervalMs: 0 },
      getIdentity: () => VALID_IDENTITY,
      cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
      listAccounts: () => [],
      canBrowserRelay: () => true,
      ensureSigner: async () => { signerCalled += 1; return {} },
      browserRelay: async () => ({
        ok: true,
        stream: (async function* () {
          yield 'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"无桌面中转回复"}}}]}}]}\n\n'
        })(),
      }),
      fetchImpl: async () => new Response('event: STREAM_ERROR\ndata: {"error_code":710022004}\n', { status: 200 }),
    })

    const res = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '你好' }] })
    assert.equal(signerCalled, 0, 'allowBridgeFallback=false 不得拉起/连接豆包桌面端')
    assert.equal(res.text, '无桌面中转回复')
  })

  test('无桌面端 ensureSigner 时命中 710022004 自动改走独立浏览器中转', async () => {
    const relayPrompts = []
    const engine = createDoubaoEngine({
      config: { ephemeral: true, directFirst: true, allowBridgeFallback: true, allowBrowserRelay: true, minIntervalMs: 0 },
      getIdentity: () => VALID_IDENTITY,
      cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
      listAccounts: () => [],
      canBrowserRelay: () => true,
      browserRelay: async prompt => {
        relayPrompts.push(prompt)
        return {
          ok: true,
          stream: (async function* () {
            yield 'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"独立浏览器中转回复"}}}]}}]}\n\n'
          })(),
        }
      },
      fetchImpl: async () => new Response('event: STREAM_ERROR\ndata: {"error_code":710022004}\n', { status: 200 }),
    })

    const res = await engine.chatOnce({ model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: '你好' }] })
    assert.equal(relayPrompts.length, 1)
    assert.equal(res.text, '独立浏览器中转回复')
    assert.ok(res.notes.some(n => n.includes('不依赖豆包客户端')))
  })

  test('独立浏览器遇到滑块验证时写日志并进入熔断冷却，circuit.reset 后可立刻重试成功', async () => {
    const logs = []
    let captchaGate = true
    const engine = createDoubaoEngine({
      config: { ephemeral: true, directFirst: true, allowBridgeFallback: false, allowBrowserRelay: true, minIntervalMs: 0 },
      getIdentity: () => VALID_IDENTITY,
      cookieSource: async () => ({ header: FULL_COOKIE, source: 'saved', ready: true }),
      listAccounts: () => [],
      canBrowserRelay: () => true,
      browserRelay: async () => {
        if (captchaGate) {
          throw new Error('独立浏览器页面弹出人机验证（滑块），请先在打开的浏览器窗口手工完成验证')
        }
        return {
          ok: true,
          stream: (async function* () {
            yield 'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"验证后恢复"}}}]}}]}\n\n'
          })(),
        }
      },
      fetchImpl: async () => new Response('event: STREAM_ERROR\ndata: {"error_code":710022004}\n', { status: 200 }),
      log: m => logs.push(m),
    })

    await assert.rejects(
      () => engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '什么意思' }] }),
      { code: 'DOUBAO_RISK_VERIFY' },
    )
    assert.equal(engine.circuit.open, true)
    assert.ok(logs.some(m => m.includes('独立浏览器网页中转失败')))

    captchaGate = false
    engine.circuit.reset()
    const recovered = await engine.chatOnce({ model: 'doubao', messages: [{ role: 'user', content: '什么意思' }] })
    assert.equal(recovered.text, '验证后恢复')
  })
})

describe('确定性 Token 用量计算与网关透传', () => {
  test('estimateTextTokens 满足 4 字符/token 下限，resolveChatUsage 正确拆分缓存与推理 token', () => {
    assert.ok(estimateTextTokens('abcdef') >= 2)
    assert.ok(estimateTextTokens('你好世界') >= 4)

    const u = resolveChatUsage({
      hasConversation: true,
      messages: [
        { role: 'user', content: '历史提问一段话' },
        { role: 'assistant', content: '历史回答' },
        { role: 'user', content: '新问题' },
      ],
      thinkingText: '思考过程',
      answerText: '最终答案',
    })
    assert.ok(u.cachedInputTokens > 0)
    assert.ok(u.reasoningTokens >= 4)
    assert.equal(u.openai.prompt_tokens_details.cached_tokens, u.cachedInputTokens)
    assert.equal(u.openai.completion_tokens_details.reasoning_tokens, u.reasoningTokens)
  })

  test('OpenAI 网关非流式返回确定性 non-zero usage 且内容审核返回 HTTP 400 CONTENT_BLOCKED', async () => {
    let failWithModeration = false
    const gateway = createOpenAIGateway({
      engine: {
        async *streamChat() { yield { type: 'done' } },
        async chatOnce() {
          if (failWithModeration) throw new Error('该内容涉嫌违反社区规范')
          return { text: '你好朋友', thinking: '想一想', toolCalls: [] }
        },
      },
    })
    await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = gateway.address()
      const okRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'doubao', messages: [{ role: 'user', content: '测试统计' }] }),
      })
      const okJson = await okRes.json()
      assert.ok(okJson.usage.prompt_tokens > 0)
      assert.ok(okJson.usage.completion_tokens > 0)

      failWithModeration = true
      const blockRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'doubao', messages: [{ role: 'user', content: '触发审核' }] }),
      })
      assert.equal(blockRes.status, 400)
      const blockJson = await blockRes.json()
      assert.equal(blockJson.error.code, 'CONTENT_BLOCKED')
    } finally {
      await new Promise(resolve => gateway.close(resolve))
    }
  })
})

describe('Windows DPAPI 凭据本地加密封装', () => {
  test('sealCredentialPayload 与 unsealCredentialPayload 往返且无明文 cookie 落在保护态里', () => {
    const sample = { savedAt: '2026-12-01T00:00:00Z', cookies: [{ name: 'sessionid', value: 'secret-val' }] }
    const sealed = sealCredentialPayload(sample)
    if (process.platform === 'win32') {
      assert.equal(sealed.schema, DPAPI_SCHEMA)
      assert.ok(typeof sealed.protected === 'string' && !sealed.protected.includes('secret-val'))
      clearDpapiCache()
      const restored = unsealCredentialPayload(sealed)
      assert.equal(restored.cookies[0].value, 'secret-val')
    } else {
      assert.equal(sealed.cookies[0].value, 'secret-val')
    }
    // 兼容旧版明文 JSON
    assert.equal(unsealCredentialPayload(sample).cookies[0].value, 'secret-val')
    assert.equal(unsealCredentialPayload({ schema: DPAPI_SCHEMA, protected: 'not-valid-base64!!!' }), undefined)
  })
})

describe('DSH Windows 本地工具链路兼容（pwsh / tool-call 块 / :local 提示词）', () => {
  test('renderToolPrompt 超过 12 个工具时仍展开 pwsh / terminal_open 参数签名，taskWorkspaceOperationsToDshCalls 支持 pwsh', () => {
    const tools = [
      {
        name: 'pwsh',
        description: 'Execute a PowerShell command',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string' },
            description: { type: 'string' },
            workdir: { type: 'string' },
          },
          required: ['command', 'description'],
        },
      },
      {
        name: 'terminal_open',
        description: 'Open PTY',
        parameters: { type: 'object', properties: { shell: { type: 'string' } } },
      },
      ...Array.from({ length: 14 }, (_, i) => ({
        name: `extra_tool_${i}`,
        description: `额外工具 ${i}`,
        parameters: { type: 'object', properties: { hidden_param: { type: 'string' } } },
      })),
    ]
    const prompt = renderToolPrompt(tools)
    assert.ok(prompt.includes('command!: string') && prompt.includes('description!: string'), 'pwsh 必须保留必填参数签名')
    assert.ok(prompt.includes('shell?: string'), 'terminal_open 必须保留参数签名')
    assert.ok(!prompt.includes('hidden_param'), '非高优工具仍压缩省 token')

    const pwshMapped = taskWorkspaceOperationsToDshCalls(
      { operations: [{ type: 'ensure_dir', path: 'out/docs' }, { type: 'ensure_file', path: 'out/docs/readme.txt' }] },
      tools,
    )
    assert.equal(pwshMapped.calls.length, 1)
    assert.equal(pwshMapped.calls[0].function.name, 'pwsh')
    const args = JSON.parse(pwshMapped.calls[0].function.arguments)
    assert.ok(args.command.includes('New-Item') && typeof args.description === 'string' && args.description.length > 0)
  })

  test('doubao-engine :local 模式注入真实 OS / pwsh 示例，并保留 DSH ContentBlock tool-call 与失败标志', async () => {
    const flat = flattenMessages([
      { role: 'user', content: [{ type: 'text', text: '打开我的edge浏览器' }] },
      {
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'c1', name: 'pwsh', arguments: '{"command":"Start-Process msedge","description":"启动 Edge"}' }],
      },
      { role: 'tool', isError: true, content: [{ type: 'text', text: 'ToolArgsError: missing description' }] },
    ])
    assert.ok(flat.includes('<tool_call>{"name":"pwsh","arguments":{"command":"Start-Process msedge","description":"启动 Edge"}}</tool_call>'))
    assert.ok(flat.includes('[工具结果（失败）]\nToolArgsError: missing description'))

    const captured = []
    const engine = createDoubaoEngine({
      cookieSource: async () => ({ header: '', ready: false, source: 'none' }),
      withFailover: async (_opts, fn) => fn(''),
      ensureSigner: async () => ({
        async postChatStream(body) {
          captured.push(body)
          return {
            stream: (async function* () {
              yield 'data: {"event_type":2001,"event_data":"{\\"message\\":{\\"content_type\\":2001,\\"content\\":\\"\\\\\\"ok\\\\\\"\\"}}"}\n\n'
            })(),
            getRequestId: () => 'req_local',
          }
        },
      }),
    })

    for await (const _ of engine.streamChat({
      model: 'deepseek-v4.1-flash:local',
      tools: [
        {
          name: 'pwsh',
          description: 'Execute PowerShell',
          parameters: { type: 'object', properties: { command: { type: 'string' }, description: { type: 'string' } }, required: ['command', 'description'] },
        },
      ],
      messages: [
        { role: 'user', content: [{ type: 'text', text: '打开我的edge浏览器' }] },
        {
          role: 'assistant',
          content: [{ type: 'tool-call', id: 'c1', name: 'pwsh', arguments: '{"command":"Start-Process msedge","description":"打开 Edge"}' }],
        },
        { role: 'tool', content: [{ type: 'text', text: 'exitCode: 0' }] },
      ],
    })) {
      // drain
    }
    assert.equal(captured.length, 1)
    const sentPrompt = captured[0].messages[0].content_block[0].content.text_block.text
    assert.ok(sentPrompt.includes('当前用户本机真实环境：操作系统='), '应注入真实操作系统与工作目录')
    assert.ok(sentPrompt.includes('第一个字符必须是 `{`'), '应显式禁止 XML/DSML 非 JSON 子标签')
    assert.ok(sentPrompt.includes('command!: string') && sentPrompt.includes('description!: string'), '应保留 pwsh 参数定义')
    assert.ok(sentPrompt.includes('<tool_call>{"name":"pwsh","arguments":{"command":"Start-Process msedge","description":"打开 Edge"}}</tool_call>'), '应保留历史 DSH tool-call 块')
  })

  test(':local 模式检测到未闭合 <tool_call> 或上游 10019 云端沙箱时给出可行动诊断提示', async () => {
    const mkEngine = sseLines => createDoubaoEngine({
      cookieSource: async () => ({ header: '', ready: false, source: 'none' }),
      withFailover: async (_opts, fn) => fn(''),
      ensureSigner: async () => ({
        async postChatStream() {
          return {
            stream: (async function* () {
              for (const line of sseLines) yield `${line}\n\n`
            })(),
            getRequestId: () => 'req_diag',
          }
        },
      }),
    })

    const eBroken = mkEngine([
      'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"<tool_call>打开 Edge Start-Process msedge"}}}]}}]}',
    ])
    const resBroken = await eBroken.chatOnce({
      model: 'deepseek-v4.1-flash:local',
      tools: [{ name: 'pwsh', description: 'pwsh', parameters: { type: 'object' } }],
      messages: [{ role: 'user', content: '打开edge' }],
    })
    assert.match(resBroken.text, /本机调度诊断/)
    assert.match(resBroken.text, /doubao-expert:local/)

    const eCloud = mkEngine([
      'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10019,"content":{"file_operation_block":{"operation_type":1,"content":"which edge"}}}]}}]}',
      'data: {"patch_op":[{"patch_value":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"当前会话运行在云电脑环境"}}}]}}]}',
    ])
    const resCloud = await eCloud.chatOnce({
      model: 'deepseek-v4.1-flash:local',
      tools: [{ name: 'pwsh', description: 'pwsh', parameters: { type: 'object' } }],
      messages: [{ role: 'user', content: '打开edge' }],
    })
    assert.match(resCloud.text, /agentMode: 1.*抢先切入/)
    assert.match(resCloud.text, /doubao-expert:local/)
  })
})

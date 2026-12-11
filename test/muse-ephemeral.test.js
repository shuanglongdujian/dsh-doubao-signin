/**
 * Muse 无痕反代（自动清理云端副对话 + 单隐藏槽位兜底 + 一键清理副对话）单元测试。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  MUSE_SESSION_CLEANUP_ROUTES,
  cancelMuseSession,
  cleanupMuseSession,
  createMuseHatchClient,
  listMuseSessions,
} from '../src/muse-hatch.js'

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
)

function makeFakeConn(handler) {
  const calls = []
  return {
    alive: true,
    calls,
    close() { this.alive = false },
    async request(req) {
      calls.push({ kind: 'request', ...req })
      return await handler(req, calls)
    },
    async openStream(req) {
      calls.push({ kind: 'stream', ...req })
      const out = await handler({ ...req, isStream: true }, calls)
      let jsonDone = false
      let chunkDone = false
      return {
        status: out?.status ?? 200,
        headers: out?.headers ?? [],
        async nextJson() {
          if (jsonDone) return null
          jsonDone = true
          return out?.ack ?? { message_id: 'msg-1' }
        },
        async nextChunk() {
          if (chunkDone) return null
          chunkDone = true
          return out?.body ?? null
        },
        close() {},
      }
    },
  }
}

function makeFakeStore() {
  const acc = {
    id: 'acc-muse-1',
    label: 'Muse测试号',
    enabled: true,
    essentialOk: true,
    cookies: { hatch_sess: 'sess-token-1', hatch_vml: 'vml-1', hatch_native_auth_device: 'dev-1' },
    cookiesExp: {},
    proxy: '',
  }
  return {
    pickAccount: () => acc,
    getAccount: id => (id === acc.id ? acc : null),
    listAccounts: () => [acc],
    updateAccountCookies: () => {},
    markAccountStatus: () => {},
  }
}

describe('Muse 无痕反代与副对话自动清理', () => {
  test('cleanupMuseSession 命中首个 2xx 路由后缓存于连接，后续无需重复探测', async () => {
    const conn = makeFakeConn(req => {
      if (req.method === 'POST' && req.path === '/api/session/delete') {
        return { status: 404, body: Buffer.from('{}') }
      }
      if (req.method === 'DELETE' && req.path.startsWith('/api/session/')) {
        return { status: 204, body: Buffer.alloc(0) }
      }
      return { status: 404, body: Buffer.from('{}') }
    })

    const r1 = await cleanupMuseSession(conn, 'sid-aaa')
    assert.equal(r1.ok, true)
    assert.equal(r1.via, 'session-delete-rest')
    assert.equal(conn.calls.length, 2, '首次应探测 POST /api/session/delete(404) 后命中 DELETE /api/session/:id')

    const r2 = await cleanupMuseSession(conn, 'sid-bbb')
    assert.equal(r2.ok, true)
    assert.equal(r2.via, 'session-delete-rest')
    assert.equal(conn.calls.length, 3, '二次清理应直接命中缓存路由，仅发 1 次 RPC')
    assert.equal(conn.calls[2].path, '/api/session/sid-bbb')
  })

  test('cleanupMuseSession 在所有删除接口 404 时降级归档，主对话 409 立即保护停止，全不支持标记 unsupported', async () => {
    const connArchive = makeFakeConn(req => {
      if (req.path === '/api/session/archive') return { status: 200, body: Buffer.from('{"ok":true}') }
      return { status: 404, body: Buffer.from('{}') }
    })
    const arch = await cleanupMuseSession(connArchive, 'sid-arch')
    assert.equal(arch.ok, true)
    assert.equal(arch.via, 'session-archive-post')

    const connPrimary = makeFakeConn(() => ({ status: 409, body: Buffer.from('{"error":"primary"}') }))
    const prim = await cleanupMuseSession(connPrimary, 'sid-primary')
    assert.equal(prim.ok, false)
    assert.equal(prim.status, 409)
    assert.equal(prim.unsupported, undefined)
    assert.equal(connPrimary.calls.length, 1, '主对话 409 必须立即停止，不得继续尝试其它删除接口')

    const connNone = makeFakeConn(() => ({ status: 404, body: Buffer.from('{}') }))
    const none = await cleanupMuseSession(connNone, 'sid-none')
    assert.equal(none.ok, false)
    assert.equal(none.unsupported, true)
    assert.equal(connNone.calls.length, MUSE_SESSION_CLEANUP_ROUTES.length)
  })

  test('cancelMuseSession 发送 POST /chat/cancel，listMuseSessions 解析主对话与副对话标记', async () => {
    const conn = makeFakeConn(req => {
      if (req.method === 'POST' && req.path === '/chat/cancel') {
        assert.deepEqual(req.body, { session_id: 'sid-cancel-1' })
        return { status: 200, body: Buffer.from('{"ok":true}') }
      }
      if (req.method === 'GET' && req.path === '/api/session/list') {
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            sessions: [
              { session_id: 'primary-0', title: 'Main', is_primary: true, is_thread: false },
              { session_id: 'side-1', title: 'Side 1', is_primary: false, is_thread: true },
              { session_id: 'side-2', title: 'Side 2' },
            ],
          })),
        }
      }
      return { status: 404, body: Buffer.from('{}') }
    })

    assert.equal(await cancelMuseSession(conn, 'sid-cancel-1'), true)
    const listed = await listMuseSessions(conn)
    assert.equal(listed.ok, true)
    assert.equal(listed.sessions.length, 3)
    assert.equal(listed.sessions[0].is_primary, true)
    assert.equal(listed.sessions[1].is_primary, false)
    assert.equal(listed.sessions[1].is_thread, true)
    assert.equal(listed.sessions[2].is_primary, false)
  })

  test('streamChat 默认无痕模式在返回结束后自动删除临时副对话，ephemeral=false 则保留', async () => {
    const deleted = []
    const seenSessions = []
    const conn = makeFakeConn(req => {
      if (req.path === '/api/nodes/register') return { status: 200, body: Buffer.from('{}') }
      if (req.path === '/chat/stream') {
        seenSessions.push(req.body.session_id)
        return { status: 200, ack: { message_id: 'u-1' } }
      }
      if (req.path.startsWith('/chat/history')) {
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            events: [
              { event_name: 'message.user', message_id: 'u-1', payload: { text: '你好' } },
              { event_name: 'message.assistant', payload: { text: '反代回复内容', status: 'completed' } },
              { event_name: 'turn.completed', payload: {} },
            ],
          })),
        }
      }
      if (req.path === '/api/session/delete') {
        deleted.push(req.body.session_id)
        return { status: 200, body: Buffer.from('{"ok":true}') }
      }
      return { status: 404, body: Buffer.from('{}') }
    })

    const client = createMuseHatchClient({
      store: makeFakeStore(),
      ephemeral: true,
      bootstrapFn: async () => ({ vmId: 'vm-1', vmState: 'RUNNING', endpointUrl: 'https://vm.local', authToken: 't' }),
      connectFn: async () => conn,
    })

    try {
      let text = ''
      for await (const ev of client.streamChat({ prompt: '你好' })) {
        if (ev.type === 'text') text += ev.text
      }
      assert.equal(text, '反代回复内容')
      assert.equal(seenSessions.length, 1)
      assert.deepEqual(deleted, [seenSessions[0]], '默认无痕模式必须在对话完成后删除临时 session_id')

      // 显式关闭无痕时不得删除
      for await (const _ev of client.streamChat({ prompt: '你好', ephemeral: false })) { /* drain */ }
      assert.equal(seenSessions.length, 2)
      assert.equal(deleted.length, 1, 'ephemeral=false 时不得调用删除接口')
    } finally {
      await client.close()
    }
  })

  test('generateMedia 严格在下载媒体文件落盘之后再删除临时副对话', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'muse-eph-media-'))
    const order = []
    const conn = makeFakeConn(req => {
      if (req.path === '/api/nodes/register') return { status: 200, body: Buffer.from('{}') }
      if (req.path === '/chat/stream') {
        order.push('stream')
        return { status: 200, ack: { message_id: 'u-img' } }
      }
      if (req.path.startsWith('/chat/history')) {
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            events: [
              { event_name: 'message.user', message_id: 'u-img', payload: { text: '画一只猫' } },
              {
                event_name: 'delta.presentation',
                payload: {
                  kind: 'image',
                  images: [{ path: 'cat.png', mime_type: 'image/png' }],
                },
              },
              {
                event_name: 'message.assistant',
                payload: { text: '已生成图片', status: 'completed' },
              },
              { event_name: 'turn.completed', payload: {} },
            ],
          })),
        }
      }
      if (req.path === '/media/raw/cat.png') {
        order.push('download')
        return { status: 200, headers: [{ key: 'content-type', value: 'image/png' }], body: PNG_BYTES }
      }
      if (req.path === '/api/session/delete') {
        order.push('delete')
        return { status: 200, body: Buffer.from('{"ok":true}') }
      }
      return { status: 404, body: Buffer.from('{}') }
    })

    const client = createMuseHatchClient({
      store: makeFakeStore(),
      mediaOutputDir: dir,
      ephemeral: true,
      bootstrapFn: async () => ({ vmId: 'vm-1', vmState: 'RUNNING', endpointUrl: 'https://vm.local', authToken: 't' }),
      connectFn: async () => conn,
    })

    try {
      const res = await client.generateMedia({ kind: 'image', prompt: '画一只猫', outputDir: dir })
      assert.equal(res.ok, true)
      assert.equal(existsSync(res.localPath), true)
      assert.deepEqual(order, ['stream', 'download', 'delete'], '必须先下载落盘再清理会话，绝不提前删导致图片下载失败')
    } finally {
      await client.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('若 VM 拒绝所有删除与归档接口，自动降级复用单一隐藏槽位，绝不刷屏侧边栏', async () => {
    const usedSessions = []
    let turnNo = 0
    const conn = makeFakeConn(req => {
      if (req.path === '/api/nodes/register') return { status: 200, body: Buffer.from('{}') }
      if (req.path === '/chat/stream') {
        turnNo += 1
        usedSessions.push(req.body.session_id)
        return { status: 200, ack: { message_id: `u-${turnNo}` } }
      }
      if (req.path.startsWith('/chat/history')) {
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            events: [
              { event_name: 'message.user', message_id: `u-${turnNo}`, payload: { text: `q-${turnNo}` } },
              { event_name: 'message.assistant', payload: { text: `ans-${turnNo}`, status: 'completed' } },
              { event_name: 'turn.completed', payload: {} },
            ],
          })),
        }
      }
      // 模拟 VM 未开放任何删除或归档接口
      return { status: 404, body: Buffer.from('{}') }
    })

    const client = createMuseHatchClient({
      store: makeFakeStore(),
      ephemeral: true,
      bootstrapFn: async () => ({ vmId: 'vm-1', vmState: 'RUNNING', endpointUrl: 'https://vm.local', authToken: 't' }),
      connectFn: async () => conn,
    })

    try {
      for (let i = 1; i <= 3; i += 1) {
        let out = ''
        for await (const ev of client.streamChat({ prompt: `q-${i}` })) {
          if (ev.type === 'text') out += ev.text
        }
        assert.equal(out, `ans-${i}`)
      }
      assert.equal(usedSessions.length, 3)
      assert.equal(usedSessions[1], usedSessions[0], '第 2 轮应自动复用首个隐藏槽位')
      assert.equal(usedSessions[2], usedSessions[0], '第 3 轮应持续复用同一隐藏槽位，避免新增对话框')
    } finally {
      await client.close()
    }
  })

  test('cleanupAccountThreads 仅清理副对话线程，严格跳过 is_primary=true 主对话', async () => {
    const deleted = []
    const conn = makeFakeConn(req => {
      if (req.path === '/api/nodes/register') return { status: 200, body: Buffer.from('{}') }
      if (req.path === '/api/session/list') {
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            sessions: [
              { session_id: 'main-chat', title: 'Main Chat', is_primary: true },
              { session_id: 'proxy-1', title: 'Proxy 1', is_primary: false },
              { session_id: 'proxy-2', title: 'Proxy 2', is_primary: false },
            ],
          })),
        }
      }
      if (req.path === '/api/session/delete') {
        deleted.push(req.body.session_id)
        return { status: 200, body: Buffer.from('{"ok":true}') }
      }
      return { status: 404, body: Buffer.from('{}') }
    })

    const client = createMuseHatchClient({
      store: makeFakeStore(),
      bootstrapFn: async () => ({ vmId: 'vm-1', vmState: 'RUNNING', endpointUrl: 'https://vm.local', authToken: 't' }),
      connectFn: async () => conn,
    })

    try {
      const res = await client.cleanupAccountThreads('acc-muse-1')
      assert.equal(res.ok, true)
      assert.equal(res.total, 2)
      assert.equal(res.cleaned, 2)
      assert.equal(res.failed, 0)
      assert.deepEqual(deleted, ['proxy-1', 'proxy-2'], '绝不能删除 is_primary=true 主对话')
    } finally {
      await client.close()
    }
  })

  test('用户中止请求时自动发送 POST /chat/cancel 并清理该临时副对话', async () => {
    const cancelled = []
    const deleted = []
    const ac = new AbortController()
    const conn = makeFakeConn(req => {
      if (req.path === '/api/nodes/register') return { status: 200, body: Buffer.from('{}') }
      if (req.path === '/chat/stream') return { status: 200, ack: { message_id: 'u-abort' } }
      if (req.path.startsWith('/chat/history')) {
        // 首次轮询后触发用户中断
        setTimeout(() => ac.abort(new Error('user aborted')), 5)
        return {
          status: 200,
          body: Buffer.from(JSON.stringify({
            events: [
              { event_name: 'message.user', message_id: 'u-abort', payload: { text: '长任务' } },
              { event_name: 'message.assistant', payload: { text: '生成中...', status: 'streaming' } },
            ],
          })),
        }
      }
      if (req.path === '/chat/cancel') {
        cancelled.push(req.body.session_id)
        return { status: 200, body: Buffer.from('{"ok":true}') }
      }
      if (req.path === '/api/session/delete') {
        deleted.push(req.body.session_id)
        return { status: 200, body: Buffer.from('{"ok":true}') }
      }
      return { status: 404, body: Buffer.from('{}') }
    })

    const client = createMuseHatchClient({
      store: makeFakeStore(),
      ephemeral: true,
      bootstrapFn: async () => ({ vmId: 'vm-1', vmState: 'RUNNING', endpointUrl: 'https://vm.local', authToken: 't' }),
      connectFn: async () => conn,
    })

    try {
      await assert.rejects(async () => {
        for await (const _ev of client.streamChat({ prompt: '长任务', signal: ac.signal })) { /* drain */ }
      }, /user aborted|aborted/i)
      assert.equal(cancelled.length, 1, '中止时应发送 POST /chat/cancel')
      assert.equal(deleted.length, 1, '中止后应同步清理该临时副对话')
      assert.equal(cancelled[0], deleted[0])
    } finally {
      await client.close()
    }
  })
})

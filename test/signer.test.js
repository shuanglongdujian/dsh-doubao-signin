/**
 * signer.js 的离线测试：页面请求 URL 构造与页面就绪等待。
 *
 * 2026-12-22 事故教训：
 * - 页面内 fetch 用相对路径（/chat/completion?...）时，若页面还在 about:blank，
 *   Chrome 会抛 `Failed to parse URL from /chat/completion?...` → 首个请求必失败；
 * - 所以请求一律拼成绝对 URL，并在发请求前等页面真正落到豆包并加载完成。
 *
 * @module test/signer.test.js
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildPageUrl, readPageParams, waitForPageParams, waitForPageReady } from '../src/signer.js'

test('buildPageUrl 只在官网地址上补充查询参数，保留原路径和查询值', () => {
  const url = new URL(buildPageUrl('/chat/completion?lang=zh', { deviceId: 'device-test' }))
  assert.equal(url.origin, 'https://www.doubao.com')
  assert.equal(url.pathname, '/chat/completion')
  assert.equal(url.searchParams.get('lang'), 'zh')
  assert.equal(url.searchParams.get('device_id'), 'device-test')
})

test('buildPageUrl 已给绝对 URL 时不重复拼 origin', () => {
  const u = buildPageUrl('https://www.doubao.com/chat/completion', { deviceId: 'x' }, {})
  assert.ok(u.startsWith('https://www.doubao.com/chat/completion?'))
  assert.ok(!u.includes('doubao.com/https://'))
})

test('buildPageUrl 页面参数缺失时回退到设备身份（不产出空 fp/web_id）', () => {
  const u = buildPageUrl('/chat/completion', { deviceId: 'dev1', fp: 'verify_dev1', webId: 'web1', clientVersion: '2.38.16' }, {})
  const q = new URL(u).searchParams
  assert.equal(q.get('fp'), 'verify_dev1')
  assert.equal(q.get('web_id'), 'web1')
  assert.equal(q.get('pc_version'), '2.38.16')
})

test('buildPageUrl 优先用页面实测指纹（fp/web_id/pc_version），不写死 desktop', () => {
  const identity = { deviceId: '7715270280029455881', fp: 'verify_old', webId: 'old', clientVersion: '2.38.16' }
  const page = { fp: 'verify_page_abc', webId: '7722102776558700086', pcVersion: '3.51.0' }
  const q = new URL(buildPageUrl('/chat/completion', identity, page)).searchParams
  assert.equal(q.get('fp'), 'verify_page_abc')
  assert.equal(q.get('web_id'), '7722102776558700086')
  assert.equal(q.get('tea_uuid'), '7722102776558700086')
  assert.equal(q.get('pc_version'), '3.51.0')
  assert.equal(q.get('web_platform'), 'browser')
  assert.equal(q.get('os'), 'windows')
  assert.equal(q.get('tz_name'), 'Asia/Shanghai')
  assert.equal(q.get('device_id'), '7715270280029455881')
})

test('waitForPageParams：页面指纹还没写入时等待，写入后才返回', async () => {
  let calls = 0
  const conn = {
    async evaluate() {
      calls += 1
      return calls < 3 ? JSON.stringify({ fp: '', webId: '' }) : JSON.stringify({ fp: 'verify_x', webId: 'web_x' })
    },
  }
  const p = await waitForPageParams(conn, 5000)
  assert.equal(p.fp, 'verify_x')
  assert.equal(p.webId, 'web_x')
  assert.ok(calls >= 3)
})

test('waitForPageParams：一直读不到就返回空值（由调用方回退），不无限等', async () => {
  const conn = { async evaluate() { return '{}' } }
  const t0 = Date.now()
  const p = await waitForPageParams(conn, 500)
  assert.equal(p.fp, '')
  assert.ok(Date.now() - t0 >= 400)
})

test('readPageParams：evaluate 抛错时不炸，返回空参数', async () => {
  const conn = { async evaluate() { throw new Error('context destroyed') } }
  const p = await readPageParams(conn)
  assert.deepEqual(p, { fp: '', webId: '', pcVersion: '3.51.0' })
})

test('waitForPageReady：about:blank 会等待，直到页面落到豆包', async () => {
  let calls = 0
  const conn = {
    async evaluate() {
      calls += 1
      if (calls < 3) return JSON.stringify({ href: 'about:blank', readyState: 'complete', composer: false, bodyLen: 0 })
      return JSON.stringify({ href: 'https://www.doubao.com/chat/', readyState: 'complete', composer: true, bodyLen: 100 })
    },
  }
  const r = await waitForPageReady(conn, 5000)
  assert.ok(r.href.startsWith('https://www.doubao.com'))
  assert.equal(r.composer, true)
  assert.ok(calls >= 3, '应至少轮询到页面落到豆包')
})

test('waitForPageReady：已在豆包且已加载 → 立即返回', async () => {
  const conn = {
    async evaluate() {
      return JSON.stringify({ href: 'https://www.doubao.com/chat/local_123', readyState: 'complete', composer: true, bodyLen: 100 })
    },
  }
  const r = await waitForPageReady(conn, 2000)
  assert.equal(r.composer, true)
})

test('waitForPageReady：一直 about:blank → 超时报错而不是死等', async () => {
  const conn = {
    async evaluate() {
      return JSON.stringify({ href: 'about:blank', readyState: 'complete', composer: false, bodyLen: 0 })
    },
  }
  await assert.rejects(() => waitForPageReady(conn, 600), /未就绪/)
})

test('waitForPageReady：evaluate 抛错（导航中上下文失效）仍继续等待不炸', async () => {
  let calls = 0
  const conn = {
    async evaluate() {
      calls += 1
      if (calls === 1) throw new Error('Execution context was destroyed')
      return JSON.stringify({ href: 'https://www.doubao.com/chat/', readyState: 'complete', composer: true, bodyLen: 90 })
    },
  }
  const r = await waitForPageReady(conn, 5000)
  assert.equal(r.composer, true)
  assert.equal(calls, 2)
})

test('拒绝外站请求，断线或发送失败不会残留等待中的调用', async () => {
  const { CdpClient } = await import('../src/checkin.js')
  const conn = new CdpClient('ws://127.0.0.1/')
  assert.throws(() => buildPageUrl('https://www.doubao.com.invalid/chat'), /仅允许/)
  await assert.rejects(waitForPageReady(conn), /断开/)
  await assert.rejects(conn.call('Page.enable'), /断开/)
  conn.ws = { readyState: 1, send() { throw new Error('closed') } }
  await assert.rejects(conn.call('Page.enable'), /closed/)
  assert.equal(conn.pending.size, 0)
})

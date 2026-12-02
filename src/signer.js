/**
 * 聊天与接口请求客户端：借本机豆包客户端页面自己的 `fetch` 发出（支持真逐字流式）。
 *
 * 实测（2026-11-28~30，客户端 2.38.16）：
 * - `window.byted_acrawler` / `frontierSign` 在页面中并不存在；
 * - `window.fetch` 被页面安全脚本包装，只有页面自己发 fetch 才会自动注入 `a_bogus` / `msToken`；
 * - 流式转发通过 CDP `Runtime.addBinding` + `res.body.getReader()` 边收边推，不再傻等 `res.text()`，
 *   且支持通过页面内 `AbortController` 立即中断上游生成。
 *
 * @module src/signer.js
 */
import { CdpClient, ensurePort, findClient, listTargets } from './checkin.js'
import { CHAT_PATH } from './protocol.js'
import { QUOTA_PATH } from './quota.js'
import { findClientIdentity, toIdentity } from './identity.js'
import { DEFAULT_PC_VERSION } from './direct.js'

/** 签名缓存时长（保留导出以兼容旧引用）。 */
export const SIGN_TTL_MS = 120_000

/** 会话页地址。 */
const CHAT_PAGE = 'https://www.doubao.com/chat/'

/** 绑定到页面的流式通道名。 */
const STREAM_BINDING = '__dshDoubaoStream'

/** 默认 UA，与客户端内置 Chromium 对齐。 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.7727.149 Safari/537.36'

/**
 * 安全地读客户端身份（页面中继的 query 要带 device_id）。
 * @returns {{found: boolean, identity?: object}} 身份。
 */
function getIdentitySafe() {
  try {
    const r = findClientIdentity({})
    if (!r?.found) return { found: false }
    const identity = toIdentity(r.info)
    return identity ? { found: true, identity } : { found: false }
  } catch {
    return { found: false }
  }
}

/**
 * 构造页面内 fetch 用的 query 字符串。
 * @param {object} [identity] - 设备身份。
 * @returns {string} query string。
 */
function buildPageQuery(identity) {
  const pcVersion = identity?.clientVersion ?? DEFAULT_PC_VERSION
  return new URLSearchParams({
    aid: '497858',
    version_code: '20800',
    language: 'zh',
    device_platform: 'web',
    doubao_device_platform: 'web',
    real_aid: '497858',
    pkg_type: 'release_version',
    pc_version: pcVersion,
    doubao_pc_version: pcVersion,
    region: 'CN',
    sys_region: 'CN',
    samantha_web: '1',
    'use-olympus-account': '1',
    device_id: identity?.deviceId ?? '',
    fp: identity?.fp ?? '',
    web_id: identity?.webId ?? identity?.deviceId ?? '',
    tea_uuid: identity?.deviceId ?? '',
    web_platform: 'desktop',
    web_tab_id: String(Date.now()),
  }).toString()
}

/**
 * 借客户端浏览器环境做签名与发请求的门面。
 */
export class ClientSigner {
  /**
   * @param {object} opts - 配置。
   * @param {number} [opts.port] - CDP 端口。
   * @param {string} [opts.exePath] - 客户端路径。
   * @param {boolean} [opts.relaunchClient] - 是否允许重启客户端。
   * @param {(msg: string) => void} [opts.log] - 日志回调。
   */
  constructor(opts = {}) {
    this.port = opts.port ?? 9222
    this.exePath = opts.exePath
    this.relaunchClient = opts.relaunchClient === true
    this.log = opts.log ?? (() => {})
    this.cache = new Map()
    this.conn = null
    this.targetId = null
    this.bindingReady = false
  }

  /**
   * 连上客户端里的豆包会话页；没有就开一个。
   * @returns {Promise<void>} 就绪。
   */
  async connect() {
    if (this.conn) return
    const exe = await findClient(this.exePath)
    await this.ensurePort(exe)

    let targets = await listTargets(this.port)
    let page = targets.find(t => t.type === 'page' && /doubao\.com/.test(t.url ?? ''))

    if (!page) {
      const anyPage = targets.find(t => t.type === 'page')
      if (!anyPage) throw new Error('客户端没有可用页面，无法借浏览器环境签名')

      const boot = new CdpClient(anyPage.webSocketDebuggerUrl)
      await boot.connect()
      try {
        await boot.call('Page.enable')
        await boot.call('Target.createTarget', { url: CHAT_PAGE }).catch(() => {})
      } finally {
        boot.close()
      }
      await sleep(3000)
      targets = await listTargets(this.port)
      page = targets.find(t => t.type === 'page' && /doubao\.com/.test(t.url ?? ''))
      if (!page) throw new Error('开不出 doubao.com 页面，客户端可能禁止了新标签')
    }

    this.targetId = page.id
    this.conn = new CdpClient(page.webSocketDebuggerUrl)
    this.bindingReady = false
    await this.conn.connect()

    const ready = await this.conn
      .evaluate(`(() => {
        const txt = document.body ? document.body.innerText : '';
        const loggedOut = /^登录$/.test(txt.trim()) || (txt.length < 200 && txt.includes('登录'));
        return !loggedOut;
      })()`)
      .catch(() => true)
    if (!ready) throw new Error('客户端豆包页面处于未登录状态，先登录客户端再试。')
  }

  /**
   * 确保调试端口在监听（复用 checkin.js 的实现）。
   * @param {string} exe - 客户端路径。
   * @returns {Promise<void>} 端口就绪。
   */
  async ensurePort(exe) {
    try {
      await listTargets(this.port)
      return
    } catch {
      if (!this.relaunchClient) {
        throw new Error(
          `CDP 端口 ${this.port} 没开。豆包的 --remote-debugging-port 只能在启动时带上，`
          + '所以要么手动带它启动客户端，要么把 relaunchClient 设为 true（会重启客户端）。',
        )
      }
    }
    await ensurePort(exe, this.port, true, msg => this.log(msg))
  }

  /**
   * 幂等开启 Runtime.addBinding 流式回传通道。
   * @returns {Promise<void>} 通道就绪。
   */
  async ensureStreamBinding() {
    if (this.bindingReady) return
    await this.conn.call('Runtime.enable')
    await this.conn.call('Runtime.addBinding', { name: STREAM_BINDING })
    this.bindingReady = true
  }

  /**
   * 取当前页面的 cookie 头。
   * @returns {Promise<string>} `k=v; k2=v2` 形式的 Cookie。
   */
  async cookieHeader() {
    const raw = await this.conn.evaluate('document.cookie')
    return String(raw ?? '')
  }

  /**
   * 取 msToken。
   * @returns {Promise<string>} msToken 值，没有则空串。
   */
  async msToken() {
    const raw = await this.cookieHeader()
    const hit = /(?:^|;\s*)msToken=([^;]+)/.exec(raw)
    return hit ? hit[1] : ''
  }

  /**
   * 流式发一次聊天请求：通过 `Runtime.addBinding` + `res.body.getReader()` 边收边推。
   *
   * @param {object} body - 请求体。
   * @param {object} [opts] - { signal, path, timeoutMs }。
   * @returns {Promise<{stream: AsyncGenerator<string>, getRequestId: () => string|undefined}>} 实时分块流与 requestId 读取器。
   */
  async postChatStream(body, opts = {}) {
    if (!this.conn) await this.connect()
    const signal = opts.signal
    const path = opts.path ?? CHAT_PATH
    const timeoutMs = opts.timeoutMs ?? 180_000
    if (signal?.aborted) throw new Error('调用方取消')

    await this.ensureStreamBinding()
    const identity = getIdentitySafe().identity
    const url = `${path}?${buildPageQuery(identity)}`
    const streamId = globalThis.crypto.randomUUID()

    const queue = []
    let waiter = null
    let finished = false
    let requestId

    const pushEvent = ev => {
      if (finished) return
      if (ev.type === 'meta' && /^[A-Za-z0-9._-]{12,128}$/.test(ev.requestId ?? '')) {
        requestId = ev.requestId
      }
      queue.push(ev)
      if (waiter) {
        const wake = waiter
        waiter = null
        wake()
      }
    }

    const unsubscribe = this.conn.onEvent('Runtime.bindingCalled', params => {
      if (params?.name !== STREAM_BINDING) return
      let msg
      try { msg = JSON.parse(params.payload) } catch { return }
      if (msg?.id !== streamId) return
      pushEvent(msg)
    })

    const onAbort = () => {
      this.conn?.evaluate(`window.__dshDoubaoAbort?.[${JSON.stringify(streamId)}]?.()`).catch(() => {})
      pushEvent({ type: 'error', message: '调用方取消' })
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const expr = `(async () => {
      const sid = ${JSON.stringify(streamId)};
      const push = obj => window[${JSON.stringify(STREAM_BINDING)}](JSON.stringify({ id: sid, ...obj }));
      const ac = new AbortController();
      window.__dshDoubaoAbort = window.__dshDoubaoAbort || {};
      window.__dshDoubaoAbort[sid] = () => ac.abort();
      try {
        const res = await fetch(${JSON.stringify(url)}, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'accept': 'text/event-stream, application/json;q=0.9, */*;q=0.8' },
          body: ${JSON.stringify(JSON.stringify(body))},
          signal: ac.signal,
        });
        const rid = res.headers.get('x-tt-logid') || '';
        push({ type: 'meta', status: res.status, requestId: rid });
        if (res.status !== 200) {
          const text = await res.text().catch(() => '');
          push({ type: 'error', status: res.status, message: '上游 HTTP ' + res.status + ': ' + text.slice(0, 300) });
          return;
        }
        if (!res.body || typeof res.body.getReader !== 'function') {
          const text = await res.text();
          if (text) push({ type: 'chunk', data: text });
          push({ type: 'done' });
          return;
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = dec.decode(value, { stream: true });
          if (chunk) push({ type: 'chunk', data: chunk });
        }
        const tail = dec.decode();
        if (tail) push({ type: 'chunk', data: tail });
        push({ type: 'done' });
      } catch (e) {
        push({ type: 'error', message: ac.signal.aborted ? '调用方取消' : ('客户端页面 fetch 失败: ' + String((e && e.message) || e)) });
      } finally {
        if (window.__dshDoubaoAbort) delete window.__dshDoubaoAbort[sid];
      }
    })()`

    // 不阻塞：后台跑完页面脚本；若页面抛异常或超时则把 error 推进队列唤醒消费者
    const evalPromise = this.conn.evaluateAsync(expr, timeoutMs).catch(error => {
      pushEvent({ type: 'error', message: error.message })
    })

    async function* iterate() {
      try {
        while (true) {
          if (queue.length === 0) {
            await new Promise(resolve => { waiter = resolve })
          }
          while (queue.length > 0) {
            const ev = queue.shift()
            if (ev.type === 'meta') continue
            if (ev.type === 'chunk') {
              if (ev.data) yield ev.data
            } else if (ev.type === 'error') {
              finished = true
              throw new Error(ev.message || '客户端页面流式请求失败')
            } else if (ev.type === 'done') {
              finished = true
              return
            }
          }
        }
      } finally {
        finished = true
        unsubscribe()
        signal?.removeEventListener('abort', onAbort)
        void evalPromise
      }
    }

    return {
      stream: iterate(),
      getRequestId: () => requestId,
    }
  }

  /**
   * 发一次聊天请求（全文兼容版）：借客户端页面 `fetch` 收齐并返回 SSE 原文。
   * @param {object} body - 请求体。
   * @param {AbortSignal} [signal] - 取消信号。
   * @param {string} [path] - 端点路径。
   * @returns {Promise<string>} 上游 SSE 原文。
   */
  async postChat(body, signal, path = CHAT_PATH) {
    const { stream } = await this.postChatStream(body, { signal, path })
    let text = ''
    for await (const chunk of stream) text += chunk
    return text
  }

  /**
   * 借客户端页面发送一次 JSON POST（供无痕删会话等辅助端点使用）。
   * @param {string} path - 上游路径。
   * @param {object} body - JSON 请求体。
   * @param {object} [opts] - { headers, signal }。
   * @returns {Promise<object|null>} 解析后的 JSON。
   */
  async postJson(path, body, opts = {}) {
    if (!this.conn) await this.connect()
    const identity = getIdentitySafe().identity
    const url = `${path}?${buildPageQuery(identity)}`
    const headers = { 'content-type': 'application/json', accept: 'application/json', ...(opts.headers ?? {}) }
    const expr = `(async () => {
      const res = await fetch(${JSON.stringify(url)}, {
        method: 'POST',
        headers: ${JSON.stringify(headers)},
        body: ${JSON.stringify(JSON.stringify(body))},
      });
      const text = await res.text();
      return JSON.stringify({ ok: res.ok, status: res.status, text });
    })()`
    const raw = await this.conn.evaluateAsync(expr, 15_000)
    const parsed = JSON.parse(raw)
    if (!parsed.ok) throw new Error(`页面请求 ${path} HTTP ${parsed.status}: ${String(parsed.text).slice(0, 200)}`)
    return JSON.parse(parsed.text)
  }

  /**
   * 查额度汇总（不消耗推理额度，只认 cookie 不验签名）。
   * @param {AbortSignal} [signal] - 取消信号。
   * @param {string} [cookieHeader] - 显式 cookie 头；缺省用页面 cookie。
   * @returns {Promise<object>} 上游 JSON。
   */
  async getQuota(signal, cookieHeader) {
    const url = `https://www.doubao.com${QUOTA_PATH}?aid=497858&device_platform=web&_t=${Date.now()}`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': UA,
        accept: 'application/json, text/plain, */*',
        origin: 'https://www.doubao.com',
        referer: 'https://www.doubao.com/chat/',
        cookie: cookieHeader || await this.cookieHeader(),
      },
      body: '{}',
      signal,
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`额度端点 HTTP ${res.status}: ${text.slice(0, 200)}`)
    }
    return res.json()
  }

  /** 释放连接。 @returns {void} */
  close() {
    this.conn?.close()
    this.conn = null
    this.bindingReady = false
  }

  /** 清空签名缓存。 @returns {void} */
  invalidate() {
    this.cache.clear()
  }
}

/**
 * 睡一会儿。
 * @param {number} ms - 毫秒。
 * @returns {Promise<void>} 定时结束。
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 把 SSE 原文切成逐行异步迭代器（仅产出 `data:` 行）。
 * @param {string} text - 完整 SSE 文本。
 * @returns {AsyncGenerator<string>} 行流（只有 data 行）。
 */
export async function* lines(text) {
  for (const line of String(text).split('\n')) {
    const trimmed = line.trimStart()
    if (!trimmed.startsWith('data:')) continue
    yield trimmed.slice(5).trim()
  }
}

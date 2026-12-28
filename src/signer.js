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

/** 绑定到页面的流式通道名。 */
const STREAM_BINDING = '__dshDoubaoStream'

function makeAbortError(message = '已取消') {
  const err = new Error(message)
  err.name = 'AbortError'
  err.code = 'ABORTED'
  return err
}

function withSignalRace(promise, signal, onAbort) {
  if (!signal) return promise
  if (signal.aborted) {
    onAbort?.()
    return Promise.reject(makeAbortError())
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => cleanup(() => reject(makeAbortError('操作超时'))), 0)
    clearTimeout(timer)
    const handler = () => cleanup(() => { onAbort?.(); reject(makeAbortError()) })
    const cleanup = cb => {
      signal.removeEventListener('abort', handler)
      cb()
    }
    signal.addEventListener('abort', handler, { once: true })
    Promise.resolve(promise).then(
      value => { signal.removeEventListener('abort', handler); resolve(value) },
      error => { signal.removeEventListener('abort', handler); reject(error) },
    )
  })
}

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
 *
 * ⚠️ 关键（2026-12-22 实测）：页面自己发消息时用的是**网页指纹**——
 *   fp = cookie `s_v_web_id`、web_id = localStorage `__tea_cache_tokens_497858`.web_id、
 *   pc_version = 3.51.0、web_platform = browser，并带 os/tz_name。
 *   写死 fp=`verify_<deviceId>` / web_id=deviceId / pc_version=2.38.16 / web_platform=desktop，
 *   与页面自身参数矛盾 → 必被风控 710022004。
 *   所以优先用页面实测参数，页面读不到时才回退到设备身份。
 * @param {object} [identity] - 设备身份。
 * @param {{fp?: string, webId?: string, pcVersion?: string}} [pageParams] - 页面实测参数。
 * @returns {URLSearchParams} 请求参数。
 */
function buildPageQuery(identity, pageParams = {}) {
  const pcVersion = pageParams.pcVersion || identity?.clientVersion || DEFAULT_PC_VERSION
  const fp = pageParams.fp || identity?.fp || ''
  const webId = pageParams.webId || identity?.webId || identity?.deviceId || ''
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
    fp,
    web_id: webId,
    tea_uuid: webId,
    web_platform: 'browser',
    web_tab_id: String(Date.now()),
    os: 'windows',
    tz_name: 'Asia/Shanghai',
  })
}

const ORIGIN = 'https://www.doubao.com'

/**
 * 把端点路径拼成绝对 URL + query。
 * @param {string} path - 端点路径（如 /chat/completion）。
 * @param {object} [identity] - 设备身份。
 * @param {{fp?: string, webId?: string, pcVersion?: string}} [pageParams] - 页面实测参数。
 * @returns {string} 绝对 URL。
 */
export function buildPageUrl(path, identity, pageParams = {}) {
  const url = new URL(path, ORIGIN)
  if (url.origin !== ORIGIN || url.username || url.password) throw new Error('仅允许豆包官网地址')
  for (const [name, value] of buildPageQuery(identity, pageParams)) {
    url.searchParams.set(name, value)
  }
  return url.href
}

/**
 * 等待页面真正落到豆包站点并加载完成。
 * 之前 connect() 一拿到 target 就返回，页面可能还在 about:blank / 加载中，
 * 此时页面内 fetch('/chat/completion?...') 会抛 `Failed to parse URL`（相对路径在 about:blank 下无法解析）。
 * @param {CdpClient} conn - 页面 CDP。
 * @param {number} timeoutMs - 最长等待。
 * @returns {Promise<{href: string, composer: boolean}>} 页面状态。
 */
export async function waitForPageReady(conn, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs
  let last = { href: '', composer: false, readyState: '' }
  while (Date.now() < deadline) {
    if (conn.isOpen === false) throw new Error('客户端连接已断开')
    try {
      const raw = await conn.evaluate(`(() => {
        try {
          const hasComposer = Boolean(document.querySelector('.ProseMirror') || document.querySelector('[contenteditable="true"]'));
          const bodyLen = document.body ? (document.body.innerText || '').length : 0;
          return JSON.stringify({ href: String(location.href || ''), readyState: String(document.readyState || ''), composer: hasComposer, bodyLen });
        } catch { return '{}' }
      })()`)
      const s = JSON.parse(raw || '{}')
      last = { href: String(s.href || ''), composer: Boolean(s.composer), readyState: String(s.readyState || '') }
      // 已到豆包且 DOM 基本就绪（有输入框，或文档已 complete 且有正文）
      if (/^https:\/\/(www\.)?doubao\.com\//i.test(last.href) && last.readyState !== 'loading' && (last.composer || (s.bodyLen || 0) > 50)) {
        return { href: last.href, composer: last.composer }
      }
    } catch { /* 导航中上下文可能失效，继续等 */ }
    await sleep(400)
  }
  throw new Error(`客户端页面未就绪（当前 ${last.href || 'about:blank'}，状态 ${last.readyState || 'unknown'}）`)
}

/**
 * 从页面读取真实请求参数（网页指纹 / web_id / 客户端版本号）。
 * 页面自己发消息用的是这一套，和写死的设备身份是两回事。
 * @param {CdpClient} conn - 页面 CDP 连接。
 * @returns {Promise<{fp: string, webId: string, pcVersion: string}>} 页面实测参数（读不到时为空串）。
 */
export async function readPageParams(conn) {
  try {
    const raw = await conn.evaluate(`(() => {
      try {
        const cookie = document.cookie || '';
        const sv = cookie.split(';').map(s => s.trim()).find(s => s.startsWith('s_v_web_id='));
        const fp = sv ? sv.slice('s_v_web_id='.length) : '';
        let webId = '';
        try { webId = JSON.parse(localStorage.getItem('__tea_cache_tokens_497858') || '{}').web_id || '' } catch {}
        return JSON.stringify({ fp, webId });
      } catch { return '{}' }
    })()`)
    const j = JSON.parse(raw || '{}')
    return { fp: j.fp || '', webId: j.webId || '', pcVersion: '3.51.0' }
  } catch {
    return { fp: '', webId: '', pcVersion: '3.51.0' }
  }
}

/**
 * 等待页面指纹就绪：套壳刚启动时页面可能已 complete 但 cookie/localStorage 还没写入，
 * 此时若直接发请求会回退成写死的 deviceId 指纹 → 参数矛盾 → 710022004。
 * @param {CdpClient} conn - 页面 CDP 连接。
 * @param {number} timeoutMs - 最长等待。
 * @returns {Promise<{fp: string, webId: string, pcVersion: string}>} 页面实测参数。
 */
export async function waitForPageParams(conn, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  let last = { fp: '', webId: '', pcVersion: '3.51.0' }
  while (Date.now() < deadline) {
    last = await readPageParams(conn)
    if (last.fp && last.webId) return last
    await sleep(300)
  }
  return last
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
    this.conn = null
    this.targetId = null
    this.bindingReady = false
  }

  /**
   * 连上客户端里的豆包会话页；没有就开一个。
   * @returns {Promise<void>} 就绪。
   */
  async connect() {
    if (this.conn?.isOpen) return
    this.close()
    const exe = await findClient(this.exePath)
    await this.ensurePort(exe)
    const targets = await listTargets(this.port)
    const page = targets.find(t => t.type === 'page' && /^https:\/\/(?:www\.)?doubao\.com\//i.test(t.url ?? ''))
    if (!page) throw new Error('客户端未打开豆包页面，请打开豆包后重试。')

    this.targetId = page.id
    this.conn = new CdpClient(page.webSocketDebuggerUrl)
    this.bindingReady = false
    await this.conn.connect()

    // 关键：等页面真的落到豆包并加载完成（否则首个请求会在 about:blank 上用相对 URL → Failed to parse URL）
    await waitForPageReady(this.conn)
    // 页面可能仍在异步补 cookie / 登录态：给登录检测留重试
    let ready = true
    for (let i = 0; i < 3; i += 1) {
      ready = await this.conn
        .evaluate(`(() => {
          const txt = document.body ? document.body.innerText : '';
          const loggedOut = /^登录$/.test(txt.trim()) || (txt.length < 200 && txt.includes('登录'));
          return !loggedOut;
        })()`)
        .catch(() => false)
      if (ready) break
      await sleep(600)
    }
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
    if (!this.conn) await this.connect()
    let pairs = []
    try {
      await this.conn.call('Network.enable').catch(() => {})
      const res = await this.conn.call('Network.getCookies', { urls: ['https://www.doubao.com/'] })
      if (Array.isArray(res?.cookies)) {
        pairs = res.cookies.filter(c => c?.name && c?.value).map(c => `${c.name}=${c.value}`)
      }
    } catch (error) {
      this.log?.(`Network.getCookies 失败: ${error.message}`)
    }
    let header = pairs.join('; ')
    if (!/(?:^|;\s*)sessionid=[^;\s]+/.test(header)) {
      // 仅回退补齐，绝不拿不含 sessionid 的残缺结果返回
      const domRaw = await this.conn.evaluate('document.cookie').catch(() => '')
      const dom = String(domRaw ?? '').trim()
      if (dom) header = header ? `${header}; ${dom}` : dom
    }
    if (!/(?:^|;\s*)sessionid=[^;\s]+/.test(header)) {
      throw new Error('未能从客户端读取到有效 sessionid（HttpOnly Cookie），已拒绝返回残缺凭据')
    }
    return header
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
    // 页面可能刚被导航/刷新：发请求前确认就绪，避免相对 URL 在 about:blank 下解析失败
    await waitForPageReady(this.conn)
    const pageParams = await waitForPageParams(this.conn)
    const identity = getIdentitySafe().identity
    // 一律用绝对 URL：页面内 fetch 相对路径在 about:blank/非豆包源下会 Failed to parse URL
    const url = buildPageUrl(path, identity, pageParams)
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
      const __timer = setTimeout(() => ac.abort(), ${JSON.stringify(timeoutMs)});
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
        push({ type: 'error', message: ac.signal.aborted ? '调用方取消或请求超时' : ('客户端页面 fetch 失败: ' + String((e && e.message) || e)) });
      } finally {
        clearTimeout(__timer);
        if (window.__dshDoubaoAbort) delete window.__dshDoubaoAbort[sid];
      }
    })()`

    // 不阻塞：后台跑完页面脚本；若页面抛异常或超时则把 error 推进队列唤醒消费者
    const evalPromise = this.conn.evaluateAsync(expr, timeoutMs).catch(error => {
      pushEvent({ type: 'error', message: error.message })
    })

    const conn = this.conn
    async function* iterate() {
      let completed = false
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
              completed = true
              return
            }
          }
        }
      } finally {
        finished = true
        unsubscribe()
        signal?.removeEventListener('abort', onAbort)
        if (!completed) {
          await conn?.evaluate(`window.__dshDoubaoAbort && window.__dshDoubaoAbort[${JSON.stringify(streamId)}] && window.__dshDoubaoAbort[${JSON.stringify(streamId)}]()`).catch(() => {})
        }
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
    const signal = opts.signal
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 15_000
    const deadline = Date.now() + timeoutMs
    const remaining = () => Math.max(1, deadline - Date.now())
    const abortPage = sid => {
      this.conn?.evaluate(`window.__dshDoubaoAbort && window.__dshDoubaoAbort[${JSON.stringify(sid)}] && window.__dshDoubaoAbort[${JSON.stringify(sid)}]()`).catch(() => {})
    }
    const sid = globalThis.crypto.randomUUID()
    if (!this.conn) await withSignalRace(this.connect(), signal, () => this.close())
    await withSignalRace(waitForPageReady(this.conn, Math.min(remaining(), 25_000)), signal)
    const pageParams = await withSignalRace(waitForPageParams(this.conn, Math.min(remaining(), 10_000)), signal)
    const identity = getIdentitySafe().identity
    const url = buildPageUrl(path, identity, pageParams)
    const headers = { 'content-type': 'application/json', accept: 'application/json', ...(opts.headers ?? {}) }
    const expr = `(async () => {
      const ac = new AbortController();
      const sid = ${JSON.stringify(sid)};
      window.__dshDoubaoAbort = window.__dshDoubaoAbort || {};
      window.__dshDoubaoAbort[sid] = () => ac.abort();
      const timer = setTimeout(() => ac.abort(), ${JSON.stringify(remaining())});
      try {
        const res = await fetch(${JSON.stringify(url)}, {
          method: 'POST',
          headers: ${JSON.stringify(headers)},
          body: ${JSON.stringify(JSON.stringify(body))},
          signal: ac.signal,
        });
        const text = await res.text();
        return JSON.stringify({ ok: res.ok, status: res.status, text });
      } finally {
        clearTimeout(timer);
        if (window.__dshDoubaoAbort) delete window.__dshDoubaoAbort[sid];
      }
    })()`
    try {
      const raw = await withSignalRace(this.conn.evaluateAsync(expr, remaining()), signal, () => abortPage(sid))
      if (signal?.aborted) throw makeAbortError()
      const parsed = JSON.parse(raw)
      if (!parsed.ok) throw new Error(`页面请求 ${path} HTTP ${parsed.status}: ${String(parsed.text).slice(0, 200)}`)
      return JSON.parse(parsed.text)
    } finally {
      if (signal?.aborted) abortPage(sid)
    }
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

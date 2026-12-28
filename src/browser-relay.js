/**
 * 独立浏览器（无豆包客户端）页面中转兜底。
 *
 * 背景：当 Node 直连触发 `710022004`（TLS / JS 指纹风控），而用户并未安装豆包电脑版时，
 * 直接复用插件扫码登录建好的独立 Chromium profile（`~/.dsh/doubao-signin/browser-profile`）
 * 拉起 Edge/Chrome 打开官网对话页，通过 CDP `Fetch.requestPaused` + `Fetch.takeResponseBodyAsStream`
 * 截获官方页面发出的真实 SSE 响应流。
 *
 * 安全边界：不自动识别或绕过验证码/滑块；若页面仍弹出登录墙或人机验证，明确报错由人工处理。
 *
 * @module src/browser-relay.js
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { accountBrowserProfileDir, browserProfileDir, findBrowser } from './login.js'
import { CdpClient, listTargets } from './checkin.js'

export const RELAY_CHAT_URL = 'https://www.doubao.com/chat/'
export const DEFAULT_RELAY_PORT = 9334

let relayQueue = Promise.resolve()
/** 本插件进程拉起的浏览器实例集合：{ child, port, profile }。 */
const ownedBrowsers = new Set()

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function canBindPort(port) {
  return new Promise(resolve => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(port, '127.0.0.1')
  })
}

function pickFreePort() {
  return new Promise(resolve => {
    const srv = net.createServer()
    srv.once('error', () => resolve(0))
    srv.once('listening', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
    srv.listen(0, '127.0.0.1')
  })
}

function isAlive(entry) {
  return entry?.child && entry.child.exitCode === null && entry.child.signalCode === null
}

function killOwnedEntry(entry) {
  if (!entry || !entry.child || !isAlive(entry)) return
  const pid = entry.child.pid
  try {
    if (process.platform === 'win32' && pid) {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } else {
      entry.child.kill('SIGTERM')
    }
  } catch { /* 已退出 */ }
  ownedBrowsers.delete(entry)
}

/**
 * 关闭本插件拉起的全部独立中转浏览器子进程（插件卸载/退出时调用）。
 * 不会关闭外部已存在的非本插件浏览器。
 */
export async function closeBrowserRelay() {
  const entries = [...ownedBrowsers]
  ownedBrowsers.clear()
  for (const entry of entries) killOwnedEntry(entry)
  const deadline = Date.now() + 2500
  while (Date.now() < deadline && entries.some(isAlive)) await sleep(100)
  for (const entry of entries) {
    if (isAlive(entry) && entry.child.exitCode === null) {
      try { entry.child.kill('SIGKILL') } catch { /* ignore */ }
    }
  }
}

/** 测试辅助：当前插件托管的浏览器实例数。 */
export function _ownedRelayBrowserCount() {
  return [...ownedBrowsers].filter(isAlive).length
}

/**
 * 判断本机是否具备「独立浏览器中转」条件（有 Chrome/Edge 且扫码 profile 已有 Cookie 数据库）。
 * @param {object} [opts] - `{ accountId, env, platform }`。
 * @returns {boolean} 是否可用。
 */
export function browserRelayAvailable(opts = {}) {
  try {
    if (!findBrowser(opts.env, opts.platform)) return false
    const dir = opts.accountId ? accountBrowserProfileDir(opts.accountId) : browserProfileDir()
    return existsSync(join(dir, 'Default', 'Network', 'Cookies')) || existsSync(join(dir, 'Default', 'Cookies'))
  } catch {
    return false
  }
}

async function ensureRelayTarget(opts = {}) {
  const explicitPort = Number.isInteger(opts.port) && opts.port > 0 ? opts.port : null
  const findPage = async port => {
    const targets = await listTargets(port)
    return targets.find(t => t.type === 'page' && /^https:\/\/www\.doubao\.com\//i.test(t.url ?? ''))
  }

  // 1. 优先复用本插件已拉起的浏览器实例（同 profile），避免重复开窗口和端口冲突。
  const profile = opts.accountId ? accountBrowserProfileDir(opts.accountId) : browserProfileDir()
  for (const entry of [...ownedBrowsers]) {
    if (!isAlive(entry) || entry.profile !== profile) {
      if (!isAlive(entry)) ownedBrowsers.delete(entry)
      continue
    }
    if (explicitPort && entry.port !== explicitPort) continue
    try {
      const existing = await findPage(entry.port)
      if (existing?.webSocketDebuggerUrl) {
        opts._resolvedPort = entry.port
        return existing
      }
    } catch { /* 进程还活着但页面还没出来，继续尝试重启 */ }
    killOwnedEntry(entry)
  }

  // 2. 显式指定了 port 且外部已有可访问的同源页面时直接复用（兼容高级用户外部指定端口）。
  if (explicitPort) {
    try {
      const existing = await findPage(explicitPort)
      if (existing?.webSocketDebuggerUrl) return existing
    } catch { /* 端口未监听 */ }
  }

  // 3. 选择端口：默认端口空闲则用，被其他进程占用则自动分配空闲端口，避免冲突或误连别人的调试端口。
  let port = explicitPort ?? DEFAULT_RELAY_PORT
  if (!(await canBindPort(port))) {
    port = (await pickFreePort()) || DEFAULT_RELAY_PORT
  }

  const exe = opts.browserPath || findBrowser(opts.env, opts.platform)
  if (!exe) throw new Error('找不到 Chrome 或 Edge，无法启动独立浏览器中转')
  const child = spawn(exe, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    RELAY_CHAT_URL,
  ], { stdio: 'ignore', windowsHide: true })
  const entry = { child, port, profile }
  ownedBrowsers.add(entry)
  const drop = () => ownedBrowsers.delete(entry)
  child.once('exit', drop)
  child.once('error', drop)

  const deadline = Date.now() + (opts.launchTimeoutMs ?? 20_000)
  while (Date.now() < deadline) {
    try {
      const target = await findPage(port)
      if (target?.webSocketDebuggerUrl) {
        opts._resolvedPort = port
        return target
      }
    } catch {
      // 启动中
    }
    await sleep(400)
  }
  killOwnedEntry(entry)
  throw new Error(`独立中转浏览器调试端口(${port})未就绪；若「扫码登录」窗口仍开着或浏览器目录被占用，请先关闭后重试`)
}

async function waitForComposer(cdp, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await cdp.call('Runtime.evaluate', {
      expression: `(() => {
        if (/\\/chat\\/\\d+/.test(location.pathname)) return { ready: false }
        const isVisible = node => {
          if (!node) return false
          const r = node.getBoundingClientRect()
          return r.width > 8 && r.height > 8
        }
        const captcha = Array.from(document.querySelectorAll('[class*="captcha"], [id*="captcha"], [class*="secsdk"], iframe[src*="captcha"]')).find(isVisible)
        if (captcha) return { ready: false, captchaWall: true }
        const loginNode = Array.from(document.querySelectorAll('[class*="qrcode"], [class*="login-modal"]')).find(isVisible)
        if (loginNode) return { ready: false, loginWall: true }
        const el = document.querySelector('.ProseMirror') || document.querySelector('[contenteditable="true"]')
        if (!el || !isVisible(el)) return { ready: false }
        el.focus()
        if ((el.textContent || '').trim()) {
          try {
            document.execCommand?.('selectAll')
            document.execCommand?.('delete')
          } catch {}
        }
        return { ready: true, loginWall: false }
      })()`,
      returnByValue: true,
    })
    const val = res?.result?.value
    if (val?.captchaWall) {
      throw new Error('独立中转浏览器弹出人机验证（滑块）。中转窗口默认在后台无界面运行，无法直接拖动滑块；请稍后再试，或先在设置页点「扫码登录」完成一次验证（插件不会自动绕过验证码）')
    }
    if (val?.ready) return
    if (val?.loginWall) throw new Error('独立浏览器需要重新扫码登录后才能中转请求')
    await sleep(400)
  }
  throw new Error('官方网页没有就绪（未找到输入框）')
}

/**
 * 通过独立浏览器打开 `https://www.doubao.com/chat/` 发送 prompt 并流式读取 SSE 文本。
 * @param {string} prompt - 要发送的文本提示。
 * @param {object} [opts] - `{ signal, timeoutMs, port, accountId, browserPath, env, platform }`。
 * @returns {Promise<{ok: true, stream: AsyncGenerator<string>}>} 归一化文本流。
 */
export function browserRelayChatStream(prompt, opts = {}) {
  const execute = async () => {
    const timeoutMs = opts.timeoutMs ?? 120_000
    const target = await ensureRelayTarget(opts)
    const cdp = new CdpClient(target.webSocketDebuggerUrl)
    await cdp.connect()

    const chunks = []
    let notify = null
    let done = false
    let streamError = null

    const wake = () => {
      if (notify) {
        const fn = notify
        notify = null
        fn()
      }
    }

    await cdp.call('Page.enable')
    let requestId
    let settled = false

    const finishOk = () => {
      if (settled) return
      settled = true
      done = true
      wake()
    }
    const finishErr = err => {
      if (settled) return
      settled = true
      streamError = err instanceof Error ? err : new Error(String(err))
      done = true
      wake()
    }

    const offPaused = cdp.onEvent('Fetch.requestPaused', params => {
      if (requestId !== undefined) return
      requestId = String(params.requestId ?? '')
      const status = typeof params.responseStatusCode === 'number' ? params.responseStatusCode : 200
      if (status >= 400) {
        void cdp.call('Fetch.continueResponse', { requestId }).catch(() => {})
        finishErr(new Error(`独立浏览器上游返回 HTTP ${status}`))
        return
      }
      void (async () => {
        try {
          const taken = await cdp.call('Fetch.takeResponseBodyAsStream', { requestId })
          const handle = taken?.stream
          if (!handle) throw new Error('CDP 未返回响应流句柄')
          let tail = ''
          while (!settled && !opts.signal?.aborted) {
            const part = await cdp.call('IO.read', { handle, size: 65_536 }, timeoutMs)
            const text = part?.base64Encoded
              ? Buffer.from(String(part.data ?? ''), 'base64').toString('utf8')
              : String(part?.data ?? '')
            if (text) {
              chunks.push(text)
              tail = (tail + text).slice(-600)
              wake()
            }
            if (part?.eof || /event:\s*(?:SSE_REPLY_END|STREAM_ERROR)/.test(tail)) {
              await cdp.call('IO.close', { handle }).catch(() => {})
              finishOk()
              break
            }
          }
        } catch (err) {
          finishErr(err)
        }
      })()
    })

    const offFailed = cdp.onEvent('Network.loadingFailed', params => {
      if (String(params.requestId ?? '') !== requestId) return
      finishErr(new Error(`独立浏览器请求失败: ${String(params.errorText ?? 'unknown')}`))
    })

    const timer = setTimeout(() => finishErr(new Error('独立浏览器中转等待超时')), timeoutMs)
    const onAbort = () => finishErr(opts.signal?.reason ?? new Error('aborted'))
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    await cdp.call('Fetch.enable', {
      patterns: [{ urlPattern: '*://www.doubao.com/*chat/completion*', requestStage: 'Response' }],
    })

    void (async () => {
      try {
        const loc = await cdp.call('Runtime.evaluate', { expression: 'location.href', returnByValue: true }).catch(() => null)
        const href = String(loc?.result?.value ?? '')
        if (!/^https:\/\/www\.doubao\.com\/chat\/?(?:\?.*)?$/.test(href)) {
          await cdp.call('Page.navigate', { url: RELAY_CHAT_URL })
          await sleep(400)
        }
        await waitForComposer(cdp, Math.min(timeoutMs, 20_000))
        const normalizedPrompt = String(prompt ?? '').replace(/\r\n?/g, '\n')
        await cdp.call('Input.insertText', { text: normalizedPrompt })
        for (const type of ['keyDown', 'keyUp']) {
          await cdp.call('Input.dispatchKeyEvent', {
            type,
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13,
            text: type === 'keyDown' ? '\r' : '',
          })
        }
      } catch (err) {
        finishErr(err)
      }
    })()

    async function* stream() {
      try {
        while (true) {
          while (chunks.length > 0) {
            yield chunks.shift()
          }
          if (done) {
            if (streamError) throw streamError
            break
          }
          await new Promise(resolve => { notify = resolve })
        }
      } finally {
        clearTimeout(timer)
        opts.signal?.removeEventListener('abort', onAbort)
        offPaused()
        offFailed()
        cdp.close()
      }
    }

    return { ok: true, stream: stream() }
  }

  const run = relayQueue.then(execute, execute)
  relayQueue = run.then(() => {}, () => {})
  return run
}

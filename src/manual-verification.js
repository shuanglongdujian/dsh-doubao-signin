/** 在发起请求的窗口中观察官方验证提示，不读取对话，也不代发消息。 */
import { spawn } from 'node:child_process'
import { isAbsolute, basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { CdpClient, listTargets } from './checkin.js'

export const VERIFY_HINTS = {
  challenge: '豆包已显示验证提示，请在当前窗口手动完成。',
  login: '当前窗口未登录，请先确认账号并在豆包页面登录。',
  composer: '当前没有滑块。若已在这里试过聊天，无需再发。若要检查，请核对账号后手动发送一次简短消息，消息可能留在历史中。',
  noChallenge: '已看到新的回复框，未出现滑块。页面聊天和 Harness 请求是两次独立操作，尚未确认插件恢复。请保留原窗口，等待冷却结束后再从 Harness 测试一次。',
  loading: '正在等待豆包页面加载…',
  closed: '验证窗口已关闭，未确认通过。原登录状态和冷却时间保持不变。',
  timeout: '未检测到验证结果，插件没有解除冷却。没有滑块时无需重复发送消息。',
}

// 只观察可见控件和消息框数量，不回传用户输入、回复文本或会话标识。
function checkPage() {
  if (!/^https:\/\/(?:www\.)?doubao\.com$/.test(location.origin)) return 'loading'
  const visible = el => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return rect.width > 8 && rect.height > 8 && style.visibility !== 'hidden' && style.opacity !== '0'
  }
  const shown = selectors => Array.from(document.querySelectorAll(selectors)).some(visible)
  if (shown('[class*="captcha" i], [id*="captcha" i], iframe[src*="captcha" i], iframe[src*="/verify" i], [id*="secsdk" i], [class*="verify-dialog" i]')) return 'challenge'
  if (shown('[class*="login-modal" i], [class*="login-panel" i], [data-testid="login-button"], iframe[src*="/login"]')) return 'login'
  if (shown('.ProseMirror, [contenteditable="true"], textarea')) {
    return {
      state: 'composer',
      sent: document.querySelectorAll('[data-testid="send_message"]').length,
      received: document.querySelectorAll('[data-testid="receive_message"]').length,
    }
  }
  return 'loading'
}

export const inspectVerifyPage = conn => conn.evaluate('(' + checkPage.toString() + ')()', 3000)

// 提示直接出现在验证窗口内。遇到官方弹窗立即移除，用户也可以自行关闭。
function displayHint(text) {
  const id = 'dsh-doubao-manual-verification'
  const old = document.querySelector('aside[data-dsh-verify="1"]#' + id)
  if (!text) { old?.remove(); return }
  if (old) old.remove()
  if (!document.body || !/^https:\/\/(?:www\.)?doubao\.com$/.test(location.origin)) return
  const box = document.createElement('aside')
  box.id = id
  box.dataset.dshVerify = '1'
  box.setAttribute('role', 'status')
  box.style.cssText = 'position:fixed;top:54px;right:16px;width:min(330px,80vw);padding:14px;background:#162539;color:white;font:14px/1.65 system-ui;border-radius:12px;box-shadow:0 5px 22px #0003;z-index:1000'
  const close = document.createElement('button')
  close.textContent = '×'
  close.setAttribute('aria-label', '关闭提示')
  close.style.cssText = 'float:right;cursor:pointer;color:white;font-size:20px;background:transparent;border:0;padding:0 3px 8px 10px'
  close.onclick = () => box.remove()
  box.append(close, 'DSH · ' + text)
  document.body.append(box)
  setTimeout(() => box.remove(), 60000)
}

export async function waitForManualCheck(conn, opts) {
  const { signal, deadline, onProgress, inspect = inspectVerifyPage, interval = 850 } = opts
  let previous
  let keepHint = false
  let baseline
  let replySamples = 0
  let sawChallenge = false
  let stable = 0
  const hint = text => conn.evaluate('(' + displayHint.toString() + ')(' + JSON.stringify(text) + ')', 1500).catch(() => {})
  try {
    while (!signal?.aborted && conn.isOpen && Date.now() < deadline) {
      const sample = await inspect(conn).catch(() => 'loading')
      const state = typeof sample === 'string' ? sample : sample?.state ?? 'loading'
      if (!conn.isOpen || signal?.aborted) break
      if (state === 'challenge') sawChallenge = true
      if (state === 'login') {
        sawChallenge = false
        baseline = undefined
      }
      if (state === 'composer' && Number.isInteger(sample.sent) && Number.isInteger(sample.received)) {
        baseline ??= sample
      }
      const newExchange = !sawChallenge && state === 'composer' && baseline
        && sample.sent > baseline.sent && sample.received > baseline.received
      replySamples = newExchange ? replySamples + 1 : 0
      if (replySamples >= 3) {
        await hint(VERIFY_HINTS.noChallenge)
        if (signal?.aborted || !conn.isOpen) break
        keepHint = true
        return { ok: false, noChallenge: true, message: VERIFY_HINTS.noChallenge }
      }
      if (state !== previous) {
        previous = state
        const message = VERIFY_HINTS[state] ?? VERIFY_HINTS.loading
        if (state !== 'composer' || !sawChallenge) onProgress?.(message)
        await hint(!sawChallenge && (state === 'composer' || state === 'login') ? message : '')
      }
      if (signal?.aborted || !conn.isOpen) break
      stable = sawChallenge && state === 'composer' ? stable + 1 : 0
      if (stable >= 2) return { ok: true, message: '验证提示已关闭。插件请求尚未复测，请先确认豆包显示的结果。' }
      await delay(interval, undefined, { signal }).catch(() => {})
    }
    return { ok: false, message: signal?.aborted ? '已取消验证。' : conn.isOpen ? VERIFY_HINTS.timeout : VERIFY_HINTS.closed }
  } finally {
    if (conn.isOpen && !keepHint) await hint('')
  }
}

async function showClient(exePath) {
  if (process.platform !== 'win32' || !exePath || !isAbsolute(exePath) || basename(exePath).toLowerCase() !== 'doubao.exe') return
  // 已运行的单实例客户端接收 --show 后显示原有窗口。这里不重启、不关闭客户端。
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exePath, ['--show'], { stdio: 'ignore', env })
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', resolve)
  })
  child.unref()
}

export async function verifyDesktop(opts, deps = {}) {
  const { targets = listTargets, show = showClient, connect = url => new CdpClient(url) } = deps
  const pages = await targets(opts.port).catch(() => [])
  const valid = pages.filter(p => p.type === 'page' && /^https:\/\/(?:www\.)?doubao\.com\//i.test(p.url) &&
    (p.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:' + opts.port + '/') || p.webSocketDebuggerUrl?.startsWith('ws://localhost:' + opts.port + '/')))
  const page = opts.targetId ? valid.find(p => p.id === opts.targetId) : valid.length === 1 ? valid[0] : null
  if (!page) return { ok: false, message: '找不到本次请求使用的豆包客户端页面，请先打开原客户端并确认账号。' }
  const conn = connect(page.webSocketDebuggerUrl)
  try {
    if (opts.signal?.aborted) return { ok: false, message: '已取消验证。' }
    await conn.connect()
    if (opts.signal?.aborted) return { ok: false, message: '已取消验证。' }
    await show(opts.exePath)
    if (opts.signal?.aborted) return { ok: false, message: '已取消验证。' }
    await conn.call('Page.bringToFront', {}, 3000)
    return await waitForManualCheck(conn, { ...opts, deadline: Date.now() + (opts.timeoutMs ?? 180_000) })
  } finally {
    conn.close()
  }
}

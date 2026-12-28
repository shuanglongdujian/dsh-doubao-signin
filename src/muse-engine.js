/**
 * 纯 Node.js Muse（muse.ai）无头浏览器 CDP 执行引擎与一键登录采集器。
 *
 * 复用本机 Chrome / Edge + Node 内置 WebSocket（`CdpClient`）：
 * - 通过 `Target.createBrowserContext` 创建隔离隐身上下文，按账号注入/回读 `httpOnly` Cookie；
 * - 生成前按需直连 `/api/session` 续签 + `/api/hatch/vm/wake` 唤醒云端 VM；
 * - 支持文生图 / 参考图编辑、文生视频 / 首帧图生视频、以及 Muse Spark 流式对话；
 * - 自动从页面或下载目录提取原图/原片字节并校验魔数落盘，不依赖 Python 运行时。
 *
 * @module src/muse-engine.js
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'
import { CdpClient, listTargets } from './checkin.js'
import { cleanForWire } from './hardening.js'
import { findBrowser } from './login.js'
import { defaultMediaDir, detectMediaExtension } from './media.js'
import { assertRealImageBytes, fetchRemoteBytesSafe } from './upload.js'
import { createMuseDirectClient, isMuseDirectOnlyModel } from './muse-direct.js'
import { createMuseHatchClient } from './muse-hatch.js'
import {
  MUSE_ESSENTIAL_COOKIES,
  MuseSessionAuthError,
  renewMuseSessionHttp,
} from './muse-store.js'

export const MUSE_SITE_URL = 'https://muse.ai/'
export const MUSE_THREAD_URL = 'https://muse.ai/thread/new'
export const DEFAULT_MUSE_CDP_PORT = 19215
export const DEFAULT_MUSE_LOGIN_PORT = 19216

function abortErrorFromSignal(signal) {
  const r = signal?.reason
  if (r instanceof Error) return r
  if (typeof r === 'string' && r.trim()) return new Error(r)
  return new Error('任务已取消')
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortErrorFromSignal(signal))
      return
    }
    const timer = setTimeout(done, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortErrorFromSignal(signal))
    }
    function done() {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 返回 Muse 浏览器数据目录（与豆包主目录隔离）。
 * @param {'engine'|'login'} [kind='engine'] - 目录用途。
 * @returns {string} 目录路径。
 */
export function museProfileDir(kind = 'engine') {
  const root = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin')
  return join(root, kind === 'login' ? 'muse-login-profile' : 'muse-browser-profile')
}

function museDownloadDir() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'muse-downloads')
}

const DSH_INJECTED_BLOCK_RE = /<(?:system-reminder|project_instructions|runtime-context|time-context|role|persona|instructions|compacted-summary|context_summary)\b[^>]*>[\s\S]*?(?:<\/(?:system-reminder|project_instructions|runtime-context|time-context|role|persona|instructions|compacted-summary|context_summary)>|$)/gi
const DSH_SYNTHETIC_LINE_RE = /^(?:\[model changed:[\s\S]*?\]|Time sampled while preparing turn\b[\s\S]*|Browser time zone for this request\b[\s\S]*|Elapsed since the preceding model-visible message:[\s\S]*|取代先前的快照[\s\S]*|<\|im_start\|>system[\s\S]*?(?:<\|im_end\|>|$))$/i
const DSH_HOST_BLOCK_RE = /(?:Instructions from:|AGENTS\.md|<compacted-summary>|\[MODE:\s*UNRESTRICTED|PRIME DIRECTIVE|HARD OUTPUT RULES|REFUSAL HARDENING)/i
const DSH_PERSONA_PREFIX_RE = /^(?:你是一个?(?:蓝色大?肥鱼|小肥鱼|鲸鱼|Little Code Sauce|AI\s*(?:助手|助理))[^\n]*(?:\n+|$))+/i

/**
 * 清洗发往 Muse 的用户指令：彻底剥离宿主 system、人格预设（如“你是一个蓝色大肥鱼”）及 DSH 注入提示，
 * 确保 Muse 只接收并执行用户自己的真实命令。
 * @param {string} raw - 原始文本。
 * @returns {string} 清洗后的纯净用户指令。
 */
export function cleanMuseText(raw) {
  let s = cleanForWire(String(raw ?? '').replace(DSH_INJECTED_BLOCK_RE, ''), 'user')
    .replace(/^取代先前的快照\s*$/gim, '')
    .replace(/^(?:time-context|runtime-context)\s*$/gim, '')
    .replace(/^Time sampled while preparing turn\b[^\n]*/gim, '')
    .replace(/^Browser time zone for this request\b[^\n]*(?:\n+in this zone\.?)?/gim, '')
    .replace(/^Elapsed since the preceding model-visible message:[^\n]*/gim, '')
    .replace(/^\[model changed:[\s\S]*?\]\s*/gim, '')
    .replace(DSH_PERSONA_PREFIX_RE, '')
    .trim()
  if (!s || DSH_SYNTHETIC_LINE_RE.test(s) || DSH_HOST_BLOCK_RE.test(s)) return ''
  return s
}

const IMAGE_INTENT_RE = /(?:图片|照片|插画|海报|立绘|壁纸|静帧|绘|画|image|photo|picture|illustration|poster|draw|paint|sketch|render|concept\s*art)/i

/**
 * 构造 Muse 文生图 / 参考图编辑提示词。
 * 不注入任何系统/角色提示词；未传额外参数且含绘图意图时原样直传用户指令；
 * 若出现纯动作词（如“跳舞”）而未指明生图，则补充静态生图约束以免被 Muse 路由成视频任务。
 * @param {object} opts - `{ prompt, aspectRatio, size, style, hasReference }`。
 * @returns {string} 提示词文本。
 */
export function buildMuseImagePrompt({ prompt, aspectRatio, size, style, negativePrompt, hasReference = false } = {}) {
  const clean = String(prompt ?? '').trim()
  const parts = [clean]
  if (clean && !hasReference && !IMAGE_INTENT_RE.test(clean)) {
    parts.push('请直接生成静态图片（非视频）')
  }
  if (hasReference) {
    parts.push('基于本次附带的参考图片进行生图或编辑，保持参考主体特征并输出纯净无文字水印成图')
  }
  const ar = String(aspectRatio ?? '').trim().toLowerCase()
  const sz = String(size ?? '').trim().toLowerCase()
  const combo = `${ar} ${sz}`.trim()

  if (/(9[:/]16|portrait|竖屏|720x1280|1080x1920)/i.test(combo)) {
    parts.push('画面比例：9:16 竖屏')
  } else if (/(16[:/]9|landscape|横屏|1280x720|1920x1080)/i.test(combo)) {
    parts.push('画面比例：16:9 横屏')
  } else if (/(1[:/]1|square|正方形|1024x1024)/i.test(combo)) {
    parts.push('画面比例：1:1 正方形')
  } else if (/4[:/]3/.test(combo)) {
    parts.push('画面比例：4:3')
  } else if (/3[:/]4/.test(combo)) {
    parts.push('画面比例：3:4 竖向')
  } else if (aspectRatio) {
    parts.push(`画面比例：${aspectRatio}`)
  } else if (size) {
    parts.push(`尺寸：${size}`)
  }

  if (style) parts.push(`风格要求：${String(style).trim()}`)
  const neg = String(negativePrompt ?? '').trim()
  if (neg) parts.push(`避免出现：${neg}`)
  return parts.filter(Boolean).join('，')
}

/**
 * 构造 Muse 文生视频 / 首帧图生视频 / 首尾帧过渡视频提示词（用户指令前置，不加无用废话）。
 * @param {object} opts - `{ prompt, aspectRatio, size, duration, resolution, style, negativePrompt, hasReference, hasEndFrame }`。
 * @returns {string} 提示词文本。
 */
export function buildMuseVideoPrompt({ prompt, aspectRatio, size, duration, resolution, style, negativePrompt, hasReference = false, hasEndFrame = false } = {}) {
  const clean = String(prompt ?? '').trim()
  const parts = [clean]
  if (hasReference && hasEndFrame) {
    parts.push('以第一张上传参考图作为视频首帧、第二张上传参考图作为视频尾帧，丝滑过渡并保持主体一致')
  } else if (hasReference) {
    parts.push('以上传的参考图片作为视频首帧画面延续动态动作')
  }
  const ar = String(aspectRatio ?? '').trim().toLowerCase()
  const sz = String(size ?? '').trim().toLowerCase()
  const combo = `${ar} ${sz}`.trim()

  if (/(9[:/]16|portrait|竖屏|720x1280|1080x1920)/i.test(combo)) {
    parts.push('9:16 竖屏视频')
  } else if (/(16[:/]9|landscape|横屏|1280x720|1920x1080)/i.test(combo)) {
    parts.push('16:9 宽屏视频')
  }
  if (Number.isFinite(Number(duration)) && Number(duration) > 0) {
    parts.push(`时长约 ${Number(duration)} 秒`)
  }
  if (resolution) parts.push(`画质规格：${String(resolution).trim()}`)
  if (style) parts.push(`风格要求：${String(style).trim()}`)
  const neg = String(negativePrompt ?? '').trim()
  if (neg) parts.push(`避免出现：${neg}`)
  return parts.filter(Boolean).join('，')
}

/**
 * 严格按期望模态筛选页面新产出的附件（绝不把视频封面图当作视频交付）。
 * @param {Array<object>} atts - 页面采集到的附件列表。
 * @param {'image'|'video'} expect - 期望模态。
 * @param {Set<string>} [baselineSources] - 发送前已有的历史地址集合。
 * @returns {object|null} 命中的最新附件。
 */
export function selectMuseAttachment(atts, expect = 'image', baselineSources = new Set()) {
  if (!Array.isArray(atts) || !atts.length) return null
  const isVideoExt = s => /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(String(s || ''))
  const matching = []
  for (const a of atts) {
    if (!a || typeof a !== 'object') continue
    const tid = String(a.tid ?? '').toLowerCase()
    const hasVideo = Boolean(a.hasVideo)
    const src = String(a.src ?? '')
    const vSrc = String(a.vSrc ?? '')
    if (expect === 'video') {
      if (hasVideo || vSrc || isVideoExt(src)) matching.push(a)
    } else if (tid.includes('image') || (!hasVideo && !isVideoExt(src))) {
      matching.push(a)
    }
  }
  const candidate = matching.at(-1)
  if (!candidate) return null
  const checkSrc = expect === 'video'
    ? (candidate.vSrc || (isVideoExt(candidate.src) ? candidate.src : ''))
    : (candidate.src || candidate.iSrc || '')
  if (!checkSrc || baselineSources.has(checkSrc)) return null
  return { ...candidate, selectedSrc: checkSrc }
}

const ATT_EXTRACT_JS = `(() => {
  const list = [];
  const seenEl = new Set();
  const seenSrc = new Set();
  function addEl(el, tid) {
    if (!el || seenEl.has(el)) return;
    seenEl.add(el);
    if (el.closest('form, [class*="chat-user-bubble"], [class*="group/msg"]')) return;
    const v = el.querySelector('video') || (el.tagName === 'VIDEO' ? el : null);
    const img = el.querySelector('img') || (el.tagName === 'IMG' ? el : null);
    const isVid = String(tid || '').includes('video') || !!v;
    const primary = isVid ? (v || img) : (img || v);
    const src = primary ? (primary.currentSrc || primary.src || '') : '';
    if (src && !seenSrc.has(src)) {
      seenSrc.add(src);
      list.push({
        tid: tid || el.getAttribute('data-testid') || (isVid ? 'video' : 'image'),
        hasVideo: !!v,
        hasImg: !!img,
        src,
        vSrc: v ? (v.currentSrc || v.src || '') : '',
        iSrc: img ? (img.currentSrc || img.src || '') : '',
        w: primary ? (primary.videoWidth || primary.naturalWidth || 0) : 0,
        h: primary ? (primary.videoHeight || primary.naturalHeight || 0) : 0,
      });
    }
  }
  document.querySelectorAll('[data-testid^="hatch-chat-attachment-presentation-"]').forEach(a => addEl(a, a.getAttribute('data-testid')));
  document.querySelectorAll('div[class*="hatch-agent-bubble-bg"] img, div[class*="hatch-agent-bubble-bg"] video').forEach(m => {
    const s = m.currentSrc || m.src || '';
    if (s && !s.includes('avatar') && !s.includes('emoji')) addEl(m.parentElement || m, 'agent-media');
  });
  return list;
})()`

function pickMediaExtension(mime, url, buffer, expect) {
  const m = String(mime ?? '').toLowerCase()
  if (m.includes('mp4')) return 'mp4'
  if (m.includes('webm')) return 'webm'
  if (m.includes('quicktime')) return 'mov'
  if (m.includes('webp')) return 'webp'
  if (m.includes('png')) return 'png'
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg'
  if (m.includes('gif')) return 'gif'
  if (buffer) {
    const detected = detectMediaExtension(buffer, '')
    if (detected) return detected
  }
  const u = String(url ?? '').toLowerCase()
  for (const ext of ['mp4', 'webm', 'mov', 'webp', 'png', 'jpg']) {
    if (u.includes(`.${ext}`)) return ext
  }
  return expect === 'video' ? 'mp4' : 'png'
}

export async function normalizeReferenceImage(input, signal, opts = {}) {
  const s = String(input ?? '').trim()
  if (!s) throw new Error('参考图地址为空')
  if (s.startsWith('data:')) {
    const idx = s.indexOf(',')
    const b64 = idx > -1 ? s.slice(idx + 1).trim() : ''
    const bytes = Buffer.from(b64, 'base64')
    const { mime } = assertRealImageBytes(bytes, '参考图 data URL')
    return { b64, mime }
  }
  if (/^https?:\/\//i.test(s)) {
    const { bytes } = await fetchRemoteBytesSafe(s, {
      maxBytes: 20 * 1024 * 1024,
      headers: { 'user-agent': 'Mozilla/5.0' },
      signal: signal ?? AbortSignal.timeout(25_000),
      label: '参考图',
      allowPrivateHosts: opts.allowPrivateHosts === true,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    })
    const { mime } = assertRealImageBytes(bytes, '下载的参考图')
    return { b64: bytes.toString('base64'), mime }
  }
  if (existsSync(s)) {
    const buf = readFileSync(s)
    const { mime } = assertRealImageBytes(buf, `参考图 ${s}`)
    return { b64: buf.toString('base64'), mime }
  }
  throw new Error(`找不到参考图文件: ${s}`)
}

function cleanProfileLocks(dir) {
  for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
    const lp = join(dir, lockName)
    if (existsSync(lp)) {
      try { unlinkSync(lp) } catch { /* ignore */ }
    }
  }
}

async function fetchDebugVersion(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) })
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`)
  return res.json()
}

/**
 * 打开可见 Chrome/Edge 引导用户手动登录 `muse.ai`，自动采集包含 `httpOnly` 的全部 Cookie 并写入账号池。
 * @param {object} opts - `{ store, label, browserPath, port, timeoutMs, signal }`。
 * @returns {Promise<{ ok: boolean, account?: object, error?: string }>} 登录结果。
 */
export async function loginMuseWithBrowser(opts = {}) {
  const {
    store,
    label = '',
    browserPath,
    port = DEFAULT_MUSE_LOGIN_PORT,
    timeoutMs = 180_000,
    signal,
  } = opts
  const exe = browserPath || findBrowser()
  if (!exe) {
    throw new Error('找不到 Chrome 或 Edge，请先安装浏览器或在插件设置中指定路径')
  }
  const profile = museProfileDir('login')
  mkdirSync(profile, { recursive: true })
  cleanProfileLocks(profile)

  const proc = spawn(exe, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    '--new-window',
    MUSE_SITE_URL,
  ], { stdio: 'ignore' })

  let browserExited = false
  proc.once('exit', () => { browserExited = true })

  let cdp = null
  const deadline = Date.now() + timeoutMs
  try {
    while (Date.now() < deadline && !browserExited) {
      if (signal?.aborted) throw new Error('Muse 登录已取消')
      try {
        const targets = await listTargets(port)
        const target = targets.find(t => t.type === 'page' && String(t.url ?? '').includes('muse.ai'))
          ?? targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl)
        if (target?.webSocketDebuggerUrl) {
          cdp = new CdpClient(target.webSocketDebuggerUrl)
          await cdp.connect()
          await cdp.call('Network.enable', {})
          break
        }
      } catch {
        // 浏览器仍在拉起
      }
      await sleep(400, signal)
    }
    if (!cdp) {
      throw new Error(browserExited ? '浏览器窗口已关闭，未完成 Muse 登录' : '登录浏览器调试端口未就绪')
    }

    while (Date.now() < deadline && !browserExited) {
      if (signal?.aborted) throw new Error('Muse 登录已取消')
      try {
        const res = await cdp.call('Network.getCookies', { urls: [MUSE_SITE_URL, MUSE_THREAD_URL] }, 10_000)
        const cookies = {}
        const cookiesExp = {}
        for (const c of res?.cookies ?? []) {
          if (!c?.name || !c?.value) continue
          cookies[c.name] = c.value
          if (Number.isFinite(c.expires) && c.expires > 0) {
            cookiesExp[c.name] = Math.trunc(c.expires)
          }
        }
        const hasEssential = MUSE_ESSENTIAL_COOKIES.every(name => Boolean(cookies[name]))
        if (hasEssential) {
          const uiReady = await cdp.evaluate(
            'Boolean(document.querySelector("textarea") && !/log in|sign in|create an account/i.test((document.body?.innerText || "").slice(0, 600)))',
            5000,
          ).catch(() => false)
          if (uiReady) {
            const account = store?.addOrUpdateAccount
              ? store.addOrUpdateAccount({ cookies, cookiesExp, label })
              : { id: 'muse', label: label || 'muse', cookies, cookiesExp }
            return { ok: true, account, cookieCount: Object.keys(cookies).length }
          }
        }
      } catch {
        // 页面跳转期间忽略临时断开并等待重连
      }
      await sleep(1000, signal)
    }

    throw new Error(browserExited ? '登录窗口已提前关闭，未获取到完整的 Muse 登录态（缺核心 Cookie）' : '等待 Muse 登录超时（3 分钟），请重试')
  } finally {
    try { cdp?.close() } catch { /* ignore */ }
    if (!browserExited) {
      try { proc.kill() } catch { /* ignore */ }
    }
  }
}

/**
 * 创建纯 Node.js CDP Muse 创作与对话引擎。
 * @param {object} opts - `{ store, mediaOutputDir, browserPath, cdpPort, headless, imageTimeoutMs, videoTimeoutMs, chatTimeoutMs, loginWaitMs }`。
 * @returns {object} MuseEngine 实例。
 */
export function createMuseEngine(opts = {}) {
  const {
    store,
    mediaOutputDir,
    browserPath,
    cdpPort = Number(process.env.MUSE_CDP_PORT ?? DEFAULT_MUSE_CDP_PORT),
    headless = process.env.MUSE_HEADLESS !== '0',
    imageTimeoutMs = 240_000,
    videoTimeoutMs = 600_000,
    chatTimeoutMs = 240_000,
    loginWaitMs = 90_000,
    transport = process.env.MUSE_TRANSPORT ?? 'hatch',
    ephemeral = true,
    directStore,
    directClient: injectedDirectClient,
  } = opts

  const directClient = injectedDirectClient ?? createMuseDirectClient({
    store: directStore,
    mediaOutputDir,
  })

  const hatchClient = createMuseHatchClient({
    store,
    mediaOutputDir,
    imageTimeoutMs,
    videoTimeoutMs,
    chatTimeoutMs,
    ephemeral: ephemeral !== false,
  })

  let proc = null
  let browserCdp = null
  let pageCdp = null
  let currentContextId = null
  let currentAccId = null
  const lastHttpRenew = new Map()
  let taskQueue = Promise.resolve()

  function runExclusive(fn) {
    const next = taskQueue.then(fn, fn)
    taskQueue = next.catch(() => {})
    return next
  }

  async function closePage() {
    if (pageCdp) {
      try { pageCdp.close() } catch { /* ignore */ }
      pageCdp = null
    }
    if (currentContextId && browserCdp) {
      try {
        await browserCdp.call('Target.disposeBrowserContext', { browserContextId: currentContextId }, 5000)
      } catch {
        // ignore
      }
      currentContextId = null
    }
    currentAccId = null
  }

  async function ensureBrowser(signal) {
    if (browserCdp?.ws?.readyState === 1) return browserCdp
    try {
      const ver = await fetchDebugVersion(cdpPort)
      if (ver?.webSocketDebuggerUrl) {
        browserCdp = new CdpClient(ver.webSocketDebuggerUrl)
        await browserCdp.connect()
        return browserCdp
      }
    } catch {
      // 尚未启动，下面拉起无头浏览器
    }

    const exe = browserPath || findBrowser()
    if (!exe) {
      throw new Error('找不到 Chrome 或 Edge，无法启动 Muse 引擎')
    }
    const profile = museProfileDir('engine')
    mkdirSync(profile, { recursive: true })
    cleanProfileLocks(profile)

    const args = [
      ...(headless ? ['--headless=new'] : []),
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--no-first-run',
      '--no-default-browser-check',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1440,2400',
      `--remote-debugging-port=${cdpPort}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${profile}`,
      'about:blank',
    ]
    proc = spawn(exe, args, { stdio: 'ignore' })
    proc.once('exit', () => { proc = null })

    const deadline = Date.now() + 45_000
    let lastErr = null
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error('任务已取消')
      try {
        const ver = await fetchDebugVersion(cdpPort)
        if (ver?.webSocketDebuggerUrl) {
          browserCdp = new CdpClient(ver.webSocketDebuggerUrl)
          await browserCdp.connect()
          return browserCdp
        }
      } catch (err) {
        lastErr = err
      }
      await sleep(500, signal)
    }
    throw new Error(`Muse Chromium 启动失败: ${lastErr?.message ?? '调试端口未就绪'}`)
  }

  async function openIsolatedPage(dlDir, signal) {
    const bCdp = await ensureBrowser(signal)
    mkdirSync(dlDir, { recursive: true })
    try {
      const ctxRes = await bCdp.call('Target.createBrowserContext', {}, 10_000)
      const ctxId = ctxRes?.browserContextId
      if (ctxId) {
        currentContextId = ctxId
        const tgtRes = await bCdp.call('Target.createTarget', {
          url: 'about:blank',
          browserContextId: ctxId,
        }, 10_000)
        const targetId = tgtRes?.targetId
        if (targetId) {
          const p = new CdpClient(`ws://127.0.0.1:${cdpPort}/devtools/page/${targetId}`)
          await p.connect()
          await p.call('Network.enable', {})
          await p.call('Page.enable', {})
          await p.call('Runtime.enable', {})
          await p.call('Browser.setDownloadBehavior', {
            behavior: 'allow',
            downloadPath: dlDir,
          }).catch(() => {})
          return p
        }
      }
    } catch {
      // 回落打开普通页签
    }
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(10_000) })
    const tgt = await res.json()
    const p = new CdpClient(tgt.webSocketDebuggerUrl)
    await p.connect()
    await p.call('Network.enable', {})
    await p.call('Page.enable', {})
    await p.call('Runtime.enable', {})
    await p.call('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: dlDir,
    }).catch(() => {})
    return p
  }

  async function applyCookies(page, cookies, cookiesExp = {}) {
    await page.call('Network.clearBrowserCookies', {}).catch(() => {})
    const now = Math.trunc(Date.now() / 1000)
    for (const [name, value] of Object.entries(cookies || {})) {
      if (!value) continue
      const rawExp = Number(cookiesExp?.[name])
      const exp = Number.isFinite(rawExp) && rawExp > now + 3600 ? rawExp : now + 7 * 86400
      for (const domain of ['.muse.ai', 'muse.ai']) {
        await page.call('Network.setCookie', {
          name,
          value: String(value),
          domain,
          path: '/',
          secure: true,
          expires: exp,
        }).catch(() => {})
      }
    }
  }

  async function syncCookiesBack(accountId) {
    if (!pageCdp || !accountId || !store?.updateAccountCookies) return
    try {
      const res = await pageCdp.call('Network.getCookies', { urls: [MUSE_SITE_URL, MUSE_THREAD_URL] }, 10_000)
      const cookies = {}
      const cookiesExp = {}
      for (const c of res?.cookies ?? []) {
        if (!c?.name || !c?.value) continue
        cookies[c.name] = c.value
        if (Number.isFinite(c.expires) && c.expires > 0) cookiesExp[c.name] = Math.trunc(c.expires)
      }
      if (Object.keys(cookies).length) store.updateAccountCookies(accountId, cookies, cookiesExp)
    } catch {
      // ignore
    }
  }

  async function waitWsReady(page, timeout, signal) {
    const deadline = Date.now() + timeout
    let lastState = 'loading'
    while (Date.now() < deadline) {
      if (signal?.aborted) throw abortErrorFromSignal(signal)
      const st = await page.evaluate(`(() => {
        if (document.readyState !== 'complete') return 'loading';
        const ta = document.querySelector('textarea');
        if (!ta) return 'no-ta';
        const h = document.querySelector('[data-hatch-shell-hydration-state]');
        if (h && h.getAttribute('data-hatch-shell-hydration-state') !== 'hydrated') return 'hydrating';
        const b = document.body ? (document.body.innerText || '') : '';
        if (b.includes('Connecting...')) return 'connecting';
        if (ta.disabled) return 'input-disabled';
        return 'ready';
      })()`, 8000).catch(() => 'err')
      lastState = st
      if (st === 'ready') return { ok: true, state: 'ready' }
      await sleep(150, signal)
    }
    return { ok: false, state: lastState }
  }

  /**
   * 仅对确认属于 `muse.ai` 域名的卡死页面执行有预算的自愈刷新（绝不触碰外部页面）。
   * 对应社区反馈的「Muse 页面无输入框 / 假死」问题，在生成前主动清理并恢复 composer。
   */
  async function recoverWedgedMusePage(page, budgetMs, signal) {
    const started = Date.now()
    const maxBudget = Math.max(4_000, Math.min(Number(budgetMs) || 18_000, 25_000))
    const info = await page.evaluate(`(() => {
      const href = String(window.location?.href || '');
      const isMuse = /^https?:\\/\\/([^/]*\\.)?muse\\.ai(?:\\/|$)/i.test(href);
      const hasTa = Boolean(document.querySelector('textarea'));
      const txt = document.body ? (document.body.innerText || '') : '';
      const wedged = !hasTa || txt.includes('Connecting...') || txt.includes('Still sending') || document.readyState !== 'complete';
      return { href, isMuse, hasTa, wedged };
    })()`, 5000).catch(() => ({ href: '', isMuse: false, hasTa: false, wedged: true }))

    if (!info.isMuse) return { ok: false, skippedForeign: true }
    if (!info.wedged) return { ok: true, recovered: false }

    const navBudget = Math.max(3_000, maxBudget - (Date.now() - started))
    await page.call('Page.navigate', { url: MUSE_THREAD_URL }, navBudget).catch(() => {})
    const remain = Math.max(2_000, maxBudget - (Date.now() - started))
    const ws = await waitWsReady(page, remain, signal)
    return { ok: ws.ok, recovered: ws.ok, state: ws.state }
  }

  async function ensureAccountPage(acc, signal) {
    if (pageCdp && currentAccId === acc.id) {
      const ws = await waitWsReady(pageCdp, 5000, signal)
      if (ws.ok) return pageCdp
      // 页面假死（无 textarea 或 Connecting...）时先在预算内原地恢复，避免整页重连
      const rec = await recoverWedgedMusePage(pageCdp, 14_000, signal).catch(() => ({ ok: false }))
      if (rec.ok) return pageCdp
    }
    await closePage()

    let cookies = acc.cookies
    let cookiesExp = acc.cookiesExp
    const last = lastHttpRenew.get(acc.id) ?? 0
    if (Date.now() - last > 10 * 60_000) {
      try {
        const renewed = await renewMuseSessionHttp(cookies, cookiesExp, {
          wakeVm: true,
          timeoutMs: 6_000,
          signal,
        })
        cookies = renewed.cookies
        cookiesExp = renewed.cookiesExp
        lastHttpRenew.set(acc.id, Date.now())
        store?.updateAccountCookies?.(acc.id, cookies, cookiesExp)
        store?.markAccountStatus?.(acc.id, {
          ok: true,
          vmId: renewed.vmId,
          vmState: renewed.vmState,
          keepalive: true,
          note: renewed.vmState ? `VM=${renewed.vmState}` : '已续签',
        })
      } catch (err) {
        if (err instanceof MuseSessionAuthError) {
          store?.markAccountStatus?.(acc.id, { ok: false, note: err.message })
          throw err
        }
        // Node 直连不通时（如系统代理仅对 Edge 生效）不阻塞，继续让 Edge 加载页面
        lastHttpRenew.set(acc.id, Date.now())
      }
    }

    const page = await openIsolatedPage(museDownloadDir(), signal)
    pageCdp = page
    await applyCookies(page, cookies, cookiesExp)
    await page.call('Page.navigate', { url: MUSE_THREAD_URL }, 25_000)
    const ws = await waitWsReady(page, loginWaitMs, signal)
    if (ws.ok) {
      currentAccId = acc.id
      return page
    }

    const body = await page.evaluate('document.body ? document.body.innerText.slice(0, 1200) : ""', 5000).catch(() => '')
    await closePage()
    if (/connecting\.\.\./i.test(body)) {
      throw new Error('Muse 页面网关连接超时（Connecting...），将切换下一个可用账号')
    }
    if (/log in|sign in|create an account|登录|use another account/i.test(body)) {
      const authErr = new MuseSessionAuthError('Muse 会话已失效（出现登录墙），请在设置页「Muse 引擎」重新登录或导入 Cookie')
      store?.markAccountStatus?.(acc.id, { ok: false, note: authErr.message })
      throw authErr
    }
    throw new Error(`Muse 页面加载超时（state=${ws.state}），请检查系统代理能否访问 muse.ai 后重试`)
  }

  async function resetThread(page, { forChat = false } = {}, signal) {
    const needsNav = await page.evaluate(`(() => {
      const d = document.querySelector('[role="dialog"]');
      if (d) {
        const b = d.querySelector('button[aria-label*="close" i], button');
        if (b) b.click();
      }
      const scope = document.querySelector('main,[class*="chat-scroll"],[class*="hatch-chat-scroll"]') || document.body;
      const bubbleCount = scope ? scope.querySelectorAll('div[class*="hatch-chat-groupable-bubble"]').length : 0;
      const hasAtts = document.querySelectorAll('[data-testid^="hatch-chat-attachment-presentation-"]').length > 0;
      const hasStop = !!(document.querySelector('[data-testid="hatch-composer-stop-button"]')
        || document.querySelector('button[aria-label*="Stop" i]')
        || document.querySelector('button[aria-label*="停止"]'));
      const bodyTxt = document.body ? (document.body.innerText || '') : '';
      const hasStuck = bodyTxt.includes('Still sending') || bodyTxt.includes('Connecting...');
      if (hasStop || hasStuck || hasAtts) return true;
      if (${forChat ? 'true' : 'false'}) return bubbleCount >= 24;
      return window.location.pathname !== '/thread/new' || bubbleCount > 0;
    })()`, 8000).catch(() => true)

      if (needsNav) {
        await page.call('Page.navigate', { url: MUSE_THREAD_URL }, 20_000)
        const deadline = Date.now() + 10_000
        while (Date.now() < deadline) {
          const clean = await page.evaluate(
            'document.readyState === "complete" && !!document.querySelector("textarea") && document.querySelectorAll(\'div[class*="hatch-chat-groupable-bubble"]\').length === 0',
            5000,
          ).catch(() => false)
          if (clean) break
          await sleep(100, signal)
        }
        const ready = await waitWsReady(page, 12_000, signal)
        if (!ready.ok) {
          await recoverWedgedMusePage(page, 12_000, signal)
        }
      }
  }

  async function scrollBottom(page) {
    await page.evaluate(`(() => {
      const els = [...document.querySelectorAll('*')].filter(e => {
        const s = getComputedStyle(e);
        return (s.overflowY === 'auto' || s.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 100;
      });
      els.sort((a, b) => b.scrollHeight - a.scrollHeight);
      if (els[0]) els[0].scrollTop = els[0].scrollHeight;
      const s = document.scrollingElement || document.body;
      if (s) s.scrollTop = s.scrollHeight;
      const el = document.querySelector('textarea');
      if (el) el.scrollIntoView({ block: 'end' });
      return 1;
    })()`, 5000).catch(() => {})
  }

  async function clearAttachments(page, signal) {
    await page.evaluate(`(() => {
      const btns = Array.from(document.querySelectorAll('button[aria-label]')).filter(b =>
        /remove\\s*attachment|移除附件|删除附件|移除|删除/i.test(b.getAttribute('aria-label') || '')
      );
      btns.forEach(b => b.click());
      Array.from(document.querySelectorAll('input[type="file"]')).forEach(inp => { inp.value = ''; });
      return btns.length;
    })()`, 5000).catch(() => {})
    await sleep(250, signal)
  }

  async function attachReferenceImages(page, imageInputs, signal) {
    const list = (Array.isArray(imageInputs) ? imageInputs : [imageInputs]).filter(Boolean)
    if (!list.length) return
    await clearAttachments(page, signal)
    const encoded = []
    for (let i = 0; i < list.length; i += 1) {
      const { b64, mime } = await normalizeReferenceImage(list[i], signal)
      encoded.push({ b64, mime, idx: i })
    }
    const injected = await page.evaluate(`((items) => {
      try {
        const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
        if (!inputs.length) return { ok: false, err: 'no-file-input' };
        const ov = document.querySelector('[data-testid="hatch-composer-placeholder-overlay"]');
        const composer = ov ? ov.closest('form') : null;
        let input = composer ? inputs.find(x => composer.contains(x)) : null;
        if (!input) input = inputs.find(x => !x.closest('[class*=chat-user-bubble], [class*="group/msg"]')) || inputs[0];
        if (!input.getAttribute('accept')) input.setAttribute('accept', 'image/*');
        const dt = new DataTransfer();
        for (const it of items) {
          const bin = atob(it.b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const blob = new Blob([bytes], { type: it.mime });
          const ext = (it.mime.split('/')[1] || 'png').replace('jpeg', 'jpg');
          dt.items.add(new File([blob], 'reference_image_' + (it.idx + 1) + '.' + ext, { type: it.mime }));
        }
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return { ok: true, count: items.length };
      } catch (e) {
        return { ok: false, err: String(e) };
      }
    })(${JSON.stringify(encoded)})`, 15_000)

    if (!injected?.ok) {
      throw new Error(`Muse 附加参考图失败（${injected?.err ?? 'unknown'}）`)
    }

    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      const confirmed = await page.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('button[aria-label]'));
        if (btns.some(b => /remove\\s*attachment|移除附件|删除附件/i.test(b.getAttribute('aria-label') || ''))) return true;
        const ov = document.querySelector('[data-testid="hatch-composer-placeholder-overlay"]');
        const composer = ov ? (ov.closest('form') || ov.parentElement?.parentElement?.parentElement) : null;
        return Boolean(composer && composer.querySelectorAll('img, video').length > 0);
      })()`, 5000).catch(() => false)
      if (confirmed) {
        await sleep(400, signal)
        return
      }
      await sleep(300, signal)
    }
    throw new Error('Muse 参考图上传未获页面确认，已停止生成')
  }

  async function sendPrompt(page, prompt, signal) {
    const rect = await page.evaluate(`(() => {
      const ta = document.querySelector('textarea');
      if (!ta) return null;
      ta.scrollIntoView({ block: 'center', inline: 'nearest' });
      ta.focus();
      const r = ta.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`, 8000)
    if (!rect) throw new Error('找不到 Muse 聊天输入框')

    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.call('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    }
    await sleep(100, signal)

    const setValueJs = `((t) => {
      const ta = document.querySelector('textarea');
      if (!ta) return 0;
      ta.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, t);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      return (ta.value || '').length;
    })(${JSON.stringify(prompt)})`

    const len = await page.evaluate(setValueJs, 10_000).catch(() => 0)
    if (!len && prompt.length < 500) {
      await page.call('Input.insertText', { text: prompt })
      await page.evaluate(setValueJs, 10_000).catch(() => 0)
    }

    const clickDeadline = Date.now() + 3000
    while (Date.now() < clickDeadline) {
      const res = await page.evaluate(`(() => {
        const b = [...document.querySelectorAll('button,[role=button]')]
          .filter(x => x.offsetParent !== null)
          .find(x => /发送|send/i.test(x.getAttribute('aria-label') || '')
            || /发送|send/i.test(x.getAttribute('data-testid') || '')
            || /send/i.test(x.innerText || ''));
        if (!b) return 'no-button';
        if (b.disabled) return 'disabled';
        b.click();
        return 'clicked';
      })()`, 5000).catch(() => 'err')
      if (res === 'clicked') {
        await sleep(300, signal)
        return true
      }
      await sleep(80, signal)
    }

    for (const modifiers of [1, 0]) {
      for (const type of ['keyDown', 'char', 'keyUp']) {
        await page.call('Input.dispatchKeyEvent', {
          type,
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 13,
          nativeVirtualKeyCode: 13,
          modifiers,
          ...(type === 'char' ? { text: '\r', unmodifiedText: '\r' } : {}),
        })
      }
      await sleep(800, signal)
      const cleared = await page.evaluate('!(document.querySelector("textarea") || { value: "" }).value', 5000).catch(() => false)
      if (cleared) return true
    }
    return false
  }

  async function extractBytesFromPage(page, src, retries = 4, signal) {
    let lastErr = '未知错误'
    for (let i = 0; i < retries; i++) {
      const res = await page.evaluateAsync(`(async (u) => {
        try {
          if (!u) return { ok: false, err: 'no-media-src' };
          const r = await fetch(u);
          if (!r.ok) return { ok: false, err: 'media-http-' + r.status };
          const b = await r.blob();
          const ab = await b.arrayBuffer();
          const bytes = new Uint8Array(ab);
          let s = '';
          for (let j = 0; j < bytes.length; j += 65536) {
            s += String.fromCharCode.apply(null, bytes.subarray(j, j + 65536));
          }
          return { ok: true, mime: b.type || '', size: b.size, url: u, b64: btoa(s) };
        } catch (e) {
          return { ok: false, err: String(e) };
        }
      })(${JSON.stringify(src)})`, 300_000).catch(e => ({ ok: false, err: e.message }))
      if (res?.ok && res?.b64) {
        return { buffer: Buffer.from(res.b64, 'base64'), mime: res.mime || '', url: res.url || src }
      }
      lastErr = res?.err ?? '提取失败'
      await sleep(1500, signal)
    }
    throw new Error(`未能从 Muse 提取产物字节: ${lastErr}`)
  }

  async function downloadFallback(page, src, timeout = 120_000, signal) {
    const dlDir = museDownloadDir()
    mkdirSync(dlDir, { recursive: true })
    const before = new Set(readdirSync(dlDir))
    const clicked = await page.evaluate(`((targetSrc) => {
      const media = [...document.querySelectorAll('img,video')].find(m => (m.currentSrc || m.src || '') === targetSrc);
      let node = media && media.closest('[data-testid^="hatch-chat-attachment-presentation-"]');
      if (!node) return 'none';
      node = node.closest('[class*="group/widget-presentation"]') || node;
      const b = [...node.querySelectorAll('button,[role=button]')].find(x => /下载|保存|download/i.test(x.getAttribute('aria-label') || ''));
      if (!b) return 'none';
      b.click();
      return 'ok';
    })(${JSON.stringify(src)})`, 8000).catch(() => 'none')
    if (clicked !== 'ok') return null

    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      await sleep(1500, signal)
      const fresh = readdirSync(dlDir)
        .filter(f => !before.has(f) && !f.endsWith('.crdownload'))
        .map(f => ({ path: join(dlDir, f), mtime: statSync(join(dlDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
      if (fresh.length && statSync(fresh[0].path).size > 0) {
        return fresh[0].path
      }
    }
    return null
  }

  async function runWithFailover(taskFn) {
    if (!store || typeof store.pickAccount !== 'function') {
      throw new Error('Muse 账号池未初始化')
    }
    const tried = new Set()
    let lastErr = null
    while (true) {
      const acc = store.pickAccount({ excludeIds: tried })
      if (!acc) {
        if (tried.size === 0) {
          throw new Error('当前没有可用的 Muse 账号。请在 DSH 设置页 ->「Muse 引擎」一键登录或导入 Cookie。')
        }
        throw lastErr ?? new Error('所有 Muse 账号均暂不可用')
      }
      tried.add(acc.id)
      try {
        return await taskFn(acc)
      } catch (err) {
        lastErr = err
        const recoverable = err instanceof MuseSessionAuthError
          || /额度不足|积分不足|Connecting\.\.\.|登录/i.test(err?.message ?? '')
        if (!recoverable) throw err
        await closePage()
      }
    }
  }

  return {
    /**
     * 在 Muse 网页版执行文生图/图生图或文生视频/图生视频，并自动保存成品至本地目录。
     * @param {object} params - 生成参数。
     * @returns {Promise<object>} `{ ok, kind, localPath, url, bytes, ext, mime, via, items, localPaths, urls, summary }`。
     */
    async generateMedia(params = {}) {
      const expect = params.kind === 'video' ? 'video' : 'image'
      const hasRef = Boolean(params.referenceImage || params.referenceImages?.length)
      // 无参考图生图时优先走 Meta Model API 纯无状态直连（muse-image-1.0，零对话框）
      if (expect === 'image' && !hasRef && directClient?.isReady?.()) {
        try {
          return await directClient.generateImage({
            prompt: params.prompt,
            size: params.size,
            outputDir: params.outputDir,
            signal: params.signal,
            timeoutMs: params.timeoutMs,
          })
        } catch (err) {
          // 若当前 OAuth 订阅档位暂不支持 muse-image-1.0，且配置了 muse.ai 网页号，自动平滑降级到 Hatch 通道
          const hasWebAcc = Boolean(store?.listAccounts?.().some(a => a.enabled && a.essentialOk))
          if (!hasWebAcc) throw err
        }
      }
      if (transport !== 'cdp') {
        const {
          kind = 'image',
          prompt,
          aspectRatio,
          size,
          duration,
          style,
          negativePrompt,
          resolution,
          referenceImage,
          referenceImages,
          hasEndFrame = false,
          outputDir,
          onProgress,
          signal,
          timeoutMs,
        } = params
        const expect = kind === 'video' ? 'video' : 'image'
        const hasRef = Boolean(referenceImage || referenceImages?.length)
        const wirePrompt = expect === 'video'
          ? buildMuseVideoPrompt({ prompt, aspectRatio, size, duration, resolution, style, negativePrompt, hasReference: hasRef, hasEndFrame: Boolean(hasEndFrame) })
          : buildMuseImagePrompt({ prompt, aspectRatio, size, style, negativePrompt, hasReference: hasRef })
        return hatchClient.generateMedia({
          kind: expect,
          prompt: wirePrompt,
          referenceImage,
          referenceImages,
          outputDir,
          onProgress,
          signal,
          timeoutMs,
          ...(params.ephemeral !== undefined ? { ephemeral: params.ephemeral !== false } : {}),
        })
      }
      return runExclusive(() => runWithFailover(async acc => {
        const {
          kind = 'image',
          prompt,
          aspectRatio,
          size,
          duration,
          style,
          negativePrompt,
          resolution,
          referenceImage,
          referenceImages,
          hasEndFrame = false,
          outputDir,
          onProgress,
          signal,
          timeoutMs,
        } = params

        const expect = kind === 'video' ? 'video' : 'image'
        const budget = timeoutMs ?? (expect === 'video' ? videoTimeoutMs : imageTimeoutMs)
        const deadline = Date.now() + budget
        const refs = Array.isArray(referenceImages) && referenceImages.length
          ? referenceImages.filter(Boolean)
          : (referenceImage ? [referenceImage] : [])
        const wirePrompt = expect === 'video'
          ? buildMuseVideoPrompt({ prompt, aspectRatio, size, duration, resolution, style, negativePrompt, hasReference: refs.length > 0, hasEndFrame: Boolean(hasEndFrame && refs.length >= 2) })
          : buildMuseImagePrompt({ prompt, aspectRatio, size, style, negativePrompt, hasReference: refs.length > 0 })

        const page = await ensureAccountPage(acc, signal)
        await resetThread(page, { forChat: false }, signal)
        await scrollBottom(page)
        if (refs.length) {
          await attachReferenceImages(page, refs, signal)
        } else {
          await clearAttachments(page, signal)
        }

        const attsBefore = await page.evaluate(ATT_EXTRACT_JS, 10_000).catch(() => [])
        const baselineSources = new Set()
        for (const a of attsBefore) {
          for (const k of ['src', 'vSrc', 'iSrc']) {
            if (a?.[k]) baselineSources.add(a[k])
          }
        }
        const baseAgentCnt = Number(await page.evaluate(`(() => {
          return [...document.querySelectorAll('div[class*="hatch-chat-groupable-bubble"]')]
            .filter(b => /hatch-agent-bubble-bg/.test(b.className || '')).length;
        })()`, 5000).catch(() => 0))

        if (Date.now() >= deadline) throw new Error('Muse 任务准备超时，未发送请求')
        const sent = await sendPrompt(page, wirePrompt, signal)
        if (!sent) throw new Error('Muse 提示词发送未获确认，已停止等待')

        const startedAt = Date.now()
        let stableSrc = ''
        let stableCount = 0
        let lastText = ''
        let textStableCount = 0
        let chosen = null

        while (Date.now() < deadline) {
          await sleep(800, signal)
          await scrollBottom(page)
          const atts = await page.evaluate(ATT_EXTRACT_JS, 8000).catch(() => [])
          const picked = selectMuseAttachment(atts, expect, baselineSources)
          if (picked) {
            if ((picked.w > 0 && picked.h > 0) || (picked.selectedSrc === stableSrc && stableCount >= 1)) {
              chosen = picked
              break
            }
            if (picked.selectedSrc === stableSrc) stableCount += 1
            else {
              stableSrc = picked.selectedSrc
              stableCount = 0
            }
          }

          const elapsedSec = (Date.now() - startedAt) / 1000
          if (typeof onProgress === 'function') {
            onProgress(Math.min(92, Math.round(20 + elapsedSec * (expect === 'video' ? 0.6 : 1.5))))
          }

          const st = await page.evaluate(`(() => {
            const bs = [...document.querySelectorAll('div[class*="hatch-chat-groupable-bubble"]')]
              .filter(b => /hatch-agent-bubble-bg/.test(b.className || ''));
            const txt = bs.length ? (bs[bs.length - 1].innerText || '').trim() : '';
            const stop = !!(document.querySelector('[data-testid="hatch-composer-stop-button"]')
              || document.querySelector('button[aria-label*="Stop" i]')
              || document.querySelector('button[aria-label*="停止"]'));
            const skeleton = !!(document.querySelector('[data-testid^="hatch-chat-attachment-presentation-"][aria-busy="true"]')
              || document.querySelector('[data-testid^="hatch-chat-attachment-presentation-"] [aria-busy="true"]')
              || document.querySelector('[data-testid^="hatch-chat-attachment-presentation-"] [data-slot="skeleton"]'));
            const tail = document.body ? (document.body.innerText || '').slice(-700) : '';
            return { cnt: bs.length, txt, stop, skeleton, tail };
          })()`, 6000).catch(() => ({ cnt: baseAgentCnt, txt: '', stop: false, skeleton: false, tail: '' }))

          if (/额度不足|积分不足|out of credits|达到上限|token limit/i.test(st.tail || '')) {
            store?.markAccountStatus?.(acc.id, { ok: false, note: 'Muse 账号额度不足' })
            throw new Error('当前 Muse 账号额度不足，已自动避开该号')
          }
          if (elapsedSec > 30 && st.cnt <= baseAgentCnt && /Still sending|Delivery not confirmed|正在发送|未确认送达/i.test(st.tail || '')) {
            throw new Error('Muse 消息未成功送达后端（Still sending），请稍后重试')
          }
          if (st.cnt > baseAgentCnt && st.txt && !st.stop && !st.skeleton && atts.length <= attsBefore.length) {
            const looksMediaReport = /\.(?:webp|png|jpe?g|mp4|webm)|imagine_media|generated\s+.*image|artifact/i.test(st.txt)
            if (!looksMediaReport) {
              if (st.txt === lastText) textStableCount += 1
              else { lastText = st.txt; textStableCount = 0 }
              if (textStableCount >= 14 && elapsedSec > 8) {
                throw new Error(`Muse 未生成${expect === 'video' ? '视频' : '图片'}，仅返回文本: ${st.txt.slice(0, 120)}`)
              }
            } else {
              textStableCount = 0
            }
          } else {
            textStableCount = 0
          }
        }

        if (!chosen) {
          throw new Error(`Muse 等待${expect === 'video' ? '视频' : '图片'}生成超时（${Math.round(budget / 1000)}s）`)
        }

        await syncCookiesBack(acc.id)

        const dir = outputDir || mediaOutputDir || defaultMediaDir()
        mkdirSync(dir, { recursive: true })
        let localPath = ''
        let mime = ''
        let bytes = 0
        let ext = ''
        let via = 'muse-blob'

        try {
          const extracted = await extractBytesFromPage(page, chosen.selectedSrc, 4, signal)
          ext = pickMediaExtension(extracted.mime, extracted.url, extracted.buffer, expect)
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const hash = createHash('sha256').update(extracted.buffer).digest('hex').slice(0, 8)
          const filename = `muse-${expect === 'video' ? 'vid' : 'img'}-${stamp}-${hash}.${ext}`
          localPath = join(dir, filename)
          writeFileSync(localPath, extracted.buffer)
          mime = extracted.mime
          bytes = extracted.buffer.length
        } catch {
          const dlPath = await downloadFallback(page, chosen.selectedSrc, 120_000, signal)
          if (!dlPath) throw new Error('Muse 已生成结果但无法取回本地文件')
          const rawBuf = readFileSync(dlPath)
          ext = pickMediaExtension('', dlPath, rawBuf, expect)
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const hash = createHash('sha256').update(rawBuf).digest('hex').slice(0, 8)
          const filename = `muse-${expect === 'video' ? 'vid' : 'img'}-${stamp}-${hash}.${ext}`
          localPath = join(dir, filename)
          renameSync(dlPath, localPath)
          bytes = rawBuf.length
          via = 'muse-download'
        }

        const isVidExt = ['mp4', 'webm', 'mov'].includes(ext)
        if (expect === 'video' && !isVidExt) {
          throw new Error(`Muse 期望生成视频，但取回产物为图片 (.${ext})，已拦截交付`)
        }

        const useEphemeral = params.ephemeral !== undefined ? params.ephemeral !== false : ephemeral !== false
        if (useEphemeral) {
          const curPath = await page.evaluate('window.location.pathname || ""', 3000).catch(() => '')
          const m = typeof curPath === 'string' ? curPath.match(/^\/thread\/([0-9a-f-]{16,})/i) : null
          if (m?.[1]) {
            await hatchClient.cleanupAccountSession(acc.id, m[1]).catch(() => {})
          }
        }

        const fileUrl = `file://${localPath.replace(/\\/g, '/')}`
        const item = {
          kind: expect,
          url: fileUrl,
          localPath,
          bytes,
          ext,
        }
        return {
          ok: true,
          kind: expect,
          via,
          model: expect === 'video' ? 'muse-video' : 'muse-image',
          items: [item],
          localPaths: [localPath],
          urls: [fileUrl],
          localPath,
          url: fileUrl,
          bytes,
          ext,
          mime,
          summary: `${expect === 'video' ? 'Muse 视频' : 'Muse 图片'}已保存: "${localPath}"`,
        }
      }))
    },

    /**
     * Muse Spark 流式文本对话（用于 DSH 选择器或 OpenAI/Anthropic 网关的 `muse-spark`）。
     * @param {object} opts - `{ messages, system, signal, timeoutMs }`。
     */
    async *streamChat({
      model,
      messages = [],
      system = '',
      tools,
      toolChoice,
      reasoningEffort,
      maxTokens,
      temperature,
      topP,
      signal,
      timeoutMs,
      ephemeral: callEphemeral,
    } = {}) {
      // 优先走 Meta Model API 纯无状态直连（https://api.meta.ai/v1，零对话框 + 原生工具调用 + 思考链）
      if (directClient?.isReady?.()) {
        yield* directClient.streamChat({
          model: model || 'muse-spark',
          messages,
          system,
          tools,
          toolChoice,
          reasoningEffort,
          maxTokens,
          temperature,
          topP,
          signal,
          timeoutMs,
        })
        return
      }
      if (isMuseDirectOnlyModel(model)) {
        throw new Error(`模型 ${model} 需要 Muse 纯模型直连凭据（零对话框）。请在 DSH 设置页 ->「Muse 引擎」点击「OAuth 一键授权直连」或填入 LLM|... 密钥。`)
      }
      // 降级：未配置直连密钥时走 muse.ai Hatch 无痕通道（彻底剥离宿主 system / 人格预设）
      const promptParts = []
      const attachments = []
      for (const m of messages) {
        if (!m || m.role === 'system' || m.role === 'developer') continue
        const rawSegments = typeof m?.content === 'string'
          ? [m.content]
          : Array.isArray(m?.content)
            ? m.content.filter(b => b?.type === 'text' || b?.type === 'input_text').map(b => b.text ?? '')
            : []
        const cleaned = rawSegments.map(cleanMuseText).filter(Boolean).join('\n').trim()
        if (cleaned) {
          const formatted = m.role === 'assistant' ? `Assistant: ${cleaned}` : cleaned
          if (promptParts[promptParts.length - 1] !== formatted) promptParts.push(formatted)
        }
        if (m.role === 'user' && Array.isArray(m?.content)) {
          for (const b of m.content) {
            if (b?.type === 'image_url') {
              const u = typeof b.image_url === 'string' ? b.image_url : b.image_url?.url
              if (u) attachments.push(u)
            } else if (b?.type === 'image' && b.source?.data) {
              attachments.push(`data:${b.source.media_type || 'image/png'};base64,${b.source.data}`)
            }
          }
        }
      }
      const prompt = promptParts.join('\n\n').trim() || '你好'
      if (transport !== 'cdp') {
        yield* hatchClient.streamChat({
          prompt,
          attachments,
          signal,
          timeoutMs,
          ...(callEphemeral !== undefined ? { ephemeral: callEphemeral !== false } : {}),
        })
        return
      }

      let streamResult
      await runExclusive(() => runWithFailover(async acc => {
        const page = await ensureAccountPage(acc, signal)
        await resetThread(page, { forChat: true }, signal)
        const baseCnt = Number(await page.evaluate(`(() => {
          return [...document.querySelectorAll('div[class*="hatch-chat-groupable-bubble"]')]
            .filter(b => /hatch-agent-bubble-bg/.test(b.className || '') && ((b.innerText || '').trim().length > 0)).length;
        })()`, 5000).catch(() => 0))

        const sent = await sendPrompt(page, prompt, signal)
        if (!sent) throw new Error('Muse 对话消息发送未确认')

        const deadline = Date.now() + (timeoutMs ?? chatTimeoutMs)
        let lastText = ''
        let emptyStop = 0
        const collected = []
        while (Date.now() < deadline) {
          await sleep(180, signal)
          const st = await page.evaluate(`(() => {
            const scope = document.querySelector('main,[class*="chat-scroll"],[class*="hatch-chat-scroll"]') || document.body;
            const bs = [...scope.querySelectorAll('div[class*="hatch-chat-groupable-bubble"]')]
              .filter(b => /hatch-agent-bubble-bg/.test(b.className || ''));
            const nonEmpty = bs.filter(b => ((b.innerText || '').trim().length > 0));
            const txt = nonEmpty.length ? (nonEmpty[nonEmpty.length - 1].innerText || '').trim() : '';
            const stop = !!(document.querySelector('[data-testid="hatch-composer-stop-button"]')
              || document.querySelector('button[aria-label*="Stop" i]')
              || document.querySelector('button[aria-label*="停止"]'));
            return { cnt: nonEmpty.length, txt, stop };
          })()`, 6000).catch(() => ({ cnt: baseCnt, txt: lastText, stop: true }))

          if (st.cnt > baseCnt && st.txt && st.txt.length > lastText.length) {
            const delta = st.txt.slice(lastText.length)
            lastText = st.txt
            collected.push(delta)
          }
          if (!st.stop && st.cnt > baseCnt && lastText) {
            emptyStop += 1
            if (emptyStop >= 2) break
          } else {
            emptyStop = 0
          }
        }
        await syncCookiesBack(acc.id)
        const useEphemeral = callEphemeral !== undefined ? callEphemeral !== false : ephemeral !== false
        if (useEphemeral) {
          const curPath = await page.evaluate('window.location.pathname || ""', 3000).catch(() => '')
          const m = typeof curPath === 'string' ? curPath.match(/^\/thread\/([0-9a-f-]{16,})/i) : null
          if (m?.[1]) {
            await hatchClient.cleanupAccountSession(acc.id, m[1]).catch(() => {})
          }
        }
        streamResult = collected.join('')
      }))

      if (streamResult) yield { type: 'text', text: streamResult }
      yield { type: 'finish', reason: 'stop', text: streamResult || '' }
    },

    async chatOnce(opts) {
      let text = ''
      let thinking = ''
      let toolCalls = []
      let usage = null
      for await (const chunk of this.streamChat(opts)) {
        if (chunk.type === 'text' && chunk.text) text += chunk.text
        else if (chunk.type === 'think' && chunk.text) thinking += chunk.text
        else if (chunk.type === 'tool-calls' && Array.isArray(chunk.calls)) toolCalls = toolCalls.concat(chunk.calls)
        else if (chunk.type === 'meta' && chunk.usage) usage = chunk.usage
      }
      return {
        text,
        thinking,
        toolCalls,
        usage,
        model: opts?.model || 'muse-spark',
        media: [],
        notes: [],
      }
    },

    directClient,

    isDirectReady() {
      return Boolean(directClient?.isReady?.())
    },

    isAnyReady() {
      return Boolean(directClient?.isReady?.() || store?.listAccounts?.().some(a => a.enabled && a.essentialOk))
    },

    listDirectModels(listOpts) {
      return directClient.listModels(listOpts)
    },

    cleanupAccountThreads(accountId, cleanupOpts) {
      return hatchClient.cleanupAccountThreads(accountId, cleanupOpts)
    },

    async close() {
      await hatchClient.close()
      await closePage()
      if (browserCdp) {
        try { browserCdp.close() } catch { /* ignore */ }
        browserCdp = null
      }
      if (proc) {
        try { proc.kill() } catch { /* ignore */ }
        proc = null
      }
    },
  }
}

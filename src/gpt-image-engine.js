/**
 * 第三生图引擎：`gpt-image`（OpenAI 兼容生图 API + 本机已登录 ChatGPT 浏览器标签页双模引擎）。
 *
 * 设计原则：
 * - 零第三方依赖，纯 Node 内置模块；
 * - 模式 1（`api`，推荐）：对接任意 OpenAI 兼容 `/images/generations` 端点（官方 `gpt-image-1` / `dall-e-3`、
 *   魔搭 / SiliconFlow / 本机 Flux / SD 网关等），支持 `b64_json` 与 `url` 落盘；
 * - 模式 2（`browser`）：复用用户本机已登录且已自行完成校验的 ChatGPT 浏览器标签页（通过本机 CDP 端口）；
 *   若检测到 Cloudflare / Turnstile / 人机验证页或未登录墙，立即停止并提示用户在浏览器手动完成，
 *   绝不尝试计算 PoW 或绕过任何反机器人验证。
 *
 * @module src/gpt-image-engine.js
 */
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { defaultMediaDir, detectMediaExtension, downloadMediaToLocal } from './media.js'
import { sanitizeUpstreamSnippet } from './hardening.js'
import { CdpClient, listTargets } from './checkin.js'

export const GPT_CONFIG_SCHEMA = 'doubao-signin/gpt-image-config/v1'

/** 配置文件落盘路径（`<DSH_HOME>/doubao-signin/gpt-image.json`）。 */
export function defaultGptConfigPath(env = process.env) {
  return join(env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'gpt-image.json')
}

function sizeForAspectRatio(ratio) {
  const r = String(ratio ?? '').trim()
  if (r === '16:9') return '1536x1024'
  if (r === '9:16') return '1024x1536'
  if (r === '4:3') return '1536x1024'
  if (r === '3:4') return '1024x1536'
  return '1024x1024'
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new Error('已取消')); return }
    const t = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => { clearTimeout(t); reject(signal.reason || new Error('已取消')) }
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

/**
 * 创建第三生图引擎控制器（供 `media-jobs`、网关 `/v1/images/generations`、MCP 与设置面板共用）。
 * @param {object} [opts] - `{ configPath, initialConfig, fetchImpl, mediaOutputDir }`。
 * @returns {object} `{ getStatus, getConfig, saveConfig, isReady, generateImage }`。
 */
export function createGptImageEngine(opts = {}) {
  const {
    configPath = process.env.NODE_TEST_CONTEXT ? '' : defaultGptConfigPath(),
    initialConfig = {},
    fetchImpl = fetch,
    mediaOutputDir,
  } = opts

  let memoryConfig = null
  const loadConfig = () => {
    let disk = {}
    if (configPath && existsSync(configPath)) {
      try { chmodSync(configPath, 0o600) } catch { /* ignore */ }
      try {
        disk = JSON.parse(readFileSync(configPath, 'utf8')) || {}
      } catch {
        disk = {}
      }
    } else if (!configPath && memoryConfig) {
      disk = memoryConfig
    }
    const baseUrl = String(
      disk.baseUrl
      ?? initialConfig.gptImageBaseUrl
      ?? process.env.DOUBAO_GPT_IMAGE_BASE_URL
      ?? '',
    ).trim().replace(/\/+$/, '')
    const apiKey = String(
      disk.apiKey
      ?? initialConfig.gptImageApiKey
      ?? process.env.DOUBAO_GPT_IMAGE_API_KEY
      ?? process.env.OPENAI_API_KEY
      ?? '',
    ).trim()
    const model = String(
      disk.model
      ?? initialConfig.gptImageModel
      ?? process.env.DOUBAO_GPT_IMAGE_MODEL
      ?? 'gpt-image-1',
    ).trim() || 'gpt-image-1'
    const mode = disk.mode === 'browser' || (!baseUrl && initialConfig.gptImageMode === 'browser')
      ? 'browser'
      : 'api'
    const cdpPort = Number(disk.cdpPort ?? initialConfig.gptImageCdpPort ?? 9222) || 9222
    const enabled = disk.enabled !== false && initialConfig.gptImageEnabled !== false
    return { mode, baseUrl, apiKey, model, cdpPort, enabled }
  }

  const saveConfig = patch => {
    const cur = loadConfig()
    const next = {
      schema: GPT_CONFIG_SCHEMA,
      updatedAt: new Date().toISOString(),
      mode: patch?.mode === 'browser' ? 'browser' : (patch?.mode === 'api' ? 'api' : cur.mode),
      baseUrl: patch?.baseUrl !== undefined ? String(patch.baseUrl ?? '').trim().replace(/\/+$/, '') : cur.baseUrl,
      // 切换 baseUrl 时若未显式提供新 apiKey，清空旧 key，防止凭据泄露到新端点
      apiKey: patch?.apiKey !== undefined
        ? String(patch.apiKey ?? '').trim()
        : (patch?.baseUrl !== undefined && String(patch.baseUrl ?? '').trim().replace(/\/+$/, '') !== cur.baseUrl ? '' : cur.apiKey),
      model: patch?.model !== undefined ? (String(patch.model ?? '').trim() || 'gpt-image-1') : cur.model,
      cdpPort: patch?.cdpPort !== undefined ? (Number(patch.cdpPort) || 9222) : cur.cdpPort,
      enabled: patch?.enabled !== undefined ? patch.enabled !== false : cur.enabled,
    }
    memoryConfig = next
    if (configPath) {
      mkdirSync(dirname(configPath), { recursive: true })
      writeFileSync(configPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
      try { chmodSync(configPath, 0o600) } catch { /* ignore */ }
    }
    return getStatus()
  }

  const isReady = () => {
    const cfg = loadConfig()
    if (!cfg.enabled) return false
    if (cfg.mode === 'api') return Boolean(cfg.baseUrl)
    return cfg.cdpPort > 0
  }

  const getStatus = () => {
    const cfg = loadConfig()
    return {
      ok: true,
      ready: isReady(),
      enabled: cfg.enabled,
      mode: cfg.mode,
      baseUrl: cfg.baseUrl,
      hasApiKey: Boolean(cfg.apiKey),
      model: cfg.model,
      cdpPort: cfg.cdpPort,
    }
  }

  async function generateViaApi(cfg, params) {
    if (!cfg.baseUrl) {
      throw new Error('gpt-image 尚未配置端点：请在设置页或 /ui 控制台填写 OpenAI 兼容生图 Base URL（或切到本机已登录浏览器模式）。')
    }
    const endpoint = cfg.baseUrl.endsWith('/images/generations')
      ? cfg.baseUrl
      : `${cfg.baseUrl}/images/generations`
    if (cfg.apiKey) {
      let u
      try { u = new URL(endpoint) } catch { throw new Error(`gpt-image baseUrl 无效: ${cfg.baseUrl}`) }
      const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
      const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1'
      if (u.protocol !== 'https:' && !isLoopback) {
        throw new Error(`安全拦截：gpt-image baseUrl 非 HTTPS（${u.protocol}//${u.hostname}），拒绝携带 Bearer API Key 发送明文请求`)
      }
    }
    const headers = {
      'content-type': 'application/json',
      ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
    }
    const size = params.size || sizeForAspectRatio(params.aspectRatio)
    const count = Math.max(1, Math.min(4, Number(params.count ?? 1) || 1))
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        prompt: params.prompt,
        n: count,
        size,
        response_format: 'b64_json',
      }),
      signal: params.signal ?? AbortSignal.timeout(params.timeoutMs ?? 120_000),
    })
    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(`gpt-image 端点返回 HTTP ${res.status}: ${sanitizeUpstreamSnippet(errBody, 240) || '请求失败'}`)
    }
    const json = await res.json()
    const rows = Array.isArray(json?.data) ? json.data : []
    if (!rows.length) throw new Error('gpt-image 端点未返回任何图片数据。')

    const dir = params.outputDir || mediaOutputDir || defaultMediaDir()
    mkdirSync(dir, { recursive: true })
    const items = []
    for (const row of rows) {
      if (row?.b64_json) {
        const buf = Buffer.from(row.b64_json, 'base64')
        const ext = detectMediaExtension(buf, 'png')
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8)
        const localPath = join(dir, `gpt-img-${stamp}-${hash}.${ext}`)
        writeFileSync(localPath, buf)
        items.push({
          kind: 'image',
          url: `file://${localPath.replace(/\\/g, '/')}`,
          localPath,
          bytes: buf.length,
          ext,
          engine: 'gpt-image',
        })
      } else if (row?.url) {
        if (params.download !== false) {
          const saved = await downloadMediaToLocal(row.url, {
            outputDir: dir,
            prefix: 'gpt-img',
            expectedKind: 'image',
            signal: params.signal,
          }).catch(() => null)
          items.push({
            kind: 'image',
            url: row.url,
            ...(saved?.path ? { localPath: saved.path, bytes: saved.bytes, ext: saved.ext } : {}),
            engine: 'gpt-image',
          })
        } else {
          items.push({ kind: 'image', url: row.url, engine: 'gpt-image' })
        }
      }
    }
    if (!items.length) throw new Error('未能从 gpt-image 响应中提取可用图片。')
    return {
      ok: true,
      via: 'gpt-api',
      model: cfg.model,
      items,
      localPaths: items.map(i => i.localPath).filter(Boolean),
      urls: items.map(i => i.url).filter(Boolean),
      summary: items.map((it, idx) => `GPT 图片 ${idx + 1}: "${it.localPath || it.url}"`).join('\n'),
    }
  }

  async function generateViaLoggedInBrowser(cfg, params) {
    const targets = await listTargets(cfg.cdpPort).catch(() => [])
    const tab = targets.find(t => t.type === 'page' && /https:\/\/chatgpt\.com/i.test(String(t.url || '')) && t.webSocketDebuggerUrl)
    if (!tab) {
      throw new Error(`未在本机调试端口 ${cfg.cdpPort} 找到已登录的 chatgpt.com 标签页。请先在浏览器打开并登录 chatgpt.com，或改用 OpenAI 兼容 API 模式。`)
    }
    const cdp = new CdpClient(tab.webSocketDebuggerUrl)
    await cdp.connect()
    try {
      const checkRes = await cdp.call('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const txt = (document.body?.innerText || '').slice(0, 1500);
          const hasChallenge = /verify you are human|just a moment|cloudflare|turnstile/i.test(txt)
            || Boolean(document.querySelector('iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"]'));
          const hasLogin = Boolean(document.querySelector('button[data-testid="login-button"]')) || /Log in|Sign up/i.test(document.title || '');
          const composer = document.querySelector('#prompt-textarea, textarea[data-id], div[contenteditable="true"][id="prompt-textarea"]');
          return JSON.stringify({ hasChallenge, hasLogin, hasComposer: Boolean(composer) });
        })()`,
      })
      const st = checkRes?.result?.value ? JSON.parse(checkRes.result.value) : {}
      if (st.hasChallenge) {
        throw new Error('检测到 ChatGPT 页面出现人机验证 / Cloudflare Turnstile，请先在浏览器窗口手动完成验证后重试（本插件不绕过人机校验）。')
      }
      if (st.hasLogin || !st.hasComposer) {
        throw new Error('当前 chatgpt.com 标签页尚未登录或输入框未就绪，请先在浏览器内登录后重试。')
      }

      const beforeImgsRes = await cdp.call('Runtime.evaluate', {
        returnByValue: true,
        expression: `JSON.stringify([...document.querySelectorAll('img[src*="oaiusercontent"], img[src*="backend-api/estuary"]')].map(i => i.src))`,
      })
      const beforeSet = new Set(beforeImgsRes?.result?.value ? JSON.parse(beforeImgsRes.result.value) : [])

      const promptText = `Create an image: ${String(params.prompt || '').trim()}${params.aspectRatio ? ` (aspect ratio ${params.aspectRatio})` : ''}`
      await cdp.call('Runtime.evaluate', {
        returnByValue: true,
        expression: `((text) => {
          const el = document.querySelector('#prompt-textarea, div[contenteditable="true"][id="prompt-textarea"], textarea');
          if (!el) return false;
          el.focus();
          if (el.tagName === 'TEXTAREA') {
            el.value = text;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            el.textContent = text;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
          }
          setTimeout(() => {
            const btn = document.querySelector('button[data-testid="send-button"], button[aria-label*="Send" i]');
            if (btn && !btn.disabled) btn.click();
          }, 150);
          return true;
        })(${JSON.stringify(promptText)})`,
      })

      const deadline = Date.now() + (params.timeoutMs ?? 150_000)
      let foundUrl = ''
      while (Date.now() < deadline) {
        await sleep(2000, params.signal)
        const pollRes = await cdp.call('Runtime.evaluate', {
          returnByValue: true,
          expression: `(() => {
            const txt = (document.body?.innerText || '').slice(0, 1200);
            if (/verify you are human|just a moment/i.test(txt)) return JSON.stringify({ challenge: true });
            const imgs = [...document.querySelectorAll('img[src*="oaiusercontent"], img[src*="backend-api/estuary"]')]
              .filter(i => i.complete && i.naturalWidth >= 256)
              .map(i => i.src);
            return JSON.stringify({ imgs });
          })()`,
        }).catch(() => null)
        const parsed = pollRes?.result?.value ? JSON.parse(pollRes.result.value) : {}
        if (parsed.challenge) {
          throw new Error('生成过程中 ChatGPT 页面触发人机验证，请在浏览器手动处理后重试。')
        }
        const fresh = (parsed.imgs || []).find(u => u && !beforeSet.has(u))
        if (fresh) { foundUrl = fresh; break }
      }
      if (!foundUrl) throw new Error('等待 ChatGPT 页面生成图片超时。')

      const dir = params.outputDir || mediaOutputDir || defaultMediaDir()
      const saved = await downloadMediaToLocal(foundUrl, {
        outputDir: dir,
        prefix: 'gpt-img',
        expectedKind: 'image',
        signal: params.signal,
      }).catch(() => null)
      const item = {
        kind: 'image',
        url: saved?.path ? `file://${saved.path.replace(/\\/g, '/')}` : foundUrl,
        ...(saved?.path ? { localPath: saved.path, bytes: saved.bytes, ext: saved.ext } : {}),
        engine: 'gpt-image',
      }
      return {
        ok: true,
        via: 'gpt-browser',
        model: 'gpt-image',
        items: [item],
        localPaths: item.localPath ? [item.localPath] : [],
        urls: [item.url],
        summary: `GPT 图片已保存: "${item.localPath || item.url}"`,
      }
    } finally {
      try { cdp.close() } catch { /* ignore */ }
    }
  }

  async function generateImage(params = {}) {
    const cfg = loadConfig()
    if (!cfg.enabled) throw new Error('gpt-image 引擎已在配置中停用。')
    if (params.dryRun === true) {
      return {
        ok: true,
        dryRun: true,
        via: cfg.mode === 'browser' ? 'gpt-browser' : 'gpt-api',
        model: cfg.mode === 'browser' ? 'gpt-image' : cfg.model,
        items: [],
        localPaths: [],
        urls: [],
        summary: `[dryRun 预检] 将通过 gpt-image（模式: ${cfg.mode}，模型: ${cfg.model}）生成图片：${String(params.prompt || '').trim()}`,
      }
    }
    if (cfg.mode === 'browser') return generateViaLoggedInBrowser(cfg, params)
    return generateViaApi(cfg, params)
  }

  return {
    getStatus,
    getConfig: loadConfig,
    saveConfig,
    isReady,
    generateImage,
  }
}

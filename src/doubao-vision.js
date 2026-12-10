/**
 * 零成本「豆包之眼」免费视觉理解模块（`doubao_vision`）。
 *
 * 让纯文本模型（如 DeepSeek 文本模型 / 无视觉 API Key 的客户端）直接复用已登录的豆包或 Muse 网页会话免费看图：
 * - 支持单图 / 多图输入（本地绝对路径、`data:image/...` Base64、`http(s)://` 图片直链）；
 * - 内置 5 种高频识图预设：`general`（通用识图）、`ocr`（高精度文字/表格提取）、`ui`（界面布局与视觉审查）、
 *   `debug`（报错截图/日志诊断）、`diff`（多图差异对比）；
 * - 默认开启无痕模式（`ephemeral: true`），不污染用户豆包对话列表；
 * - 支持 `dryRun: true` 只做输入校验与提示词预检，不发远端请求。
 *
 * @module src/doubao-vision.js
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readSync, closeSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { isMuseModel } from './protocol.js'
import { MAX_UPLOAD_MEDIA_BYTES, sniffImageMagic } from './upload.js'

const VISION_CACHE_MAX = 64
const VISION_CACHE_TTL_MS = 24 * 3600_000
const memoryVisionCache = new Map()

/** 默认视觉哈希缓存文件路径。 */
export function visionCachePath(env = process.env) {
  return join(env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'vision-cache.json')
}

/** 内置识图模式预设提示词。 */
export const VISION_MODES = Object.freeze({
  general: {
    id: 'general',
    label: '通用识图',
    systemHint: '请准确、客观、结构化地描述图片中的核心内容、主体细节、文字信息和关键场景要素。只陈述画面中可见的事实，不要臆测画面外的细节。',
  },
  ocr: {
    id: 'ocr',
    label: '高精度文字与表格提取',
    systemHint: '请逐字逐行高精度提取图片中的所有可见文字、数字、代码或表格内容，严格保持原始排版、大小写、标点与层级结构；如有表格请用 Markdown 表格输出，无法辨认处标注 [模糊]。',
  },
  ui: {
    id: 'ui',
    label: 'UI / 视觉审查',
    systemHint: '请以资深 UI/前端工程师视角审查界面截图：指出页面结构、核心文案、交互元素、视觉层级，并重点排查布局错位、文字截断/溢出、对比度不足、间距失衡或状态异常等问题，给出具体可落地的修复建议。',
  },
  debug: {
    id: 'debug',
    label: '报错截图 / 终端日志诊断',
    systemHint: '请先完整提取截图中的报错信息、错误码、堆栈路径、命令行上下文或高亮状态，再按「1. 错误摘要 2. 可能根因（按概率排序）3. 具体排查与修复步骤」给出清晰诊断。',
  },
  diff: {
    id: 'diff',
    label: '多图差异对比',
    systemHint: '请按顺序逐项对比上传的多张图片：列出它们在主体内容、文案、布局、配色、细节与状态上的具体差异（按「相同点 / 关键差异清单 / 综合结论」输出）。',
  },
  reverse_prompt: {
    id: 'reverse_prompt',
    label: '反推生图提示词',
    systemHint: '你是资深 AI 绘画与电影分镜提示词专家。请仔细分析图片的主体造型、构图景别、镜头语言、光线方向、色彩基调、材质细节与艺术风格，直接输出一段高质量、可直接用于 Seedream / Muse 复刻二创的中文提示词正文（不要加多余开场白或解释）。',
  },
  translate: {
    id: 'translate',
    label: '图片文字精准翻译',
    systemHint: '请先完整识别图片中的所有可见文字，再按原排版层级精准翻译为自然流畅的中文（若图片文字本身以中文为主，则翻译为地道英文）。对于界面按钮、专有名词、代码或数字请保留原格式与准确含义。',
  },
  extract_json: {
    id: 'extract_json',
    label: '结构化提取 JSON',
    systemHint: '请将图片中的表格、单据、配置面板、指标卡片或清单信息精准提取为严格合法的 JSON（使用 ```json 代码块包裹），字段名清晰简洁，数值与日期保留原精度，无法辨认的值填 null，不要输出多余闲聊。',
  },
})

/**
 * 基于图片内容字节（本地文件 / Base64）或 URL 加上模式/问题/模型计算确定性 SHA-256 缓存键。
 * @param {object} opts - `{ images, mode, prompt, model }`。
 * @returns {string} 64 位 hex 哈希键。
 */
export function computeVisionCacheKey({ images = [], mode = 'general', prompt = '', model = 'doubao' } = {}) {
  const hash = createHash('sha256')
  hash.update(`mode=${mode}\nmodel=${model}\nprompt=${String(prompt || '').trim()}\n`)
  for (const img of images) {
    const s = String(img || '').trim()
    if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(s) || /^https?:\/\//i.test(s)) {
      hash.update('str:' + s + '\n')
    } else if (s && existsSync(s)) {
      try {
        hash.update('file:')
        hash.update(readFileSync(s))
        hash.update('\n')
      } catch {
        hash.update('path:' + s + '\n')
      }
    } else {
      hash.update('raw:' + s + '\n')
    }
  }
  return hash.digest('hex')
}

function readDiskVisionCache(cacheFile) {
  if (!cacheFile || !existsSync(cacheFile)) return {}
  try {
    const parsed = JSON.parse(readFileSync(cacheFile, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeDiskVisionCache(cacheFile, mapObj) {
  if (!cacheFile) return
  try {
    const entries = Object.entries(mapObj)
      .filter(([, v]) => v && typeof v.at === 'number')
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, VISION_CACHE_MAX)
    mkdirSync(dirname(cacheFile), { recursive: true })
    writeFileSync(cacheFile, JSON.stringify(Object.fromEntries(entries), null, 2), 'utf8')
  } catch { /* ignore */ }
}

function getCachedVision(key, cacheFile, nowMs = Date.now()) {
  const mem = memoryVisionCache.get(key)
  if (mem && nowMs - mem.at < VISION_CACHE_TTL_MS) return mem.result
  if (!cacheFile) return null
  const disk = readDiskVisionCache(cacheFile)
  const hit = disk[key]
  if (hit && nowMs - Number(hit.at || 0) < VISION_CACHE_TTL_MS && hit.result) {
    memoryVisionCache.set(key, { at: hit.at, result: hit.result })
    return hit.result
  }
  return null
}

function setCachedVision(key, result, cacheFile, nowMs = Date.now()) {
  if (memoryVisionCache.size >= VISION_CACHE_MAX) {
    const oldest = memoryVisionCache.keys().next().value
    if (oldest) memoryVisionCache.delete(oldest)
  }
  memoryVisionCache.set(key, { at: nowMs, result })
  if (!cacheFile) return
  const disk = readDiskVisionCache(cacheFile)
  disk[key] = { at: nowMs, result }
  writeDiskVisionCache(cacheFile, disk)
}

/** 清空内存视觉缓存（供测试或用户手动刷新）。 */
export function clearVisionMemoryCache() {
  memoryVisionCache.clear()
}

/**
 * 读取视觉缓存统计摘要（只读，不含图片内容）。
 * @param {string} [cacheFile] - 磁盘缓存路径，默认 visionCachePath()。
 * @returns {{ memoryEntries: number, diskEntries: number, totalEntries: number, ttlHours: number }} 缓存统计。
 */
export function getVisionCacheStats(cacheFile = (process.env.NODE_TEST_CONTEXT ? '' : visionCachePath())) {
  const now = Date.now()
  let memValid = 0
  for (const [, v] of memoryVisionCache) {
    if (v && now - v.at < VISION_CACHE_TTL_MS) memValid += 1
  }
  const disk = readDiskVisionCache(cacheFile)
  let diskValid = 0
  for (const v of Object.values(disk)) {
    if (v && now - Number(v.at || 0) < VISION_CACHE_TTL_MS) diskValid += 1
  }
  return {
    memoryEntries: memValid,
    diskEntries: diskValid,
    totalEntries: Math.max(memValid, diskValid),
    ttlHours: Math.round(VISION_CACHE_TTL_MS / 3600_000),
  }
}

/**
 * 归一化图片输入列表（兼容单字符串、数组、换行分隔路径）。
 * @param {object} input - `{ image, images, imagePath, imagePaths }`。
 * @returns {string[]} 清洗去重后的图片源列表。
 */
export function normalizeVisionImages(input = {}) {
  const raw = []
  const pushItem = val => {
    if (!val) return
    if (Array.isArray(val)) {
      for (const x of val) pushItem(x)
      return
    }
    const str = String(val).trim()
    if (!str) return
    if (str.startsWith('data:image/')) {
      raw.push(str)
      return
    }
    if (str.includes('\n')) {
      for (const line of str.split(/\r?\n/)) {
        const t = line.trim()
        if (t) raw.push(t)
      }
      return
    }
    raw.push(str)
  }

  pushItem(input.images)
  pushItem(input.imagePaths)
  pushItem(input.image)
  pushItem(input.imagePath)

  const seen = new Set()
  const out = []
  for (const item of raw) {
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

/**
 * 校验单条图片来源是否有效（本地文件需存在且非空目录，`data:image/` 与 `http(s)://` 直接放行）。
 * @param {string} src - 图片源。
 * @returns {{ok: boolean, kind: 'data'|'url'|'file', error?: string}} 校验结果。
 */
export function validateVisionImageSource(src) {
  const s = String(src ?? '').trim()
  if (!s) return { ok: false, kind: 'file', error: '图片来源为空' }
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(s)) return { ok: true, kind: 'data' }
  if (/^https?:\/\//i.test(s)) return { ok: true, kind: 'url' }
  if (!existsSync(s)) return { ok: false, kind: 'file', error: `本地图片不存在: ${s}` }
  try {
    const st = statSync(s)
    if (!st.isFile()) return { ok: false, kind: 'file', error: `路径不是文件: ${s}` }
    if (st.size <= 0) return { ok: false, kind: 'file', error: `图片文件为空: ${s}` }
    if (st.size > MAX_UPLOAD_MEDIA_BYTES) {
      return { ok: false, kind: 'file', error: `图片体积超过 ${Math.round(MAX_UPLOAD_MEDIA_BYTES / 1024 / 1024)} MiB 上限: ${s}` }
    }
    const head = Buffer.alloc(16)
    const fd = openSync(s, 'r')
    try { readSync(fd, head, 0, 16, 0) } finally { closeSync(fd) }
    if (!sniffImageMagic(head)) {
      return { ok: false, kind: 'file', error: `安全拦截：${s} 不是有效的图片文件（魔数校验未通过）` }
    }
    return { ok: true, kind: 'file' }
  } catch (err) {
    return { ok: false, kind: 'file', error: `无法读取图片文件: ${err?.message ?? s}` }
  }
}

/**
 * 组装发送给豆包 / Muse 的视觉分析提示词。
 * @param {object} opts - `{ mode, prompt, question, imageCount }`。
 * @returns {{mode: string, text: string}} 规范化模式与提示词。
 */
export function buildVisionPrompt({ mode = 'general', prompt, question, imageCount = 1 } = {}) {
  const rawMode = String(mode ?? 'general').trim().toLowerCase()
  const preset = VISION_MODES[rawMode] ?? (imageCount > 1 && rawMode === 'auto' ? VISION_MODES.diff : VISION_MODES.general)
  const userQ = String(question ?? prompt ?? '').trim()
  const lines = []
  if (imageCount > 1) {
    lines.push(`我上传了 ${imageCount} 张图片，请结合全部图片进行分析。`)
  }
  lines.push(preset.systemHint)
  if (userQ) {
    lines.push(`\n用户具体问题 / 关注重点：\n${userQ}`)
  }
  return { mode: preset.id, text: lines.join('\n') }
}

/**
 * 执行一次零成本视觉理解调用（优先豆包引擎，传 `model: "muse-spark"` 时走 Muse）。
 * @param {object} deps - `{ engine, museEngine, defaultModel }`。
 * @param {object} args - `{ image, images, imagePath, imagePaths, prompt, question, mode, model, dryRun, timeoutMs, signal }`。
 * @returns {Promise<object>} 识图结果。
 */
export async function analyzeVision(deps = {}, args = {}) {
  const { engine, museEngine, defaultModel = 'doubao' } = deps
  const images = normalizeVisionImages(args)
  if (!images.length) {
    throw new Error('请至少提供 1 张图片（支持 imagePath / images 本地路径、data:image Base64 或 http(s) 链接）。')
  }
  if (images.length > 8) {
    throw new Error(`单次最多分析 8 张图片（当前传入 ${images.length} 张），请分批调用。`)
  }

  const invalid = []
  for (const img of images) {
    const check = validateVisionImageSource(img)
    if (!check.ok) invalid.push(check.error)
  }
  if (invalid.length) {
    throw new Error(invalid.join('；'))
  }

  const targetModel = String(args.model ?? '').trim() || defaultModel
  const useMuse = isMuseModel(targetModel)
  const { mode, text: visionPrompt } = buildVisionPrompt({
    mode: args.mode ?? (images.length > 1 && !args.mode ? 'general' : args.mode),
    prompt: args.prompt,
    question: args.question,
    imageCount: images.length,
  })

  const cacheFile = args.cachePath ?? (process.env.NODE_TEST_CONTEXT ? '' : visionCachePath())
  const allowCache = args.useCache !== false && args.noCache !== true && args.bypassCache !== true
  const cacheKey = computeVisionCacheKey({
    images,
    mode,
    prompt: args.question ?? args.prompt ?? '',
    model: targetModel,
  })

  if (args.dryRun === true) {
    return {
      ok: true,
      dryRun: true,
      mode,
      model: targetModel,
      via: useMuse ? 'muse' : 'doubao',
      imageCount: images.length,
      cacheKey: cacheKey.slice(0, 16),
      text: '',
      summary: `[dryRun 预检] 将通过${useMuse ? ' Muse ' : '豆包'}免费视觉链路（模式: ${mode}，模型: ${targetModel}）分析 ${images.length} 张图片。`,
    }
  }

  if (allowCache) {
    const cached = getCachedVision(cacheKey, cacheFile)
    if (cached) {
      return {
        ...cached,
        cached: true,
        cacheKey: cacheKey.slice(0, 16),
      }
    }
  }

  if (useMuse) {
    if (!museEngine || typeof museEngine.chatOnce !== 'function') {
      throw new Error('Muse 引擎尚未就绪，请先在设置页登录 Muse 账号或改用默认豆包引擎。')
    }
    const content = [
      { type: 'text', text: visionPrompt },
      ...images.map(url => ({ type: 'image_url', image_url: { url } })),
    ]
    const res = await museEngine.chatOnce({
      messages: [{ role: 'user', content }],
      timeoutMs: args.timeoutMs,
      signal: args.signal,
    })
    const answer = String(res?.text ?? '').trim()
    const out = {
      ok: Boolean(answer),
      cached: false,
      cacheKey: cacheKey.slice(0, 16),
      mode,
      model: res?.model || targetModel,
      via: 'muse',
      imageCount: images.length,
      text: answer,
      notes: res?.notes ?? [],
      summary: answer || 'Muse 视觉接口未返回文本内容。',
    }
    if (out.ok && allowCache) setCachedVision(cacheKey, out, cacheFile)
    return out
  }

  if (!engine || typeof engine.chatOnce !== 'function') {
    throw new Error('豆包引擎尚未就绪，请检查登录状态后重试。')
  }

  const res = await engine.chatOnce({
    model: targetModel,
    ephemeral: true,
    executionMode: 'cloud',
    messages: [{ role: 'user', content: visionPrompt }],
    referenceImages: images,
    timeoutMs: args.timeoutMs,
    signal: args.signal,
  })
  const answer = String(res?.text ?? '').trim()
  const out = {
    ok: Boolean(answer),
    cached: false,
    cacheKey: cacheKey.slice(0, 16),
    mode,
    model: res?.model || targetModel,
    via: 'doubao',
    imageCount: images.length,
    text: answer,
    thinking: res?.thinking || '',
    notes: res?.notes ?? [],
    ...(res?.requestId ? { requestId: res.requestId } : {}),
    summary: answer || '豆包视觉接口未返回文本内容。',
  }
  if (out.ok && allowCache) setCachedVision(cacheKey, out, cacheFile)
  return out
}

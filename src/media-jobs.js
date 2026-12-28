/**
 * 豆包专业生图 / 生视频媒体引擎与异步任务管理器。
 *
 * 为两类上层入口提供共享核心：
 * 1. DSH Agent 工具：`doubao_image` / `doubao_video` / `doubao_show_media`
 * 2. 本机 OpenAI 兼容网关：`/v1/images/generations`、`/v1/images/edits`、`/v1/videos`
 *
 * 特性：
 * - 四重消费保护：`dryRun` 预检、`allowSpend` / `allowVideoSpend` 开关、`minCreditsToKeep` 余额底线；
 * - 图像（`image_ori_raw` 无水印原图）与视频（`async_task` + `latest_messagelist`）自动下载落盘并按字节魔数修正后缀；
 * - 视频长任务支持 `waitGraceMs` 非阻塞返还 `jobId`、状态轮询、进度阶段更新与随时取消。
 *
 * @module src/media-jobs.js
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { isGptImageModel, isMuseModel } from './protocol.js'
import { defaultMediaDir, detectMediaExtension, downloadMediaToLocal, fetchVideoNoWatermarkUrl, mediaKindForPath } from './media.js'

const MAX_JOBS = 2000
const MAX_ASSETS = 100
const MAX_DAILY_DAYS = 14
const JOBS_SCHEMA = 'doubao-signin/media-jobs/v1'

/**
 * 默认创作任务与每日统计落盘路径（`<DSH_HOME>/doubao-signin/media-jobs.json`）。
 * @returns {string} 绝对路径。
 */
export function defaultJobsPath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'media-jobs.json')
}

function beijingDayKey(now = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now))
  } catch {
    return new Date(now + 8 * 3600_000).toISOString().slice(0, 10)
  }
}

/**
 * 内置视觉风格预设（MIT 理念借鉴自 dsh-doubao-image）：
 * 传入预设 ID（如 `cyberpunk`）、中文名（`赛博朋克`）或英文名时自动展开为高质量画面指导词；
 * 传入自定义风格字符串则原样保留。
 */
export const STYLE_PRESETS = Object.freeze([
  Object.freeze({ id: 'auto', labelZh: '智能匹配', labelEn: 'Auto', promptHint: '' }),
  Object.freeze({
    id: 'cinematic-cg',
    labelZh: '电影级 CG',
    labelEn: 'Cinematic CG',
    promptHint: '电影级 CG 渲染，极致光影质感，8K 超高清细节，Octane Render',
  }),
  Object.freeze({
    id: 'photorealistic',
    labelZh: '写实摄影',
    labelEn: 'Photorealistic',
    promptHint: '大师级写实摄影，自然景深，真实皮肤与材质纹理，徕卡镜头光学质感',
  }),
  Object.freeze({
    id: 'cyberpunk',
    labelZh: '赛博朋克',
    labelEn: 'Cyberpunk',
    promptHint: '赛博朋克霓虹未来主义，冷暖高对比光效，雨夜反射，未来科技感',
  }),
  Object.freeze({
    id: 'chinese-ink',
    labelZh: '国风水墨',
    labelEn: 'Chinese Ink',
    promptHint: '东方美学新国风水墨意境，留白构图，宣纸纹理，淡雅晕染',
  }),
  Object.freeze({
    id: 'anime',
    labelZh: '动漫二次元',
    labelEn: 'Anime Illustration',
    promptHint: '高品质新海诚/吉卜力动画电影风格，通透光感，细腻色彩与云层光影',
  }),
  Object.freeze({
    id: '3d-isometric',
    labelZh: '3D 微缩盲盒',
    labelEn: '3D Isometric C4D',
    promptHint: 'C4D + Blender 3D 盲盒潮玩渲染，柔和全局光照，磨砂亚克力与细腻粘土材质',
  }),
  Object.freeze({
    id: 'minimal-editorial',
    labelZh: '极简矢量插画',
    labelEn: 'Minimalist Editorial',
    promptHint: '现代极简扁平矢量插画，高级配色，几何构图，干净利落的设计感',
  }),
])

/**
 * 解析风格输入：匹配预设时展开为完整视觉描述；`auto` 返回空串；其他自定义文本原样保留。
 * @param {string|undefined} styleInput - 风格 ID / 标签 / 自定义描述。
 * @returns {string} 展开后的风格提示。
 */
export function resolveStyleHint(styleInput) {
  if (typeof styleInput !== 'string') return ''
  const trimmed = styleInput.trim()
  if (!trimmed || trimmed.toLowerCase() === 'auto') return ''
  const lower = trimmed.toLowerCase()
  const matched = STYLE_PRESETS.find(
    p => p.id.toLowerCase() === lower || p.labelZh === trimmed || p.labelEn.toLowerCase() === lower,
  )
  return matched ? matched.promptHint : trimmed
}

/**
 * 构造符合豆包 Seedream 技能触发规范的生图提示词。
 * @param {object} opts - `{ prompt, aspectRatio, style, negativePrompt }`。
 * @returns {string} 规范化生图文本。
 */
export function buildImagePromptText({ prompt, aspectRatio, style, negativePrompt } = {}) {
  const base = String(prompt ?? '').trim()
  const extras = []
  if (aspectRatio) extras.push(`比例 ${aspectRatio}`)
  const styleHint = resolveStyleHint(style)
  if (styleHint) extras.push(`风格：${styleHint}`)
  if (negativePrompt) extras.push(`避开：${String(negativePrompt).trim()}`)
  const body = extras.length ? `${base}（${extras.join('，')}）` : base
  if (/^\s*生成图片[:：]/.test(body)) return body
  return `生成图片：${body}`
}

/**
 * 构造豆包视频生成提示词（兼容文生视频、首帧图生视频与首尾帧过渡视频）。
 * @param {object} opts - `{ prompt, aspectRatio, duration, hasReferenceImage, hasEndFrame, style, negativePrompt }`。
 * @returns {string} 规范化视频生成文本。
 */
export function buildVideoPromptText({ prompt, aspectRatio, duration, hasReferenceImage, hasEndFrame = false, style, negativePrompt } = {}) {
  const base = String(prompt ?? '').trim()
  const extras = []
  if (hasReferenceImage && hasEndFrame) {
    extras.push('以第一张上传参考图作为视频首帧、第二张上传参考图作为视频尾帧，平滑自然完成首尾帧过渡并保持主体与场景连贯一致')
  } else if (hasReferenceImage) {
    extras.push('以上传参考图片作为首帧画面并保持主体外观与场景一致')
  }
  if (aspectRatio) extras.push(`画面比例 ${aspectRatio}`)
  if (Number.isFinite(Number(duration)) && Number(duration) > 0) extras.push(`时长约 ${Number(duration)} 秒`)
  const styleHint = resolveStyleHint(style)
  if (styleHint) extras.push(`风格：${styleHint}`)
  if (negativePrompt) extras.push(`避开：${String(negativePrompt).trim()}`)
  const body = extras.length ? `${base}（${extras.join('，')}）` : base
  if (/^\s*生成视频[:：]/.test(body)) return body
  return `生成视频：${body}`
}

function summarizeMedia(kind, items, text) {
  if (!items.length) {
    return text || `豆包未返回可提取的${kind === 'video' ? '视频' : '图片'}结果。`
  }
  const lines = items.map((item, i) => {
    const label = `${kind === 'video' ? '视频' : '图片'} ${i + 1}`
    return item.localPath
      ? `${label} 已保存: "${item.localPath}"\n远端直链: ${item.url}`
      : `${label} 直链: ${item.url}`
  })
  return text ? `${text}\n\n${lines.join('\n\n')}` : lines.join('\n\n')
}

/**
 * 创建媒体创作工作室控制器（供插件工具、网关路由、设置画廊与 MCP 共用）。
 * @param {object} deps - `{ engine, downloadMedia, checkQuota, checkConversationMedia, resolveCookie, onNotify, jobsFile, fetchImpl, config }`。
 * @returns {object} `{ generateImage, startVideoJob, resumeJob, getJob, listJobs, cancelJob, getDailyStats, isMediaPathSupported }`。
 */
export function createMediaStudio(deps = {}) {
  const {
    engine,
    museEngine,
    gptEngine,
    downloadMedia = downloadMediaToLocal,
    resolveVideoNoWatermark = fetchVideoNoWatermarkUrl,
    checkQuota,
    checkConversationMedia,
    resolveCookie = async () => ({ header: '' }),
    onNotify,
    jobsFile: depsJobsFile,
    fetchImpl = fetch,
    config = {},
  } = deps

  const jobsFilePath = depsJobsFile === false || deps.persist === false
    ? ''
    : (typeof depsJobsFile === 'string' && depsJobsFile.trim()
        ? depsJobsFile.trim()
        : (config.persistJobs === true ? (config.jobsFile || defaultJobsPath()) : ''))

  const jobs = new Map()
  const controllers = new Map()
  const daily = {}
  const assets = []
  let extraScanDirs = []
  const hiddenPaths = new Set()
  let lastDiskScanAt = 0

  const primaryMediaDir = () => resolve(config.mediaOutputDir || defaultMediaDir())

  // 物理删除仅允许主输出目录（config.mediaOutputDir / defaultMediaDir()）realpath 内的真实普通文件，
  // 与 via==='disk' 无关；extraScanDirs 或主目录之外的文件一律只做逻辑移除，且禁止经符号链接越界删除。
  const canUnlinkPrimaryMediaFile = filePath => {
    try {
      if (!filePath || !isAbsolute(filePath) || !existsSync(filePath)) return false
      if (lstatSync(filePath).isSymbolicLink()) return false
      const rootReal = realpathSync(primaryMediaDir()).toLowerCase()
      const targetReal = realpathSync(filePath).toLowerCase()
      return targetReal.startsWith(`${rootReal}${process.platform === 'win32' ? '\\' : '/'}`)
    } catch {
      return false
    }
  }

  const pruneDaily = () => {
    const keys = Object.keys(daily).sort()
    while (keys.length > MAX_DAILY_DAYS) {
      const oldest = keys.shift()
      if (oldest) delete daily[oldest]
    }
  }

  const pruneJobs = () => {
    if (jobs.size <= MAX_JOBS) return
    for (const [k, row] of jobs.entries()) {
      if (jobs.size <= MAX_JOBS) break
      if (row.favorite) continue
      jobs.delete(k)
      controllers.delete(k)
    }
    while (jobs.size > MAX_JOBS) {
      const oldestKey = jobs.keys().next().value
      if (!oldestKey) break
      jobs.delete(oldestKey)
      controllers.delete(oldestKey)
    }
  }

  const persistState = () => {
    if (!jobsFilePath) return
    try {
      mkdirSync(dirname(jobsFilePath), { recursive: true })
      const payload = {
        schema: JOBS_SCHEMA,
        updatedAt: new Date().toISOString(),
        daily,
        extraScanDirs,
        hiddenPaths: [...hiddenPaths].slice(-500),
        assets: assets.slice(0, MAX_ASSETS),
        jobs: [...jobs.values()],
      }
      writeFileSync(jobsFilePath, JSON.stringify(payload, null, 2), 'utf8')
    } catch {
      // 磁盘写失败不阻断生成流
    }
  }

  const loadPersistedState = () => {
    if (!jobsFilePath || !existsSync(jobsFilePath)) return
    try {
      const parsed = JSON.parse(readFileSync(jobsFilePath, 'utf8'))
      if (parsed?.daily && typeof parsed.daily === 'object') {
        for (const [k, v] of Object.entries(parsed.daily)) {
          if (v && typeof v === 'object') daily[k] = { ...v }
        }
        pruneDaily()
      }
      if (Array.isArray(parsed?.extraScanDirs)) {
        extraScanDirs = parsed.extraScanDirs.filter(d => typeof d === 'string' && isAbsolute(d)).map(d => resolve(d))
      }
      if (Array.isArray(parsed?.hiddenPaths)) {
        for (const hp of parsed.hiddenPaths) {
          if (typeof hp === 'string' && hp) hiddenPaths.add(resolve(hp).toLowerCase())
        }
      }
      if (Array.isArray(parsed?.assets)) {
        for (const a of parsed.assets) {
          if (a?.id && a?.path) assets.push(a)
        }
      }
      if (Array.isArray(parsed?.jobs)) {
        for (const row of parsed.jobs) {
          if (!row?.id) continue
          const isStaleActive = row.status === 'queued' || row.status === 'in_progress'
          jobs.set(row.id, {
            ...row,
            ...(isStaleActive && !row.conversationId
              ? { status: 'failed', stage: 'failed', error: '上次会话中断且未记录豆包会话 ID', summary: '上次会话中断且未记录豆包会话 ID' }
              : isStaleActive ? { stage: 'resumable', summary: `可继续查询云端渲染进度（会话 ${row.conversationId}）` } : {}),
          })
        }
        pruneJobs()
      }
    } catch {
      // 损坏的状态文件不阻断启动
    }
  }
  loadPersistedState()

  const ensureDayRow = (day = beijingDayKey()) => {
    if (!daily[day]) {
      daily[day] = {
        images: 0, videos: 0, fallbacks: 0, failures: 0, totalLatencyMs: 0,
        chatTurns: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0, models: {},
      }
    } else {
      daily[day].chatTurns ??= 0
      daily[day].inputTokens ??= 0
      daily[day].outputTokens ??= 0
      daily[day].thinkingTokens ??= 0
      daily[day].models ??= {}
    }
    return daily[day]
  }

  const recordDaily = ({ kind, ok, via, latencyMs = 0 }) => {
    const row = ensureDayRow()
    if (ok) {
      if (kind === 'video') row.videos += 1
      else row.images += 1
      if (via === 'fallback') row.fallbacks += 1
    } else {
      row.failures += 1
    }
    if (Number.isFinite(latencyMs) && latencyMs > 0) row.totalLatencyMs += Math.round(latencyMs)
    pruneDaily()
  }

  const emitNotify = async (job, elapsedMs) => {
    if (typeof onNotify !== 'function') return
    try {
      await onNotify({
        kind: job.kind || 'video',
        status: job.status,
        id: job.id,
        model: job.model,
        elapsedMs,
        localPath: job.localPath,
        url: job.url,
        error: job.error,
      })
    } catch {
      // 通知失败不影响主返回
    }
  }

  const snapshotJob = job => ({
    id: job.id,
    object: job.kind === 'image' ? 'image' : 'video',
    kind: job.kind || 'video',
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    model: job.model,
    prompt: job.prompt,
    favorite: job.favorite === true,
    ...(Array.isArray(job.tags) && job.tags.length ? { tags: job.tags } : {}),
    ...(job.note ? { note: job.note } : {}),
    ...(job.aspectRatio ? { aspect_ratio: job.aspectRatio } : {}),
    ...(job.duration ? { duration: job.duration } : {}),
    ...(job.hasReferenceImage ? { has_reference_image: true, reference_count: job.referenceCount ?? 1 } : {}),
    ...(job.hasEndFrame ? { has_end_frame: true } : {}),
    ...(job.via ? { via: job.via } : {}),
    ...(job.conversationId ? { conversation_id: job.conversationId } : {}),
    created_at: Math.floor(job.createdAt / 1000),
    updated_at: Math.floor(job.updatedAt / 1000),
    ...(job.url ? { url: job.url } : {}),
    ...(job.localPath ? { local_path: job.localPath } : {}),
    ...(job.posterUrl ? { poster_url: job.posterUrl } : {}),
    ...(job.items?.length ? { items: job.items } : {}),
    ...(job.error ? { error: job.error } : {}),
    ...(job.summary ? { summary: job.summary } : {}),
  })

  async function enforceSpendGate({ isVideo = false, dryRun = false } = {}) {
    if (dryRun) return
    if (config.allowSpend === false) {
      throw new Error('插件配置 allowSpend=false，已禁止所有消耗额度的生成请求（可加 dryRun: true 仅预检）。')
    }
    if (isVideo && config.allowVideoSpend === false) {
      throw new Error('插件配置 allowVideoSpend=false，已禁止视频生成请求。')
    }
    const minKeep = Number(config.minCreditsToKeep ?? 0)
    if (minKeep > 0 && typeof checkQuota === 'function') {
      const q = await checkQuota().catch(() => null)
      if (q?.ok === true && Number.isFinite(q.total) && q.total <= minKeep) {
        throw new Error(`账号剩余额度 (${q.total}) 已低于保护底线 (${minKeep})，已拦截本次生成以防超额扣费。`)
      }
    }
  }

  async function downloadItems(rawItems, { expectedKind, outputDir, prefix, signal }) {
    const cookieRes = await resolveCookie().catch(() => ({ header: '' }))
    const out = []
    for (const item of rawItems) {
      const targetKind = item.kind || expectedKind
      let targetUrl = item.url
      let watermarkRemoved = false
      // 豆包视频默认尝试走 /creativity/resource/get_without_watermark ({ vid: [vid] }) 换取真正无水印直链
      if (targetKind === 'video' && config.removeVideoWatermark !== false && item.vid && cookieRes?.header) {
        const nowm = await resolveVideoNoWatermark(item.vid, {
          cookieHeader: cookieRes.header,
          fetchImpl,
          signal,
        }).catch(() => null)
        if (nowm?.url) {
          targetUrl = nowm.url
          watermarkRemoved = true
        }
      }
      let saved = null
      try {
        saved = await downloadMedia(targetUrl, {
          outputDir: outputDir || config.mediaOutputDir || defaultMediaDir(),
          prefix: prefix || (targetKind === 'video' ? 'doubao-video' : 'doubao-image'),
          expectedKind: targetKind,
          cookieHeader: cookieRes?.header || '',
          signal,
        })
      } catch {
        // 无水印直链下载失败时回退原流一次，确保不丢失已出片产物
        if (watermarkRemoved && targetUrl !== item.url) {
          watermarkRemoved = false
          targetUrl = item.url
          try {
            saved = await downloadMedia(targetUrl, {
              outputDir: outputDir || config.mediaOutputDir || defaultMediaDir(),
              prefix: prefix || 'doubao-video',
              expectedKind: targetKind,
              cookieHeader: cookieRes?.header || '',
              signal,
            })
          } catch { /* ignore */ }
        }
      }
      out.push({
        ...item,
        url: targetUrl,
        kind: saved?.kind ?? targetKind,
        ...(targetKind === 'video' ? { watermarkRemoved } : {}),
        ...(saved?.path ? { localPath: saved.path, bytes: saved.bytes, ext: saved.ext } : {}),
      })
    }
    return out
  }

  function formatErr(err) {
    if (!err) return '未知错误'
    if (typeof err === 'string') return err
    if (typeof err.message === 'string' && err.message) return err.message
    if (typeof err.error === 'string' && err.error) return err.error
    try { return JSON.stringify(err) } catch { return String(err) }
  }

  /**
   * 同步执行一次生图（或干跑预检），并默认下载无水印原图落盘。
   * @param {object} params - 生图请求参数。
   * @returns {Promise<object>} 生成与落盘结果。
   */
  async function generateImage(params = {}) {
    const {
      prompt,
      model = config.defaultImageModel || config.defaultModel || 'doubao',
      aspectRatio,
      style,
      negativePrompt,
      referenceImages = [],
      outputDir,
      download = true,
      dryRun = false,
      signal,
      timeoutMs,
    } = params
    const useGpt = isGptImageModel(model)
    const useMuse = !useGpt && isMuseModel(model)
    if (useGpt && (!gptEngine || typeof gptEngine.generateImage !== 'function')) {
      throw new Error('gpt-image 第三引擎尚未就绪，请在设置页或 /ui 控制台配置 OpenAI 兼容生图端点或登录本机 ChatGPT 浏览器标签页')
    }
    if (useMuse && (!museEngine || typeof museEngine.generateMedia !== 'function')) {
      throw new Error('Muse 引擎尚未就绪，请检查配置或先在设置页登录 Muse 账号')
    }
    if (!useMuse && !useGpt && (!engine || typeof engine.chatOnce !== 'function')) {
      throw new Error('媒体引擎尚未就绪')
    }

    const refs = Array.isArray(referenceImages) ? referenceImages.filter(Boolean) : []
    const cleanPrompt = String(prompt ?? '').trim() || (refs.length ? '参考上传图片，保持主体外观与风格一致并优化画面质感' : '')
    const cleanNeg = String(negativePrompt ?? '').trim()
    if (!cleanPrompt) throw new Error('生图提示词 prompt 不能为空')
    await enforceSpendGate({ isVideo: false, dryRun })

    const wirePrompt = buildImagePromptText({ prompt: cleanPrompt, aspectRatio, style, negativePrompt: cleanNeg })

    if (useGpt) {
      if (dryRun) {
        return gptEngine.generateImage({ prompt: cleanPrompt, aspectRatio, style, count: params.count, dryRun: true })
      }
      const startedAt = Date.now()
      const gptRes = await gptEngine.generateImage({
        prompt: cleanPrompt,
        aspectRatio,
        style,
        count: Math.max(1, Math.min(4, Number(params.count ?? 1) || 1)),
        outputDir: outputDir || config.mediaOutputDir || defaultMediaDir(),
        download,
        signal,
        timeoutMs,
      })
      const elapsedMs = Date.now() - startedAt
      const gItems = Array.isArray(gptRes?.items) ? gptRes.items : []
      const id = `img_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      const imgJob = {
        id,
        kind: 'image',
        status: gItems.length > 0 ? 'completed' : 'failed',
        stage: gItems.length > 0 ? 'completed' : 'failed',
        progress: gItems.length > 0 ? 100 : 0,
        model: gptRes?.model || 'gpt-image',
        prompt: cleanPrompt,
        ...(aspectRatio ? { aspectRatio } : {}),
        via: gptRes?.via || 'gpt-api',
        createdAt: startedAt,
        updatedAt: Date.now(),
        items: gItems,
        url: gItems[0]?.url,
        localPath: gItems[0]?.localPath,
        summary: gptRes?.summary || summarizeMedia('image', gItems, ''),
      }
      pruneJobs()
      jobs.set(id, imgJob)
      recordDaily({ kind: 'image', ok: gItems.length > 0, via: imgJob.via, latencyMs: elapsedMs })
      persistState()
      return {
        ok: gItems.length > 0,
        jobId: id,
        via: imgJob.via,
        model: imgJob.model,
        items: gItems,
        localPaths: gItems.map(i => i.localPath).filter(Boolean),
        urls: gItems.map(i => i.url).filter(Boolean),
        summary: imgJob.summary,
      }
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        model,
        wirePrompt,
        referenceCount: refs.length,
        items: [],
        localPaths: [],
        urls: [],
        summary: `[dryRun 预检] 将以模型 "${model}" 调用${useMuse ? ' Muse 生图引擎' : '豆包生图技能'}：${wirePrompt}${refs.length ? `（附带 ${refs.length} 张参考图）` : ''}`,
      }
    }

    async function tryFallbackImage({ prompt: p, aspectRatio: ratio, outputDir: outDir, download: dl, signal: sig }) {
      const baseUrl = String(config.fallbackImageBaseUrl ?? '').trim().replace(/\/+$/, '')
      const fbModel = String(config.fallbackImageModel ?? '').trim()
      if (!baseUrl || !fbModel) return null
      const apiKey = String(config.fallbackImageApiKey ?? process.env.DOUBAO_FALLBACK_IMAGE_KEY ?? '').trim()
      const sizeMap = { '16:9': '1344x768', '9:16': '768x1344', '4:3': '1152x896', '3:4': '896x1152', '1:1': '1024x1024' }
      const headers = { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) }
      const fbRes = await fetchImpl(`${baseUrl}/images/generations`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: fbModel, prompt: p, n: 1, size: sizeMap[ratio] ?? '1024x1024', response_format: 'b64_json' }),
        signal: sig ?? AbortSignal.timeout(120_000),
      })
      if (!fbRes.ok) throw new Error(`备用生图通道 HTTP ${fbRes.status}`)
      const fbJson = await fbRes.json()
      const rows = Array.isArray(fbJson?.data) ? fbJson.data : []
      if (!rows.length) return null
      const outItems = []
      const dir = outDir || config.mediaOutputDir || defaultMediaDir()
      for (const row of rows) {
        if (row?.b64_json) {
          const buf = Buffer.from(row.b64_json, 'base64')
          const ext = detectMediaExtension(buf, 'png')
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8)
          let localPath
          if (dl) {
            mkdirSync(dir, { recursive: true })
            localPath = join(dir, `fallback-img-${stamp}-${hash}.${ext}`)
            writeFileSync(localPath, buf)
          }
          outItems.push({ kind: 'image', url: row.url || `file://${localPath}`, ...(localPath ? { localPath, bytes: buf.length, ext } : {}) })
        } else if (row?.url) {
          const downloaded = dl ? await downloadItems([{ kind: 'image', url: row.url }], { expectedKind: 'image', outputDir: dir, prefix: 'fallback-img', signal: sig }) : [{ kind: 'image', url: row.url }]
          outItems.push(...downloaded)
        }
      }
      return outItems.length ? outItems : null
    }

    const startedAt = Date.now()
    const wantedCount = Math.max(1, Math.min(4, Number(params.count ?? params.n ?? 1) || 1))
    const id = `img_${randomUUID().replaceAll('-', '').slice(0, 12)}`
    const ctrl = new AbortController()
    const onExternalAbort = () => ctrl.abort(signal?.reason)
    if (signal) signal.addEventListener('abort', onExternalAbort, { once: true })

    let res = null
    let items = []
    let via = useMuse ? 'muse' : 'doubao'
    let doubaoErr = null
    const imgJob = {
      id,
      kind: 'image',
      status: 'in_progress',
      stage: useMuse ? '正在连接 Muse 云端实例' : '正在发送生图指令',
      progress: 5,
      model,
      prompt: cleanPrompt,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(refs.length ? { hasReferenceImage: true, referenceCount: refs.length } : {}),
      via,
      createdAt: startedAt,
      updatedAt: startedAt,
      items: [],
      summary: '生图任务进行中…',
    }
    pruneJobs()
    jobs.set(id, imgJob)
    controllers.set(id, ctrl)
    persistState()

    try {
      for (let round = 0; round < wantedCount; round += 1) {
        if (ctrl.signal.aborted) throw ctrl.signal.reason || new Error('生图任务已取消')
        if (items.length >= wantedCount) break
        if (useMuse) {
          res = await museEngine.generateMedia({
            kind: 'image',
            prompt: cleanPrompt,
            aspectRatio,
            style,
            ...(cleanNeg ? { negativePrompt: cleanNeg } : {}),
            referenceImage: refs[0],
            ...(refs.length ? { referenceImages: refs } : {}),
            outputDir: outputDir || config.mediaOutputDir || defaultMediaDir(),
            download,
            onProgress: (p, stageText) => {
              const base = Math.round((round / wantedCount) * 100)
              const slice = Math.round((Number(p) || 0) / wantedCount)
              imgJob.progress = Math.max(imgJob.progress, Math.min(98, base + slice))
              if (stageText) imgJob.stage = wantedCount > 1 ? `第 ${round + 1}/${wantedCount} 张 · ${stageText}` : stageText
              imgJob.updatedAt = Date.now()
            },
            signal: ctrl.signal,
            timeoutMs,
          })
          if (Array.isArray(res?.items)) items.push(...res.items)
        } else {
          res = await engine.chatOnce({
            model,
            executionMode: 'cloud',
            skill: 'imageGen',
            messages: [{ role: 'user', content: wirePrompt }],
            ...(refs.length ? { referenceImages: refs } : {}),
            signal: ctrl.signal,
            timeoutMs,
          })
          const mediaList = (res.media ?? []).filter(m => m?.url && (m.kind === 'image' || !m.kind))
          const downloaded = download
            ? await downloadItems(mediaList, { expectedKind: 'image', outputDir, prefix: 'doubao-img', signal: ctrl.signal })
            : mediaList
          items.push(...downloaded)
        }
      }
    } catch (err) {
      if (!items.length) doubaoErr = err
    }

    if (!items.length && !ctrl.signal.aborted && config.fallbackImageBaseUrl && config.fallbackImageModel) {
      try {
        const fbItems = await tryFallbackImage({ prompt: cleanPrompt, aspectRatio, outputDir, download, signal: ctrl.signal })
        if (fbItems?.length) {
          items = fbItems
          via = 'fallback'
          doubaoErr = null
        }
      } catch (fbErr) {
        if (!doubaoErr) doubaoErr = fbErr
      }
    }

    if (signal) signal.removeEventListener('abort', onExternalAbort)
    controllers.delete(id)

    const elapsedMs = Date.now() - startedAt
    if (doubaoErr && !items.length) {
      const errMsg = formatErr(doubaoErr)
      recordDaily({ kind: 'image', ok: false, via, latencyMs: elapsedMs })
      if (ctrl.signal.aborted) {
        imgJob.status = 'cancelled'
        imgJob.stage = 'cancelled'
        imgJob.error = '生图任务已取消'
        imgJob.summary = imgJob.error
        imgJob.progress = 0
        imgJob.updatedAt = Date.now()
        jobs.set(id, imgJob)
        persistState()
        throw new Error('生图任务已取消')
      }
      imgJob.status = 'failed'
      imgJob.stage = 'failed'
      imgJob.error = errMsg
      imgJob.summary = `生图失败: ${errMsg}`
      imgJob.progress = 0
      imgJob.updatedAt = Date.now()
      jobs.set(id, imgJob)
      persistState()
      throw doubaoErr instanceof Error ? doubaoErr : new Error(errMsg)
    }

    const actualKind = items.some(i => i.kind === 'video') && !items.some(i => i.kind === 'image') ? 'video' : 'image'
    const localPaths = items.map(i => i.localPath).filter(Boolean)
    const urls = items.map(i => i.url).filter(Boolean)
    const leadText = via === 'fallback'
      ? `豆包主通道未出图，已自动降级到备用通道（${config.fallbackImageModel}）生成：`
      : (res?.text || '')
    const summary = summarizeMedia(actualKind, items, leadText)

    imgJob.kind = actualKind
    imgJob.status = items.length > 0 ? 'completed' : 'failed'
    imgJob.stage = items.length > 0 ? 'completed' : 'failed'
    imgJob.progress = items.length > 0 ? 100 : 0
    imgJob.model = via === 'fallback' ? config.fallbackImageModel : (res?.model || model)
    imgJob.via = via
    imgJob.items = items
    imgJob.url = urls[0]
    imgJob.localPath = localPaths[0]
    imgJob.summary = summary
    imgJob.updatedAt = Date.now()
    jobs.set(id, imgJob)
    recordDaily({ kind: actualKind, ok: items.length > 0, via, latencyMs: elapsedMs })
    persistState()
    if (items.length > 0) void emitNotify(imgJob, elapsedMs)

    return {
      ok: items.length > 0,
      jobId: imgJob.id,
      via,
      model: imgJob.model,
      items,
      localPaths,
      urls,
      text: res?.text || '',
      notes: res?.notes ?? [],
      ...(res?.requestId ? { requestId: res.requestId } : {}),
      summary,
    }
  }

  /**
   * 启动异步生视频任务，按 `wait` 策略返回已完成视频或进行中的 `jobId`。
   * @param {object} params - 生视频请求参数。
   * @returns {Promise<object>} 视频任务快照。
   */
  async function startVideoJob(params = {}) {
    const {
      prompt,
      model = config.defaultVideoModel || 'doubao',
      imagePath,
      endImagePath,
      aspectRatio,
      duration,
      style,
      negativePrompt,
      wait = 'grace',
      waitGraceMs = config.videoWaitGraceMs ?? 120_000,
      outputDir,
      download = true,
      dryRun = false,
      signal,
    } = params
    const useMuse = isMuseModel(model)
    if (useMuse && (!museEngine || typeof museEngine.generateMedia !== 'function')) {
      throw new Error('Muse 引擎尚未就绪，请检查配置或先在设置页登录 Muse 账号')
    }
    if (!useMuse && (!engine || typeof engine.streamChat !== 'function')) {
      throw new Error('媒体引擎尚未就绪')
    }

    const tailFrame = endImagePath || params.endFrame || params.lastFrame || ''
    const baseRefs = Array.isArray(params.referenceImages) && params.referenceImages.length
      ? params.referenceImages.filter(Boolean)
      : (imagePath ? [imagePath] : [])
    const refs = tailFrame && !baseRefs.includes(tailFrame)
      ? [...baseRefs, tailFrame]
      : baseRefs
    const hasEndFrame = Boolean(tailFrame) && refs.length >= 2
    const cleanPrompt = String(prompt ?? '').trim() || (hasEndFrame
      ? '以第一张参考图作为首帧、第二张参考图作为尾帧，生成自然流畅的首尾帧过渡视频'
      : (refs.length ? '基于上传参考图片作为首帧，生成自然流畅的动态视频' : ''))
    const cleanNeg = String(negativePrompt ?? '').trim()
    if (!cleanPrompt) throw new Error('生视频提示词 prompt 不能为空')
    await enforceSpendGate({ isVideo: true, dryRun })

    const wirePrompt = buildVideoPromptText({
      prompt: cleanPrompt,
      aspectRatio,
      duration,
      style,
      negativePrompt: cleanNeg,
      hasReferenceImage: refs.length > 0,
      hasEndFrame,
    })

    if (dryRun) {
      return {
        id: `vid_dry_${randomUUID().replaceAll('-', '').slice(0, 8)}`,
        object: 'video',
        status: 'dry_run',
        stage: 'dry_run',
        progress: 0,
        model,
        prompt: cleanPrompt,
        wirePrompt,
        referenceCount: refs.length,
        ...(hasEndFrame ? { hasEndFrame: true } : {}),
        items: [],
        summary: `[dryRun 预检] 将以模型 "${model}" 调用${useMuse ? ' Muse 视频引擎' : '豆包视频技能'}：${wirePrompt}${refs.length ? `（首帧参考图: ${refs[0]}${hasEndFrame ? `，尾帧参考图: ${refs[1]}` : ''}）` : ''}`,
      }
    }

    const id = `vid_${randomUUID().replaceAll('-', '').slice(0, 12)}`
    const ctrl = new AbortController()
    const now = Date.now()
    const job = {
      id,
      kind: 'video',
      status: 'queued',
      stage: 'queued',
      progress: 5,
      model,
      prompt: cleanPrompt,
      ...(aspectRatio ? { aspectRatio } : {}),
      ...(duration ? { duration } : {}),
      ...(refs.length ? { hasReferenceImage: true, referenceCount: refs.length } : {}),
      ...(hasEndFrame ? { hasEndFrame: true } : {}),
      via: useMuse ? 'muse' : 'doubao',
      conversationId: undefined,
      createdAt: now,
      updatedAt: now,
      items: [],
      url: undefined,
      localPath: undefined,
      posterUrl: undefined,
      error: undefined,
      summary: '',
    }
    pruneJobs()
    jobs.set(id, job)
    controllers.set(id, ctrl)
    persistState()

    const onExternalAbort = () => ctrl.abort(signal?.reason)
    if (signal) signal.addEventListener('abort', onExternalAbort, { once: true })

    const runPromise = (async () => {
      const collectedMedia = []
      let replyText = ''
      try {
        job.status = 'in_progress'
        job.stage = 'submitting'
        job.progress = 15
        job.updatedAt = Date.now()
        persistState()

        let items = []
        if (useMuse) {
          const museRes = await museEngine.generateMedia({
            kind: 'video',
            prompt: cleanPrompt,
            aspectRatio,
            duration,
            ...(style ? { style } : {}),
            ...(cleanNeg ? { negativePrompt: cleanNeg } : {}),
            referenceImage: refs[0],
            ...(refs.length ? { referenceImages: refs } : {}),
            ...(hasEndFrame ? { hasEndFrame: true } : {}),
            outputDir: outputDir || config.mediaOutputDir || defaultMediaDir(),
            download,
            onProgress: (p, stageText) => {
              job.stage = stageText || 'rendering'
              job.progress = Math.max(job.progress, Number(p) || 20)
              job.updatedAt = Date.now()
            },
            signal: ctrl.signal,
          })
          items = Array.isArray(museRes?.items) ? museRes.items : []
          if (museRes?.summary) replyText = museRes.summary
        } else {
          for await (const ev of engine.streamChat({
            model,
            executionMode: 'cloud',
            skill: 'videoGen',
            ephemeral: false,
            messages: [{ role: 'user', content: wirePrompt }],
            ...(refs.length ? { referenceImages: refs } : {}),
            signal: ctrl.signal,
            mediaPollTimeoutMs: config.mediaPollTimeoutMs ?? 600_000,
          })) {
            if (ev.type === 'think' && ev.text) {
              const stageHint = ev.text.trim().replace(/\s+/g, ' ').slice(0, 64)
              if (stageHint) job.stage = stageHint
              job.progress = Math.min(80, Math.max(job.progress, 45) + 5)
              job.updatedAt = Date.now()
            } else if (ev.type === 'text' && ev.text) {
              replyText += ev.text
              job.stage = '豆包云端渲染视频中'
              job.progress = Math.max(job.progress, 40)
              job.updatedAt = Date.now()
            } else if (ev.type === 'media' && ev.media) {
              collectedMedia.push(ev.media)
              job.stage = ev.media.kind === 'video' ? '正在下载成片' : 'rendering'
              job.progress = Math.max(job.progress, ev.media.kind === 'video' ? 85 : 55)
              job.updatedAt = Date.now()
            } else if (ev.type === 'meta' && ev.conversationId && !job.conversationId) {
              job.conversationId = ev.conversationId
              job.updatedAt = Date.now()
              persistState()
            }
          }

          const preferred = collectedMedia.filter(m => m.kind === 'video')
          const finalMedia = preferred.length > 0 ? preferred : collectedMedia
          items = download
            ? await downloadItems(finalMedia, { expectedKind: 'video', outputDir, prefix: 'doubao-vid', signal: ctrl.signal })
            : finalMedia
        }
        const primaryVideo = items.find(m => m.kind === 'video') ?? items[0]

        job.items = items
        job.url = primaryVideo?.url
        job.localPath = primaryVideo?.localPath
        job.posterUrl = primaryVideo?.posterUrl
        const elapsedMs = Date.now() - job.createdAt
        if (items.length > 0) {
          job.status = 'completed'
          job.stage = 'completed'
          job.progress = 100
          job.summary = summarizeMedia('video', items, replyText.trim())
          recordDaily({ kind: 'video', ok: true, via: job.via, latencyMs: elapsedMs })
        } else {
          job.status = 'failed'
          job.stage = 'failed'
          job.error = replyText.trim() || '豆包未返回最终视频链接（请确认账号视频额度与提示词合规）。'
          job.summary = job.error
          recordDaily({ kind: 'video', ok: false, via: job.via, latencyMs: elapsedMs })
        }
        job.updatedAt = Date.now()
        persistState()
        void emitNotify(job, elapsedMs)
      } catch (err) {
        const elapsedMs = Date.now() - job.createdAt
        if (ctrl.signal.aborted) {
          job.status = 'cancelled'
          job.stage = 'cancelled'
          job.error = '视频生成任务已取消'
          job.summary = job.error
        } else {
          job.status = 'failed'
          job.stage = 'failed'
          job.error = formatErr(err)
          job.summary = `视频生成失败: ${job.error}`
          recordDaily({ kind: 'video', ok: false, via: job.via, latencyMs: elapsedMs })
          void emitNotify(job, elapsedMs)
        }
        job.updatedAt = Date.now()
        persistState()
      } finally {
        if (signal) signal.removeEventListener('abort', onExternalAbort)
        controllers.delete(id)
      }
      return snapshotJob(job)
    })()

    if (wait === 'none') {
      job.summary = `视频生成任务已提交（jobId=${id}），可稍后用 jobId 查询进度或等待完成。`
      persistState()
      return snapshotJob(job)
    }
    if (wait === 'until_done') {
      return await runPromise
    }

    const graceMs = Math.max(0, Number(waitGraceMs) || 120_000)
    const outcome = await Promise.race([
      runPromise,
      new Promise(resolve => {
        const timer = setTimeout(() => resolve({ timedOut: true }), graceMs)
        timer.unref?.()
      }),
    ])
    if (outcome && outcome.timedOut) {
      job.summary = `视频仍在云端渲染中（jobId=${id}，当前阶段: ${job.stage}，进度 ${job.progress}%）。可用 doubao_video(jobId="${id}") 继续查询结果。`
      persistState()
      return snapshotJob(job)
    }
    return outcome
  }

  /**
   * 幂等续查进行中/中断的云端视频任务（只读 latest_messagelist，绝不重复发起扣费任务）。
   * @param {string} jobId - 任务 ID。
   * @returns {Promise<object|undefined>} 更新后的任务快照。
   */
  async function resumeJob(jobId) {
    const id = String(jobId ?? '').trim()
    const job = jobs.get(id)
    if (!job) return undefined
    if (job.status !== 'in_progress' && job.status !== 'queued') return snapshotJob(job)
    if (!job.conversationId || typeof checkConversationMedia !== 'function') return snapshotJob(job)

    try {
      const extracted = await checkConversationMedia(job.conversationId)
      const list = Array.isArray(extracted?.media) ? extracted.media : []
      const vids = list.filter(m => m?.url && m.kind === 'video')
      if (vids.length > 0) {
        const items = await downloadItems(vids, { expectedKind: 'video', prefix: 'doubao-vid' })
        const primary = items[0]
        const elapsedMs = Date.now() - job.createdAt
        job.items = items
        job.url = primary?.url
        job.localPath = primary?.localPath
        job.posterUrl = primary?.posterUrl
        job.status = 'completed'
        job.stage = 'completed'
        job.progress = 100
        job.summary = summarizeMedia('video', items, '云端视频渲染已完成：')
        job.updatedAt = Date.now()
        recordDaily({ kind: 'video', ok: true, via: job.via, latencyMs: elapsedMs })
        persistState()
        void emitNotify(job, elapsedMs)
      }
    } catch {
      // 查询失败保留当前状态，待下次继续查询
    }
    return snapshotJob(job)
  }

  function getJob(jobId) {
    const job = jobs.get(String(jobId ?? '').trim())
    return job ? snapshotJob(job) : undefined
  }

  function listJobs() {
    return [...jobs.values()].reverse().map(snapshotJob)
  }

  function cancelJob(jobId) {
    const id = String(jobId ?? '').trim()
    const job = jobs.get(id)
    if (!job) return { ok: false, error: `未找到任务: ${id}` }
    const cancelReason = job.kind === 'image' ? '生图任务已取消' : '视频生成任务已取消'
    const ctrl = controllers.get(id)
    if (ctrl) ctrl.abort(new Error(cancelReason))
    if (job.status === 'queued' || job.status === 'in_progress') {
      job.status = 'cancelled'
      job.stage = 'cancelled'
      job.error = cancelReason
      job.summary = cancelReason
      job.updatedAt = Date.now()
      persistState()
    }
    return { ok: true, job: snapshotJob(job) }
  }

  function getDailyStats() {
    const today = beijingDayKey()
    const current = daily[today] ?? {
      images: 0, videos: 0, fallbacks: 0, failures: 0, totalLatencyMs: 0,
      chatTurns: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0, models: {},
    }
    return {
      today,
      stats: {
        chatTurns: 0,
        inputTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        models: {},
        ...current,
      },
      recentDays: Object.entries(daily)
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, 7)
        .map(([date, row]) => ({ date, ...row })),
    }
  }

  /**
   * 登记单轮对话 Token 与模型使用统计（不存聊天内容正文，只记数值计数）。
   * @param {object} params - `{ model, inputTokens, outputTokens, thinkingTokens, latencyMs }`。
   * @returns {object} 今日汇总快照。
   */
  function recordChatUsage(params = {}) {
    const row = ensureDayRow()
    const model = String(params.model || 'doubao').trim() || 'doubao'
    const inTok = Math.max(0, Math.round(Number(params.inputTokens) || 0))
    const outTok = Math.max(0, Math.round(Number(params.outputTokens) || 0))
    const thinkTok = Math.max(0, Math.round(Number(params.thinkingTokens) || 0))
    const lat = Math.max(0, Math.round(Number(params.latencyMs) || 0))

    row.chatTurns += 1
    row.inputTokens += inTok
    row.outputTokens += outTok
    row.thinkingTokens += thinkTok
    if (lat > 0) row.totalLatencyMs += lat

    if (!row.models[model]) row.models[model] = { turns: 0, inputTokens: 0, outputTokens: 0 }
    row.models[model].turns += 1
    row.models[model].inputTokens += inTok
    row.models[model].outputTokens += outTok

    pruneDaily()
    persistState()
    return getDailyStats()
  }

  /**
   * 登记聊天选择器 / 反代网关对话接口直出的已生成图片或视频，落盘并计入每日统计。
   * 同一轮对话传入相同的 `jobId` 时会自动合并产物，避免单轮多图被重复计数。
   * @param {object} params - `{ jobId, kind, model, prompt, items, conversationId, via, elapsedMs }`。
   * @returns {object|undefined} 任务快照。
   */
  function recordStreamMedia(params = {}) {
    const rawItems = (Array.isArray(params.items) ? params.items : []).filter(m => m && (m.url || m.localPath))
    if (!rawItems.length) return undefined

    const kind = params.kind === 'video' || rawItems.some(m => m.kind === 'video') ? 'video' : 'image'
    const id = String(params.jobId ?? '').trim() || `${kind === 'video' ? 'vid' : 'img'}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
    const now = Date.now()
    const cleanPrompt = String(params.prompt ?? '').trim() || '聊天创作'
    const existing = jobs.get(id)

    const merged = existing ? [...(existing.items ?? [])] : []
    for (const item of rawItems) {
      const idx = merged.findIndex(m => (item.url && m.url === item.url) || (item.localPath && m.localPath === item.localPath))
      if (idx >= 0) merged[idx] = { ...merged[idx], ...item }
      else merged.push({ ...item })
    }
    const primary = merged.find(m => m.kind === kind) ?? merged[0]

    const job = existing ?? {
      id,
      kind,
      status: 'completed',
      stage: 'completed',
      progress: 100,
      model: params.model || 'doubao',
      prompt: cleanPrompt,
      via: params.via || 'selector',
      ...(params.conversationId ? { conversationId: String(params.conversationId) } : {}),
      createdAt: now,
      updatedAt: now,
      items: merged,
      url: primary?.url,
      localPath: primary?.localPath,
      posterUrl: primary?.posterUrl,
      summary: summarizeMedia(kind, merged, ''),
    }

    if (existing) {
      existing.items = merged
      existing.url = primary?.url ?? existing.url
      existing.localPath = primary?.localPath ?? existing.localPath
      existing.posterUrl = primary?.posterUrl ?? existing.posterUrl
      if (params.conversationId && !existing.conversationId) existing.conversationId = String(params.conversationId)
      existing.summary = summarizeMedia(kind, merged, '')
      existing.updatedAt = now
    } else {
      pruneJobs()
      jobs.set(id, job)
      recordDaily({ kind, ok: true, via: job.via, latencyMs: Number(params.elapsedMs) || 0 })
    }
    persistState()
    return snapshotJob(job)
  }

  function syncDiskMedia(force = false) {
    if (!jobsFilePath && !config.mediaOutputDir) return 0
    const now = Date.now()
    if (!force && now - lastDiskScanAt < 8_000) return 0
    lastDiskScanAt = now

    const indexedPaths = new Set()
    for (const j of jobs.values()) {
      if (j.localPath) indexedPaths.add(resolve(j.localPath).toLowerCase())
      for (const it of j.items ?? []) {
        const p = it?.localPath || it?.local_path
        if (p) indexedPaths.add(resolve(p).toLowerCase())
      }
    }

    const dirs = [primaryMediaDir(), ...extraScanDirs]
    let added = 0
    for (const dir of dirs) {
      if (!dir || !existsSync(dir)) continue
      let names
      try {
        names = readdirSync(dir)
      } catch {
        continue
      }
      for (const name of names) {
        const full = resolve(join(dir, name))
        const key = full.toLowerCase()
        if (indexedPaths.has(key) || hiddenPaths.has(key)) continue
        const kind = mediaKindForPath(full)
        if (kind !== 'image' && kind !== 'video') continue
        let st
        try {
          st = statSync(full)
        } catch {
          continue
        }
        if (!st.isFile() || st.size <= 0) continue
        const id = `disk_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`
        const ext = extname(full).slice(1).toLowerCase()
        const fileUrl = `file://${full.replace(/\\/g, '/')}`
        const inferredModel = /^muse-/i.test(name)
          ? (kind === 'video' ? 'muse-video' : 'muse-image')
          : /^montage-/i.test(name)
            ? 'ffmpeg-montage'
            : 'local-file'
        const mtime = Math.trunc(st.mtimeMs || now)
        const entry = {
          id,
          kind,
          status: 'completed',
          stage: 'completed',
          progress: 100,
          model: inferredModel,
          prompt: name.replace(/\.[^.]+$/, ''),
          via: 'disk',
          createdAt: mtime,
          updatedAt: mtime,
          items: [{ kind, url: fileUrl, localPath: full, bytes: st.size, ext }],
          url: fileUrl,
          localPath: full,
          summary: `本地媒体文件: "${full}"`,
        }
        pruneJobs()
        jobs.set(id, entry)
        indexedPaths.add(key)
        added += 1
      }
    }
    if (added > 0) persistState()
    return added
  }

  function queryGallery(filter = {}) {
    syncDiskMedia(filter.refresh === true || filter.refresh === '1')
    let list = [...jobs.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    const kind = String(filter.kind ?? '').trim().toLowerCase()
    if (kind === 'image' || kind === 'video') {
      list = list.filter(j => j.kind === kind)
    }
    const source = String(filter.source ?? '').trim().toLowerCase()
    if (source === 'muse') {
      list = list.filter(j => String(j.model || '').startsWith('muse-') || String(j.via || '').startsWith('muse'))
    } else if (source === 'doubao') {
      list = list.filter(j => String(j.model || '').startsWith('doubao') || j.via === 'doubao')
    } else if (source === 'disk') {
      list = list.filter(j => j.via === 'disk')
    }
    if (filter.favorite === true || filter.favorite === '1' || filter.favorite === 'true') {
      list = list.filter(j => j.favorite === true)
    }
    const q = String(filter.q ?? '').trim().toLowerCase()
    if (q) {
      list = list.filter(j => {
        const hay = `${j.prompt || ''} ${j.model || ''} ${j.note || ''} ${(j.tags || []).join(' ')} ${j.localPath ? basename(j.localPath) : ''}`.toLowerCase()
        return hay.includes(q)
      })
    }
    const total = list.length
    const offset = Math.max(0, Number(filter.offset) || 0)
    const limit = Math.max(1, Math.min(200, Number(filter.limit) || 80))
    return {
      total,
      items: list.slice(offset, offset + limit).map(snapshotJob),
      scanDirs: [primaryMediaDir(), ...extraScanDirs],
      assets: [...assets],
      daily: getDailyStats(),
    }
  }

  function mutateJob(jobId, patch = {}) {
    const id = String(jobId ?? '').trim()
    const job = jobs.get(id)
    if (!job) return { ok: false, error: `未找到媒体记录: ${id}` }

    if (patch.delete === true) {
      const paths = new Set()
      if (job.localPath) paths.add(job.localPath)
      for (const it of job.items ?? []) {
        const p = it?.localPath || it?.local_path
        if (p) paths.add(p)
      }
      let unlinked = 0
      let skippedFileDelete = false
      for (const p of paths) {
        hiddenPaths.add(resolve(p).toLowerCase())
        const allowUnlink = patch.deleteFile === true && canUnlinkPrimaryMediaFile(p)
        if (patch.deleteFile === true && !allowUnlink && existsSync(p)) skippedFileDelete = true
        if (allowUnlink) {
          try {
            unlinkSync(p)
            unlinked += 1
          } catch {
            // 忽略文件被占用等删除异常
          }
        }
      }
      jobs.delete(id)
      controllers.delete(id)
      persistState()
      return {
        ok: true,
        deleted: id,
        unlinked,
        ...(skippedFileDelete ? { skippedFileDelete: true, note: '仅移除媒体索引：位于主输出目录之外的文件不做物理删除' } : {}),
      }
    }

    if (typeof patch.favorite === 'boolean') job.favorite = patch.favorite
    if (Array.isArray(patch.tags)) {
      job.tags = patch.tags.map(s => String(s).trim()).filter(Boolean).slice(0, 10)
    }
    if (typeof patch.note === 'string') job.note = patch.note.trim().slice(0, 400)
    job.updatedAt = Date.now()
    persistState()
    return { ok: true, job: snapshotJob(job) }
  }

  function listAssets() {
    return [...assets]
  }

  function saveAsset(input = {}) {
    const name = String(input.name ?? '').trim().slice(0, 60)
    const rawPath = String(input.path ?? '').trim()
    if (!name || !rawPath) throw new Error('保存参考资产需要名称和本地媒体路径')
    const resolved = resolve(rawPath)
    const kind = mediaKindForPath(resolved) || (input.kind === 'video' ? 'video' : 'image')
    const existing = assets.find(a => resolve(a.path).toLowerCase() === resolved.toLowerCase())
    if (existing) {
      existing.name = name
      existing.kind = kind
      existing.updatedAt = Date.now()
      persistState()
      return existing
    }
    const entry = {
      id: `ast_${randomUUID().replaceAll('-', '').slice(0, 10)}`,
      name,
      kind,
      path: resolved,
      ...(input.jobId ? { jobId: String(input.jobId) } : {}),
      createdAt: Date.now(),
    }
    assets.unshift(entry)
    if (assets.length > MAX_ASSETS) assets.length = MAX_ASSETS
    persistState()
    return entry
  }

  function deleteAsset(assetId) {
    const idx = assets.findIndex(a => a.id === String(assetId ?? '').trim())
    if (idx === -1) return false
    assets.splice(idx, 1)
    persistState()
    return true
  }

  function setExtraScanDirs(nextDirs = []) {
    const primary = primaryMediaDir().toLowerCase()
    const cleaned = []
    const seen = new Set([primary])
    for (const raw of Array.isArray(nextDirs) ? nextDirs : []) {
      const s = String(raw ?? '').trim()
      if (!s || !isAbsolute(s)) continue
      const r = resolve(s)
      // 禁止把磁盘根目录或 `/` 加为扫描根目录，避免卡顿与权限风险
      if (r === dirname(r)) continue
      const low = r.toLowerCase()
      if (seen.has(low)) continue
      try {
        if (statSync(r).isDirectory()) {
          seen.add(low)
          cleaned.push(r)
        }
      } catch {
        // 忽略不存在目录
      }
    }
    extraScanDirs = cleaned.slice(0, 12)
    lastDiskScanAt = 0
    persistState()
    return [primaryMediaDir(), ...extraScanDirs]
  }

  /**
   * 多引擎同屏 A/B(/C) 对比生图：并发调用豆包 Seedream、Muse，以及（若已就绪且启用时）ChatGPT `gpt-image`，
   * 汇总各引擎产物供并排对比选图。
   * @param {object} params - 同 `generateImage` 参数（可选 `includeGpt`）。
   * @returns {Promise<object>} `{ ok, compare: true, doubao, muse, gpt?, items, localPaths, urls, summary }`。
   */
  async function compareDualEngineImage(params = {}) {
    const baseOpts = {
      prompt: params.prompt,
      aspectRatio: params.aspectRatio,
      style: params.style,
      negativePrompt: params.negativePrompt,
      referenceImages: params.referenceImages ?? (params.referenceImage ? [params.referenceImage] : []),
      outputDir: params.outputDir,
      download: params.download !== false,
      dryRun: params.dryRun === true,
      signal: params.signal,
      timeoutMs: params.timeoutMs,
      count: 1,
    }
    const wantGpt = Boolean(params.includeGpt !== false && gptEngine && typeof gptEngine.isReady === 'function' && gptEngine.isReady())
    const tasks = [
      generateImage({ ...baseOpts, model: 'doubao-image' }),
      generateImage({ ...baseOpts, model: 'muse-image' }),
      ...(wantGpt ? [generateImage({ ...baseOpts, model: 'gpt-image' })] : []),
    ]
    const settled = await Promise.allSettled(tasks)
    const unpack = s => (s?.status === 'fulfilled'
      ? s.value
      : { ok: false, error: s?.reason?.message || String(s?.reason ?? '失败'), items: [] })
    const dbRes = unpack(settled[0])
    const museRes = unpack(settled[1])
    const gptRes = wantGpt ? unpack(settled[2]) : null

    const items = [
      ...(dbRes.items ?? []).map(it => ({ ...it, engine: 'doubao-image', model: dbRes.model || 'doubao-image' })),
      ...(museRes.items ?? []).map(it => ({ ...it, engine: 'muse-image', model: museRes.model || 'muse-image' })),
      ...(gptRes?.items ?? []).map(it => ({ ...it, engine: 'gpt-image', model: gptRes.model || 'gpt-image' })),
    ]
    const localPaths = items.map(i => i.localPath).filter(Boolean)
    const urls = items.map(i => i.url).filter(Boolean)
    const ok = Boolean(dbRes.ok || museRes.ok || gptRes?.ok)
    const parts = [
      `豆包 Seedream: ${dbRes.ok ? `成功 (${dbRes.items?.length ?? 0} 张)` : `失败 (${dbRes.error || dbRes.summary || '未知'})`}`,
      `Muse: ${museRes.ok ? `成功 (${museRes.items?.length ?? 0} 张)` : `失败 (${museRes.error || museRes.summary || '未知'})`}`,
      ...(gptRes ? [`GPT Image: ${gptRes.ok ? `成功 (${gptRes.items?.length ?? 0} 张)` : `失败 (${gptRes.error || gptRes.summary || '未知'})`}`] : []),
    ]
    return {
      ok,
      compare: true,
      dryRun: params.dryRun === true,
      doubao: dbRes,
      muse: museRes,
      ...(gptRes ? { gpt: gptRes } : {}),
      items,
      localPaths,
      urls,
      summary: `[${gptRes ? '三引擎 A/B/C' : '双引擎 A/B'} 对比] ${parts.join(' | ')}`,
    }
  }

  return {
    generateImage,
    compareDualEngineImage,
    startVideoJob,
    resumeJob,
    recordStreamMedia,
    recordChatUsage,
    getJob,
    listJobs,
    queryGallery,
    syncDiskMedia,
    mutateJob,
    listAssets,
    saveAsset,
    deleteAsset,
    getScanDirs: () => [primaryMediaDir(), ...extraScanDirs],
    setExtraScanDirs,
    cancelJob,
    getDailyStats,
    isMediaPathSupported: p => Boolean(mediaKindForPath(p)),
  }
}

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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { defaultMediaDir, detectMediaExtension, downloadMediaToLocal, mediaKindForPath } from './media.js'

const MAX_JOBS = 100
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
 * 构造符合豆包 Seedream 技能触发规范的生图提示词。
 * @param {object} opts - `{ prompt, aspectRatio, style }`。
 * @returns {string} 规范化生图文本。
 */
export function buildImagePromptText({ prompt, aspectRatio, style } = {}) {
  const base = String(prompt ?? '').trim()
  const extras = []
  if (aspectRatio) extras.push(`比例 ${aspectRatio}`)
  if (style) extras.push(`风格：${style}`)
  const body = extras.length ? `${base}（${extras.join('，')}）` : base
  if (/^\s*生成图片[:：]/.test(body)) return body
  return `生成图片：${body}`
}

/**
 * 构造豆包视频生成提示词（兼容文生视频与首帧图生视频）。
 * @param {object} opts - `{ prompt, aspectRatio, duration, hasReferenceImage }`。
 * @returns {string} 规范化视频生成文本。
 */
export function buildVideoPromptText({ prompt, aspectRatio, duration, hasReferenceImage } = {}) {
  const base = String(prompt ?? '').trim()
  const extras = []
  if (hasReferenceImage) extras.push('以上传参考图片作为首帧画面')
  if (aspectRatio) extras.push(`画面比例 ${aspectRatio}`)
  if (Number.isFinite(Number(duration)) && Number(duration) > 0) extras.push(`时长约 ${Number(duration)} 秒`)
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
    downloadMedia = downloadMediaToLocal,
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

  const pruneDaily = () => {
    const keys = Object.keys(daily).sort()
    while (keys.length > MAX_DAILY_DAYS) {
      const oldest = keys.shift()
      if (oldest) delete daily[oldest]
    }
  }

  const pruneJobs = () => {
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

  const recordDaily = ({ kind, ok, via, latencyMs = 0 }) => {
    const day = beijingDayKey()
    if (!daily[day]) daily[day] = { images: 0, videos: 0, fallbacks: 0, failures: 0, totalLatencyMs: 0 }
    if (ok) {
      if (kind === 'video') daily[day].videos += 1
      else daily[day].images += 1
      if (via === 'fallback') daily[day].fallbacks += 1
    } else {
      daily[day].failures += 1
    }
    if (Number.isFinite(latencyMs) && latencyMs > 0) daily[day].totalLatencyMs += Math.round(latencyMs)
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
      let saved = null
      try {
        saved = await downloadMedia(item.url, {
          outputDir: outputDir || config.mediaOutputDir || defaultMediaDir(),
          prefix: prefix || (targetKind === 'video' ? 'doubao-video' : 'doubao-image'),
          expectedKind: targetKind,
          cookieHeader: cookieRes?.header || '',
          signal,
        })
      } catch {
        // 远端下载失败时仍保留远端 URL，不丢失产物
      }
      out.push({
        ...item,
        kind: saved?.kind ?? targetKind,
        ...(saved?.path ? { localPath: saved.path, bytes: saved.bytes, ext: saved.ext } : {}),
      })
    }
    return out
  }

  /**
   * 同步执行一次生图（或干跑预检），并默认下载无水印原图落盘。
   * @param {object} params - 生图请求参数。
   * @returns {Promise<object>} 生成与落盘结果。
   */
  async function generateImage(params = {}) {
    if (!engine || typeof engine.chatOnce !== 'function') {
      throw new Error('媒体引擎尚未就绪')
    }
    const {
      prompt,
      model = config.defaultImageModel || config.defaultModel || 'doubao',
      aspectRatio,
      style,
      referenceImages = [],
      outputDir,
      download = true,
      dryRun = false,
      signal,
      timeoutMs,
    } = params

    const cleanPrompt = String(prompt ?? '').trim()
    if (!cleanPrompt) throw new Error('生图提示词 prompt 不能为空')
    await enforceSpendGate({ isVideo: false, dryRun })

    const wirePrompt = buildImagePromptText({ prompt: cleanPrompt, aspectRatio, style })
    const refs = Array.isArray(referenceImages) ? referenceImages.filter(Boolean) : []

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
        summary: `[dryRun 预检] 将以模型 "${model}" 调用豆包生图技能：${wirePrompt}${refs.length ? `（附带 ${refs.length} 张参考图）` : ''}`,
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
    let res = null
    let items = []
    let via = 'doubao'
    let doubaoErr = null
    try {
      res = await engine.chatOnce({
        model,
        executionMode: 'cloud',
        skill: 'imageGen',
        messages: [{ role: 'user', content: wirePrompt }],
        ...(refs.length ? { referenceImages: refs } : {}),
        signal,
        timeoutMs,
      })
      const mediaList = (res.media ?? []).filter(m => m?.url && (m.kind === 'image' || !m.kind))
      items = download
        ? await downloadItems(mediaList, { expectedKind: 'image', outputDir, prefix: 'doubao-img', signal })
        : mediaList
    } catch (err) {
      doubaoErr = err
    }

    if (!items.length && config.fallbackImageBaseUrl && config.fallbackImageModel) {
      try {
        const fbItems = await tryFallbackImage({ prompt: cleanPrompt, aspectRatio, outputDir, download, signal })
        if (fbItems?.length) {
          items = fbItems
          via = 'fallback'
          doubaoErr = null
        }
      } catch (fbErr) {
        if (!doubaoErr) doubaoErr = fbErr
      }
    }

    const elapsedMs = Date.now() - startedAt
    if (doubaoErr && !items.length) {
      recordDaily({ kind: 'image', ok: false, via, latencyMs: elapsedMs })
      const errJob = {
        id: `img_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        kind: 'image',
        status: 'failed',
        stage: 'failed',
        progress: 0,
        model,
        prompt: cleanPrompt,
        via,
        createdAt: startedAt,
        updatedAt: Date.now(),
        items: [],
        error: doubaoErr?.message ?? String(doubaoErr),
        summary: `生图失败: ${doubaoErr?.message ?? doubaoErr}`,
      }
      pruneJobs()
      jobs.set(errJob.id, errJob)
      persistState()
      throw doubaoErr
    }

    const localPaths = items.map(i => i.localPath).filter(Boolean)
    const urls = items.map(i => i.url).filter(Boolean)
    const leadText = via === 'fallback'
      ? `豆包主通道未出图，已自动降级到备用通道（${config.fallbackImageModel}）生成：`
      : (res?.text || '')
    const summary = summarizeMedia('image', items, leadText)

    const imgJob = {
      id: `img_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
      kind: 'image',
      status: items.length > 0 ? 'completed' : 'failed',
      stage: items.length > 0 ? 'completed' : 'failed',
      progress: items.length > 0 ? 100 : 0,
      model: via === 'fallback' ? config.fallbackImageModel : (res?.model || model),
      prompt: cleanPrompt,
      via,
      createdAt: startedAt,
      updatedAt: Date.now(),
      items,
      url: urls[0],
      localPath: localPaths[0],
      summary,
    }
    pruneJobs()
    jobs.set(imgJob.id, imgJob)
    recordDaily({ kind: 'image', ok: items.length > 0, via, latencyMs: elapsedMs })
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
    if (!engine || typeof engine.streamChat !== 'function') {
      throw new Error('媒体引擎尚未就绪')
    }
    const {
      prompt,
      model = config.defaultVideoModel || 'doubao',
      imagePath,
      aspectRatio,
      duration,
      wait = 'grace',
      waitGraceMs = config.videoWaitGraceMs ?? 120_000,
      outputDir,
      download = true,
      dryRun = false,
      signal,
    } = params

    const cleanPrompt = String(prompt ?? '').trim()
    if (!cleanPrompt) throw new Error('生视频提示词 prompt 不能为空')
    await enforceSpendGate({ isVideo: true, dryRun })

    const refs = imagePath ? [imagePath] : []
    const wirePrompt = buildVideoPromptText({
      prompt: cleanPrompt,
      aspectRatio,
      duration,
      hasReferenceImage: refs.length > 0,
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
        items: [],
        summary: `[dryRun 预检] 将以模型 "${model}" 调用豆包视频技能：${wirePrompt}${refs.length ? `（首帧参考图: ${refs[0]}）` : ''}`,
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
      via: 'doubao',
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
          if (ev.type === 'text' && ev.text) {
            replyText += ev.text
            job.stage = 'rendering'
            job.progress = Math.max(job.progress, 40)
            job.updatedAt = Date.now()
          } else if (ev.type === 'media' && ev.media) {
            collectedMedia.push(ev.media)
            job.stage = ev.media.kind === 'video' ? 'downloading' : 'rendering'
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
        const items = download
          ? await downloadItems(finalMedia, { expectedKind: 'video', outputDir, prefix: 'doubao-vid', signal: ctrl.signal })
          : finalMedia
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
          job.error = err?.message ?? String(err)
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
    if (!job) return { ok: false, error: `未找到视频任务: ${id}` }
    const ctrl = controllers.get(id)
    if (ctrl) ctrl.abort(new Error('cancelled_by_user'))
    if (job.status === 'queued' || job.status === 'in_progress') {
      job.status = 'cancelled'
      job.stage = 'cancelled'
      job.error = '视频生成任务已取消'
      job.summary = job.error
      job.updatedAt = Date.now()
      persistState()
    }
    return { ok: true, job: snapshotJob(job) }
  }

  function getDailyStats() {
    const today = beijingDayKey()
    const current = daily[today] ?? { images: 0, videos: 0, fallbacks: 0, failures: 0, totalLatencyMs: 0 }
    return {
      today,
      stats: { ...current },
      recentDays: Object.entries(daily)
        .sort(([a], [b]) => b.localeCompare(a))
        .slice(0, 7)
        .map(([date, row]) => ({ date, ...row })),
    }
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

  return {
    generateImage,
    startVideoJob,
    resumeJob,
    recordStreamMedia,
    getJob,
    listJobs,
    cancelJob,
    getDailyStats,
    isMediaPathSupported: p => Boolean(mediaKindForPath(p)),
  }
}

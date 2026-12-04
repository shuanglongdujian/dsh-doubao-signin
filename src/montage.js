/**
 * 画廊短片拼接模块（灵感源自 naletko/dsh-image-studio lib/montage.js，MIT 许可）：
 * 将画廊选中的多张静图与多段视频标准化为统一尺寸、帧率与音轨，再无损合并成单条 MP4 并纳入画廊。
 *
 * @module src/montage.js
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

export const MONTAGE_ASPECTS = Object.freeze({
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '3:4': { width: 1080, height: 1440 },
  '4:3': { width: 1440, height: 1080 },
})

export const MONTAGE_FPS = 30
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif'])
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.mkv'])

function runCmd(bin, args, timeoutMs = 120_000) {
  return new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { proc.kill('SIGKILL') } catch { /* ignore */ }
      resolve({ code: -1, stdout, stderr: `${stderr}\n执行超时` })
    }, timeoutMs)

    proc.stdout?.on('data', d => { stdout += d.toString() })
    proc.stderr?.on('data', d => { stderr += d.toString() })
    proc.on('error', err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: err.code === 'ENOENT' ? 127 : -1, stdout, stderr: err.message })
    })
    proc.on('close', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

/**
 * 探测本机 `ffmpeg` 是否可用。
 * @param {object} [opts] - `{ executable, runner }`。
 * @returns {Promise<{ ok: boolean, version?: string, message?: string }>} 探测结果。
 */
export async function probeFfmpeg({ executable = 'ffmpeg', runner = runCmd } = {}) {
  const res = await runner(executable, ['-version'], 12_000)
  const first = String(res.stdout || res.stderr || '').split(/\r?\n/)[0].trim()
  if (res.code !== 0 || !first) {
    return { ok: false, message: first || '未检测到可用 ffmpeg（请安装并添加到系统 PATH）' }
  }
  return { ok: true, version: first }
}

function escapeConcatPath(p) {
  return String(p).replace(/\\/g, '/').replace(/'/g, "'\\''")
}

/**
 * 规划标准化分段与 concat 合并命令。
 * @param {object} opts - `{ segments, aspectRatio, scratchDir, outputFile }`。
 * @returns {{ segmentCommands: Array<{ args: string[], file: string }>, concatFileContent: string, concatArgs: string[] }} 执行计划。
 */
export function planMontage({ segments = [], aspectRatio = '16:9', scratchDir, outputFile }) {
  const dim = MONTAGE_ASPECTS[aspectRatio] ?? MONTAGE_ASPECTS['16:9']
  const scalePad = `scale=${dim.width}:${dim.height}:force_original_aspect_ratio=decrease,pad=${dim.width}:${dim.height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${MONTAGE_FPS},format=yuv420p`
  const segmentCommands = []
  const concatLines = []

  segments.forEach((seg, idx) => {
    const outSeg = join(scratchDir, `seg-${String(idx).padStart(3, '0')}.mp4`)
    const ext = extname(seg.path).toLowerCase()
    const isStill = seg.kind === 'image' || IMAGE_EXTS.has(ext)
    const sec = Math.min(30, Math.max(1, Number(seg.seconds) || 3))

    const args = ['-y']
    if (isStill) {
      args.push('-loop', '1', '-t', String(sec), '-i', seg.path)
    } else {
      args.push('-i', seg.path)
    }
    // 统一无音轨或生成静音轨，保证 concat demuxer 流格式一致
    args.push(
      '-f', 'lavfi', '-t', String(isStill ? sec : 600), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-vf', scalePad,
      '-map', '0:v:0', '-map', isStill ? '1:a:0' : '0:a?',
      '-shortest',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      outSeg,
    )
    segmentCommands.push({ args, file: outSeg })
    concatLines.push(`file '${escapeConcatPath(outSeg)}'`)
  })

  const concatListPath = join(scratchDir, 'segments.txt')
  const concatArgs = [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatListPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    outputFile,
  ]

  return {
    segmentCommands,
    concatListPath,
    concatFileContent: concatLines.join('\n') + '\n',
    concatArgs,
  }
}

/**
 * 执行画廊剪辑拼接并写入输出目录。
 * @param {object} opts - `{ segments, aspectRatio, outputDir, executable, runner }`。
 * @returns {Promise<{ ok: boolean, path?: string, bytes?: number, error?: string, noFfmpeg?: boolean }>} 执行结果。
 */
export async function runMontage({
  segments = [],
  aspectRatio = '16:9',
  outputDir,
  executable = 'ffmpeg',
  runner = runCmd,
} = {}) {
  const valid = (Array.isArray(segments) ? segments : []).filter(s => {
    if (!s?.path || !existsSync(s.path)) return false
    const ext = extname(s.path).toLowerCase()
    return IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext)
  })
  if (valid.length < 2) {
    return { ok: false, error: '请至少选择 2 张图片或视频片段再进行拼接' }
  }

  const probe = await probeFfmpeg({ executable, runner })
  if (!probe.ok) {
    return { ok: false, noFfmpeg: true, error: probe.message }
  }

  mkdirSync(outputDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const suffix = createHash('sha256').update(valid.map(v => v.path).join('|') + Date.now()).digest('hex').slice(0, 6)
  const outputFile = join(outputDir, `montage-${stamp}-${suffix}.mp4`)
  const scratchDir = mkdtempSync(join(tmpdir(), 'dsh-montage-'))

  try {
    const plan = planMontage({ segments: valid, aspectRatio, scratchDir, outputFile })
    for (const cmd of plan.segmentCommands) {
      const res = await runner(executable, cmd.args, 180_000)
      if (res.code !== 0) {
        return { ok: false, error: `分段转码失败: ${String(res.stderr || '').slice(-300)}` }
      }
    }
    writeFileSync(plan.concatListPath, plan.concatFileContent, 'utf8')
    const merged = await runner(executable, plan.concatArgs, 180_000)
    if (merged.code !== 0 || !existsSync(outputFile)) {
      return { ok: false, error: `视频合并失败: ${String(merged.stderr || '').slice(-300)}` }
    }
    const stat = statSync(outputFile)
    return { ok: true, path: outputFile, bytes: stat.size }
  } finally {
    try { rmSync(scratchDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

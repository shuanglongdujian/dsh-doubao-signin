#!/usr/bin/env node
/**
 * 一键将零依赖 ComfyUI 节点包（ComfyUI-Doubao-Muse-Hub）安装到本机 ComfyUI 的 custom_nodes 目录。
 *
 * 用法：
 *   node scripts/install-comfyui.mjs --comfyui "D:\ComfyUI"
 *   node scripts/install-comfyui.mjs --comfyui "D:\ComfyUI" --uninstall
 *   node scripts/install-comfyui.mjs --dry-run
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const NODE_PACK_NAME = 'ComfyUI-Doubao-Muse-Hub'
export const SOURCE_PACK_DIR = path.join(ROOT, 'integrations', 'comfyui', NODE_PACK_NAME)

export function parseComfyArgs(argv) {
  const out = { comfyui: '', uninstall: false, dryRun: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i]
    if ((cur === '--comfyui' || cur === '--dir') && argv[i + 1]) out.comfyui = argv[++i]
    else if (cur === '--uninstall') out.uninstall = true
    else if (cur === '--dry-run') out.dryRun = true
    else if (cur === '-h' || cur === '--help') out.help = true
  }
  return out
}

export function detectComfyCustomNodesDir(explicit = '', env = process.env) {
  const candidates = []
  if (explicit) {
    const abs = path.resolve(explicit)
    candidates.push(path.basename(abs).toLowerCase() === 'custom_nodes' ? abs : path.join(abs, 'custom_nodes'))
    candidates.push(path.join(abs, 'ComfyUI', 'custom_nodes'))
  }
  if (env.COMFYUI_DIR) {
    const abs = path.resolve(env.COMFYUI_DIR)
    candidates.push(path.join(abs, 'custom_nodes'))
  }
  const home = os.homedir()
  candidates.push(
    path.join(home, 'ComfyUI', 'custom_nodes'),
    path.join(home, 'Documents', 'ComfyUI', 'custom_nodes'),
    'C:\\ComfyUI\\custom_nodes',
    'D:\\ComfyUI\\custom_nodes',
  )
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isDirectory()) return c
  }
  return null
}

function copyTreeClean(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name.endsWith('.pyc')) continue
    const s = path.join(src, entry.name)
    const d = path.join(dst, entry.name)
    if (entry.isDirectory()) copyTreeClean(s, d)
    else fs.copyFileSync(s, d)
  }
}

export function runComfyInstaller(opts) {
  if (!fs.existsSync(SOURCE_PACK_DIR)) {
    throw new Error(`找不到源节点目录: ${SOURCE_PACK_DIR}`)
  }
  const customNodesDir = detectComfyCustomNodesDir(opts.comfyui)
  if (!customNodesDir) {
    throw new Error(
      '未自动探测到本机 ComfyUI/custom_nodes 目录。\n' +
      '请通过 --comfyui 指定路径，例如：\n' +
      '  node scripts/install-comfyui.mjs --comfyui "D:\\ComfyUI"',
    )
  }
  const targetDir = path.join(customNodesDir, NODE_PACK_NAME)
  if (opts.uninstall) {
    console.log(`[install-comfyui] 卸载目录: ${targetDir}`)
    if (!opts.dryRun && fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true })
    }
    return { action: 'uninstall', targetDir }
  }
  console.log(`[install-comfyui] 源目录:   ${SOURCE_PACK_DIR}`)
  console.log(`[install-comfyui] 目标目录: ${targetDir}`)
  if (!opts.dryRun) {
    if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true })
    copyTreeClean(SOURCE_PACK_DIR, targetDir)
  }
  console.log('\n✅ ComfyUI 节点与 3 套预设工作流已安装完成！')
  console.log('下一步：')
  console.log('  1. 确保网关已运行（DSH 自动启动或执行 npm run gateway），访问 http://127.0.0.1:8793/ui 扫码登录；')
  console.log('  2. 重启 ComfyUI，在节点菜单搜索 "Doubao & Muse Hub (Free)" 或直接拖入 workflows/*.json 即可开跑。')
  return { action: 'install', targetDir }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const opts = parseComfyArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('用法: node scripts/install-comfyui.mjs [--comfyui <ComfyUI目录>] [--uninstall] [--dry-run]')
    process.exit(0)
  }
  try {
    runComfyInstaller(opts)
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

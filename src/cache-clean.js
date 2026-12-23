/** 仅清理插件浏览器中可重建的缓存。目录链接及其目标都不参与统计和删除。 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { stateDir as stateRoot } from './login.js'
export { stateRoot }

export const CACHE_DIRS = Object.freeze([
  'Default/Cache',
  'Default/Code Cache',
  'Default/GPUCache',
  'Default/DawnGraphiteCache',
  'Default/DawnWebGPUCache',
  'GPUPersistentCache',
  'component_crx_cache',
  'GrShaderCache',
  'ShaderCache',
])

const mb = bytes => Math.round(bytes / 1048576 * 10) / 10

async function directory(p) {
  const info = await fs.lstat(p).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  return info?.isDirectory() && !info.isSymbolicLink()
}

export async function listProfileRoots(root = stateRoot()) {
  if (!await directory(root)) return []
  const profiles = [path.join(root, 'browser-profile')]
  for (const group of ['accounts', 'checkin-profiles']) {
    const parent = path.join(root, group)
    if (!await directory(parent)) continue
    for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      profiles.push(path.join(parent, entry.name, group === 'accounts' ? 'browser-profile' : ''))
    }
  }
  const roots = []
  for (const profile of profiles) if (await directory(profile)) roots.push(profile)
  return roots
}

// 逐层检查包括 Default 在内的每一级目录，避免经过 junction 越出浏览器目录。
async function safeDirectory(base, target) {
  const relative = path.relative(base, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false
  let current = base
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part)
    if (!await directory(current)) return false
  }
  return true
}

async function dirBytes(dir) {
  let bytes = 0
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) bytes += await dirBytes(file)
    else if (entry.isFile()) bytes += (await fs.lstat(file)).size
    else throw new Error('缓存目录含链接或特殊文件')
  }
  return bytes
}

async function scan(clean) {
  const base = stateRoot()
  const profiles = []
  const failed = []
  let totalBytes = 0
  let freedBytes = 0
  for (const root of await listProfileRoots(base)) {
    const profile = path.relative(base, root).split(path.sep).join('/')
    const items = []
    let bytes = 0
    for (const rel of CACHE_DIRS) {
      const target = path.join(root, rel)
      try {
        if (!await safeDirectory(base, target)) continue
        const size = await dirBytes(target)
        if (size) items.push({ rel, bytes: size })
        bytes += size
        if (!clean || !await safeDirectory(base, target)) continue
        await fs.rm(target, { recursive: true, force: false })
        freedBytes += size
      } catch {
        failed.push(profile + '/' + rel)
      }
    }
    if (bytes) profiles.push({ profile, bytes, items })
    totalBytes += bytes
  }
  return clean
    ? { ok: !failed.length, freedBytes, freedMB: mb(freedBytes), failed }
    : { totalBytes, totalMB: mb(totalBytes), profiles, failed }
}

export const measureCache = () => scan(false)
export const cleanCache = () => scan(true)

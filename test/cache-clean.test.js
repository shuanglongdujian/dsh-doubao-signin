/** 缓存清理模块测试：验证只清缓存、不动登录态。 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CACHE_DIRS, measureCache, cleanCache, stateRoot, listProfileRoots } from '../src/cache-clean.js'

function makeProfile() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cache-test-'))
  const state = path.join(root, 'doubao-signin')
  const prof = path.join(state, 'browser-profile')
  fs.mkdirSync(path.join(prof, 'Default', 'Cache'), { recursive: true })
  fs.mkdirSync(path.join(prof, 'Default', 'Code Cache'), { recursive: true })
  fs.mkdirSync(path.join(prof, 'component_crx_cache'), { recursive: true })
  fs.mkdirSync(path.join(prof, 'Default', 'Local Storage'), { recursive: true })
  fs.writeFileSync(path.join(prof, 'Default', 'Cache', 'data_0'), Buffer.alloc(1024 * 1024))
  fs.writeFileSync(path.join(prof, 'Default', 'Code Cache', 'js'), Buffer.alloc(512 * 1024))
  fs.writeFileSync(path.join(prof, 'component_crx_cache', 'x.bin'), Buffer.alloc(256 * 1024))
  fs.writeFileSync(path.join(prof, 'Default', 'Local Storage', 'leveldb.ldb'), 'keep')
  fs.writeFileSync(path.join(prof, 'Default', 'Cookies'), 'cookie-data')
  fs.writeFileSync(path.join(prof, 'Default', 'Preferences'), '{}')
  return { root, prof }
}

test('cleanCache：只删除缓存目录，保留 Local Storage / Cookies / Preferences', async () => {
  const { root, prof } = makeProfile()
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  try {
    assert.equal(stateRoot(), path.join(root, 'doubao-signin'))
    assert.deepEqual(await listProfileRoots(), [prof])
    const before = await measureCache()
    assert.ok(before.totalBytes > 0, `应能统计到缓存: ${before.totalBytes}`)
    assert.ok(before.totalMB > 1.5)

    const res = await cleanCache()
    assert.equal(res.ok, true)
    assert.ok(res.freedBytes > 0, `应释放缓存: ${res.freedBytes}`)
    assert.equal(fs.existsSync(path.join(prof, 'Default', 'Cache')), false)
    assert.equal(fs.existsSync(path.join(prof, 'component_crx_cache')), false)
    // 登录态必须保留
    assert.equal(fs.readFileSync(path.join(prof, 'Default', 'Cookies'), 'utf8'), 'cookie-data')
    assert.equal(fs.readFileSync(path.join(prof, 'Default', 'Preferences'), 'utf8'), '{}')
    assert.equal(fs.readFileSync(path.join(prof, 'Default', 'Local Storage', 'leveldb.ldb'), 'utf8'), 'keep')
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('CACHE_DIRS 白名单不包含 Cookie/Local Storage 等登录态目录', () => {
  for (const rel of CACHE_DIRS) {
    const lower = rel.toLowerCase()
    assert.ok(!lower.includes('cookie'), `不应包含 cookie 目录: ${rel}`)
    assert.ok(!lower.includes('local storage'), `不应包含 local storage: ${rel}`)
    assert.ok(!lower.includes('indexeddb'), `不应包含 indexeddb: ${rel}`)
    assert.ok(!lower.includes('preferences'), `不应包含 preferences: ${rel}`)
  }
})

test('不穿过 Default 或账号目录的链接，也不把名为 Cache 的普通文件当目录删除', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cache-link-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const external = path.join(root, 'outside')
  const keep = path.join(external, 'Cache', 'keep')
  const profile = path.join(stateRoot(), 'browser-profile')
  fs.mkdirSync(path.dirname(keep), { recursive: true })
  fs.writeFileSync(keep, 'preserve')
  fs.mkdirSync(profile, { recursive: true })
  fs.symlinkSync(external, path.join(profile, 'Default'), 'junction')
  fs.symlinkSync(external, path.join(stateRoot(), 'accounts'), 'junction')
  fs.writeFileSync(path.join(profile, 'ShaderCache'), 'preserve')
  assert.equal((await measureCache()).totalBytes, 0)
  assert.equal((await cleanCache()).freedBytes, 0)
  assert.equal(fs.readFileSync(keep, 'utf8'), 'preserve')
  assert.equal(fs.readFileSync(path.join(profile, 'ShaderCache'), 'utf8'), 'preserve')
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { parseArgs, syncProfileBundles } from '../scripts/install-dsh.mjs'

test('parseArgs 解析默认参数与自定义选项', () => {
  const def = parseArgs([])
  assert.equal(def.profile, 'desktop')
  assert.equal(def.uninstall, false)
  assert.equal(def.dryRun, false)

  const custom = parseArgs(['--profile', 'web', '--source', './pkg.tgz', '--registry', 'https://registry.npmmirror.com', '--dry-run'])
  assert.equal(custom.profile, 'web')
  assert.equal(custom.source, './pkg.tgz')
  assert.equal(custom.registry, 'https://registry.npmmirror.com')
  assert.equal(custom.dryRun, true)
})

test('syncProfileBundles 幂等添加并支持移除 dsh.profile.bundles', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-install-test-'))
  try {
    const manifestPath = path.join(tmp, 'package.json')
    fs.writeFileSync(manifestPath, JSON.stringify({ name: 'dsh-profile-desktop', private: true }, null, 2) + '\n', 'utf8')

    const r1 = syncProfileBundles(tmp, 'dsh-doubao-signin', 'add')
    assert.equal(r1.changed, true)
    assert.deepEqual(r1.bundles, ['dsh-doubao-signin'])

    const r2 = syncProfileBundles(tmp, 'dsh-doubao-signin', 'add')
    assert.equal(r2.changed, false)
    assert.deepEqual(r2.bundles, ['dsh-doubao-signin'])

    const saved = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    assert.deepEqual(saved.dsh.profile.bundles, ['dsh-doubao-signin'])

    const r3 = syncProfileBundles(tmp, 'dsh-doubao-signin', 'remove')
    assert.equal(r3.changed, true)
    assert.deepEqual(r3.bundles, [])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

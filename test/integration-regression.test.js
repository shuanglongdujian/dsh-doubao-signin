import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DEFAULTS } from '../index.js'
import { findNearbyRuntimePnpm, parseArgs, runInstaller, resolvePnpmCommand } from '../scripts/install-dsh.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function getFreePort() {
  return new Promise(resolve => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port
      srv.close(() => resolve(p))
    })
  })
}

test('cordis.patch.yml 的网关与自动签到默认值与 DEFAULTS 一致（自动签到默认开启，模型默认不隐藏）', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.equal(DEFAULTS.openaiGatewayEnabled, false)
  assert.equal(DEFAULTS.autoCheckin, true)
  assert.match(raw, /openaiGatewayEnabled:\s*false/)
  assert.match(raw, /autoCheckin:\s*true/)
  assert.deepEqual(DEFAULTS.hiddenModels, [])
})

test('resolvePnpmCommand 找到可用运行时（内置 pnpm.cjs 或随 Node 的 npm-cli.js）', () => {
  const r = resolvePnpmCommand(os.homedir())
  assert.equal(r.command, process.execPath)
  assert.ok(r.prefixArgs[0] && fs.existsSync(r.prefixArgs[0]), `运行时入口应真实存在: ${r.prefixArgs[0]}`)
  if (findNearbyRuntimePnpm(ROOT)) assert.equal(r.kind, 'pnpm', '源码目录旁存在桌面版内置 pnpm.cjs 时应优先用它，而不是退回 npm')
})

test('findNearbyRuntimePnpm 能在自定义 DSH 安装目录附近找到内置 pnpm.cjs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-nearby-pnpm-'))
  try {
    const repo = path.join(tmp, 'some-workspace', 'repo')
    const pnpmCjs = path.join(tmp, 'harness', 'resources', 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs')
    fs.mkdirSync(repo, { recursive: true })
    fs.mkdirSync(path.dirname(pnpmCjs), { recursive: true })
    fs.writeFileSync(pnpmCjs, '// fake pnpm\n')
    assert.equal(findNearbyRuntimePnpm(repo), pnpmCjs)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('runInstaller：Windows EINVAL 或退出码非 0 时不改 bundles 并回滚，dry-run 与参数注入不落盘', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-install-reg-'))
  try {
    const manifestPath = path.join(tmp, 'package.json')
    const seed = { name: 'dsh-profile-desktop', private: true, dependencies: {} }
    fs.writeFileSync(manifestPath, JSON.stringify(seed, null, 2) + '\n', 'utf8')

    // 1. spawnSync 返回 error EINVAL + status null（旧 bug 会当成成功继续写 bundles 或误导）
    let calls = 0
    assert.throws(() => runInstaller(
      { profile: 'desktop', dir: tmp, source: 'file:///pkg.tgz', registry: '', uninstall: false, dryRun: false },
      { spawnImpl: () => { calls++; return { error: Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' }), status: null } } },
    ), /安装命令失败/)
    assert.equal(calls, 1)
    assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), seed)

    // 2. 包管理器退出码非 0，即使改写了 manifest 也要回滚
    assert.throws(() => runInstaller(
      { profile: 'desktop', dir: tmp, source: 'file:///pkg.tgz', registry: '', uninstall: false, dryRun: false },
      {
        spawnImpl: () => {
          fs.writeFileSync(manifestPath, '{"broken":true}')
          return { status: 1 }
        },
      },
    ), /退出码 1/)
    assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), seed)

    // 3. dry-run 不写磁盘、不执行 spawn
    const dry = runInstaller(
      { profile: 'desktop', dir: tmp, source: './x.tgz', registry: '', uninstall: false, dryRun: true },
      { spawnImpl: () => { throw new Error('dry-run 不应执行 spawn') } },
    )
    assert.equal(dry.action, 'dry-run')
    assert.deepEqual(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), seed)

    // 4. --profile 禁止路径穿越，--source 禁止 '-' 开头的参数注入
    assert.throws(() => runInstaller({ profile: '../escape', source: 'x', uninstall: false, dryRun: true }), /非法的 profile/)
    assert.throws(() => runInstaller({ dir: tmp, source: '--evil-flag', uninstall: false, dryRun: true }), /非法安装源/)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('build-index.mjs 校验失败时绝不覆盖或写出脏索引文件', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-index-reg-'))
  try {
    const out = path.join(tmp, 'market-index.json')
    fs.writeFileSync(out, 'KEEP_OLD_CONTENT\n')
    // timestamp 传非数字 -> NaN，官方 parseMarketIndex 会拒绝；脚本必须以非 0 退出且保留旧内容。
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-index.mjs'), '--commit', 'a'.repeat(40), '--timestamp', 'abc', '--out', out], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    assert.notEqual(res.status, 0, `非法 timestamp 应校验失败，stdout=${res.stdout} stderr=${res.stderr}`)
    assert.equal(fs.readFileSync(out, 'utf8'), 'KEEP_OLD_CONTENT\n')
    assert.equal(fs.readdirSync(tmp).filter(f => f.includes('.tmp-')).length, 0, '失败后不得残留临时文件')

    const ok = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-index.mjs'), '--commit', 'a'.repeat(40), '--timestamp', '1700000000', '--out', out], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).format, 1)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('index.js 网关热启停：配置开启自动监听+本地 Key 鉴权，关闭后释放端口，dispose 回收', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-gw-hot-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmp
  const port = await getFreePort()
  const disposers = []
  const timers = []
  const origSetInterval = globalThis.setInterval
  globalThis.setInterval = (...args) => {
    const timer = origSetInterval(...args)
    timers.push(timer)
    return timer
  }
  t.after(() => {
    globalThis.setInterval = origSetInterval
    for (const timer of timers) clearInterval(timer)
    for (const fn of disposers.splice(0).reverse()) {
      try { fn() } catch { /* ignore */ }
    }
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const config = {
    exePath: path.join(tmp, 'missing.exe'),
    autoCheckin: false,
    openaiGatewayEnabled: false,
    openaiGatewayPort: port,
  }
  const ctx = {
    tools: { register: () => () => {} },
    llm: { registerAdapter: () => () => {} },
    logger: { info() {}, warn() {}, error() {} },
    effect: fn => {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return d
    },
  }
  await import(pathToFileURL(path.join(ROOT, 'index.js')).href + '?regression-gw')
    .then(mod => mod.apply(ctx, config))

  const probe = async p => {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/health`)
      return r.status
    } catch {
      return 0
    }
  }
  assert.equal(await probe(port), 0, '默认 openaiGatewayEnabled=false 不应监听端口')

  // 开启网关，等待热同步生效（轮询最多 5 秒）
  config.openaiGatewayEnabled = true
  let status = 0
  for (let i = 0; i < 25 && status !== 200; i++) {
    await sleep(200)
    status = await probe(port)
  }
  assert.equal(status, 200, '开启配置后网关应在数秒内自动监听')

  // 无 Key 调业务接口被拒绝（本地自动 token 生效），带 token 通过
  const noAuth = await fetch(`http://127.0.0.1:${port}/v1/models`)
  assert.equal(noAuth.status, 401)
  const token = fs.readFileSync(path.join(tmp, 'doubao-signin', 'gateway-local-token'), 'utf8').trim()
  assert.ok(token.length >= 32)
  const authed = await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { authorization: `Bearer ${token}` } })
  assert.equal(authed.status, 200)

  // 关闭开关后端口释放
  config.openaiGatewayEnabled = false
  let off = 200
  for (let i = 0; i < 25 && off !== 0; i++) {
    await sleep(200)
    off = await probe(port)
  }
  assert.equal(off, 0, '关闭开关后网关应自动停止监听')
})

test('npm pack 离线包包含 README/screenshots.json 引用的截图与核心入口（可独立 import）', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-pack-reg-'))
  try {
    const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    const res = spawnSync(process.execPath, [npmCli, 'pack', '--pack-destination', tmp, '--silent'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
    })
    const name = (res.stdout || '').trim().split(/\r?\n/).pop()
    assert.equal(res.status, 0, res.stderr)
    assert.ok(name && fs.existsSync(path.join(tmp, name)), 'npm pack 应产出 tgz')
    const listing = spawnSync('tar', ['-tzf', path.join(tmp, name)], { encoding: 'utf8' }).stdout
    assert.ok(listing.includes('package/docs/screenshots/01-studio-gallery.png'), 'tarball 应包含 README/screenshots.json 引用的截图')
    assert.ok(listing.includes('package/client/doubao-card.js'))
    assert.ok(listing.includes('package/index.js'))

    spawnSync('tar', ['-xzf', path.join(tmp, name), '-C', tmp], { encoding: 'utf8' })
    const pkgDir = path.join(tmp, 'package')
    assert.ok(fs.existsSync(path.join(pkgDir, 'docs', 'screenshots', '04-models-catalog.png')))
    const mod = await import(pathToFileURL(path.join(pkgDir, 'index.js')).href + `?pack=${Date.now()}`)
    assert.equal(typeof mod.apply, 'function')
    assert.equal(typeof mod.DEFAULTS, 'object')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

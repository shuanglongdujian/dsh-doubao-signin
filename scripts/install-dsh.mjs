#!/usr/bin/env node
/**
 * 将 dsh-doubao-signin 一键安装并注册到 DeepSeek Harness（DSH）指定 profile。
 *
 * 解决直接跑 `pnpm add` 的三大痛点：
 *   1. 自动使用 DSH 自带的 Node / pnpm 运行时，无需全局安装 Node 或 pnpm；
 *   2. 自动适配 workspace 根目录（`-w`）并关闭 `auto-install-peers` 避免宿主私有 peer 404；
 *   3. 自动将 `dsh-doubao-signin` 写入 `<profile>/package.json` 的 `dsh.profile.bundles`，
 *      确保重启 DSH 后插件真实加载。
 *
 * 用法：
 *   node scripts/install-dsh.mjs                       # 安装当前本地仓库到 desktop profile
 *   node scripts/install-dsh.mjs --profile web         # 安装到 web profile
 *   node scripts/install-dsh.mjs --source <tgz|spec>   # 安装指定 .tgz / npm 包名 / git 地址
 *   node scripts/install-dsh.mjs --dir <profileDir>    # 指定自定义 profile 目录
 *   node scripts/install-dsh.mjs --uninstall           # 从 profile 中卸载并取消注册
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG_NAME = 'dsh-doubao-signin'
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

/**
 * 解析命令行参数。
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const args = {
    profile: 'desktop',
    dir: '',
    source: '',
    registry: '',
    uninstall: false,
    dryRun: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i]
    if (cur === '--profile' && argv[i + 1]) {
      args.profile = argv[++i]
    } else if (cur === '--dir' && argv[i + 1]) {
      args.dir = argv[++i]
    } else if (cur === '--source' && argv[i + 1]) {
      args.source = argv[++i]
    } else if (cur === '--registry' && argv[i + 1]) {
      args.registry = argv[++i]
    } else if (cur === '--uninstall') {
      args.uninstall = true
    } else if (cur === '--dry-run') {
      args.dryRun = true
    } else if (cur === '-h' || cur === '--help') {
      args.help = true
    }
  }
  return args
}

function findFileUp(startDir, relSegments, maxUp = 5) {
  let cur = path.resolve(startDir)
  for (let i = 0; i <= maxUp; i++) {
    const candidate = path.join(cur, ...relSegments)
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return ''
}

/** 查找随 Node 一起安装的 npm-cli.js（可用 process.execPath 直接执行，不走 .cmd / shell）。 */
function findNpmCli() {
  const nodeDir = path.dirname(process.execPath)
  const candidates = [
    process.env.DSH_NPM_CLI,
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter(Boolean)
  for (const c of candidates) if (fs.existsSync(c)) return c
  return ''
}

/**
 * 从当前源码目录向上逐层查找 DSH 安装目录旁的桌面版内置 pnpm.cjs。
 * 桌面版把 runtime 放在 `<DSH 安装目录>/resources/runtime/primary-runtime/...`，
 * 而普通终端里的 Node 不在该目录下，process.execPath 的向上探测找不到它。
 * @param {string} [startDir] - 源码根目录。
 * @returns {string} pnpm.cjs 路径或空串。
 */
export function findNearbyRuntimePnpm(startDir = ROOT) {
  const rel = ['resources', 'runtime', 'primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs']
  const candidates = base => [
    path.join(base, ...rel),
    path.join(base, 'harness', ...rel),
  ]
  const tryDir = dir => {
    for (const c of candidates(dir)) if (fs.existsSync(c)) return c
    return ''
  }
  let dir = path.resolve(startDir)
  for (let depth = 0; depth < 4; depth++) {
    const hitSelf = tryDir(dir)
    if (hitSelf) return hitSelf
    const parent = path.dirname(dir)
    if (parent === dir) break
    let entries = []
    try {
      entries = fs.readdirSync(parent, { withFileTypes: true })
    } catch {
      entries = []
    }
    for (const entry of entries.slice(0, 200)) {
      if (!entry.isDirectory()) continue
      const hit = tryDir(path.join(parent, entry.name))
      if (hit) return hit
    }
    dir = parent
  }
  return ''
}

/**
 * 解析包管理命令：优先 DSH 内置 pnpm.cjs（支持桌面版 resources/runtime 布局与 ~/.dsh 布局），
 * 找不到则回退到用 Node 直跑 npm-cli.js（避免 Windows 无 shell 执行 pnpm.cmd 触发 EINVAL）。
 * @param {string} home
 */
export function resolvePnpmCommand(home = os.homedir()) {
  const relPnpm = ['dependencies', 'pnpm', 'bin', 'pnpm.cjs']
  const candidates = [
    process.env.DSH_PNPM_CJS,
    path.join(home, '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', relPnpm.join(path.sep)),
    path.join(home, '.dsh', 'dsh-runtimes', 'primary-runtime', relPnpm.join(path.sep)),
    // 桌面安装版布局：<install>/resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.cjs
    findFileUp(process.execPath, ['resources', 'runtime', 'primary-runtime', ...relPnpm], 6),
    findNearbyRuntimePnpm(ROOT),
    process.env.DSH_ROOT && path.join(process.env.DSH_ROOT, 'resources', 'runtime', 'primary-runtime', ...relPnpm),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'deepseek-harness', 'resources', 'runtime', 'primary-runtime', ...relPnpm),
  ].filter(Boolean)
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return { command: process.execPath, prefixArgs: [c], bundled: true, kind: 'pnpm' }
    }
  }
  const npmCli = findNpmCli()
  if (npmCli) {
    return { command: process.execPath, prefixArgs: [npmCli], bundled: true, kind: 'npm' }
  }
  // 最后兜底：非 Windows 直接 pnpm；Windows 绝不裸跑 pnpm.cmd（EINVAL），用 shell:false 不可行时给清晰报错。
  if (process.platform !== 'win32') {
    return { command: 'pnpm', prefixArgs: [], bundled: false, kind: 'pnpm' }
  }
  throw new Error('找不到 DSH 内置 pnpm 或随 Node 自带的 npm-cli.js，请设置环境变量 DSH_PNPM_CJS 指向 pnpm.cjs 后重试。')
}

/**
 * 将插件名幂等地写入或移出 `<profileDir>/package.json` 的 `dsh.profile.bundles`。
 * @param {string} profileDir
 * @param {string} pkgName
 * @param {'add' | 'remove'} mode
 */
export function syncProfileBundles(profileDir, pkgName = PKG_NAME, mode = 'add') {
  const manifestPath = path.join(profileDir, 'package.json')
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`未找到 profile manifest: ${manifestPath}`)
  }
  const raw = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '')
  const manifest = JSON.parse(raw)
  if (typeof manifest.dsh !== 'object' || manifest.dsh === null) manifest.dsh = {}
  if (typeof manifest.dsh.profile !== 'object' || manifest.dsh.profile === null) manifest.dsh.profile = {}
  const prev = Array.isArray(manifest.dsh.profile.bundles) ? [...manifest.dsh.profile.bundles] : []
  let next
  if (mode === 'remove') {
    next = prev.filter(item => item !== pkgName)
  } else {
    next = prev.includes(pkgName) ? prev : [...prev, pkgName]
  }
  const changed = JSON.stringify(prev) !== JSON.stringify(next)
  manifest.dsh.profile.bundles = next
  if (changed) {
    // 原子写入：先写同目录临时文件再 rename 替换，避免进程中断写坏 profile package.json。
    const tmpPath = path.join(profileDir, `.package.json.${process.pid}.${Date.now()}.tmp`)
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
      fs.renameSync(tmpPath, manifestPath)
    } catch (err) {
      try { fs.rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
      throw err
    }
  }
  return { changed, bundles: next, manifestPath }
}

function buildInstallArgs(pm, source, hasWorkspace, registry, isNpmFallback = pm.kind === 'npm') {
  if (typeof source !== 'string' || !source.trim() || source.trim().startsWith('-')) {
    throw new Error(`非法安装源参数（不能为空或以 '-' 开头）：${source}`)
  }
  const src = source.trim()
  if (isNpmFallback) {
    return [
      ...pm.prefixArgs,
      'install',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      '--legacy-peer-deps',
      ...(registry ? [`--registry=${registry}`] : []),
      '--',
      src,
    ]
  }
  return [
    ...pm.prefixArgs,
    'add',
    ...(hasWorkspace ? ['-w'] : []),
    '--config.auto-install-peers=false',
    ...(registry ? [`--registry=${registry}`] : []),
    '--',
    src,
  ]
}

/**
 * 执行安装或卸载流程。
 * @param {ReturnType<typeof parseArgs>} opts
 * @param {object} [deps] - 可注入 `{ spawnImpl }` 便于测试。
 */
export function runInstaller(opts, deps = {}) {
  const spawnImpl = deps.spawnImpl || spawnSync
  const home = os.homedir()
  if (!opts.dir && (typeof opts.profile !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(opts.profile))) {
    throw new Error(`非法的 profile 名称：${opts.profile}（只允许字母、数字、下划线、短横线，禁止 ..）`)
  }
  const profileDir = opts.dir
    ? path.resolve(opts.dir)
    : path.join(home, '.dsh', 'profiles', opts.profile)

  if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
    throw new Error(
      `找不到 DSH profile 目录或其 package.json：${profileDir}\n` +
      `请确认已至少启动过一次 DeepSeek Harness，或通过 --dir / --profile 指定正确目录。`,
    )
  }

  const hasWorkspace = fs.existsSync(path.join(profileDir, 'pnpm-workspace.yaml'))
  const pnpm = resolvePnpmCommand(home)
  const isNpm = pnpm.kind === 'npm'
  const pmLabel = isNpm ? '随 Node 自带的 npm（pnpm 未找到时的回退）' : (pnpm.bundled ? 'DSH 内置 pnpm' : '系统 pnpm')
  const runPm = args => spawnImpl(pnpm.command, args, {
    cwd: profileDir,
    stdio: opts.dryRun ? 'pipe' : 'inherit',
    shell: false,
    windowsHide: true,
    env: { ...process.env, PNPM_CONFIG_AUTO_INSTALL_PEERS: 'false' },
  })

  if (opts.uninstall) {
    const pnpmArgs = isNpm
      ? [...pnpm.prefixArgs, 'uninstall', '--no-audit', '--no-fund', '--package-lock=false', '--legacy-peer-deps', '--', PKG_NAME]
      : [...pnpm.prefixArgs, 'remove', ...(hasWorkspace ? ['-w'] : []), '--', PKG_NAME]
    console.log(`[install-dsh] Profile: ${profileDir}`)
    console.log(`[install-dsh] 执行: ${pnpm.command} ${pnpmArgs.join(' ')}`)
    if (!opts.dryRun) {
      const res = runPm(pnpmArgs)
      const { changed } = syncProfileBundles(profileDir, PKG_NAME, 'remove')
      console.log(changed ? `[install-dsh] 已从 dsh.profile.bundles 移除 ${PKG_NAME}` : `[install-dsh] dsh.profile.bundles 中已无 ${PKG_NAME}`)
      if (res?.error || res?.status !== 0) {
        throw new Error(`卸载命令失败（${res?.error?.message || `退出码 ${res?.status}`}）；已从 dsh.profile.bundles 移除注册项。`)
      }
      console.log('[install-dsh] 卸载完成。请完全退出并重启 DeepSeek Harness。')
    } else {
      console.log('[dry-run] 未做任何修改。')
    }
    return { profileDir, action: 'uninstall' }
  }

  let source = String(opts.source ?? '').trim()
  if (!source) {
    source = ROOT
  } else if (fs.existsSync(path.resolve(source))) {
    source = path.resolve(source)
  }
  if (source.startsWith('-')) throw new Error(`非法安装源：${source}`)

  const isLocalLink = !opts.source || source === ROOT || path.resolve(source) === path.resolve(ROOT)
  const pnpmArgs = buildInstallArgs(pnpm, source, hasWorkspace, opts.registry)

  console.log(`[install-dsh] Profile: ${profileDir}`)
  console.log(`[install-dsh] 安装源:  ${source}`)
  console.log(`[install-dsh] 包管理:  ${pmLabel}`)
  console.log(`[install-dsh] 执行:    ${pnpm.command} ${pnpmArgs.join(' ')}`)
  if (isLocalLink) {
    console.log('[install-dsh] 提示: 本次会把 profile 依赖指向当前源码目录（link 模式），移动或删除该源码目录会导致插件失效。日常使用推荐在 DSH 设置页「插件管理器」安装，或打包成 .tgz 离线包后用 --source <文件.tgz> 安装。')
  }

  if (opts.dryRun) {
    console.log('[dry-run] 仅预览命令，未修改 profile 文件，也未安装依赖。')
    return { profileDir, source, action: 'dry-run' }
  }

  const manifestPath = path.join(profileDir, 'package.json')
  const originalManifest = fs.readFileSync(manifestPath, 'utf8')
  try {
    const res = runPm(pnpmArgs)
    if (res?.error || res?.status !== 0) {
      throw new Error(
        `安装命令失败（${res?.error ? `启动错误 ${res.error.message}` : `退出码 ${res?.status}`}）。` +
        `请改用 DSH 设置页「插件管理器」安装，或下载 Release 里的离线 .tgz 后重试。`,
      )
    }
    syncProfileBundles(profileDir, PKG_NAME, 'add')
  } catch (err) {
    // 失败回滚 profile manifest，保持原状。
    try { fs.writeFileSync(manifestPath, originalManifest, 'utf8') } catch { /* ignore */ }
    throw err
  }
  console.log(`[install-dsh] 已将 "${PKG_NAME}" 确认注册到 dsh.profile.bundles。`)
  console.log('\n✅ 安装并注册完成！请【完全退出并重启 DeepSeek Harness】使插件生效。')
  return { profileDir, source, action: 'install' }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(`用法: node scripts/install-dsh.mjs [选项]
  --profile <name>    目标 DSH profile（默认 desktop）
  --dir <path>        自定义 DSH profile 目录路径
  --source <spec>     安装源（默认当前仓库目录；也可传 .tgz / npm 包名 / git 地址）
  --registry <url>    指定 npm 源（例如 https://registry.npmmirror.com）
  --uninstall         从 profile 卸载插件并移出 dsh.profile.bundles
  --dry-run           仅打印命令，不修改磁盘`)
    process.exit(0)
  }
  try {
    runInstaller(opts)
  } catch (err) {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

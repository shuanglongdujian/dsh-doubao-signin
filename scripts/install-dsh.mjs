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

/**
 * 查找 DSH 附带的 pnpm.cjs 路径，找不到时回退到系统 PATH 里的 pnpm。
 * @param {string} home
 */
export function resolvePnpmCommand(home = os.homedir()) {
  const bundled = path.join(
    home,
    '.dsh',
    'dsh-runtimes',
    'dsh-primary-runtime',
    'dependencies',
    'pnpm',
    'bin',
    'pnpm.cjs',
  )
  if (fs.existsSync(bundled)) {
    return { command: process.execPath, prefixArgs: [bundled], bundled: true }
  }
  const cmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  return { command: cmd, prefixArgs: [], bundled: false }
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
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  }
  return { changed, bundles: next, manifestPath }
}

/**
 * 执行安装或卸载流程。
 * @param {ReturnType<typeof parseArgs>} opts
 */
export function runInstaller(opts) {
  const home = os.homedir()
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

  if (opts.uninstall) {
    const pnpmArgs = [
      ...pnpm.prefixArgs,
      'remove',
      ...(hasWorkspace ? ['-w'] : []),
      PKG_NAME,
    ]
    console.log(`[install-dsh] Profile: ${profileDir}`)
    console.log(`[install-dsh] 执行: ${pnpm.command} ${pnpmArgs.join(' ')}`)
    if (!opts.dryRun) {
      const res = spawnSync(pnpm.command, pnpmArgs, { cwd: profileDir, stdio: 'inherit' })
      if (res.status !== 0) {
        console.warn(`[install-dsh] pnpm remove 退出码 ${res.status}，将继续清理 bundles 注册项`)
      }
      const { changed } = syncProfileBundles(profileDir, PKG_NAME, 'remove')
      console.log(changed ? `[install-dsh] 已从 dsh.profile.bundles 移除 ${PKG_NAME}` : `[install-dsh] dsh.profile.bundles 中已无 ${PKG_NAME}`)
    }
    console.log('[install-dsh] 完成。请完全退出并重启 DeepSeek Harness。')
    return { profileDir, action: 'uninstall' }
  }

  let source = opts.source.trim()
  if (!source) {
    source = ROOT
  } else if (fs.existsSync(path.resolve(source))) {
    source = path.resolve(source)
  }

  const pnpmArgs = [
    ...pnpm.prefixArgs,
    'add',
    ...(hasWorkspace ? ['-w'] : []),
    '--config.auto-install-peers=false',
    ...(opts.registry ? [`--registry=${opts.registry}`] : []),
    source,
  ]

  console.log(`[install-dsh] Profile: ${profileDir}`)
  console.log(`[install-dsh] 安装源:  ${source}`)
  console.log(`[install-dsh] pnpm:    ${pnpm.bundled ? 'DSH 内置 pnpm' : '系统 pnpm'}`)
  console.log(`[install-dsh] 执行:    ${pnpm.command} ${pnpmArgs.join(' ')}`)

  if (!opts.dryRun) {
    const res = spawnSync(pnpm.command, pnpmArgs, {
      cwd: profileDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        PNPM_CONFIG_AUTO_INSTALL_PEERS: 'false',
      },
    })
    if (res.status !== 0) {
      throw new Error(`pnpm add 失败（退出码 ${res.status ?? 'null'}）。若从 GitHub 安装超时，请改用离线 .tgz 或本地目录安装。`)
    }
    const { changed } = syncProfileBundles(profileDir, PKG_NAME, 'add')
    console.log(
      changed
        ? `[install-dsh] 已将 "${PKG_NAME}" 注册到 ${path.join(profileDir, 'package.json')} -> dsh.profile.bundles`
        : `[install-dsh] "${PKG_NAME}" 已在 dsh.profile.bundles 中，无需重复注册`,
    )
  }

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

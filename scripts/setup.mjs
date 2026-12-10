#!/usr/bin/env node
/**
 * 一键上手向导 CLI（`npm run setup` / `doubao-setup`）。
 *
 * 自动探测本机环境（DSH 桌面端、Node 版本、豆包凭据、Edge/Chrome），
 * 运行只读健康体检，并直接打印可直接复制的 DSH / Claude Code / Cursor / Cherry Studio / ComfyUI 接入片段。
 *
 * @module scripts/setup.mjs
 */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCliDoctor, formatDoctorTerminal } from './doctor.mjs'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

export function detectLocalDshProfile(env = process.env) {
  const base = env.DSH_HOME || path.join(homedir(), '.dsh')
  const profileDir = path.join(base, 'profiles', 'desktop')
  const pkgPath = path.join(profileDir, 'package.json')
  return {
    dshHome: base,
    profileDir,
    found: existsSync(pkgPath),
  }
}

export function renderSetupGuide({ dsh, port = 8793, repoRoot = ROOT } = {}) {
  const mcpPath = path.join(repoRoot, 'scripts', 'mcp-stdio.mjs')
  const lines = [
    '══════════════════════════════════════════════════════════════',
    '  dsh-doubao-signin · 30 秒极速接入清单',
    '══════════════════════════════════════════════════════════════',
    '',
    `1) DeepSeek Harness 桌面端插件：${dsh?.found ? `已检测到本机 profile (${dsh.profileDir})` : '未检测到 ~/.dsh/profiles/desktop（如仅用外部客户端可跳过）'}`,
    '   安装/刷新插件：npm run install:dsh',
    '',
    `2) 独立网关 & Web 控制台（扫码 / 签到 / 识图 / 生图 / AI 扩写）：`,
    `   启动命令：npm run gateway`,
    `   控制台地址：http://127.0.0.1:${port}/ui`,
    '',
    '3) Cherry Studio / Cursor / Cline / Toonflow（OpenAI 协议）：',
    `   Base URL: http://127.0.0.1:${port}/v1`,
    '   API Key : local（回环免密可随便填）',
    '   Models  : doubao, doubao-expert, deepseek-v4.1-flash, doubao-image, doubao-video',
    '',
    '4) Claude Code / Cursor（标准 stdio MCP，零配置自动拉起）：',
    JSON.stringify({
      mcpServers: {
        'doubao-muse-hub': {
          command: 'node',
          args: [mcpPath],
        },
      },
    }, null, 2),
    '',
    '5) ComfyUI 零依赖自定义节点：',
    '   npm run install:comfyui -- --comfyui "你的 ComfyUI 安装目录"',
    '',
    '6) 遇到问题提 Issue？一键生成 100% 脱敏诊断报告：',
    '   npm run doctor -- --markdown',
    '',
  ]
  return lines.join('\n')
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const dsh = detectLocalDshProfile()
  const report = await runCliDoctor()
  console.log(formatDoctorTerminal(report))
  console.log(renderSetupGuide({ dsh }))
}

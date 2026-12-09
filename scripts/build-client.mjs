#!/usr/bin/env node
/**
 * 零依赖前端组装脚本：把 client/src/*.js 确定性组装为 DSH classic-script bundle `client/doubao-card.js`。
 *
 * 用法：
 *   node scripts/build-client.mjs          # 重新生成 client/doubao-card.js
 *   node scripts/build-client.mjs --check  # 校验 client/doubao-card.js 是否与 client/src/* 完全同步
 *
 * @module scripts/build-client.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SRC_DIR = path.join(ROOT, 'client', 'src')
const OUT_FILE = path.join(ROOT, 'client', 'doubao-card.js')

export const CLIENT_PARTS = [
  'constants.js',
  'styles.js',
  'copy.js',
  'settings-card.js',
  'media-ui.js',
  'capsule.js',
  'entry.js',
]

const HEADER = `/**
 * dsh-doubao-signin Web 设置卡片（由 scripts/build-client.mjs 自动组装，请修改 client/src/*.js）。
 *
 * - 打包为 \`window.__ModuleLoader__.load\` classic script bundle，由 DSH Web GUI 加载；
 * - \`apply(ctx)\` 在设置页注册「豆包」区块（settings.section + settings.section.icon）、对话内联媒体卡片与输入框额度胶囊；
 * - 全部通信走同源 loopback 路由（\`/plugins/dsh-doubao-signin/*\`，credentials: 'same-origin'），cookie 永远不进页面；
 * - 极简专注：提供额度、一键体检（Doctor）、近期创作记录、Muse、网关、登录、签到、任务与模型清单。
 */
window.__ModuleLoader__.load({
  id: 'dsh-doubao-signin',
  factory: (require) => {
    const react = require('react')
    const h = react.createElement
`

const FOOTER = `    const exports = { name: 'dsh-doubao-signin-client', inject: ['slots', 'locale'], apply }
    return exports
  },
})
`

function indentPart(source, name) {
  const clean = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  const lines = clean.split('\n').map(line => (line ? `    ${line}` : ''))
  return `    // === [client/src/${name}] ===\n${lines.join('\n')}\n`
}

export function assembleClientBundle() {
  const body = CLIENT_PARTS
    .map(name => indentPart(readFileSync(path.join(SRC_DIR, name), 'utf8'), name))
    .join('\n')
  return `${HEADER}\n${body}\n${FOOTER}`
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const checkOnly = process.argv.includes('--check')
  const built = assembleClientBundle()
  if (checkOnly) {
    let existing = ''
    try { existing = readFileSync(OUT_FILE, 'utf8') } catch { existing = '' }
    if (existing !== built) {
      console.error('❌ client/doubao-card.js 与 client/src/*.js 不同步，请运行：npm run build:client')
      process.exit(1)
    }
    console.log(`✅ client/doubao-card.js 与 client/src/*（${CLIENT_PARTS.length} 个模块）完全同步（${built.split('\n').length} 行）`)
  } else {
    writeFileSync(OUT_FILE, built, 'utf8')
    console.log(`✅ 已构建 client/doubao-card.js（${CLIENT_PARTS.length} 个模块，${built.split('\n').length} 行）`)
  }
}

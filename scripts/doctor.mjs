#!/usr/bin/env node
/**
 * 终端一键体检 CLI（`npm run doctor` / `npx -p dsh-doubao-signin doubao-doctor`）。
 *
 * 只读检查 Node 版本、豆包登录凭据、桌面设备指纹、本机 Chromium 浏览器、
 * 签到/对话风控状态、今日签到态、Muse 账号池与第三生图引擎（gpt-image）。
 *
 * 用法：
 *   node scripts/doctor.mjs          # 终端彩色体检报告
 *   node scripts/doctor.mjs --json   # 输出结构化 JSON（便于提 Issue 反馈）
 *
 * @module scripts/doctor.mjs
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installSystemCaCertificates } from '../src/direct.js'
import { findClientIdentity, toIdentity } from '../src/identity.js'
import { identityFromFingerprint } from '../src/browser-fingerprint.js'
import { resolveCookieHeader } from '../src/login.js'
import { accountCookieHeader, listEnabledAccounts, pickAccount } from '../src/account-pool.js'
import { querySigninState, readCheckinRiskSummary } from '../src/doubao-checkin.js'
import { createMuseStore } from '../src/muse-store.js'
import { createGptImageEngine } from '../src/gpt-image-engine.js'
import { runDoctor } from '../src/doctor.js'
import { formatDiagnosticMarkdown } from '../src/error-advisor.js'

installSystemCaCertificates()

function checkNodeVersion() {
  const ver = process.versions.node
  const [maj, min] = ver.split('.').map(Number)
  const ok = maj > 22 || (maj === 22 && min >= 19)
  return {
    id: 'node',
    title: 'Node.js 运行时',
    status: ok ? 'ok' : 'warn',
    summary: `v${ver}${ok ? '' : '（建议 >= 22.19.0）'}`,
    detail: ok ? '满足包声明的 Node >= 22.19.0 要求。' : '低版本 Node 可能缺少内置 fetch / AbortSignal.any 特性。',
  }
}

async function resolveCliCookie() {
  const accounts = listEnabledAccounts()
  const picked = accounts.length ? pickAccount(accounts) : null
  if (picked) {
    const header = accountCookieHeader(picked)
    if (header) return { header, source: `account-pool (${picked.label || picked.id})`, ready: true }
  }
  const saved = await resolveCookieHeader({ allowClient: true }).catch(() => null)
  if (saved?.header) return saved
  return { header: '', source: 'none', ready: false }
}

function resolveCliIdentity() {
  const probe = findClientIdentity()
  if (probe?.found && probe.identity) return toIdentity(probe.identity)
  return identityFromFingerprint() ?? {}
}

export async function runCliDoctor() {
  const cookie = await resolveCliCookie()
  const ids = resolveCliIdentity()
  const museStore = createMuseStore()
  const gptEngine = createGptImageEngine()
  const report = await runDoctor({
    cookieSource: async () => cookie,
    listAccounts: listEnabledAccounts,
    resolveIdentity: () => ids,
    readCheckinStatus: async () => {
      if (!cookie.header) return { ok: false, state: 'no_cookie', message: '尚未登录，无法查询签到' }
      return querySigninState({ cookieHeader: cookie.header, ids })
    },
    readCheckinRisk: () => readCheckinRiskSummary(),
    readMuseStatus: () => ({ usableCount: museStore.listAccounts().filter(a => a.enabled && a.essentialOk).length }),
    readGptStatus: () => gptEngine.getStatus(),
  })
  const nodeCheck = checkNodeVersion()
  report.checks.unshift(nodeCheck)
  report.counts[nodeCheck.status] = (report.counts[nodeCheck.status] ?? 0) + 1
  report.summary = report.counts.fail > 0
    ? `发现 ${report.counts.fail} 项阻断问题${report.counts.warn > 0 ? `、${report.counts.warn} 项提醒` : ''}，请按下方建议一键修复`
    : report.counts.warn > 0
      ? `核心可用（${report.counts.ok} 项正常，${report.counts.warn} 项可优化）`
      : `全部健康（${report.counts.ok} 项正常）`
  return report
}

const FIX_HINTS = {
  login: '在 DSH「设置 → 豆包 → 登录」扫码，或启动 npm run gateway 打开 http://127.0.0.1:8793/ui 扫码',
  verify: '在 DSH「设置 → 豆包 → 登录」点「打开验证页过滑块」访问一次活动页补齐指纹',
  checkin: '在 DSH「设置 → 豆包 → 签到」点「执行每日签到」，或在 /ui 点「一键隐身签到」',
  reset_risk: '冷却片刻后，在「签到」面板或 /ui 点「清风控计数」再试',
  reset_circuit: '确认滑块/网络恢复后，在 DSH「设置 → 豆包」点「解除风控冷却」',
  tab_muse: '可选：在 DSH「设置 → 豆包 → Muse 引擎」登录或导入 Cookie',
  tab_gateway: '检查 8793 端口是否被占用，或改用 node scripts/gateway.mjs --port <新端口>',
}

export function formatDoctorTerminal(report, { color = Boolean(process.stdout.isTTY) } = {}) {
  const c = (code, txt) => (color ? `\x1b[${code}m${txt}\x1b[0m` : txt)
  const iconFor = st => (st === 'ok' ? c('32', '✔') : st === 'fail' ? c('31', '✖') : st === 'warn' ? c('33', '▲') : c('36', 'ℹ'))
  const lines = [
    '',
    c('1', 'dsh-doubao-signin 一键体检报告 (Doctor)'),
    `${report.ok ? c('32', '状态：通过') : c('31', '状态：发现阻断项')} · ${report.summary}`,
    '',
  ]
  for (const chk of report.checks) {
    lines.push(`  ${iconFor(chk.status)} ${c('1', chk.title)} — ${chk.summary}`)
    if (chk.detail) lines.push(`      ${c('90', chk.detail)}`)
    if (chk.fixAction && FIX_HINTS[chk.fixAction]) {
      lines.push(`      ${c('36', '修复建议：' + FIX_HINTS[chk.fixAction])}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const report = await runCliDoctor()
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2))
  } else if (process.argv.includes('--markdown')) {
    console.log(formatDiagnosticMarkdown(report))
  } else {
    console.log(formatDoctorTerminal(report))
  }
  process.exitCode = report.ok ? 0 : 1
}

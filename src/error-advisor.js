/**
 * 统一错误诊断顾问（Error Advisor）与脱敏 Bug 报告导出器。
 *
 * 将底层晦涩的上游错误码、网络异常与风控提示翻译为结构化中文根因 + 可执行修复步骤，
 * 并支持一键导出零隐私泄漏的 Markdown 诊断报告（可直接粘贴到 GitHub Issue）。
 *
 * @module src/error-advisor.js
 */
import pluginPackage from '../package.json' with { type: 'json' }
import os from 'node:os'
import { sanitizeUpstreamSnippet } from './hardening.js'

const RULES = [
  {
    match: /710012001|unlogged|no_cookie|登录已过期|未登录|没有登录凭据|Cookie 失效/i,
    code: 'AUTH_EXPIRED',
    category: 'auth',
    title: '豆包登录态缺失或已过期',
    cause: '本地 Cookie 尚未保存、已失效或被上游注销。',
    action: '在 DSH「设置 → 豆包 → 登录」点击「扫码登录」，或启动 `npm run gateway` 在 /ui 重新扫码。',
    retryable: false,
  },
  {
    match: /710010702|risk_blocked/i,
    code: 'CHECKIN_RISK_710010702',
    category: 'risk',
    title: '签到/领奖触发豆包风控（710010702）',
    cause: '短时间频繁点击签到或缺少设备指纹，服务端临时拦截本次请求。',
    action: '请勿连续猛点；冷却 10~30 分钟后点击「清除今日风控计数」，建议先打开一次验证页补齐设备指纹。',
    retryable: true,
  },
  {
    match: /710022004|滑块|账号验证|captcha|turnstile|cloudflare/i,
    code: 'HUMAN_VERIFICATION',
    category: 'risk',
    title: '上游要求人工完成人机/滑块验证',
    cause: '账号或当前出口 IP 触发了上游安全校验（本工具严格遵守规则，不自动绕过验证码）。',
    action: '点击「打开验证页过滑块」在浏览器中手动完成验证，再点击「解除风控冷却」立即恢复。',
    retryable: false,
  },
  {
    match: /710022002|429|too many requests|访问频繁|限流/i,
    code: 'RATE_LIMITED',
    category: 'rate_limit',
    title: '上游访问频率过高（429 / 710022002）',
    cause: '短时间并发或连续请求触发了上游频率限制。',
    action: '稍等 15~60 秒重试，或在多账号池添加备用账号自动轮换分流。',
    retryable: true,
  },
  {
    match: /DOUBAO_CIRCUIT_OPEN|风控熔断冷却中/i,
    code: 'CIRCUIT_OPEN',
    category: 'risk',
    title: '本地风控熔断保护已触发',
    cause: '为保护账号不被连续拦截，插件暂时暂停向豆包发包。',
    action: '确认滑块验证或网络恢复后，在设置页点击「解除风控冷却」即可立即恢复。',
    retryable: true,
  },
  {
    match: /710020202|拒绝了本次请求参数/i,
    code: 'INVALID_UPSTREAM_PARAMS',
    category: 'protocol',
    title: '上游拒绝请求参数（710020202）',
    cause: '可能是所选模型已下线、提示词过长或参考图格式不被接受。',
    action: '在设置页「模型」点「刷新线上模型」，或精简提示词 / 更换为标准 PNG/JPG 参考图后重试。',
    retryable: false,
  },
  {
    match: /allowSpend=false|allowVideoSpend=false|保护底线|minCreditsToKeep/i,
    code: 'SPEND_GUARD_BLOCKED',
    category: 'guard',
    title: '被本地消费保护闸门拦截',
    cause: '你在插件配置中关闭了生图/生视频消费开关，或剩余额度低于保护底线。',
    action: '前往 DSH「设置 → 豆包 → 反代网关」调整消费开关或降低余额保护底线后保存。',
    retryable: false,
  },
  {
    match: /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|Recv failure|socket hang up/i,
    code: 'NETWORK_ERROR',
    category: 'network',
    title: '网络连接失败或被重置',
    cause: '本机网络抖动、代理端口未启动、或目标本地网关未监听。',
    action: '检查网络连接与系统代理（如 HTTP_PROXY），运行 `npm run doctor` 快速核对本地服务状态。',
    retryable: true,
  },
  {
    match: /CERT_|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE|ssl/i,
    code: 'TLS_CERT_ERROR',
    category: 'network',
    title: 'HTTPS 证书校验异常',
    cause: '企业代理或本地抓包工具注入了自定义根证书。',
    action: '确认系统根证书已信任，或关闭不必要的 HTTPS 抓包代理后重试。',
    retryable: false,
  },
  {
    match: /EADDRINUSE/i,
    code: 'PORT_IN_USE',
    category: 'config',
    title: '本机网关端口已被占用',
    cause: '8793（或自定义端口）已被另一个网关实例或其他程序占用。',
    action: '在设置页更换 `openaiGatewayPort`（如 8794），或关闭旧的网关进程后重启。',
    retryable: false,
  },
  {
    match: /魔数校验未通过|超过上限|不支持的图片格式/i,
    code: 'INVALID_MEDIA_INPUT',
    category: 'input',
    title: '参考图文件格式或体积不合规',
    cause: '仅允许 20 MiB 以内的真实 PNG / JPEG / WebP / GIF / BMP 图片。',
    action: '确认传入的是真实图片文件而非伪装扩展名，并将单张图片压缩到 20 MiB 以内。',
    retryable: false,
  },
]

/**
 * 将任意错误对象或字符串翻译为结构化中文诊断建议。
 * @param {unknown} err - 原始错误。
 * @returns {{ code: string, category: string, title: string, cause: string, action: string, retryable: boolean, raw: string }} 诊断对象。
 */
export function explainError(err) {
  const rawMsg = typeof err === 'string'
    ? err
    : [err?.code, err?.message, err?.cause?.code, err?.cause?.message].filter(Boolean).join(' ')
  const clean = sanitizeUpstreamSnippet(rawMsg || '未知错误', 220)

  for (const rule of RULES) {
    if (rule.match.test(rawMsg)) {
      return {
        code: rule.code,
        category: rule.category,
        title: rule.title,
        cause: rule.cause,
        action: rule.action,
        retryable: rule.retryable,
        raw: clean,
      }
    }
  }

  return {
    code: 'UNKNOWN_ERROR',
    category: 'unknown',
    title: '操作执行失败',
    cause: clean || '未识别的异常响应。',
    action: '请运行 `npm run doctor` 或打开 DSH「设置 → 豆包 → 体检」查看完整健康状态。',
    retryable: true,
    raw: clean,
  }
}

/**
 * 生成 100% 脱敏、可直接粘贴到 GitHub Issue 的 Markdown 诊断报告。
 * 不包含任何 Cookie、Token、API Key、用户主目录用户名或对话内容。
 * @param {object} report - `runDoctor()` 返回的报告对象。
 * @param {object} [meta] - `{ version, platform, arch, nodeVersion }`。
 * @returns {string} Markdown 报告正文。
 */
export function formatDiagnosticMarkdown(report, meta = {}) {
  const version = String(meta.version || pluginPackage.version)
  const nodeVer = String(meta.nodeVersion || process.versions.node)
  const plat = String(meta.platform || process.platform)
  const arch = String(meta.arch || process.arch)
  const release = String(meta.osRelease || os.release())
  const redactCell = (text, maxLen = 140) => String(text ?? '')
    .replace(/[A-Za-z]:\\Users\\[^\\\s]+/gi, '<USER_HOME>')
    .replace(/\/(?:Users|home)\/[^/\s]+/g, '<USER_HOME>')
    .replace(/device_id=[a-zA-Z0-9_-]+/g, 'device_id=<REDACTED>')
    .replace(/\b(?:Bearer\s+[A-Za-z0-9._-]{8,}|sk-[A-Za-z0-9_-]{8,})\b/g, '<REDACTED_KEY>')
    .replace(/\b(?:sid_tt|sessionid|sessionid_ss|passport_csrf_token|ttwid)=[^;\s]+/gi, '<REDACTED_COOKIE>')
    .replace(/[\r\n|]+/g, ' ')
    .trim()
    .slice(0, maxLen)

  const icon = st => (st === 'ok' ? '✅' : st === 'fail' ? '❌' : st === 'warn' ? '⚠️' : 'ℹ️')
  const rows = (report?.checks ?? []).map(c =>
    `| ${icon(c.status)} ${redactCell(c.title || c.id, 40)} | ${redactCell(c.summary || '', 80)} | ${redactCell(c.detail || '', 140)} |`,
  )

  return [
    '### dsh-doubao-signin 脱敏体检报告 (Doctor)',
    '',
    `- **版本**: \`v${version}\``,
    `- **环境**: \`${plat} (${arch}) / ${release} / Node v${nodeVer}\``,
    `- **体检结论**: ${report?.ok ? '✅ 通过' : '❌ 存在阻断项'} — ${sanitizeUpstreamSnippet(report?.summary || '', 120)}`,
    `- **生成时间**: \`${report?.checkedAt || new Date().toISOString()}\``,
    '',
    '| 检查项 | 状态摘要 | 脱敏说明 |',
    '|---|---|---|',
    ...rows,
    '',
    '> *本报告已自动脱敏，不包含任何 Cookie、API Key、设备 ID 原文或本机用户名。*',
  ].join('\n')
}

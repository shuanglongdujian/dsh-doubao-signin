/**
 * 一键体检诊断（Doctor）：一屏检查豆包凭据、设备指纹、无头浏览器、风控/熔断、今日签到、
 * Muse 多模态账号与本机网关状态，并给出可直接触发的修复动作建议。
 *
 * @module src/doctor.js
 */
import { findBrowser } from './login.js'

/**
 * 执行一次完整健康体检（全部为只读探测，不触发签到或扣费）。
 * @param {object} [deps] - 运行时依赖注入。
 * @returns {Promise<object>} `{ ok, summary, checkedAt, counts, checks }`。
 */
export async function runDoctor(deps = {}) {
  const {
    cookieSource,
    listAccounts = () => [],
    resolveIdentity = () => ({}),
    detectBrowser = findBrowser,
    readCheckinStatus,
    readCheckinRisk = () => ({ attemptsToday: 0, limit: 2, blocked: false }),
    readCircuit = () => ({ open: false, remainingSec: 0 }),
    readMuseStatus,
    readGatewayStatus,
    readGptStatus,
  } = deps

  const [cookieRes, checkinRes, museRes, gwRes, gptRes] = await Promise.all([
    typeof cookieSource === 'function'
      ? Promise.resolve().then(() => cookieSource()).catch(err => ({ header: '', ready: false, error: err?.message }))
      : Promise.resolve({ header: '', ready: false }),
    typeof readCheckinStatus === 'function'
      ? Promise.resolve().then(() => readCheckinStatus()).catch(err => ({ ok: false, state: 'error', message: err?.message || '查询异常' }))
      : Promise.resolve(null),
    typeof readMuseStatus === 'function'
      ? Promise.resolve().then(() => readMuseStatus()).catch(() => null)
      : Promise.resolve(null),
    typeof readGatewayStatus === 'function'
      ? Promise.resolve().then(() => readGatewayStatus()).catch(() => null)
      : Promise.resolve(null),
    typeof readGptStatus === 'function'
      ? Promise.resolve().then(() => readGptStatus()).catch(() => null)
      : Promise.resolve(null),
  ])

  const checks = []

  // 1. 豆包登录凭据
  const accounts = (() => {
    try { return listAccounts() || [] } catch { return [] }
  })()
  const hasCookie = Boolean(cookieRes?.header)
  if (hasCookie) {
    checks.push({
      id: 'cookie',
      title: '豆包登录凭据',
      status: 'ok',
      summary: `已就绪${accounts.length > 1 ? `（号池 ${accounts.length} 个启用账号）` : ''}`,
      detail: cookieRes?.source ? `来源：${cookieRes.source}` : '已检测到有效登录 Cookie。',
    })
  } else {
    checks.push({
      id: 'cookie',
      title: '豆包登录凭据',
      status: 'fail',
      summary: '未登录或 Cookie 已失效',
      detail: '缺少豆包登录凭据，对话、识图、生图与签到均无法工作。',
      fixAction: 'login',
      fixLabel: '去扫码登录',
    })
  }

  // 2. 桌面设备指纹
  const ids = (() => {
    try { return resolveIdentity() || {} } catch { return {} }
  })()
  if (ids.deviceId && ids.desktopRegistered) {
    checks.push({
      id: 'identity',
      title: '桌面设备指纹',
      status: 'ok',
      summary: '已绑定注册设备',
      detail: `device_id=${String(ids.deviceId).slice(0, 8)}…，签到与任务接口风控命中率最低。`,
    })
  } else if (ids.deviceId) {
    checks.push({
      id: 'identity',
      title: '桌面设备指纹',
      status: 'warn',
      summary: '仅检测到网页指纹（非桌面注册设备）',
      detail: '常规聊天与生图正常，但每日签到直连易遇 710010702，将自动回退隐身无头浏览器。',
      fixAction: 'verify',
      fixLabel: '打开验证页补指纹',
    })
  } else {
    checks.push({
      id: 'identity',
      title: '桌面设备指纹',
      status: 'warn',
      summary: '尚未采集设备指纹',
      detail: '建议扫码登录或在验证窗口访问一次豆包活动页，可显著降低签到与对话风控。',
      fixAction: 'verify',
      fixLabel: '打开验证页补指纹',
    })
  }

  // 3. 本机浏览器（用于扫码登录与无头隐身签到/领奖）
  const browserPath = (() => {
    try { return detectBrowser() || '' } catch { return '' }
  })()
  if (browserPath) {
    checks.push({
      id: 'browser',
      title: '本机 Chromium 浏览器',
      status: 'ok',
      summary: '已检测到可用浏览器',
      detail: `路径：${browserPath}`,
    })
  } else {
    checks.push({
      id: 'browser',
      title: '本机 Chromium 浏览器',
      status: 'warn',
      summary: '未检测到 Chrome / Edge',
      detail: '纯 HTTP 对话仍可用，但扫码登录、隐身无头签到/领奖与 Muse 引擎需要本机安装 Edge 或 Chrome。',
    })
  }

  // 4. 风控与熔断状态
  const circuit = (() => {
    try { return readCircuit() || { open: false, remainingSec: 0 } } catch { return { open: false, remainingSec: 0 } }
  })()
  const risk = (() => {
    try { return readCheckinRisk() || { attemptsToday: 0, limit: 2, blocked: false } } catch { return { attemptsToday: 0, limit: 2, blocked: false } }
  })()
  if (circuit.open) {
    checks.push({
      id: 'risk',
      title: '对话风控熔断',
      status: 'fail',
      summary: `冷却中（剩余约 ${circuit.remainingSec || 0} 秒）`,
      detail: '上游曾返回频繁/验证风控，为保护账号已暂停发包。确认网络或滑块恢复后可一键解除。',
      fixAction: 'reset_circuit',
      fixLabel: '解除风控冷却',
    })
  } else if (risk.blocked || Number(risk.attemptsToday) > 0) {
    checks.push({
      id: 'risk',
      title: '签到防猛点风控',
      status: risk.blocked ? 'fail' : 'warn',
      summary: risk.blocked
        ? `今日已触发 ${risk.attemptsToday} 次 710010702（已锁保护）`
        : `今日已触发 ${risk.attemptsToday} 次 710010702`,
      detail: '遇到 710010702 冷却一段时间后再清计数重试，切勿连续猛点。',
      fixAction: 'reset_risk',
      fixLabel: '清除今日风控计数',
    })
  } else {
    checks.push({
      id: 'risk',
      title: '风控与熔断状态',
      status: 'ok',
      summary: '正常（无熔断、无签到风控计数）',
      detail: '对话与签到通道均处于健康状态。',
    })
  }

  // 5. 今日签到状态
  if (checkinRes) {
    const st = String(checkinRes.state || '')
    if (st === 'already' || st === 'already_signed' || st === 'signed' || st === 'claimed') {
      checks.push({
        id: 'checkin',
        title: '今日每日签到',
        status: 'ok',
        summary: '今日已完成签到',
        detail: checkinRes.message || '每日额度已到账。',
      })
    } else if (st === 'claimable' || st === 'available') {
      checks.push({
        id: 'checkin',
        title: '今日每日签到',
        status: 'warn',
        summary: '今日可领取签到额度',
        detail: checkinRes.message || '点击右侧按钮即可通过隐身无头浏览器一键补签。',
        fixAction: 'checkin',
        fixLabel: '立即执行签到',
      })
    } else if (st === 'unlogged' || st === 'no_cookie') {
      checks.push({
        id: 'checkin',
        title: '今日每日签到',
        status: 'fail',
        summary: '登录态失效，无法查询签到',
        detail: checkinRes.message || '请先重新扫码登录豆包。',
        fixAction: 'login',
        fixLabel: '重新扫码登录',
      })
    } else {
      checks.push({
        id: 'checkin',
        title: '今日每日签到',
        status: 'info',
        summary: st ? `状态：${st}` : '未检测到签到任务',
        detail: checkinRes.message || '部分账号或活动未投放每日签到，不影响正常使用。',
      })
    }
  }

  // 6. Muse 多模态引擎（可选扩展）
  if (museRes) {
    const usable = Number(museRes.usableCount ?? 0)
    checks.push({
      id: 'muse',
      title: 'Muse 引擎（可选）',
      status: usable > 0 ? 'ok' : 'info',
      summary: usable > 0 ? `已就绪（${usable} 个可用账号）` : '未配置（不影响豆包主力功能）',
      detail: usable > 0
        ? 'muse-image / muse-video / muse-spark 已自动解锁进入模型选择器。'
        : '如需备用生图/生视频通道，可在「Muse 引擎」标签页登录或导入 Cookie。',
      ...(usable > 0 ? {} : { fixAction: 'tab_muse', fixLabel: '前往配置 Muse' }),
    })
  }

  // 7. 开放网关与第三生图引擎（可选扩展）
  if (gwRes || gptRes) {
    const listening = Boolean(gwRes?.gatewayListening)
    const enabled = Boolean(gwRes?.gatewayEnabled)
    const port = gwRes?.gatewayPort || 8793
    const gptReady = Boolean(gptRes?.ready)
    const status = enabled && !listening ? 'warn' : (listening ? 'ok' : 'info')
    const parts = [
      listening ? `网关已监听 :${port}` : (enabled ? `网关已开启但未监听 :${port}` : '开放网关未开启（按需启用）'),
      gptReady ? `gpt-image 已就绪 (${gptRes.mode})` : 'gpt-image 未配置',
    ]
    checks.push({
      id: 'gateway',
      title: '开放网关与扩展引擎（可选）',
      status,
      summary: parts.join(' · '),
      detail: enabled && !listening
        ? '请检查端口是否被占用，或在「反代网关」标签页更换端口后保存。'
        : '仅供 Cursor / Cherry Studio / ComfyUI 等外部工具接入时开启。',
      ...(enabled && !listening ? { fixAction: 'tab_gateway', fixLabel: '检查网关设置' } : {}),
    })
  }

  const counts = { ok: 0, warn: 0, fail: 0, info: 0 }
  for (const c of checks) {
    counts[c.status] = (counts[c.status] ?? 0) + 1
  }
  const ok = counts.fail === 0
  const summary = counts.fail > 0
    ? `发现 ${counts.fail} 项阻断问题${counts.warn > 0 ? `、${counts.warn} 项提醒` : ''}，请按下方按钮一键修复`
    : counts.warn > 0
      ? `核心可用（${counts.ok} 项正常，${counts.warn} 项可优化）`
      : `全部健康（${counts.ok} 项正常）`

  return {
    ok,
    summary,
    checkedAt: new Date().toISOString(),
    counts,
    checks,
  }
}

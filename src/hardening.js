/**
 * 健壮性层：豆包内容审核识别、prompt 清洗与预算、速率锁。
 *
 * 情报来源（2026-11 对两款同类插件的逆向结论）：
 *
 * 1. 豆包内容审核不返回错误码——它回一段以「该内容涉嫌违反」开头的普通文本流 + stop。
 *    不识别它的话，用户会看到一个"突然不会说话"的模型。
 * 2. DSH 宿主会在 messages 里塞 <system-reminder>（AGENTS.md、运行模式前言等，
 *    数万字符）。这些词正是触发消费者端点审核的主因，必须在出网前剥掉。
 * 3. 压平后的长会话（百万字符级）会被网关以 `common invalid param` 静默拒绝
 *    （HTTP 仍 200）。32K 字符预算 + 保尾截断是同一类故障的标准解法。
 * 4. 豆包风控对"连发"敏感：整轮持锁 + 最小间隔，被拒后熔断冷却且绝不自动重试
 *    ——重试只会加深风控。
 *
 * @module src/hardening.js
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 压平后 prompt 的默认上限（字符）。applyPromptBudget(prompt, max) 支持显式传入更高预算（如 120_000）。 */
export const MAX_PROMPT_CHARS = 32_000

/** 审核通知的开头。任何以它起头的回答都在第一个 delta 就被拦下。 */
export const REFUSAL_LEAD = '该内容涉嫌违反'

/** 审核通知里嵌入的社区规范链接（兜底锚点）。 */
export const REFUSAL_ANCHOR = 'doubao.com/legal/community_guidelines'

const SENSITIVE_LINE_RE = /authorization|cookie|access[_-]?token|refresh[_-]?token|session[_-]?id|bearer\s|set-cookie|api[_-]?key|secret/i
const SENSITIVE_COOKIE_KEY_RE = /(?:^|[._-])(?:sid|sids|uid|mfa|token|auth|secret)(?:[._-]|$)|session|csrf|clearance|passport|ttwid|odin|api[_-]?key|^cf_|^__cf|^_cfuvid$|^_dd_s|^oai-|^g_state$|^n_mh$|^ssid|^s_v_/i
const COOKIE_ASSIGN_LINE_RE = /^\s*([A-Za-z_][\w.-]*)\s*=\s*\S/

/**
 * 上游错误正文安全脱敏片段：先按行剔除任何含凭据/Cookie 字段名的行，再压平空白并截断，
 * 防止上游网关调试回显把 sessionid / Cookie / Token 泄漏进 Error.message 或对话历史。
 * @param {unknown} raw - 原始错误正文。
 * @param {number} [maxLen] - 最大字符长度（默认 400）。
 * @returns {string} 脱敏后的单行安全摘要。
 */
export function sanitizeUpstreamSnippet(raw, maxLen = 400) {
  const s = String(raw ?? '')
  if (!s) return ''
  const kept = []
  for (const line of s.split(/\r?\n/)) {
    if (SENSITIVE_LINE_RE.test(line)) continue
    const assign = COOKIE_ASSIGN_LINE_RE.exec(line)
    if (assign && SENSITIVE_COOKIE_KEY_RE.test(assign[1])) continue
    kept.push(line)
  }
  const flat = kept.join(' ').replace(/\s+/g, ' ').trim()
  return flat.length > maxLen ? `${flat.slice(0, maxLen)}…` : flat
}

/**
 * 判断一段（可能流式累积的）文本是不是豆包的审核通知。
 * 用前缀匹配，所以流式场景里第一个 delta 就能判出来。
 * @param {string} text - 待判文本。
 * @returns {boolean} 是审核通知时为 true。
 */
export function isRefusal(text) {
  const s = String(text ?? '').replace(/^\s+/, '')
  if (s.startsWith(REFUSAL_LEAD) || s.includes(REFUSAL_ANCHOR)) return true
  return s.length > 0 && s.length <= 240 && /涉嫌违反.*使用规范/.test(s) && /反馈与举报/.test(s)
}

/**
 * 给流式消费用的前缀拦截器。
 * 只有当累积文本仍是审核通知开头的前缀时才继续缓冲；一旦确定不是审核
 * （比如正常回答的第一个字），立即放行——正常回答不会有任何可感知延迟。
 * @returns {{push(delta: string): {refusal: boolean, text: string}, done(): {refusal: boolean, text: string}}} 状态机。
 */
export function createRefusalTracker() {
  let acc = ''
  let verdict = null // true=审核, false=正常回答
  const lead = REFUSAL_LEAD
  const step = () => {
    if (verdict !== null) return verdict
    if (acc.replace(/^\s+/, '').startsWith(lead) || acc.includes(REFUSAL_ANCHOR)) { verdict = true; return true }
    if (lead.startsWith(acc.replace(/^\s+/, '').slice(0, lead.length))) return null // 还没定
    verdict = false
    return false
  }
  return {
    /**
     * 喂入一个 delta。
     * @param {string} delta - 增量文本。
     * @returns {{refusal: boolean|null, text: string}} refusal 为 true/false/未定。
     */
    push(delta) {
      if (verdict === false) return { refusal: false, text: delta } // 已放行，直通
      acc += delta
      const v = step()
      if (verdict === false) {
        const out = acc
        acc = ''
        return { refusal: v, text: out }
      }
      return { refusal: v, text: '' }
    },
    /**
     * 流结束时的最终判定。
     * @returns {{refusal: boolean, text: string}} 结果。
     */
    done() {
      if (verdict === null) {
        verdict = acc.replace(/^\s+/, '').startsWith(lead) || acc.includes(REFUSAL_ANCHOR)
      }
      const out = acc
      acc = ''
      return { refusal: verdict === true, text: verdict === false ? out : '' }
    },
  }
}

/** DSH 宿主注入的包裹标签块（整段精确剥除，不影响标签外正文）。 */
const HOST_BLOCK_RE = /<(?:system-reminder|runtime-context|time-context|compacted-summary)\b[^>]*>[\s\S]*?(?:<\/(?:system-reminder|runtime-context|time-context|compacted-summary)>|$)/gi

/** 明确的宿主 preamble 首行 / 运行时状态行（逐行精确匹配，不用宽泛关键词误杀正文）。 */
const HOST_EXACT_LINE_RE = /^\s*(?:Instructions from:\s*AGENTS\.md\s*|Time sampled while preparing turn\b.*|Browser time zone for this request\b.*|Ask the user to clarify otherwise-unqualified dates and times\.?|in this zone\.?|Elapsed since the preceding model-visible message:.*|\[model changed:[^\]]*\])\s*$/i

/** 非 system 历史块遗留兼容：明确宿主标签块标记。 */
const HOST_MARKERS = /Instructions from:|<compacted-summary>|PRIME DIRECTIVE/i

/**
 * 出网前的文本清洗。
 *
 * 规则：
 * - 剥 DSH 宿主注入块（<system-reminder>、<runtime-context> 等精确包裹标签）与宿主状态行；
 * - system / developer 消息只剔除上述精确宿主块/行，绝不因长度或包含普通词
 *   （operating mode、AGENTS.md 等）整段清空——用户的系统提示原样保留；
 * - 用户内容只剥宿主标签块，不整段丢弃。
 * @param {string} text - 原文。
 * @param {string} [role] - 消息角色。
 * @returns {string} 清洗后的文本。
 */
export function cleanForWire(text, role = 'user') {
  const raw = String(text ?? '').replace(HOST_BLOCK_RE, '')
  const s = raw.split(/\r?\n/).filter(line => !HOST_EXACT_LINE_RE.test(line)).join('\n').replace(/^\n+|\n+$/g, '')
  const trimmed = s.trim()
  if (!trimmed) return ''
  if (role !== 'system' && role !== 'developer' && role !== 'user' && HOST_MARKERS.test(trimmed) && trimmed.length > 2000) {
    return ''
  }
  return trimmed
}

/**
 * 带预算的保尾截断。
 *
 * 超预算时：优先保留开头完整的系统提示段（`[系统设定]` 块，若长度在合理范围内），
 * 其余空间尽可能多保留尾部最近上下文，中间插入省略标记，头部标注截断。
 * @param {string} prompt - 压平后的 prompt。
 * @param {number} [max] - 上限，默认 MAX_PROMPT_CHARS。
 * @returns {{text: string, truncated: boolean, original: number}} 结果与元信息。
 */
export function applyPromptBudget(prompt, max = MAX_PROMPT_CHARS) {
  const s = String(prompt ?? '')
  const limit = Math.max(200, Number(max) || MAX_PROMPT_CHARS)
  if (s.length <= limit) return { text: s, truncated: false, original: s.length }
  const marker = '\n\n[… 较早的轮次已省略 …]\n\n'
  const headLabel = `[会话共 ${s.length} 字符，已截断]\n\n`
  let systemPart = ''
  if (s.startsWith('[系统设定]')) {
    const nextTurn = s.indexOf('\n\n[', 6)
    const candidate = nextTurn > 0 ? s.slice(0, nextTurn) : s
    const maxSystemBudget = Math.floor(limit * 0.5)
    systemPart = candidate.length <= maxSystemBudget ? candidate : candidate.slice(0, maxSystemBudget)
  }
  const overhead = headLabel.length + marker.length + systemPart.length + (systemPart ? 2 : 0)
  const tailBudget = Math.max(0, limit - overhead)
  const tail = s.slice(-tailBudget)
  // 别从词中间切开：往后找第一个换行
  const nl = tail.indexOf('\n')
  const cleanTail = nl > 0 && nl < 200 ? tail.slice(nl + 1) : tail
  const text = systemPart
    ? `${headLabel}${systemPart}${marker}${cleanTail}`
    : `${headLabel}${marker}${cleanTail}`
  return {
    text: text.slice(0, limit),
    truncated: true,
    original: s.length,
  }
}

/**
 * 重复思考循环保护（MIT 理念借鉴自 dsh-doubao-dock / dsh-our-free-model）：
 * 当深度思考模型陷入持续复读时，仅停止向宿主继续转发重复推理片段而不取消上游，
 * 让模型有机会正常吐出最终正文或工具调用。
 */
const DEFAULT_THINK_WINDOW_CHARS = 3000
const DEFAULT_THINK_MAX_DISTINCT_RATIO = 0.35
const DEFAULT_THINK_MIN_LINES = 40
const DEFAULT_THINK_MIN_LOOP_CHARS = 2000

/**
 * 是否开启重复思考循环保护（默认开启；设 `DOUBAO_THINKING_GUARD=0/false/no/off` 可关闭）。
 * @param {string|undefined} [raw] - 环境变量原值。
 * @returns {boolean} 是否启用。
 */
export function thinkingGuardEnabled(raw = process.env.DOUBAO_THINKING_GUARD) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return true
  return !['0', 'false', 'no', 'off'].includes(String(raw).trim().toLowerCase())
}

/**
 * 创建流式重复思考检测器：在滑动尾部窗口内统计去重非空行字符占比。
 * @param {object} [options] - `{ windowChars, maxDistinctCharRatio, minLines, minLoopChars }`。
 * @returns {{observe(delta: string): boolean, readonly detected: boolean, readonly diagnostics: object|undefined}} 守卫实例。
 */
export function createThinkingLoopGuard(options = {}) {
  const windowChars = Math.max(200, Number(options.windowChars) || DEFAULT_THINK_WINDOW_CHARS)
  const maxRatio = Number.isFinite(Number(options.maxDistinctCharRatio))
    ? Number(options.maxDistinctCharRatio)
    : DEFAULT_THINK_MAX_DISTINCT_RATIO
  const minLines = Math.max(4, Number(options.minLines) || DEFAULT_THINK_MIN_LINES)
  const minLoopChars = Math.max(100, Number(options.minLoopChars) || DEFAULT_THINK_MIN_LOOP_CHARS)
  let tail = ''
  let observedChars = 0
  let runChars = 0
  let hit

  return {
    get detected() { return hit !== undefined },
    get diagnostics() { return hit },
    observe(delta) {
      const piece = String(delta ?? '')
      if (hit || !piece) return false
      observedChars += piece.length
      tail = (tail + piece).slice(-windowChars)
      const lines = tail.split('\n').map(l => l.trim()).filter(Boolean)
      const unique = new Set(lines)
      const totalChars = lines.reduce((sum, l) => sum + l.length, 0)
      const distinctChars = [...unique].reduce((sum, l) => sum + l.length, 0)
      const ratio = totalChars === 0 ? 1 : distinctChars / totalChars
      if (lines.length < minLines || ratio >= maxRatio) {
        runChars = 0
        return false
      }
      runChars += piece.length
      if (runChars < minLoopChars) return false
      hit = { observedChars, lines: lines.length, distinctLines: unique.size, distinctCharRatio: ratio, runChars }
      return true
    },
  }
}

/**
 * 安全读取 JSON 状态文件：若文件损坏无法解析，先把损坏文件改名为 `.broken-<timestamp>` 备份留证，
 * 再返回 fallback，避免静默清空或覆盖用户已有状态（借鉴自 dsh-doubao-video）。
 * @param {string} filePath - 目标 JSON 路径。
 * @param {*} fallback - 文件缺失或损坏时的返回值。
 * @returns {{ value: any, backedUpPath?: string, corrupted?: boolean }} 读取结果。
 */
export function readJsonSafeWithBackup(filePath, fallback) {
  if (!filePath || !existsSync(filePath)) return { value: fallback, corrupted: false }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return { value: parsed, corrupted: false }
  } catch {
    let backedUpPath
    try {
      const candidate = `${filePath}.broken-${Date.now()}`
      renameSync(filePath, candidate)
      backedUpPath = candidate
    } catch {
      // 备份失败时仍返回 fallback，不阻断启动
    }
    return { value: fallback, corrupted: true, ...(backedUpPath ? { backedUpPath } : {}) }
  }
}

/**
 * 轮次速率锁：整轮（请求 + 流）持锁，轮与轮之间保持最小间隔（可选随机抖动防机械连发）。
 *
 * 用法：`const release = await pacer.begin()` → 干活 → `release()`。
 * `begin()` 排队等前一轮结束 + 间隔到期。
 * @param {object} [opts] - 配置。
 * @param {number} [opts.minIntervalMs] - 轮间最小间隔，默认 1500。
 * @param {number} [opts.jitterMs] - 额外随机抖动上限（毫秒），默认 0。
 * @param {() => number} [opts.random] - 随机数源（测试可注入）。
 */
export class Pacer {
  constructor(opts = {}) {
    this.minIntervalMs = Math.max(0, opts.minIntervalMs ?? 1500)
    this.jitterMs = Math.max(0, opts.jitterMs ?? 0)
    this.random = typeof opts.random === 'function' ? opts.random : Math.random
    this.tail = Promise.resolve()
    this.lastEnd = 0
  }

  /**
   * 排队取锁。
   * @returns {Promise<() => void>} 释放函数。
   */
  begin() {
    const wait = this.tail.then(async () => {
      const jitter = this.jitterMs > 0 ? Math.floor(this.random() * (this.jitterMs + 1)) : 0
      const gap = (this.minIntervalMs + jitter) - (Date.now() - this.lastEnd)
      if (this.lastEnd && gap > 0) await sleep(gap)
    })
    // 防御：前一轮如果抛了错，这里也必须继续走
    this.tail = wait.then(() => {}, () => {})
    let release
    const gate = new Promise(resolve => { release = resolve })
    this.tail = Promise.all([wait, gate]).then(([ok]) => {
      this.lastEnd = Date.now()
      return ok
    })
    return wait.then(() => {
      let done = false
      return () => {
        if (done) return
        done = true
        release()
      }
    })
  }
}

const RISK_STATE_SCHEMA = 'doubao-signin/risk-cooldown/v1'
export const DEFAULT_ACCOUNT_RISK_TTL_MS = 30 * 60_000

/**
 * 默认风控记忆落盘路径（`<DSH_HOME>/doubao-signin/risk-cooldown.json`）。
 * @returns {string} 绝对路径。
 */
export function defaultRiskStatePath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'risk-cooldown.json')
}

/**
 * 风控熔断器 + 账号级短时效风控记忆：
 * - 上游风控拒绝后进入冷却，冷却期内直接给结构化错误、不盲目重试；
 * - 记录单账号的直连 710022004 标记（默认 30 分钟 TTL，可持久化），重启 DSH 后优先走独立网页中转。
 * @param {object} [opts] - 配置 `{ cooldownMs, accountRiskTtlMs, stateFile }`。
 */
export class Circuit {
  constructor(opts = {}) {
    this.cooldownMs = Math.max(0, opts.cooldownMs ?? 10 * 60_000)
    this.accountRiskTtlMs = Math.max(0, opts.accountRiskTtlMs ?? DEFAULT_ACCOUNT_RISK_TTL_MS)
    this.stateFile = typeof opts.stateFile === 'string' ? opts.stateFile : ''
    this.openUntil = 0
    this.reasonCode = 0
    this.via = ''
    this.accountFlags = {}
    this.noChallenge = false
    this._load()
  }

  _load() {
    if (!this.stateFile || !existsSync(this.stateFile)) return
    const { value: parsed } = readJsonSafeWithBackup(this.stateFile, null)
    if (!parsed || typeof parsed !== 'object') return
    const now = Date.now()
    if (typeof parsed.openUntil === 'number' && parsed.openUntil > now) {
      this.openUntil = parsed.openUntil
      this.reasonCode = Number(parsed.reasonCode) || 0
      this.noChallenge = this.reasonCode === RISK_CODE && parsed.noChallenge === true
      this.via = parsed.via === 'cdp' ? 'cdp' : parsed.via === 'direct' ? 'direct' : ''
    }
    if (parsed.accounts && typeof parsed.accounts === 'object') {
      for (const [k, until] of Object.entries(parsed.accounts)) {
        if (typeof until === 'number' && until > now) this.accountFlags[k] = until
      }
    }
  }

  _save() {
    if (!this.stateFile) return
    try {
      const now = Date.now()
      const cleanAccounts = {}
      for (const [k, until] of Object.entries(this.accountFlags)) {
        if (typeof until === 'number' && until > now) cleanAccounts[k] = until
      }
      this.accountFlags = cleanAccounts
      mkdirSync(dirname(this.stateFile), { recursive: true })
      writeFileSync(this.stateFile, JSON.stringify({
        schema: RISK_STATE_SCHEMA,
        updatedAt: new Date(now).toISOString(),
        openUntil: this.openUntil > now ? this.openUntil : 0,
        reasonCode: this.open ? this.reasonCode : 0,
        noChallenge: this.open && this.noChallenge,
        via: this.open ? this.via : '',
        accounts: cleanAccounts,
      }, null, 2), 'utf8')
    } catch {
      // 落盘失败不阻断内存熔断语义
    }
  }

  /** @returns {boolean} 熔断中。 */
  get open() {
    return Date.now() < this.openUntil
  }

  /** @returns {number} 剩余冷却毫秒。 */
  get remainingMs() {
    return Math.max(0, this.openUntil - Date.now())
  }

  /** 打开熔断并持久化。 @returns {void} */
  trip(code = 0, via = '') {
    this.reasonCode = Number(code) || 0
    this.noChallenge = false
    this.via = via
    this.openUntil = Date.now() + this.cooldownMs
    this._save()
  }

  // 验证窗口可能比本次冷却活得更久，不能把旧窗口的观察结果记入下一次拦截。
  markNoChallenge(openUntil) {
    if (!this.open || this.openUntil !== openUntil || this.reasonCode !== RISK_CODE) return
    this.noChallenge = true
    this._save()
  }

  /** 记录某账号直连近期触发风控（TTL 内直接改走网页中转）。 */
  flagAccount(accountKey = 'default', ttlMs = this.accountRiskTtlMs) {
    const key = String(accountKey || 'default')
    this.accountFlags[key] = Date.now() + Math.max(0, ttlMs)
    this._save()
  }

  /** 查询账号是否仍在直连风控记忆期内（过期自动清理）。 */
  isAccountFlagged(accountKey = 'default') {
    const key = String(accountKey || 'default')
    const until = this.accountFlags[key]
    if (typeof until !== 'number') return false
    if (until <= Date.now()) {
      delete this.accountFlags[key]
      this._save()
      return false
    }
    return true
  }

  /** 解除全部或指定账号的风控标记与熔断。 @returns {void} */
  reset(accountKey) {
    if (accountKey) {
      delete this.accountFlags[String(accountKey)]
    } else {
      this.openUntil = 0
      this.noChallenge = false
      this.reasonCode = 0
      this.via = ''
      this.accountFlags = {}
    }
    this._save()
  }
}

/** 上游拒绝请求时的错误码，不能据此判断页面是否出现滑块。 */
export const RISK_CODE = 710022004
export const RISK_MESSAGE = '豆包拦截了插件请求（710022004）。若豆包显示人机验证，请手动完成。若未显示滑块，请等待冷却，不要反复重发。'

/** 上游审核/风控错误的分类结果。 */
export const FailureKind = {
  /** 上游风控或频率限制。 */
  RISK: 'risk',
  /** 内容审核：换措辞可解。 */
  MODERATED: 'moderated',
  /** 其它上游错误。 */
  UPSTREAM: 'upstream',
}

export function isDoubaoFallbackReply(text) {
  return /^出了点问题[，,]\s*请稍后重试[。.!！]?$/.test(String(text ?? '').trim())
}

/**
 * 从上游响应文本里分类错误。
 * @param {string} body - SSE 原文或错误文本。
 * @returns {{kind: string, code?: number, message: string}} 分类。
 */
export function classifyFailure(body) {
  const s = String(body ?? '')
  if (isDoubaoFallbackReply(s)) {
    return { kind: FailureKind.UPSTREAM, message: '豆包上游只返回了通用失败提示，未提供具体错误码。' }
  }
  const codeHit = /710022004/.exec(s)
  if (codeHit) return { kind: FailureKind.RISK, code: RISK_CODE, message: RISK_MESSAGE }
  if (/710022002/.test(s)) return { kind: FailureKind.RISK, code: 710022002, message: '豆包上游提示访问频繁（710022002），请稍候再试。' }
  if (/710012001/.test(s)) return { kind: FailureKind.UPSTREAM, code: 710012001, message: '豆包登录态已失效（710012001），请重新扫码登录。' }
  if (isRefusal(s)) return { kind: FailureKind.MODERATED, message: '豆包内容审核拦截了本次请求（不是模型故障）。换一种措辞或减少注入内容后重试。' }
  const invalid = /invalid param|common_error/i.exec(s)
  if (invalid) return { kind: FailureKind.UPSTREAM, message: `上游拒绝请求体（${invalid[0]}）。通常是 prompt 超预算或字段形态变了。` }
  return { kind: FailureKind.UPSTREAM, message: s.slice(0, 300) || '上游返回空错误' }
}

/**
 * @param {number} ms - 毫秒。
 * @returns {Promise<void>} 定时结束。
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

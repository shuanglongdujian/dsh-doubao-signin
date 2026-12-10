/**
 * 零成本智能省流路由（Smart Router）与电影级分镜提示词扩写构造器。
 *
 * 目标：
 * 1. 让用户不再纠结 15 个豆包模型怎么选（0x 免费 vs 0.01x 限时优惠 vs 0.46x~1.48x 旗舰）；
 * 2. 根据提问意图、上下文长度、工具调用需求与剩余积分水位，透明推荐最优模型并说明理由；
 * 3. 为 `/v1/prompt/enhance` 与 MCP `doubao_enhance_prompt` 提供零 API Key 的专业生图/生视频提示词扩写模板。
 *
 * @module src/smart-router.js
 */

const CODE_RE = /```|\b(?:function|const|class|import|export|SELECT|INSERT|async|await|TypeError|ReferenceError|SyntaxError|stack trace|npm|git|docker|python|rust|golang|typescript)\b|报错|堆栈|重构|代码|脚本|函数|接口|数据库|正则|算法|调试|bug/i
const REASONING_RE = /推导|证明|深度分析|架构设计|权衡|对比分析|系统设计|数学|公式|策略规划|逐步思考|step by step|trade-?off|architecture/i
const SIMPLE_RE = /^(?:你好|嗨|在吗|谢谢|翻译|总结|润色|改写|解释一下|什么是|hi|hello|thanks|translate)\b/i

function extractTotalChars(messages = []) {
  let total = 0
  let lastUser = ''
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue
    const txt = typeof m.content === 'string'
      ? m.content
      : Array.isArray(m.content)
        ? m.content.filter(p => p?.type === 'text' || p?.type === 'input_text').map(p => String(p.text ?? '')).join('\n')
        : ''
    total += txt.length
    if (m.role === 'user' && txt.trim()) lastUser = txt.trim()
  }
  return { totalChars: total, lastUser }
}

/**
 * 基于意图、上下文长度、工具调用与剩余额度选择最优豆包模型。
 * @param {object} [opts] - `{ messages, tools, remainingCredits, minCreditsToKeep, conserveCredits }`。
 * @returns {{ model: string, reason: string, tier: 'free'|'economical'|'balanced'|'long_context', estimatedRate: string }} 路由决策。
 */
export function selectSmartModel({
  messages = [],
  tools = [],
  remainingCredits,
  minCreditsToKeep = 0,
  conserveCredits = false,
} = {}) {
  const { totalChars, lastUser } = extractTotalChars(messages)
  const hasTools = Array.isArray(tools) && tools.length > 0
  const lowCredit = conserveCredits === true
    || (Number.isFinite(remainingCredits) && remainingCredits <= Math.max(200, Number(minCreditsToKeep || 0) + 200))

  // 1. 超长上下文（> 40k 字符）必须走 300K 窗口模型
  if (totalChars > 40_000) {
    return {
      model: lowCredit ? 'deepseek-v4.1-flash' : 'qwen4-max',
      reason: lowCredit
        ? `上下文约 ${Math.round(totalChars / 1000)}K 字符且启用省流模式，选 300K 超省流 DeepSeek V4.1 Flash`
        : `上下文约 ${Math.round(totalChars / 1000)}K 字符，自动切至 300K 长窗 Qwen 4 Max`,
      tier: 'long_context',
      estimatedRate: lowCredit ? '0.01x' : 'standard',
    }
  }

  // 2. 工具调用 / 编程排错 / 深度推理
  if (hasTools || CODE_RE.test(lastUser) || REASONING_RE.test(lastUser)) {
    if (lowCredit) {
      return {
        model: 'deepseek-v4.1-flash',
        reason: '检测到代码/推理/工具任务且当前处于低额度省流模式，选用 0.01x 高性价比 DeepSeek V4.1 Flash',
        tier: 'economical',
        estimatedRate: '0.01x',
      }
    }
    return {
      model: 'deepseek-v4-pro',
      reason: '检测到代码/深度推理/工具调用任务且额度充足，选用 0.46x 高质量 DeepSeek V4 Pro',
      tier: 'balanced',
      estimatedRate: '0.46x',
    }
  }

  // 3. 短平快问答 / 翻译 / 润色：优先零消耗或极低消耗
  if (lastUser.length <= 240 || SIMPLE_RE.test(lastUser)) {
    return {
      model: 'doubao',
      reason: '轻量日常问答/翻译，直走免费对话面豆包模型（零工作额度消耗）',
      tier: 'free',
      estimatedRate: '0x',
    }
  }

  // 4. 一般中长文本任务
  return {
    model: lowCredit ? 'doubao-2.1-lite' : 'doubao-expert',
    reason: lowCredit
      ? '中长文本任务且处于省流模式，选用 0.01x 豆包 2.1 Lite'
      : '通用中长文本任务，选用免费对话面豆包专家模式（支持思考深度）',
    tier: lowCredit ? 'economical' : 'free',
    estimatedRate: lowCredit ? '0.01x' : '0x',
  }
}

/**
 * 构造用于零成本扩写生图/生视频分镜提示词的消息数组。
 * @param {object} opts - `{ prompt, kind, style, aspectRatio, language }`。
 * @returns {{ system: string, messages: Array<{role: string, content: string}> }} 供 DoubaoEngine 调用的入参。
 */
export function buildPromptEnhancerMessages({
  prompt,
  kind = 'image',
  style = '',
  aspectRatio = '',
  language = 'zh',
} = {}) {
  const clean = String(prompt ?? '').trim()
  const isVideo = String(kind).toLowerCase() === 'video'
  const langRule = language === 'en'
    ? 'Output ONLY one polished, vivid English prompt paragraph without quotes, numbering, or preamble.'
    : '只直接输出一段高质量中文提示词正文，不要加任何开场白、序号、引号或解释说明。'

  const system = isVideo
    ? [
        '你是资深 Seedance 2.0 / 影视分镜导演与 AI 视频提示词专家。',
        '请将用户的简短想法扩写为可直接生成高质量视频的分镜提示词，依次自然融合：景别与运镜（推/拉/摇/移/跟拍）、主体外观与连续动作、环境氛围与光线质感、物理细节与节奏。',
        '控制在 120~240 字，语言具体克制、避免空洞形容词堆砌。',
        langRule,
      ].join('\n')
    : [
        '你是资深 Seedream / 商业摄影与视觉美术提示词专家。',
        '请将用户的简短想法扩写为可直接用于 AI 生图的高质量提示词，依次自然融合：主体造型与神态细节、构图景别与镜头焦段、光线方向与色温、材质肌理、环境背景与整体画风。',
        '控制在 100~200 字，画面具象清晰、避免空泛堆词。',
        langRule,
      ].join('\n')

  const hints = [
    `原始想法：${clean}`,
    style ? `期望风格：${style}` : '',
    aspectRatio ? `目标画幅：${aspectRatio}` : '',
  ].filter(Boolean).join('\n')

  return {
    system,
    messages: [{ role: 'user', content: hints }],
  }
}

/**
 * 确定性 Token 估算与 DSH / OpenAI / Anthropic `usage` 统计构造器。
 *
 * 对齐 DSH `@deepseek-ai/dsh-token-meter` 的 4 字符/token 底线校验，
 * 同时区分中英文字符密度，并把复用 `conversation_id` 的历史前缀计为 `cached_tokens`、
 * 把深度思考正文计为 `reasoning_tokens`，让 DSH 顶部上下文进度条与外部客户端统计真实工作。
 *
 * @module src/tokens.js
 */

const MESSAGE_OVERHEAD = 4
const IMAGE_PART_TOKENS = 256

function isCjkOrFullwidth(code) {
  return (
    (code >= 0x2e80 && code <= 0x30ff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xff00 && code <= 0xffef)
  )
}

function isAsciiWord(code) {
  return (
    (code >= 0x30 && code <= 0x39)
    || (code >= 0x41 && code <= 0x5a)
    || (code >= 0x61 && code <= 0x7a)
    || code === 0x5f
  )
}

/**
 * 估算单段文本的 token 数（严格满足 `>= Math.ceil(text.length / 4)`）。
 * @param {unknown} input - 任意字符串或可序列化内容。
 * @returns {number} 估算 token 数。
 */
export function estimateTextTokens(input) {
  const s = typeof input === 'string' ? input : (input == null ? '' : String(input))
  if (!s) return 0
  let weight = 0
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i)
    if (isCjkOrFullwidth(code)) weight += 1.0
    else if (isAsciiWord(code)) weight += 0.27
    else weight += 0.35
  }
  const floor = Math.ceil(s.length / 4)
  return Math.max(floor, Math.ceil(weight))
}

function messageTokens(msg) {
  if (!msg || typeof msg !== 'object') return MESSAGE_OVERHEAD
  let total = MESSAGE_OVERHEAD
  if (msg.name) total += estimateTextTokens(msg.name)
  const content = msg.content
  if (typeof content === 'string') {
    total += estimateTextTokens(content)
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      if (part.type === 'text' || part.type === 'input_text') {
        total += estimateTextTokens(part.text ?? '')
      } else if (part.type === 'image_url' || part.type === 'image') {
        total += IMAGE_PART_TOKENS
      }
    }
  } else if (content != null) {
    total += estimateTextTokens(String(content))
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      total += 4 + estimateTextTokens(tc?.function?.name ?? tc?.name ?? '')
      const args = tc?.function?.arguments ?? tc?.arguments
      if (args !== undefined) {
        total += estimateTextTokens(typeof args === 'string' ? args : JSON.stringify(args))
      }
    }
  }
  return total
}

/**
 * 计算一轮豆包对话的完整输入/输出/缓存/推理 token 拆解。
 * @param {object} params - `{ messages, system, tools, toolPromptText, hasConversation, answerText, thinkingText, toolCalls }`。
 * @returns {object} 统一 usage 结构及 `openai` / `anthropic` / `dsh` 格式视图。
 */
export function resolveChatUsage(params = {}) {
  const messages = Array.isArray(params.messages) ? params.messages : []
  let lastAssistantIdx = -1
  if (params.hasConversation) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
  }

  let prefixTokens = 0
  let uncachedTokens = 0
  for (let i = 0; i < messages.length; i += 1) {
    const t = messageTokens(messages[i])
    if (lastAssistantIdx >= 0 && i <= lastAssistantIdx) prefixTokens += t
    else uncachedTokens += t
  }

  if (params.system) uncachedTokens += estimateTextTokens(params.system) + 4
  if (params.toolPromptText) {
    uncachedTokens += estimateTextTokens(params.toolPromptText)
  } else if (Array.isArray(params.tools) && params.tools.length > 0) {
    for (const tool of params.tools) {
      const fn = tool?.function ?? tool
      uncachedTokens += 4 + estimateTextTokens(fn?.name ?? '') + estimateTextTokens(fn?.description ?? '')
    }
  }

  const inputTokens = Math.max(0, prefixTokens + uncachedTokens)
  const cachedInputTokens = Math.max(0, prefixTokens)
  const reasoningTokens = estimateTextTokens(params.thinkingText ?? '')
  const answerTokens = estimateTextTokens(params.answerText ?? '')
  let toolCallTokens = 0
  for (const call of params.toolCalls ?? []) {
    const fn = call?.function ?? call
    toolCallTokens += 6 + estimateTextTokens(fn?.name ?? '') + estimateTextTokens(fn?.arguments ?? '')
  }
  const outputTokens = reasoningTokens + answerTokens + toolCallTokens
  const totalTokens = inputTokens + outputTokens

  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningTokens,
    answerTokens,
    toolCallTokens,
    totalTokens,
    dsh: {
      inputTokens,
      outputTokens,
      ...(cachedInputTokens > 0 ? { cacheReadTokens: cachedInputTokens } : {}),
    },
    openai: {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      total_tokens: totalTokens,
      prompt_tokens_details: { cached_tokens: cachedInputTokens },
      completion_tokens_details: { reasoning_tokens: reasoningTokens },
    },
    anthropic: {
      input_tokens: Math.max(0, inputTokens - cachedInputTokens),
      ...(cachedInputTokens > 0 ? { cache_read_input_tokens: cachedInputTokens } : {}),
      output_tokens: outputTokens,
    },
  }
}

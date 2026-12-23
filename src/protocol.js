/**
 * 豆包网页协议的纯逻辑层：请求体构建、SSE 解析、工具调用抽取、模型目录。
 *
 * 这一层不碰网络、不碰浏览器，因此可以离线单测。所有"没对上"的协议帧都会落到
 * `unknownEvents` 里，不会静默变成空回复。
 *
 * ## 模型目录
 *
 * 目录来自 [dsh-plugin-doubao](https://github.com/woc-jpg/dsh-plugin-doubao)（MIT）
 * 在 2026-11-19 实测读到的豆包菜单清单（`/alice/slot/action_bar_v3/brief_list`）。
 * 每个模型带：
 * - `itemKey`：上线路由键（请求里 `model_item_key` 就是它）；
 * - `modeId`/`agentMode`/`convMode`：请求形态的三元组（**必须整体一致**——
 *   客户端切换模型时这三个一起变；只改一个会让上游按错的形态应答）；
 * - `effort`：默认思考档位，`levels` 记录各模型实际支持的档位和顺序；
 * - `extraParams`：`model_extra_params`，要**原样转发**——它告诉服务端预留多少内存。
 *
 * 有客户端（能从 `Local State` 读到 device_id）时可以动态拉取菜单刷新这份表；
 * 没有客户端时用这份快照，保证选择器永远不为空。
 *
 * @module src/protocol.js
 */
import { extractAsyncTaskId, extractMediaFromBlocks, extractMediaFromObject } from './media.js'

/** 已知模型档案（快照 2026-11-19，共 15 个）。 */
export const MODELS = {
  'doubao': {
    kind: 'chat', itemKey: '0', name: '豆包', desc: '豆包快速',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 131_072,
  },
  'doubao-expert': {
    kind: 'chat', itemKey: '3', name: '豆包 专家', desc: '豆包专家模式',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 1,
    levels: [3, 4, 5], extraParams: undefined, contextWindow: 131_072,
  },
  'doubao-auto': {
    kind: 'chat', itemKey: '9', name: '豆包 自动', desc: '豆包工作自动路由（会员额度）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 9,
    levels: [3, 8, 5], extraParams: { total_window_size: '256000' }, contextWindow: 256_000,
  },
  'doubao-2.1-lite': {
    kind: 'chat', itemKey: 'seed-lite-7b', name: '豆包 2.1 Lite', desc: '轻量（限时优惠 0.01x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 4, 5], extraParams: { memory_profile: '256k', total_window_size: '256000' }, contextWindow: 256_000,
  },
  'doubao-2.1-pro': {
    kind: 'chat', itemKey: '5', name: '豆包 2.1 Pro', desc: '豆包 2.1 Pro（0.65x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 5,
    levels: [3, 4, 5], extraParams: { total_window_size: '256000' }, contextWindow: 256_000,
  },
  'deepseek-v4.1-flash': {
    kind: 'chat', itemKey: 'person-deepseek-v4-1-flash-261017', name: 'DeepSeek V4.1 Flash',
    desc: '豆包里的 DeepSeek（限时优惠 0.01x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 4, 5, 6, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'qwen4-max': {
    kind: 'chat', itemKey: 'person-qwen4-max', name: 'Qwen 4 Max', desc: '豆包里的 Qwen',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 5, 6],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'kimi-k3.1-pro': {
    kind: 'chat', itemKey: 'person-kimi-k3-1-pro-261111', name: 'Kimi K3.1 Pro', desc: '豆包里的 Kimi（0.95x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 4, 5, 6, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'kimi-k3.1-pro-highspeed': {
    kind: 'chat', itemKey: 'person-kimi-k3-1-pro-highspeed-261111', name: 'Kimi K3.1 Pro 高速',
    desc: '豆包里的 Kimi 高速（1.44x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 4, 5, 6, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'kimi-k3': {
    kind: 'chat', itemKey: 'person-kimi-k3-261111', name: 'Kimi K3', desc: '豆包里的 Kimi（1.48x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 4, 5, 6, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'glm-5.3': {
    kind: 'chat', itemKey: 'person-glm-5-3-261111', name: 'GLM 5.3', desc: '豆包里的 GLM（0.80x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 8,
    levels: [3, 5, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'glm-5.3-flash': {
    kind: 'chat', itemKey: 'person-glm-5-3-flash-261111', name: 'GLM 5.3 Flash', desc: '豆包里的 GLM 极速（0.08x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 8,
    levels: [3, 5, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'deepseek-v4-pro': {
    kind: 'chat', itemKey: 'person-deepseek-v4-pro-ga-260813', name: 'DeepSeek V4 Pro',
    desc: '豆包里的 DeepSeek Pro（0.46x）',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 4, 5, 6, 7],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'qwen3.8-max': {
    kind: 'chat', itemKey: 'person-qwen3-8-max', name: 'Qwen 3.8 Max', desc: '豆包里的 Qwen 3.8',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 5, 6],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
  'qwen3.8-flash': {
    kind: 'chat', itemKey: 'person-qwen3-8-flash', name: 'Qwen 3.8 Flash', desc: '豆包里的 Qwen 3.8 极速',
    modeId: '3', agentMode: 1, convMode: 3, effort: 3, deepThink: 4,
    levels: [3, 5, 6],
    extraParams: { memory_profile: '300k_230', total_window_size: '300000' }, contextWindow: 300_000,
  },
}

/** 专用生图 / 生视频与 Muse 多模态模型（直接显示在模型选择器与 /v1/models 中，不生成 :local 版本）。 */
export const CREATIVE_MODELS = {
  'doubao-smart': {
    kind: 'chat', itemKey: '0', name: '豆包 智能省流 (Auto)',
    desc: '按意图、上下文长度与剩余额度自动路由：日常轻问答走 0x 免费模型，代码/推理/超长文自动切 0.01x / 0.46x 或 300K 长窗',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 300_000,
    smartRouter: true,
    badge: { text: { en: 'Smart', zh: '省流' }, tone: 'success' },
  },
  'doubao-image': {
    kind: 'chat', itemKey: '0', name: '豆包 生图 Seedream',
    desc: '专用文生图 / 图生图模型（Seedream，直接描述画面即可出无水印原图）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 131_072,
    skill: 'imageGen',
    badge: { text: { en: 'Image', zh: '生图' }, tone: 'warning' },
  },
  'doubao-video': {
    kind: 'chat', itemKey: '0', name: '豆包 生视频 Seedance',
    desc: '专用文生视频 / 图生视频模型（Seedance，直接描述镜头即可异步出片）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 131_072,
    skill: 'videoGen',
    badge: { text: { en: 'Video', zh: '生视频' }, tone: 'warning' },
  },
  'muse-image': {
    kind: 'chat', itemKey: 'muse-image', name: 'Muse 生图（Muse2API）',
    desc: 'Muse（muse.ai）文生图 / 参考图编辑通道：独立无头浏览器隔离多账号，自动保活与落盘无水印原图',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 131_072,
    providerBackend: 'muse',
    skill: 'imageGen',
    badge: { text: { en: 'Muse Image', zh: 'Muse 生图' }, tone: 'info' },
  },
  'muse-video': {
    kind: 'chat', itemKey: 'muse-video', name: 'Muse 生视频（Muse2API）',
    desc: 'Muse（muse.ai）文生视频 / 首帧图生视频通道：支持 9:16 竖屏与 16:9 横屏及 5~10s 时长，自动下载 MP4 落盘',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 131_072,
    providerBackend: 'muse',
    skill: 'videoGen',
    badge: { text: { en: 'Muse Video', zh: 'Muse 视频' }, tone: 'info' },
  },
  'muse-spark': {
    kind: 'chat', itemKey: 'muse-spark', name: 'Muse Spark（对话）',
    desc: 'Muse 对话通道：已配置 OAuth/直连密钥时自动走 api.meta.ai/v1 纯模型直连（零对话框、原生工具调用）；未配置直连时走无痕 Hatch 通道',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [3, 4, 5, 6], extraParams: undefined, contextWindow: 1_048_576,
    providerBackend: 'muse',
    badge: { text: { en: 'Muse', zh: 'Muse' }, tone: 'info' },
  },
  'muse-spark-1.3-contributor': {
    kind: 'chat', itemKey: 'muse-spark-1.3-contributor', name: 'Muse Spark 1.3 Contributor（纯模型直连）',
    desc: 'Meta Model API 无状态纯模型直连（零对话框、原生工具调用与思考链、1M 上下文）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 4, deepThink: 1,
    levels: [3, 4, 5, 6], extraParams: undefined, contextWindow: 1_048_576,
    providerBackend: 'muse',
    museDirectOnly: true,
    badge: { text: { en: 'Muse Direct', zh: 'Muse 直连' }, tone: 'success' },
  },
  'muse-spark-1.3': {
    kind: 'chat', itemKey: 'muse-spark-1.3', name: 'Muse Spark 1.3（纯模型直连）',
    desc: 'Meta Model API 旗舰直连模型（零对话框、原生工具调用与思考链、1M 上下文）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 4, deepThink: 1,
    levels: [3, 4, 5, 6], extraParams: undefined, contextWindow: 1_048_576,
    providerBackend: 'muse',
    museDirectOnly: true,
    badge: { text: { en: 'Muse Direct', zh: 'Muse 直连' }, tone: 'success' },
  },
  'muse-wonder-1.0': {
    kind: 'chat', itemKey: 'muse-wonder-1.0', name: 'Muse Wonder 1.0（纯模型直连）',
    desc: 'Meta 长程复杂工程旗舰模型（零对话框、原生工具调用、1M 上下文）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 4, deepThink: 1,
    levels: [3, 4, 5, 6], extraParams: undefined, contextWindow: 1_048_576,
    providerBackend: 'muse',
    museDirectOnly: true,
    badge: { text: { en: 'Muse Direct', zh: 'Muse 直连' }, tone: 'success' },
  },
  'muse-ember-1.0': {
    kind: 'chat', itemKey: 'muse-ember-1.0', name: 'Muse Ember 1.0（纯模型直连）',
    desc: 'Meta 高速轻量直连模型（零对话框、原生工具调用、512K 上下文）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [3, 4, 5], extraParams: undefined, contextWindow: 524_288,
    providerBackend: 'muse',
    museDirectOnly: true,
    badge: { text: { en: 'Muse Direct', zh: 'Muse 直连' }, tone: 'success' },
  },
  'gpt-image': {
    kind: 'chat', itemKey: 'gpt-image', name: '第三生图引擎 (GPT Image)',
    desc: '可选第三生图引擎：支持 OpenAI 兼容 /images/generations 端点与本机已登录浏览器模式（遇人机验证需手动完成）',
    modeId: '1', agentMode: 2, convMode: 1, effort: 3, deepThink: 0,
    levels: [], extraParams: undefined, contextWindow: 131_072,
    providerBackend: 'gpt-free',
    skill: 'imageGen',
    badge: { text: { en: 'GPT Image', zh: 'GPT 生图' }, tone: 'success' },
  },
}

/**
 * 判断模型 ID 是否为智能省流路由模型（`doubao-smart`）。
 * @param {string} model - 模型 ID。
 * @returns {boolean} 是否走智能省流路由。
 */
export function isSmartModel(model) {
  return /^doubao-smart(?::(?:cloud|local))?$/i.test(String(model ?? '').trim())
}

/**
 * 判断模型 ID 是否属于 Muse（muse.ai）通道。
 * @param {string} model - 模型 ID。
 * @returns {boolean} 是否走 Muse 后端。
 */
export function isMuseModel(model) {
  return /^muse(?:-|$)/i.test(String(model ?? '').trim())
}

/**
 * 判断模型 ID 是否属于 ChatGPT 网页免费生图通道。
 * @param {string} model - 模型 ID。
 * @returns {boolean} 是否走 ChatGPT 网页生图后端。
 */
export function isGptImageModel(model) {
  return /^(?:gpt-image|chatgpt-image|gpt-4o-image)$/i.test(String(model ?? '').trim())
}

const REASONING_LEVELS = {
  3: { id: 'low', name: '低' },
  4: { id: 'medium', name: '中' },
  5: { id: 'high', name: '高' },
  6: { id: 'xhigh', name: '极高' },
  7: { id: 'max', name: '最高' },
  8: { id: 'medium', name: '中' },
}

/** 将模型档位目录转换成 Harness 使用的档位和默认值。 */
export function modelReasoningInfo(model, catalog = MODELS) {
  const profile = catalog?.[model] ?? MODELS[model] ?? CREATIVE_MODELS[model]
  if (!profile?.levels?.length) return undefined
  return {
    efforts: profile.levels.map(level => ({ ...REASONING_LEVELS[level] })),
    defaultEffort: REASONING_LEVELS[profile.effort]?.id ?? 'low',
  }
}

/** 默认路由用的 bot id。 */
export const DEFAULT_BOT_ID = '7338286299411103781'

/** 聊天上游路径。 */
export const CHAT_PATH = '/chat/completion'

/** 签到卡片的活动页。 */
export const CHECKIN_PAGE = 'https://www.doubao.com/pc/agent-explore'

/** 签到卡片的语义锚点，换期也可能还认得。 */
export const DAILY_REWARD_CODE = 'daily_signin'

/**
 * 生成一个会话 id。用 crypto.randomUUID 而不是自增，避免多进程撞号。
 * @returns {string} UUID v4 字符串。
 */
export function newConversationId() {
  return globalThis.crypto.randomUUID()
}

/**
 * 把 OpenAI 风格的 messages 压平成一条 prompt。
 *
 * 豆包网页端每次都是"发一条新消息"，没有 messages 数组语义，所以多轮只能文本重现。
 * 这是本插件最大的功能损失，必须在返回里如实标注，不能假装有真会话状态。
 * @param {Array<object>} messages - OpenAI 风格的 messages。
 * @returns {string} 压平后的 prompt。
 */
export function flattenMessages(messages) {
  const chunks = []
  for (const m of messages ?? []) {
    const role = m?.role ?? 'user'
    const content = m?.content
    let text = ''
    const inlineBlockCalls = []
    if (typeof content === 'string') {
      text = content
    } else if (Array.isArray(content)) {
      text = content
        .filter(p => p && typeof p === 'object' && (p.type === 'text' || p.type === 'input_text'))
        .map(p => p.text ?? '')
        .join('')
      for (const p of content) {
        if (p && typeof p === 'object' && p.type === 'tool-call' && p.name) {
          inlineBlockCalls.push(p)
        }
      }
    } else if (content != null) {
      text = String(content)
    }

    // 保留带 tool_calls / DSH tool-call 块但正文为空的 assistant 历史轮，避免多轮工具调用上下文丢失
    const combinedCalls = [
      ...(Array.isArray(m?.tool_calls) ? m.tool_calls : []),
      ...inlineBlockCalls,
    ]
    if (role === 'assistant' && combinedCalls.length > 0) {
      const callTags = combinedCalls
        .map(tc => {
          const name = tc?.function?.name ?? tc?.name
          if (!name) return ''
          let args = tc?.function?.arguments ?? tc?.arguments ?? {}
          if (typeof args === 'string') {
            try { args = JSON.parse(args) } catch { /* 原样 */ }
          }
          return `<tool_call>${JSON.stringify({ name, arguments: args })}</tool_call>`
        })
        .filter(Boolean)
      text = [text.trim(), ...callTags].filter(Boolean).join('\n')
    }

    if (!text.trim()) continue
    const label = role === 'tool' && m?.isError
      ? '[工具结果（失败）]'
      : ({ system: '[系统设定]', user: '[用户]', assistant: '[助手]', tool: '[工具结果]' }[role] ?? `[${role}]`)
    const body = role === 'tool' && m?.name ? `${m.name}: ${text.trim()}` : text.trim()
    chunks.push(`${label}\n${body}`)
  }
  return chunks.join('\n\n').trim()
}

/**
 * 按模型档案构建上游请求体。
 * @param {object} req - { model, messages, conversationId, reasoningEffort, toolPrompt, deepThink }。
 * @returns {object} 可直接发给 `/chat/completion` 的 JSON body。
 */
const SKILL_IDS = {
  imageGen: 3,
  videoGen: 17,
}

export function buildChatBody(req) {
  const profile = req.modelProfile ?? MODELS[req.model] ?? CREATIVE_MODELS[req.model]
  if (!profile) throw new Error(`model_not_found: ${req.model}`)
  if (profile.kind !== 'chat') throw new Error(`model_not_chat: ${req.model}`)

  /**
   * 真会话模式（req.conversationId 存在）：
   *   历史由豆包服务端记住，只发**最后一个 assistant 回复之后的增量消息**（含 user 追问与 tool 执行结果）。
   * 无会话时：压平全部历史（配合无痕模式使用）。
   */
  const hasConversation = Boolean(req.conversationId)
  let sourceMessages = req.messages ?? []
  if (hasConversation) {
    let lastAssistantIdx = -1
    for (let i = sourceMessages.length - 1; i >= 0; i -= 1) {
      if (sourceMessages[i]?.role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
    const trailing = lastAssistantIdx >= 0
      ? sourceMessages.slice(lastAssistantIdx + 1)
      : sourceMessages.slice(-1)
    sourceMessages = trailing.length ? trailing : sourceMessages.slice(-1)
  }
  let prompt = flattenMessages(sourceMessages)
  if (req.toolPrompt) prompt = `${req.toolPrompt}\n\n${prompt}`

  const conversationId = req.conversationId || newConversationId()

  // 请求体形状：**content_block 块结构**（实测 2026-11 唯一可用的形态）。
  // 早先用 messages[].content 字符串 + completion_option，豆包网关一律回
  // 710020202 common invalid param —— 它认的是 block 结构。
  //
  // modeId / agentMode / convMode / effort 是**模型形态四元组**，必须整体一致
  // （客户端切换模型时这四个一起变）；extraParams（model_extra_params）要原样转发。
  const key = profile.itemKey ?? '0'
  const modeId = profile.modeId ?? '1'
  const agentMode = profile.agentMode ?? 2
  const convMode = profile.convMode ?? 1
  const requested = req.reasoningEffort
  const requestedLevel = profile.levels?.find(level => (
    requested === REASONING_LEVELS[level].id || requested === level || requested === String(level)
  ))
  const effort = String(requestedLevel ?? profile.effort ?? 3)
  const skillId = typeof req.skill === 'string' ? SKILL_IDS[req.skill] : undefined
  const deepThink = req.skill === 'imageGen' ? 0 : (profile.deepThink ?? 0)

  const contentBlocks = []
  if (Array.isArray(req.fileAttachments) && req.fileAttachments.length > 0) {
    contentBlocks.push({
      block_type: 10052,
      content: {
        attachment_block: {
          attachments: req.fileAttachments.map(f => ({
            type: 3,
            identifier: globalThis.crypto.randomUUID(),
            file: {
              uri: f.uri,
              url: '',
              file_type: 0,
              name: f.name ?? 'file',
              size: Number(f.size ?? 0),
            },
            parse_state: 1,
            review_state: 1,
            upload_status: 1,
            progress: 100,
            src: '',
          })),
        },
        pc_event_block: '',
      },
      block_id: globalThis.crypto.randomUUID(),
      parent_id: '',
      meta_info: [],
      append_fields: [],
    })
  }
  for (const img of req.imageAttachments ?? []) {
    if (!img?.uri || !img?.cdnUrl) continue
    contentBlocks.push({
      block_type: 10052,
      content: {
        attachment_block: {
          attachments: [{
            type: 1,
            identifier: globalThis.crypto.randomUUID(),
            image: {
              name: img.name ?? 'image.png',
              uri: img.uri,
              image_ori: {
                url: img.cdnUrl,
                width: Number(img.width ?? 64),
                height: Number(img.height ?? 64),
                format: img.format ?? 'png',
                url_formats: {},
              },
            },
            parse_state: 0,
            review_state: 0,
          }],
        },
        pc_event_block: '',
      },
      block_id: globalThis.crypto.randomUUID(),
      parent_id: '',
      meta_info: [],
      append_fields: [],
      is_finish: true,
      patch_type: 2,
    })
  }
  contentBlocks.push({
    block_type: 10000,
    content: {
      text_block: { text: prompt, icon_url: '', icon_url_dark: '', summary: '' },
      pc_event_block: '',
    },
    block_id: globalThis.crypto.randomUUID(),
    parent_id: '',
    meta_info: [],
    extra_info: {},
    append_fields: [],
  })

  // 实证修复（图生视频双消息协议）：
  // 豆包视频技能（videoGen）携带参考图时，若把 10052 图片附件块与 10000 文本块塞进同一条 message，
  // 服务端虽回显附件但实际会忽略参考图纯按文本出片；拆成两条独立 message（先附件、后文本）才会真正按参考图生成。
  const isVideoWithImages = req.skill === 'videoGen'
    && (req.imageAttachments?.length ?? 0) > 0
    && contentBlocks.some(b => b.block_type === 10052)
  const messages = isVideoWithImages
    ? [
        {
          local_message_id: globalThis.crypto.randomUUID(),
          content_block: contentBlocks.filter(b => b.block_type === 10052),
          message_status: 0,
        },
        {
          local_message_id: globalThis.crypto.randomUUID(),
          content_block: contentBlocks.filter(b => b.block_type !== 10052),
          message_status: 0,
        },
      ]
    : [
        {
          local_message_id: globalThis.crypto.randomUUID(),
          content_block: contentBlocks,
          message_status: 0,
        },
      ]

  const body = {
    // 真会话：conversation_id 用服务端返回的数字 ID（持久）；
    // 新会话时留空，让服务端创建。local_conversation_id 是本次调用的本地 UUID。
    conversation_id: hasConversation ? String(conversationId) : '',
    client_meta: {
      local_conversation_id: `local_${newConversationId().replace(/-/g, '').slice(0, 16)}`,
      conversation_id: hasConversation ? String(conversationId) : '',
      bot_id: DEFAULT_BOT_ID,
      last_section_id: '',
      last_message_index: null,
    },
    messages,
    option: {
      agent_mode: agentMode,
      need_deep_think: deepThink,
      scene_type: 0,
      // 有 conversation_id 时明确告诉服务端"继续这个会话，别新建"
      need_create_conversation: !hasConversation,
      conversation_init_option: { need_ack_conversation: true },
      conversation_init_ext: { model_item_key: key, reasoning_effort: effort, mode_id: modeId },
      sse_recv_event_options: { support_chunk_delta: true },
      support_lazy_fetch_stream: true,
      is_old_user: true,
      mention_skill_list: '[]',
      mention_plugin_list: '[]',
      mention_ext: '[{}]',
      // 五元组必须在三处一致（conversation_init_ext / model_config / aggregate_params）
      // 并镜像到 option / ext。服务端会读其中任意一份，缺任何一个都会**静默降级**
      // 成普通对话面模型——这正是工作模型"出了点问题"的根因。
      // 来源：woc-jpg/dsh-plugin-doubao lib/doubao.js buildBody 实测。
      model_config: {
        model_item_key: key,
        model_extra_params: profile.extraParams ?? {},
        // effort 在三处形态不同：model_config 里是 number，另两处是 string
        reasoning_effort: Number(effort),
      },
      aggregate_params: {
        mention_skill_list: '[]',
        mention_plugin_list: '[]',
        mention_ext: '[{}]',
        conversation_mode: String(convMode),
        mode_id: modeId,
        model_item_key: key,
        agent_mode: String(agentMode),
        reasoning_effort: effort,
        provider_id: '',
      },
      recovery_option: {
        is_recovery: false,
        req_create_time_sec: Math.floor(Date.now() / 1000),
        append_sse_event_scene: 0,
      },
      conversation_mode: convMode,
      unique_key: globalThis.crypto.randomUUID(),
    },
    user_context: [],
    ext: {
      agent_mode: String(agentMode),
      use_deep_think: String(deepThink),
      sub_conv_firstmet_type: '1',
      collection_id: '',
      is_finish: '1',
      conversation_init_option: '{"need_ack_conversation":true}',
      commerce_credit_config_enable: '0',
      ...(skillId !== undefined ? { input_skill: JSON.stringify({ skill_id: String(skillId), skill_type: skillId, variables: {} }) } : {}),
    },
  }

  return body
}

/**
 * 解析一行 SSE。
 *
 * **实测格式（2026-11-25，带真实凭据抓的帧）**：豆包的正文不是
 * `event_data.message.content`，而是**补丁式增量**：
 *
 * ```
 * event: STREAM_CHUNK
 * data: {"patch_op":[{"patch_object":1,"patch_type":1,"patch_value":{"content_block":[
 *   {"block_type":10000,"block_id":"...","content":{"text_block":{"text":"好"}},"is_finish":false}]}}]}
 * ```
 *
 * `block_type` 10000 = 正文，10040 = 思考容器（其子块是正文时另算）。
 * 早先只认 `event_data.message.content` 的解析器在这种帧上**返回空**——
 * 所以聊天"没反应"的根因在这里。
 *
 * @param {string} line - 一行原文。
 * @param {{thinkingIds?: Set<string>, seenMedia?: Set<string>}} [state] - 流级状态，用于归并思考容器子块与媒体去重。
 * @returns {{kind: 'text'|'think'|'media'|'meta'|'done'|'unknown', text?: string, media?: Array<object>, pendingMedia?: boolean, asyncTaskId?: string, raw?: object}|null} 事件；非数据行返回 null。
 */
export function parseSseLine(line, state) {
  let s = String(line ?? '').trim()
  if (!s || s.startsWith(':') || s.startsWith('event:') || s.startsWith('id:') || s.startsWith('retry:')) return null
  if (s.startsWith('data:')) s = s.slice(5).trim()
  if (!s) return null
  if (s === '[DONE]') return { kind: 'done' }

  let payload
  try {
    payload = JSON.parse(s)
  } catch {
    // 有些实现直接回纯文本块
    return /^[{[]/.test(s) ? { kind: 'unknown', raw: { unparsed: s.slice(0, 500) } } : { kind: 'text', text: s }
  }
  if (!payload || typeof payload !== 'object') return { kind: 'unknown', raw: { payload } }

  const topAsyncTaskId = extractAsyncTaskId(payload)
  const buildBlockEvent = ({ text, think, media, pendingMedia, clarifying, fallbackKind = 'unknown' }) => {
    const extra = {
      ...(media.length ? { media } : {}),
      ...(pendingMedia ? { pendingMedia: true } : {}),
      ...(clarifying ? { clarifying: true } : {}),
      ...(topAsyncTaskId ? { asyncTaskId: topAsyncTaskId } : {}),
      raw: payload,
    }
    if (text && state && !state.textMode) {
      // 只保留有限的已发前缀，用于判断结束帧能否补齐剩余正文。
      state.blockPrefix = ((state.blockPrefix || '') + text).slice(0, 65536)
      state.blockLength = (state.blockLength || 0) + text.length
      state.deltas = undefined
    }
    if (text) return { kind: 'text', text, ...(think ? { thinking: think } : {}), ...extra }
    if (think) return { kind: 'think', text: think, ...extra }
    if (media.length) return { kind: 'media', ...extra }
    if (pendingMedia || clarifying || topAsyncTaskId) return { kind: 'meta', ...extra }
    return { kind: fallbackKind, raw: payload }
  }

  const classifyBlocks = blocks => {
    let text = ''
    let think = ''
    let blockPending = false
    const list = Array.isArray(blocks) ? blocks : [blocks]
    for (const b of list) {
      const type = b?.block_type ?? b?.blockType
      const bid = b?.block_id ?? b?.blockId
      const pid = b?.parent_id ?? b?.parentId
      if (type === 10040 && typeof bid === 'string' && bid) {
        state?.thinkingIds?.add(bid)
      }
      const thinkBlock = b?.content?.thinking_block ?? b?.content?.thinkingBlock
      if (thinkBlock && typeof thinkBlock === 'object') {
        const title = `${thinkBlock.streaming_title ?? ''} ${thinkBlock.finish_title ?? ''}`
        if (/视频生成中|视频生成已提交|正在生成图片/.test(title)) blockPending = true
      }
      const t = b?.content?.text_block?.text ?? b?.content?.textBlock?.text
      if (typeof t !== 'string' || !t) continue
      // 10040 思考容器本身，或 parent_id 指向已知 10040 思考容器的 10000 子块，均归入思考流
      if (type === 10040 || (typeof pid === 'string' && pid && state?.thinkingIds?.has(pid))) {
        think += t
      } else {
        text += t
      }
    }
    const { media, pending } = extractMediaFromBlocks(list, state)
    return { text, think, media, pendingMedia: pending || blockPending }
  }

  // ── 补丁式增量（实测形态：STREAM_CHUNK）──
  // 优先使用逐帧正文，备用增量只在没有其他正文时补发。
  const ops = payload.patch_op ?? payload.patchOp
  if (Array.isArray(ops) && ops.length > 0) {
    let text = ''
    let think = ''
    const media = []
    let pendingMedia = false
    let clarifying = false
    for (const op of ops) {
      const patchObject = op?.patch_object ?? op?.patchObject
      const value = op?.patch_value ?? op?.patchValue ?? op
      if (value?.ext?.is_creation_clarifying === '1' || value?.ext?.is_creation_clarifying === true) {
        clarifying = true
      }

      // 主通道：tts_content（完整正文）。首次出现即接管，清空备用缓冲。
      if (patchObject === 111) {
        const tts = value?.tts_content ?? value?.ttsContent
        if (typeof tts === 'string' && tts) {
          if (state?.textMode === 'finished') continue
          if (state && state.textMode !== 'tts') {
            state.textMode = 'tts'
            state.deltas = undefined
            state.ttsTail = ((state.blockPrefix ?? '') + text).slice(-60)
            state.blockPrefix = undefined
            if (state.ttsTail.endsWith(tts)) continue
          }
          let piece = tts
          const tail = state?.ttsTail
          if (typeof tail === 'string' && tail) {
            const maxOverlap = Math.min(tail.length, piece.length, 60)
            for (let k = maxOverlap; k > 1; k -= 1) {
              if (tail.endsWith(piece.slice(0, k))) {
                const trimmed = piece.slice(k)
                // 若整帧都被判为重叠，保留原帧——说明可能是真实重复内容而非重叠，不能吞掉。
                if (trimmed) piece = trimmed
                break
              }
            }
          }
          if (piece) {
            text += piece
            if (state) state.ttsTail = ((state.ttsTail ?? '') + piece).slice(-60)
          }
        }
        continue
      }

      const blocks = value?.content_block ?? value?.contentBlock ?? []
      const part = classifyBlocks(blocks)
      think += part.think
      if (!state?.textMode) text += part.text
      if (part.media.length) media.push(...part.media)
      if (part.pendingMedia) pendingMedia = true
      const opMedia = extractMediaFromObject(value, state)
      if (opMedia.media.length) media.push(...opMedia.media)
      if (opMedia.pending) pendingMedia = true
    }
    return buildBlockEvent({ text, think, media, pendingMedia, clarifying })
  }

  // CHUNK_DELTA：缺开头的备用通道。tts 未接管时缓冲，SSE_REPLY_END 时兜底补发。
  if (payload.text && typeof payload.text === 'string' && /CHUNK_DELTA/i.test(String(payload.event_type ?? ''))) {
    if (!state) return { kind: 'text', text: payload.text, raw: payload }
    if (!state.textMode && !state.blockLength) {
      state.deltas = state.deltas ?? []
      state.deltas.push(payload.text)
    }
    return null
  }

  // ── 直接的 content_block 结构（实测形态：STREAM_MSG_NOTIFY）──
  //   {"content":{"content_block":[{"block_type":10000,"content":{"text_block":{"text":"你"}}}]}}
  const directBlocks = payload.content?.content_block ?? payload.content_block
  if (Array.isArray(directBlocks) && directBlocks.length > 0) {
    const part = classifyBlocks(directBlocks)
    if (state?.textMode) part.text = ''
    return buildBlockEvent(part)
  }

  let data = payload.event_data ?? payload.eventData ?? payload.data
  if (typeof data === 'string' && data.trimStart().startsWith('{')) {
    try {
      data = JSON.parse(data)
    } catch {
      return { kind: 'text', text: data, raw: payload }
    }
  }

  const rootMedia = extractMediaFromObject(payload, state)
  const dataAsyncTaskId = extractAsyncTaskId(data) || topAsyncTaskId

  if (data && typeof data === 'object') {
    const msg = data.message && typeof data.message === 'object' ? data.message : data
    const dataMedia = extractMediaFromObject(data, state)
    const media = [...rootMedia.media, ...dataMedia.media]
    const pendingMedia = rootMedia.pending || dataMedia.pending
    const content = msg?.content
    const extra = {
      ...(media.length ? { media } : {}),
      ...(pendingMedia ? { pendingMedia: true } : {}),
      ...(dataAsyncTaskId ? { asyncTaskId: dataAsyncTaskId } : {}),
      raw: payload,
    }
    if (typeof content === 'string' && content) {
      if (content.trimStart().startsWith('{')) {
        try {
          const parsedContent = JSON.parse(content)
          const parsedMedia = extractMediaFromObject(parsedContent, state)
          if (parsedMedia.media.length || parsedMedia.pending) {
            const mergedMedia = [...media, ...parsedMedia.media]
            return {
              kind: parsedMedia.media.length ? 'media' : 'meta',
              ...(mergedMedia.length ? { media: mergedMedia } : {}),
              ...(pendingMedia || parsedMedia.pending ? { pendingMedia: true } : {}),
              ...(dataAsyncTaskId ? { asyncTaskId: dataAsyncTaskId } : {}),
              raw: payload,
            }
          }
          if (typeof parsedContent?.text === 'string' && parsedContent.text) {
            return { kind: msg?.content_type === 2006 ? 'think' : 'text', text: parsedContent.text, ...extra }
          }
        } catch {
          // 按普通文本处理
        }
      }
      return msg?.content_type === 2006 ? { kind: 'think', text: content, ...extra } : { kind: 'text', text: content, ...extra }
    }
    if (content && typeof content === 'object' && typeof content.text === 'string' && content.text) {
      return { kind: 'text', text: content.text, ...extra }
    }
    if (data.is_finish || data.finish_reason) return { kind: 'done', ...extra }
    if (media.length) return { kind: 'media', ...extra }
    if (pendingMedia || dataAsyncTaskId) return { kind: 'meta', ...extra }
  }

  // 完整结束帧只补发未输出的后缀，避免和增量帧、迟到帧重复。
  const brief = payload.msg_finish_attr?.brief ?? data?.msg_finish_attr?.brief
  if (payload.end_type === 1 || (typeof brief === 'string' && brief)) {
    const extra = rootMedia.media.length ? { media: rootMedia.media } : {}
    let text = ''
    if (!state?.textMode) {
      const full = typeof brief === 'string' && brief ? brief : state?.deltas?.join('') || ''
      if (!state?.blockLength) text = full
      else if (state.blockLength === state.blockPrefix.length && full.startsWith(state.blockPrefix)) {
        text = full.slice(state.blockLength)
      }
    }
    if (state) {
      state.textMode = 'finished'
      state.deltas = state.blockPrefix = state.ttsTail = undefined
    }
    return text ? { kind: 'text', text, ...extra, raw: payload } : { kind: 'done', ...extra, raw: payload }
  }

  const eventType = payload.event_type ?? payload.eventType
  if (eventType === 2003 || eventType === 2004 || eventType === 'done' || eventType === 'finish') {
    return {
      kind: 'done',
      ...(rootMedia.media.length ? { media: rootMedia.media } : {}),
      ...(rootMedia.pending ? { pendingMedia: true } : {}),
      ...(dataAsyncTaskId ? { asyncTaskId: dataAsyncTaskId } : {}),
      raw: payload,
    }
  }
  if (rootMedia.media.length) {
    return {
      kind: 'media',
      media: rootMedia.media,
      ...(rootMedia.pending ? { pendingMedia: true } : {}),
      ...(dataAsyncTaskId ? { asyncTaskId: dataAsyncTaskId } : {}),
      raw: payload,
    }
  }
  if (rootMedia.pending || dataAsyncTaskId) {
    return {
      kind: 'meta',
      ...(rootMedia.pending ? { pendingMedia: true } : {}),
      ...(dataAsyncTaskId ? { asyncTaskId: dataAsyncTaskId } : {}),
      raw: payload,
    }
  }
  if (typeof data === 'string' && data) return { kind: 'text', text: data, raw: payload }

  return { kind: 'unknown', raw: payload }
}

/** 文本仿真工具调用的提示词模板。 */
export const TOOL_PROMPT_TEMPLATE = `你可以调用以下工具。需要时严格按这个格式输出，一次可以输出多个块：

<tool_call>{"name": "<工具名>", "arguments": {<JSON 参数>}}</tool_call>

可用工具：
{tools}

规则：
1. 只在确实需要外部信息或执行动作时调用，不要为了展示而调用。
2. 输出 <tool_call> 块时不要额外的解释文字。
3. 参数必须是合法 JSON，不带注释。
4. 如果不需要工具，直接回答。`

/**
 * 把 OpenAI tools 声明渲染成注入用的提示词。
 * @param {Array<object>} tools - OpenAI tools 数组。
 * @returns {string} 注入到 prompt 前面的说明。
 */
const PRIORITY_TOOL_NAMES = new Set([
  'Read', 'Write', 'Edit', 'Shell', 'Bash', 'Glob', 'Grep', 'WebFetch', 'Task', 'TodoWrite',
  'read', 'write', 'edit', 'apply_patch', 'str_replace_editor', 'read_image',
  'pwsh', 'bash', 'terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list',
  'glob', 'grep', 'run_command', 'read_file', 'write_file',
  'edit_file', 'list_dir', 'grep_search', 'find_by_name', 'run_code', 'ops_bash', 'ops_write_file',
  'web_fetch', 'web_search', 'doubao_image', 'doubao_video', 'doubao_show_media',
])

function compressSchemaType(pinfo) {
  if (!pinfo || typeof pinfo !== 'object') return 'any'
  if (Array.isArray(pinfo.enum) && pinfo.enum.length > 0) {
    return pinfo.enum.slice(0, 8).map(v => JSON.stringify(v)).join('|')
  }
  const ptype = Array.isArray(pinfo.type) ? pinfo.type.join('|') : (pinfo.type ?? 'any')
  if (ptype === 'array') {
    return `${compressSchemaType(pinfo.items)}[]`
  }
  if (ptype === 'object' && pinfo.properties && typeof pinfo.properties === 'object') {
    const keys = Object.keys(pinfo.properties).slice(0, 6)
    return keys.length ? `{${keys.join(', ')}}` : 'object'
  }
  return String(ptype)
}

/**
 * 把 JSON Schema 压缩成紧凑的 TypeScript 风格签名（节省约 80-90% 工具说明 token）。
 * @param {object} params - JSON Schema 对象。
 * @returns {string} 紧凑参数签名。
 */
export function compressToolParams(params) {
  const props = params?.properties
  if (!props || typeof props !== 'object' || Object.keys(props).length === 0) {
    return '{}'
  }
  const req = new Set(Array.isArray(params.required) ? params.required : [])
  const parts = []
  for (const [key, info] of Object.entries(props)) {
    const mark = req.has(key) ? '!' : '?'
    const type = compressSchemaType(info)
    const desc = typeof info?.description === 'string' && info.description.length > 0 && info.description.length <= 48
      ? ` /* ${info.description.replace(/\s+/g, ' ').trim()} */`
      : ''
    parts.push(`${key}${mark}: ${type}${desc}`)
  }
  return `{${parts.join(', ')}}`
}

/**
 * 把 OpenAI tools 声明渲染成注入用的提示词。
 * @param {Array<object>} tools - OpenAI tools 数组。
 * @returns {string} 注入到 prompt 前面的说明。
 */
export function renderToolPrompt(tools) {
  const list = Array.isArray(tools) ? tools : []
  const expandAll = list.length <= 12
  const lines = []
  for (const t of list) {
    const fn = t?.function ?? t ?? {}
    const name = fn.name ?? 'unknown'
    const desc = String(fn.description ?? '').replace(/\s+/g, ' ').trim().slice(0, expandAll ? 160 : 90)
    const expand = expandAll || PRIORITY_TOOL_NAMES.has(name)
    if (expand) {
      lines.push(`- ${name}: ${desc}\n  参数(!必填/?可选): ${compressToolParams(fn.parameters ?? fn.inputSchema ?? {})}`)
    } else {
      lines.push(`- ${name}: ${desc}`)
    }
  }
  return TOOL_PROMPT_TEMPLATE.replace('{tools}', lines.join('\n'))
}

function normalizeParsedToolItem(item, strictKeys = false) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const rec = (item.function && typeof item.function === 'object' && !Array.isArray(item.function))
    ? item.function
    : item
  if (strictKeys && !('name' in rec && ('arguments' in rec || 'args' in rec || 'params' in rec))) {
    return null
  }
  const name = rec.name ?? rec.tool ?? (typeof rec.function === 'string' ? rec.function : undefined)
  if (typeof name !== 'string' || !name.trim()) return null
  let args = rec.arguments ?? rec.args ?? rec.params ?? rec.input ?? {}
  if (typeof args === 'string') {
    try { args = JSON.parse(args) } catch { /* 保留字符串 */ }
  }
  return {
    name: name.trim(),
    arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
  }
}

/** 对工具调用列表按 `(name, arguments)` 去重。 */
export function dedupeToolCalls(calls) {
  const seen = new Set()
  const out = []
  for (const c of calls ?? []) {
    const fn = c?.function?.name ?? ''
    const fa = c?.function?.arguments ?? ''
    const k = `${fn}\u0000${fa}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(c)
  }
  return out
}

/**
 * 从模型输出里抠 `<tool_call>` 块（也兼容数组、`{type:"function"}` 包装及 `doubao-tool`/`json` 围栏）。
 * 解析失败的块原样留在文本里，绝不悄悄吞掉。
 * @param {string} text - 模型原始输出。
 * @param {Array<object>} [declaredTools] - 可选本次声明的 tools 白名单。
 * @returns {{text: string, calls: Array<object>}} 剩余文本与 OpenAI tool_calls。
 */
export function extractToolCalls(text, declaredTools) {
  const declaredSet = Array.isArray(declaredTools) && declaredTools.length > 0
    ? new Set(declaredTools.map(t => t?.function?.name ?? t?.name).filter(Boolean))
    : null
  const makeCall = item => ({
    id: `call_${globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
    type: 'function',
    function: { name: item.name, arguments: item.arguments },
  })
  const parseBlob = (blob, strictKeys = false) => {
    const obj = JSON.parse(blob)
    const list = Array.isArray(obj) ? obj : [obj]
    const parsed = []
    for (const entry of list) {
      const norm = normalizeParsedToolItem(entry, strictKeys)
      if (!norm) return null
      if (declaredSet && !declaredSet.has(norm.name)) continue
      parsed.push(makeCall(norm))
    }
    return parsed
  }

  const calls = []
  const leftover = []
  let idx = 0
  const src = String(text ?? '')
  const OPEN = '<tool_call>'
  const CLOSE = '</tool_call>'
  while (true) {
    const start = src.indexOf(OPEN, idx)
    if (start === -1) {
      leftover.push(src.slice(idx))
      break
    }
    const end = src.indexOf(CLOSE, start)
    if (end === -1) {
      leftover.push(src.slice(idx))
      break
    }
    leftover.push(src.slice(idx, start))
    const blob = src.slice(start + OPEN.length, end).trim()
    const whole = src.slice(start, end + CLOSE.length)
    try {
      const parsed = parseBlob(blob, false)
      if (parsed && parsed.length > 0) calls.push(...parsed)
      else if (parsed === null) leftover.push(whole)
    } catch {
      leftover.push(whole)
    }
    idx = end + CLOSE.length
  }

  let rest = leftover.join('')
  if (rest.includes('```')) {
    const initialCount = calls.length
    rest = rest.replace(/(?:^|\r?\n)\s*```\s*(doubao-tool|json)\s*\r?\n([\s\S]*?)\r?\n\s*```\s*/gi, (full, lang, body) => {
      const strict = String(lang).toLowerCase() === 'json'
      if (strict && initialCount > 0) return full
      try {
        const parsed = parseBlob(String(body ?? '').trim(), strict)
        if (!parsed || parsed.length === 0) return full
        calls.push(...parsed)
        return '\n'
      } catch {
        return full
      }
    })
  }

  return { text: rest.trim(), calls: dedupeToolCalls(calls) }
}

/**
 * 把 SSE 事件流收敛成最终文本。
 * @param {AsyncIterable<{kind: string, text?: string, raw?: object}>} events - 事件流。
 * @param {(frame: object) => void} [onUnknown] - 未识别帧的回调。
 * @returns {Promise<{text: string, thinking: string}>} 文本与思考过程。
 */
export async function collectStream(events, onUnknown) {
  let text = ''
  let thinking = ''
  for await (const ev of events) {
    if (ev.kind === 'text') text += ev.text ?? ''
    else if (ev.kind === 'think') thinking += ev.text ?? ''
    else if (ev.kind === 'unknown') onUnknown?.(ev.raw)
    else if (ev.kind === 'done') break
  }
  return { text, thinking }
}

/**
 * 从单帧原始载荷提取非零错误码。
 * @param {object} frame - SSE 解析出来的原始对象。
 * @returns {string|undefined} 错误码字符串。
 */
export function extractUpstreamErrorCode(frame) {
  let data = frame?.event_data ?? frame?.eventData ?? frame?.data
  if (typeof data === 'string' && data.trimStart().startsWith('{')) {
    try { data = JSON.parse(data) } catch { data = undefined }
  }
  for (const details of [frame, frame?.error, data, data?.error, data?.error_detail]) {
    if (!details || typeof details !== 'object') continue
    if (/^[1-9]\d{0,9}$/.test(String(details.error_code ?? ''))) return String(details.error_code)
    if (/^710\d{6}$/.test(String(details.code ?? ''))) return String(details.code)
  }
  return undefined
}

/**
 * 增量行切分器：把任意大小的流式文本 chunk 切成完整行。
 * @returns {{push(chunk: string): string[], flush(): string[]}} 切分器。
 */
export function createSseLineSplitter() {
  let rest = ''
  return {
    push(chunk) {
      rest += String(chunk ?? '')
      const parts = rest.split('\n')
      rest = parts.pop() ?? ''
      return parts.map(l => l.replace(/\r$/, ''))
    },
    flush() {
      if (!rest) return []
      const last = rest.replace(/\r$/, '')
      rest = ''
      return [last]
    },
  }
}

/**
 * 流式 `<tool_call>` 过滤状态机：正常文本立刻放行，遇到疑似 `<tool_call>` 才暂存并在闭合时解析成 calls。
 * 这样外部客户端（DSH / Cursor / Cline）既有实时流式手感，也不会把半截 XML 标签泄到界面。
 * @returns {{push(delta: string): {emitText: string, calls: Array<object>}, flush(): {emitText: string, calls: Array<object>}}} 状态机。
 */
export function createToolCallStreamFilter(declaredTools) {
  const OPEN = '<tool_call>'
  const CLOSE = '</tool_call>'
  let buf = ''
  let inTag = false

  return {
    push(delta) {
      buf += String(delta ?? '')
      let emitText = ''
      const calls = []

      while (buf.length > 0) {
        if (!inTag) {
          const start = buf.indexOf(OPEN)
          if (start >= 0) {
            if (start > 0) emitText += buf.slice(0, start)
            buf = buf.slice(start)
            inTag = true
            continue
          }
          // 保留末尾可能构成 `<tool_call>` 前缀的字符（最多 10 字符）
          let hold = 0
          const maxHold = Math.min(buf.length, OPEN.length - 1)
          for (let len = maxHold; len >= 1; len -= 1) {
            if (OPEN.startsWith(buf.slice(-len))) {
              hold = len
              break
            }
          }
          if (buf.length > hold) {
            emitText += buf.slice(0, buf.length - hold)
            buf = buf.slice(buf.length - hold)
          }
          break
        }

        const end = buf.indexOf(CLOSE)
        if (end < 0) break
        const whole = buf.slice(0, end + CLOSE.length)
        buf = buf.slice(end + CLOSE.length)
        inTag = false
        const parsed = extractToolCalls(whole, declaredTools)
        if (parsed.text) emitText += parsed.text
        if (parsed.calls.length) calls.push(...parsed.calls)
      }
      return { emitText, calls }
    },
    flush() {
      const leftover = buf
      buf = ''
      inTag = false
      if (!leftover) return { emitText: '', calls: [] }
      const parsed = extractToolCalls(leftover, declaredTools)
      return { emitText: parsed.calls.length ? parsed.text : (parsed.text || leftover), calls: parsed.calls }
    },
  }
}

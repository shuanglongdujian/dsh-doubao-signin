/**
 * 无痕（阅后即焚）请求构造与 SSE 解析 —— 豆包网页协议原生支持，不进对话历史。
 *
 * 实测结论（2026-11-30，CDP 抓包）：
 * - 对话面模型（`doubao` / `doubao-expert`）走 `/samantha/chat/completion` + `memory_type=2` 时，
 *   服务端直接返回 `conversation_id: "0"`，账号历史里零创建；
 * - 工作面 13 个模型（`agentMode=1`）不走该端点，需走 `/chat/completion` 并由调用方在流完成后
 *   调 `/im/conversation/batch_del_user_conv` 自动删掉新建会话；
 * - 错误帧有时不带 `event_type: 2005`（直接把 `code` 放进 `event_data`），且思考内容 `content_type: 2008`
 *   有时写在 `content.text` 而不是 `content.think`，解析层必须严格按 `content_type` 分流。
 *
 * @module src/ephemeral-chat.js
 */
import { DEFAULT_BOT_ID, MODELS } from './protocol.js'
import { extractAsyncTaskId, extractMediaFromObject } from './media.js'

/** 无痕聊天端点。 */
export const SAMANTHA_CHAT_PATH = '/samantha/chat/completion'

/** 阅后即焚的 memory_type 值。 */
export const MEMORY_TYPE_EPHEMERAL = 2

/**
 * 判断模型是否可直接走 `/samantha/chat/completion` 原生无痕端点。
 * 实测：仅对话面模型（agentMode !== 1）受该端点支持；工作模式模型会忽略模型参数回落成普通豆包，
 * 因此工作模式模型应走 `/chat/completion` + 自动清理会话。
 * @param {string} model - 模型 id。
 * @returns {boolean} 是否支持原生 samantha 无痕端点。
 */
export function supportsNativeEphemeral(model) {
  const profile = MODELS[model]
  return Boolean(profile && profile.agentMode !== 1)
}

/**
 * 构造无痕聊天请求体（samantha 端点专用形态）。
 *
 * @param {object} req - { text, model, botId, deepThink, autoCot }。
 * @returns {object} 无痕请求体。
 */
export function buildEphemeralBody(req) {
  const text = String(req?.text ?? '')
  if (!text.trim()) throw new Error('ephemeral_chat: 空文本')
  const botId = req.botId ?? DEFAULT_BOT_ID

  return {
    messages: [{
      content: JSON.stringify({ text }, null, 0),
      content_type: 2001,
      attachments: [],
      references: [],
    }],
    completion_option: {
      is_regen: false,
      with_suggest: false,
      need_create_conversation: true,
      launch_stage: 1,
      is_replace: false,
      is_delete: false,
      is_ai_playground: false,
      memory_type: MEMORY_TYPE_EPHEMERAL,
      message_from: 0,
      use_deep_think: req.deepThink === true,
      use_auto_cot: req.autoCot === true,
      resend_for_regen: false,
      enable_commerce_credit: false,
    },
    evaluate_option: { web_ab_params: '' },
    local_conversation_id: globalThis.crypto.randomUUID(),
    local_message_id: globalThis.crypto.randomUUID(),
    bot_id: botId,
  }
}

/**
 * 解析 samantha 端点的单行 SSE，供流式与全文解析共用。
 * @param {string} line - 一行原始文本（可带 `data:` 前缀）。
 * @param {{thinkingIds?: Set<string>, seenMedia?: Set<string>}} [state] - 流级状态，用于把 `pid` 指向 `10040` 容器的 `10000` 文本归入思考流并去重媒体。
 * @returns {{kind: 'text'|'think'|'media'|'error'|'done'|'meta'|'unknown', text?: string, media?: Array<object>, pendingMedia?: boolean, asyncTaskId?: string, errorCode?: string, errorMessage?: string, conversationId?: string, raw?: object}|null} 事件。
 */
export function parseEphemeralSseLine(line, state) {
  let s = String(line ?? '').trim()
  if (!s || s.startsWith(':') || s.startsWith('event:') || s.startsWith('id:') || s.startsWith('retry:')) return null
  if (s.startsWith('data:')) s = s.slice(5).trim()
  if (!s) return null
  if (s === '[DONE]') return { kind: 'done' }

  let d
  try { d = JSON.parse(s) } catch { return { kind: 'unknown', raw: { unparsed: s.slice(0, 300) } } }
  if (!d || typeof d !== 'object') return { kind: 'unknown', raw: { d } }

  const et = Number(d.event_type ?? 0)

  let ed = d.event_data ?? d.eventData ?? d.data
  if (typeof ed === 'string') {
    try { ed = JSON.parse(ed) } catch { ed = null }
  }
  if (!ed || typeof ed !== 'object') {
    const topCode = d.code ?? d.error_code
    if (topCode && Number(topCode) > 0) {
      return { kind: 'error', errorCode: String(topCode), errorMessage: String(d.message ?? d.error_msg ?? ''), raw: d }
    }
    const topTaskId = extractAsyncTaskId(d)
    const topMedia = extractMediaFromObject(d, state)
    if (et === 2003 || et === 2004) {
      return {
        kind: 'done',
        ...(topMedia.media.length ? { media: topMedia.media } : {}),
        ...(topMedia.pending ? { pendingMedia: true } : {}),
        ...(topTaskId ? { asyncTaskId: topTaskId } : {}),
        raw: d,
      }
    }
    if (topMedia.media.length) return { kind: 'media', media: topMedia.media, ...(topTaskId ? { asyncTaskId: topTaskId } : {}), raw: d }
    if (topTaskId) return { kind: 'meta', asyncTaskId: topTaskId, raw: d }
    return { kind: 'unknown', raw: d }
  }

  // 错误帧（无论有没有 event_type === 2005，只要带非零 code / error_code 就按错误报出）
  const code = ed.code ?? ed.error_code ?? ed.error_detail?.code
  if (et === 2005 || (code !== undefined && code !== null && Number(code) > 0)) {
    const errorCode = String(code ?? '')
    if (errorCode) {
      return {
        kind: 'error',
        errorCode,
        errorMessage: String(ed.error_detail?.message ?? ed.message ?? ed.error_msg ?? ''),
        raw: d,
      }
    }
  }

  const cid = ed.conversation_id ?? ed.ack_client_meta?.conversation_id ?? d.ack_client_meta?.conversation_id
  const validCid = typeof cid === 'string' && /^[1-9]\d*$/.test(cid) ? cid : ''
  const asyncTaskId = extractAsyncTaskId(ed) || extractAsyncTaskId(d)

  if (et === 2003 || et === 2004) {
    const doneMedia = extractMediaFromObject(ed, state)
    return {
      kind: 'done',
      ...(doneMedia.media.length ? { media: doneMedia.media } : {}),
      ...(doneMedia.pending ? { pendingMedia: true } : {}),
      ...(asyncTaskId ? { asyncTaskId } : {}),
      ...(validCid ? { conversationId: validCid } : {}),
      raw: d,
    }
  }

  let msg = ed.message
  if (typeof msg === 'string') {
    try { msg = JSON.parse(msg) } catch { msg = null }
  }
  if (!msg || typeof msg !== 'object') {
    const edMedia = extractMediaFromObject(ed, state)
    if (edMedia.media.length || edMedia.pending || asyncTaskId || validCid) {
      return {
        kind: edMedia.media.length ? 'media' : 'meta',
        ...(edMedia.media.length ? { media: edMedia.media } : {}),
        ...(edMedia.pending ? { pendingMedia: true } : {}),
        ...(asyncTaskId ? { asyncTaskId } : {}),
        ...(validCid ? { conversationId: validCid } : {}),
        raw: d,
      }
    }
    return { kind: 'unknown', raw: d }
  }

  const ct = Number(msg.content_type ?? 0)
  if (ct === 10040 && typeof msg.id === 'string' && msg.id) {
    state?.thinkingIds?.add(msg.id)
  }

  let content = msg.content
  if (typeof content === 'string') {
    try { content = JSON.parse(content) } catch { content = null }
  }

  const msgMedia = extractMediaFromObject(msg, state)
  const edMedia = extractMediaFromObject(ed, state)
  const contentMedia = content && typeof content === 'object' ? extractMediaFromObject(content, state) : { media: [], pending: false }
  const media = [...msgMedia.media, ...edMedia.media, ...contentMedia.media]
  const pendingMedia = msgMedia.pending || edMedia.pending || contentMedia.pending
    || (ct === 2020 && media.length === 0)

  const extra = {
    ...(media.length ? { media } : {}),
    ...(pendingMedia ? { pendingMedia: true } : {}),
    ...(asyncTaskId ? { asyncTaskId } : {}),
    ...(validCid ? { conversationId: validCid } : {}),
    raw: d,
  }

  if (!content || typeof content !== 'object') {
    if (media.length) return { kind: 'media', ...extra }
    return (validCid || asyncTaskId || pendingMedia) ? { kind: 'meta', ...extra } : { kind: 'unknown', raw: d }
  }

  if (ct === 2008) {
    // 2008 专属于思考流：某些版本放在 content.think，某些版本放在 content.text
    const thinking = String(content.think ?? content.text ?? '')
    return thinking ? { kind: 'think', text: thinking, ...extra } : { kind: media.length ? 'media' : 'meta', ...extra }
  }
  if (ct === 10040) {
    // 10040 是思考容器（finish_title: 深度思考中 / 已完成思考），正文思考挂在 pid===msg.id 的 10000 帧里
    const thinking = String(content.think ?? '')
    return thinking ? { kind: 'think', text: thinking, ...extra } : { kind: media.length ? 'media' : 'meta', ...extra }
  }
  if (ct === 2001 || ct === 2003 || ct === 10000 || typeof content.text === 'string') {
    const text = String(content.text ?? '')
    if (text) {
      const isThinkingChild = typeof msg.pid === 'string' && msg.pid && state?.thinkingIds?.has(msg.pid)
      return {
        kind: isThinkingChild ? 'think' : 'text',
        text,
        ...extra,
      }
    }
    if (media.length) return { kind: 'media', ...extra }
    if (validCid || asyncTaskId || pendingMedia) return { kind: 'meta', ...extra }
  }

  if (media.length) return { kind: 'media', ...extra }
  if (pendingMedia || asyncTaskId || validCid) return { kind: 'meta', ...extra }
  return { kind: 'unknown', ...extra }
}

/**
 * 从 samantha 端点的完整 SSE 原文里解析出回答文本与多媒体资源。
 *
 * @param {string} sse - SSE 原文。
 * @returns {{text: string, thinking: string, media: Array<object>, pendingMedia: boolean, asyncTaskId: string, errorCode: string, conversationId: string}} 解析结果。
 */
export function parseEphemeralSse(sse) {
  let text = ''
  let thinking = ''
  const media = []
  let pendingMedia = false
  let asyncTaskId = ''
  let errorCode = ''
  let conversationId = ''
  const state = { thinkingIds: new Set(), seenMedia: new Set() }

  for (const line of String(sse ?? '').split('\n')) {
    const ev = parseEphemeralSseLine(line, state)
    if (!ev) continue
    if (ev.conversationId) conversationId = ev.conversationId
    if (ev.asyncTaskId && !asyncTaskId) asyncTaskId = ev.asyncTaskId
    if (ev.pendingMedia) pendingMedia = true
    if (ev.media?.length) media.push(...ev.media)
    if (ev.kind === 'error' && !errorCode) errorCode = ev.errorCode ?? ''
    else if (ev.kind === 'text') text += ev.text ?? ''
    else if (ev.kind === 'think') thinking += ev.text ?? ''
  }
  return { text, thinking, media, pendingMedia, asyncTaskId, errorCode, conversationId }
}

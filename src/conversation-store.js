/**
 * 豆包会话存储 —— 把 DSH 会话映射到豆包 conversation_id。
 *
 * ## 这解决什么
 *
 * 之前的"反代"是**压平所有历史消息成一段文本**发给豆包（粘贴复制）。
 * 豆包网页协议其实支持**真会话**：第一轮让服务端创建 conversation，
 * 从 SSE `event_type=2002` 拿到 ID 存下；后续轮次带这个 ID、
 * `need_create_conversation:false`，**只发最新一条消息**——
 * 历史由豆包服务端记住，不再靠我们拼文本。
 *
 * 来源：lza6/doubao-2api (302★) app/providers/doubao_provider.py 实测实现。
 *
 * ## key 怎么来
 *
 * DSH 的 GenerateOptions 理论上带 sessionId（dsh-llm types.ts:599），
 * 但运行时未必传。所以兜底用 messages 的**结构 hash**：
 * 同一会话的前缀消息一致 → hash 稳定 → 复用同一个豆包 conversation。
 * 会话被压缩/历史变了 → hash 变 → 开新 conversation（可接受）。
 *
 * @module src/conversation-store.js
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'

/** 会话文档版本。 */
export const CONVERSATION_SCHEMA = 'doubao-signin/conversations/v1'

/**
 * 会话文件目录。
 * @returns {string} 路径。
 */
export function conversationDir() {
  return path.join(process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'), 'doubao-signin', 'conversations')
}

/**
 * 会话文件路径。
 * @returns {string} 路径。
 */
export function conversationFile() {
  return path.join(conversationDir(), 'conversations.json')
}

/**
 * 由会话 key 算出稳定文件名。
 * @param {string} key - 会话 key。
 * @returns {string} 安全文件名。
 */
function keyFile(key) {
  return path.join(conversationDir(), createHash('sha256').update(String(key)).digest('hex').slice(0, 24) + '.json')
}

/**
 * 从 GenerateOptions 推出会话 key。
 * 优先 sessionId；否则用 messages 结构 hash（保留前几条消息的内容指纹）。
 * @param {object} options - GenerateOptions。
 * @returns {string} 会话 key。
 */
export function sessionKey(options) {
  if (options?.sessionId) return 'sid:' + String(options.sessionId)
  const msgs = Array.isArray(options?.messages) ? options.messages : []
  // 取前 3 条用户消息的文本做指纹：同一会话前几轮稳定，不同会话区分度高
  const seeds = msgs
    .filter(m => m?.role === 'user')
    .slice(0, 3)
    .map(m => {
      const c = m?.content
      if (typeof c === 'string') return c
      if (Array.isArray(c)) return c.map(p => p?.text ?? '').join('')
      return ''
    })
  return 'hash:' + createHash('sha256').update(JSON.stringify(seeds)).digest('hex').slice(0, 32)
}

/**
 * 读取某会话的 conversation_id。
 * @param {string} key - 会话 key。
 * @returns {string|undefined} 豆包 conversation_id。
 */
export function getConversationId(key) {
  try {
    const parsed = JSON.parse(fs.readFileSync(keyFile(key), 'utf8'))
    return typeof parsed?.conversation_id === 'string' && parsed.conversation_id
      ? parsed.conversation_id
      : undefined
  } catch {
    return undefined
  }
}

/**
 * 保存会话的 conversation_id。
 * @param {string} key - 会话 key。
 * @param {string} conversationId - 豆包 conversation_id。
 * @param {string} [model] - 使用的模型（换模型要开新会话）。
 * @returns {string} 落盘路径。
 */
export function saveConversationId(key, conversationId, model) {
  fs.mkdirSync(conversationDir(), { recursive: true })
  const p = keyFile(key)
  const entry = {
    schema: CONVERSATION_SCHEMA,
    key,
    model: model ?? '',
    conversation_id: conversationId,
    savedAt: new Date().toISOString(),
  }
  fs.writeFileSync(p, JSON.stringify(entry, null, 2), 'utf8')
  return p
}

/**
 * 删除某会话已保存的 conversation_id（如续聊被 710020202 拒绝时先清除失效绑定）。
 * @param {string} key - 会话 key。
 * @returns {boolean} 是否成功移除或原本就不存在。
 */
export function deleteConversationId(key) {
  try {
    const p = keyFile(key)
    if (fs.existsSync(p)) fs.unlinkSync(p)
    return true
  } catch {
    return false
  }
}

/**
 * 从 SSE 原始帧中提取服务端确认的提问消息 ID（供中断生成 `/im/message/break_stream_msg` 使用）。
 * @param {object} raw - 单条已解析 SSE JSON 帧。
 * @returns {string|undefined} 消息 ID。
 */
export function extractQuestionId(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  const isMsgId = v => typeof v === 'string' && /^\d{6,}$/.test(v.trim())
  const candidates = [
    raw.ack_client_meta?.reply_msg_id,
    raw.ack_client_meta?.message_id,
    raw.ack_client_meta?.question_id,
    raw.reply_msg_id,
    raw.question_id,
    raw.message_meta?.message_id,
  ]
  for (const c of candidates) {
    if (isMsgId(c)) return c.trim()
  }
  return undefined
}

/**
 * 从 SSE 事件里提取 conversation_id。
 * 实测：event_type=2002 的 event_data 里带 conversation_id。
 * @param {Array<object>} events - parseSseLine 产出的事件数组。
 * @returns {string|undefined} conversation_id。
 */
export function extractConversationId(events) {
  const isId = v => typeof v === 'string' && /^\d+$/.test(v)
  for (const ev of events ?? []) {
    const raw = ev?.raw
    if (!raw || typeof raw !== 'object') continue

    // ① 实际用的 /chat/completion 端点：SSE_ACK 帧
    //    data: {"ack_client_meta":{"conversation_id":"90000000000000001",...}}
    //    这一帧**没有 event_type**，所以必须无条件下探 ack_client_meta。
    //    这是真实抓包形态——之前只认 event_type=2002 导致永远提取不到、会话从没保存。
    if (isId(raw.ack_client_meta?.conversation_id)) return raw.ack_client_meta.conversation_id
    if (isId(raw.conversation_info?.conversation_id)) return raw.conversation_info.conversation_id
    if (isId(raw.conversation_id)) return raw.conversation_id

    // ② lza6 的 /samantha/chat/completion 端点：event_type=2002 + event_data
    if (Number(raw.event_type) === 2002) {
      let data = raw.event_data ?? raw.eventData ?? raw.data
      if (typeof data === 'string') {
        try { data = JSON.parse(data) } catch { continue }
      }
      const id = data?.conversation_id
        ?? data?.ack_client_meta?.conversation_id
        ?? data?.conversation_info?.conversation_id
      if (isId(id)) return id
    }
  }
  return undefined
}

/**
 * 豆包服务端会话清理：用于无痕模式下删除新建的服务端 conversation_id。
 *
 * 实测验证（2026-11-30）：
 * - `/alice/conversation/delete` 返回 404；
 * - 真实删除接口为 `POST /im/conversation/batch_del_user_conv`（IM 信令封包 cmd=4171）；
 * - 必须携带 `"content-type": "application/json; encoding=utf-8"`，否则服务端回 712012002（不支持编码类型）；
 * - 纯 Node 直连携带合法 cookie 即可返回 `status_code: 0` 并把会话置为 `deleted: true`。
 *
 * @module src/conversation-delete.js
 */
import { buildDirectHeaders, buildDirectQuery, installSystemCaCertificates } from './direct.js'

/** 批量删除用户会话的 IM 网关端点。 */
export const IM_BATCH_DELETE_PATH = '/im/conversation/batch_del_user_conv'

/** IM 删除指令号（来自客户端前端 JS 源码）。 */
export const IM_CMD_BATCH_DELETE = 4171

/**
 * 过滤并去重合法的豆包服务端数字 conversation_id（排除 "0" 与本地 UUID）。
 * @param {string[]|string} ids - 候选会话 ID。
 * @returns {string[]} 合法数字 ID 数组。
 */
export function normalizeConversationIds(ids) {
  const list = Array.isArray(ids) ? ids : [ids]
  const out = []
  const seen = new Set()
  for (const raw of list) {
    const s = typeof raw === 'string' ? raw.trim() : ''
    if (!/^[1-9]\d*$/.test(s) || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * 构造 IM 批量删会话封包。
 * @param {string[]} conversationIds - 合法服务端数字会话 ID。
 * @param {object} [opts] - 选项。
 * @param {boolean} [opts.deleteAll] - 是否清空全部（默认 false，严禁误传 true）。
 * @param {number} [opts.conversationType] - 会话类型（一对一机器人会话为 3）。
 * @returns {object} IM 信令 JSON 请求体。
 */
export function buildBatchDeleteEnvelope(conversationIds, { deleteAll = false, conversationType = 3 } = {}) {
  return {
    cmd: IM_CMD_BATCH_DELETE,
    sequence_id: globalThis.crypto.randomUUID(),
    channel: 2,
    version: '1',
    uplink_body: {
      batch_delete_user_conversation_uplink_body: {
        conversation_id: conversationIds,
        delete_all: deleteAll === true,
        conversation_type: conversationType,
      },
    },
  }
}

/**
 * 删除豆包服务端会话（无痕清理兜底：先直连，必要时借 CDP 页面 fetch 兜底）。
 * @param {string[]|string} conversationIds - 会话 ID 列表。
 * @param {object} [opts] - 依赖注入。
 * @param {string} [opts.cookieHeader] - Cookie 头。
 * @param {object} [opts.identity] - 设备身份。
 * @param {object} [opts.signer] - 已连接的 ClientSigner（支持 postJson）。
 * @param {typeof fetch} [opts.fetchImpl] - fetch 注入（测试用）。
 * @param {AbortSignal} [opts.signal] - 取消信号。
 * @param {(msg: string) => void} [opts.log] - 日志回调。
 * @returns {Promise<{ok: boolean, deleted: string[], via?: string, error?: string}>} 清理结果。
 */
export async function deleteDoubaoConversations(conversationIds, opts = {}) {
  installSystemCaCertificates()
  const ids = normalizeConversationIds(conversationIds)
  if (ids.length === 0) return { ok: true, deleted: [] }

  const { cookieHeader, identity, signer, fetchImpl = fetch, signal, log = () => {} } = opts
  const envelope = buildBatchDeleteEnvelope(ids)
  const query = buildDirectQuery(identity)

  if (cookieHeader) {
    try {
      const headers = {
        ...buildDirectHeaders(cookieHeader, identity),
        'content-type': 'application/json; encoding=utf-8',
        accept: 'application/json, text/plain, */*',
      }
      const res = await fetchImpl(`https://www.doubao.com${IM_BATCH_DELETE_PATH}?${query}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(envelope),
        signal: signal ?? AbortSignal.timeout(10_000),
      })
      if (res.ok) {
        const json = await res.json().catch(() => null)
        if (json && Number(json.status_code) === 0) {
          const resultMap = json.downlink_body?.batch_delete_user_conversation_downlink_body?.result ?? {}
          const deleted = ids.filter(id => resultMap[id] !== false)
          log(`无痕清理：已删除豆包会话 ${deleted.join(', ')}`)
          return { ok: true, deleted, via: 'direct' }
        }
      }
    } catch (error) {
      log(`直连删会话失败，尝试桥接兜底: ${error.message}`)
    }
  }

  if (signer && typeof signer.postJson === 'function') {
    try {
      const json = await signer.postJson(IM_BATCH_DELETE_PATH, envelope, {
        headers: { 'content-type': 'application/json; encoding=utf-8', accept: 'application/json' },
        signal,
      })
      if (json && Number(json.status_code) === 0) {
        log(`无痕清理（页面中继）：已删除豆包会话 ${ids.join(', ')}`)
        return { ok: true, deleted: ids, via: 'cdp' }
      }
      return { ok: false, deleted: [], via: 'cdp', error: `status_code=${json?.status_code ?? 'unknown'}` }
    } catch (error) {
      return { ok: false, deleted: [], via: 'cdp', error: error.message }
    }
  }

  return { ok: false, deleted: [], error: '无可用凭据或签名桥执行会话清理' }
}

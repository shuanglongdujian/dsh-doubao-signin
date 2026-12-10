/**
 * 本地脱敏活动日志（MIT 理念借鉴自 dsh-doubao-dock）：
 *
 * - 严格字段白名单：`id / ts / day / action / status / summary / accountId / accountLabel / model / detail`；
 * - 永不保存 Cookie、Token、UA、设备指纹或对话正文；`summary` / `detail` 经脱敏截断；
 * - 最多保留 200 条且落盘总量不超过 1 MiB，按北京时间（Asia/Shanghai）归日；
 * - 损坏 JSON 自动重命名为 `.broken-<timestamp>` 备份，避免静默丢失。
 *
 * @module src/activity-log.js
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { readJsonSafeWithBackup, sanitizeUpstreamSnippet } from './hardening.js'

const ACTIVITY_SCHEMA = 'doubao-signin/activity-log/v1'
export const MAX_ACTIVITY_ENTRIES = 200
export const MAX_ACTIVITY_BYTES = 1024 * 1024

const VALID_STATUSES = new Set(['ok', 'warn', 'error'])

/**
 * 默认活动日志落盘路径（`<DSH_HOME>/doubao-signin/activity-log.json`）。
 * @returns {string} 绝对路径。
 */
export function defaultActivityLogPath() {
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'doubao-signin', 'activity-log.json')
}

function beijingDay(tsMs = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(tsMs))
  } catch {
    return new Date(tsMs + 8 * 3600_000).toISOString().slice(0, 10)
  }
}

function clampString(value, maxLen) {
  const cleaned = sanitizeUpstreamSnippet(value, maxLen)
  return cleaned || undefined
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const action = clampString(raw.action, 48)
  const summary = clampString(raw.summary, 280)
  if (!action || !summary) return null
  const ts = typeof raw.ts === 'string' && !Number.isNaN(Date.parse(raw.ts))
    ? raw.ts
    : new Date().toISOString()
  const day = typeof raw.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.day)
    ? raw.day
    : beijingDay(Date.parse(ts))
  const status = VALID_STATUSES.has(raw.status) ? raw.status : 'ok'
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : randomUUID()
  const accountId = clampString(raw.accountId, 64)
  const accountLabel = clampString(raw.accountLabel, 48)
  const model = clampString(raw.model, 64)
  const detail = clampString(raw.detail, 400)
  return {
    id,
    ts,
    day,
    action,
    status,
    summary,
    ...(accountId ? { accountId } : {}),
    ...(accountLabel ? { accountLabel } : {}),
    ...(model ? { model } : {}),
    ...(detail ? { detail } : {}),
  }
}

function boundEntries(entries) {
  const list = entries.slice(0, MAX_ACTIVITY_ENTRIES)
  while (list.length > 1) {
    const size = Buffer.byteLength(JSON.stringify({ schema: ACTIVITY_SCHEMA, entries: list }), 'utf8')
    if (size <= MAX_ACTIVITY_BYTES) break
    list.pop()
  }
  return list
}

/**
 * 创建脱敏本地活动日志存储器。
 * @param {object} [opts] - `{ filePath, persist }`。
 * @returns {{ record: Function, list: Function, clear: Function, stats: Function }} 操作句柄。
 */
export function createActivityLog(opts = {}) {
  const persist = opts.persist !== false
  const filePath = persist
    ? (typeof opts.filePath === 'string' && opts.filePath.trim() ? opts.filePath.trim() : defaultActivityLogPath())
    : ''
  let entries = []

  if (filePath) {
    const { value } = readJsonSafeWithBackup(filePath, null)
    if (Array.isArray(value?.entries)) {
      entries = boundEntries(value.entries.map(normalizeEntry).filter(Boolean))
    }
  }

  const save = () => {
    if (!filePath) return
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileSync(
        filePath,
        JSON.stringify({ schema: ACTIVITY_SCHEMA, updatedAt: new Date().toISOString(), entries }, null, 2),
        { encoding: 'utf8', mode: 0o600 },
      )
    } catch {
      // 落盘失败不阻断业务主流程
    }
  }

  /**
   * 写入一条脱敏活动记录。
   * @param {object} item - `{ action, status, summary, accountId?, accountLabel?, model?, detail? }`。
   * @returns {object|null} 归一化后的条目。
   */
  function record(item) {
    const normalized = normalizeEntry({
      ...item,
      id: item?.id || randomUUID(),
      ts: item?.ts || new Date().toISOString(),
    })
    if (!normalized) return null
    entries = boundEntries([normalized, ...entries])
    save()
    return normalized
  }

  /**
   * 查询活动记录（支持仅看异常与条数上限，并按北京时间日期归组）。
   * @param {object} [query] - `{ errorsOnly?: boolean, limit?: number }`。
   * @returns {{ ok: true, total: number, errorCount: number, entries: Array<object>, days: Array<{day: string, entries: Array<object>}> }} 查询结果。
   */
  function list(query = {}) {
    const errorsOnly = query.errorsOnly === true || query.errorsOnly === '1' || query.errorsOnly === 'true'
    const limit = Math.max(1, Math.min(MAX_ACTIVITY_ENTRIES, Number(query.limit) || 60))
    const errorCount = entries.filter(e => e.status === 'error' || e.status === 'warn').length
    const filtered = (errorsOnly ? entries.filter(e => e.status === 'error' || e.status === 'warn') : entries).slice(0, limit)
    const dayMap = new Map()
    for (const row of filtered) {
      if (!dayMap.has(row.day)) dayMap.set(row.day, [])
      dayMap.get(row.day).push(row)
    }
    const days = [...dayMap.entries()].map(([day, rows]) => ({ day, entries: rows }))
    return { ok: true, total: entries.length, errorCount, entries: filtered, days }
  }

  /** 清空全部本地活动记录。 */
  function clear() {
    const cleared = entries.length
    entries = []
    save()
    return { ok: true, cleared, total: 0, errorCount: 0, entries: [], days: [] }
  }

  /** 返回当前日志计数摘要。 */
  function stats() {
    return {
      total: entries.length,
      errorCount: entries.filter(e => e.status === 'error' || e.status === 'warn').length,
      latestAt: entries[0]?.ts ?? null,
    }
  }

  return { record, list, clear, stats }
}

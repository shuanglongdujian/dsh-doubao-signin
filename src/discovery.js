/**
 * 豆包线上模型目录自动发现（`/alice/slot/action_bar_v3/brief_list`）。
 *
 * 以静态 {@link MODELS} 为稳定底座，用已登录会话向豆包拉取最新菜单：
 * - 已知 `itemKey`：同步线上最新计费倍率标签（如 `0.65x` / `限时优惠 0.01x`）与逐模型思考档位；
 * - 线上新增 `itemKey`：自动派生模型档案并进入选择器（同步支持云端与 `:local` 双模式）；
 * - 离线/未登录/请求失败时静默退回静态清单，绝不清空模型选择器。
 *
 * @module src/discovery.js
 */
import { MODELS, DEFAULT_BOT_ID } from './protocol.js'

export const BRIEF_LIST_PATH = '/alice/slot/action_bar_v3/brief_list'
export const DISCOVERY_TTL_MS = 10 * 60 * 1000
const UNAVAILABLE_ITEM_KEYS = new Set(['4'])

/** 离线静态倍率快照（在线 `brief_list` 成功拉取后会自动用最新倍率覆盖，绝不回滚）。 */
export const FALLBACK_MODEL_RATES = Object.freeze({
  '9': '小额免费',
  'seed-lite-7b': '限时优惠 0.01x',
  '5': '0.65x',
  'person-deepseek-v4-1-flash-261017': '限时优惠 0.01x',
  'person-kimi-k3-1-pro-261111': '0.95x',
  'person-kimi-k3-1-pro-highspeed-261111': '1.44x',
  'person-kimi-k3-261111': '1.48x',
  'person-glm-5-3-261111': '0.80x',
  'person-glm-5-3-flash-261111': '0.08x',
  'person-deepseek-v4-pro-ga-260813': '0.46x',
})

/**
 * 提取模型的展示倍率文案（优先在线最新值，离线回退静态快照）。
 * @param {object} [profile] - 模型档案。
 * @returns {string} 倍率文本（无则空串）。
 */
export function modelRateText(profile) {
  const live = typeof profile?.rate?.text === 'string' ? profile.rate.text.trim() : ''
  if (live) return live
  const key = profile?.itemKey
  return (key && FALLBACK_MODEL_RATES[key]) || ''
}

/**
 * 为选择器构造带运行模式与积分倍率的展示名（只改显示文案，不改变路由 id）。
 * @param {string} baseName - 模型中文/英文名称。
 * @param {string} [modeLabel] - 运行模式标签，如 `'云端'` / `'本地'` / `''`。
 * @param {object} [profile] - 模型档案。
 * @returns {string} 完整展示名称。
 */
export function formatModelDisplayName(baseName, modeLabel = '', profile = undefined) {
  const rate = modelRateText(profile)
  const parts = [modeLabel, rate].filter(Boolean)
  if (!parts.length) return baseName
  return modeLabel ? `${baseName}（${parts.join(' · ')}）` : `${baseName} · ${rate}`
}

function looksLikeModelKey(value) {
  return typeof value === 'string' && /^[\w.-]{1,64}$/.test(value)
}

function looksLikeModelName(value) {
  if (typeof value !== 'string' || value.length < 2 || value.length > 48) return false
  if (!/[\u4e00-\u9fa5A-Za-z]/.test(value)) return false
  return !/^[a-z_]+$/.test(value) && !value.includes('http')
}

function rateOf(tagList) {
  if (!Array.isArray(tagList)) return undefined
  for (const tag of tagList) {
    const text = typeof tag?.text === 'string' ? tag.text.trim() : ''
    if (!text) continue
    return { text, kind: /^[\d.]+x$/i.test(text) ? 'ratio' : 'promo' }
  }
  return undefined
}

function reasoningOptionsOf(config) {
  const options = config?.option_list
  if (!Array.isArray(options)) return undefined
  const out = []
  for (const opt of options) {
    const level = typeof opt?.level === 'number' ? opt.level : undefined
    const name = typeof opt?.name === 'string' ? opt.name.trim() : ''
    if (level === undefined || !name || out.some(x => x.level === level)) continue
    out.push({ level, name })
  }
  return out.length > 0 ? out : undefined
}

function toCanonicalSlug(entry, usedIds) {
  if (!usedIds.has(entry.key)) return entry.key
  let i = 2
  while (usedIds.has(`${entry.key}-${i}`)) i += 1
  return `${entry.key}-${i}`
}

/**
 * 解析 `/alice/slot/action_bar_v3/brief_list` 响应 JSON。
 * @param {object} payload - 接口返回的 JSON 对象。
 * @returns {Array<object>} 标准化菜单条目列表。
 */
export function parseBriefListResponse(payload) {
  const entries = payload?.data?.entry_list
  if (!Array.isArray(entries)) return []

  const ordered = [
    ...entries.filter(e => e?.action_bar_key === 'coco_deep_thinking'),
    ...entries.filter(e => e?.action_bar_key !== 'coco_deep_thinking'),
  ]
  const out = []
  const seen = new Set()

  for (const entry of ordered) {
    const items =
      entry?.active_switch_conf?.menu_conf_v2?.model_list?.item_list
      ?? entry?.active_switch_conf?.menu_conf?.item_list
    if (!Array.isArray(items)) continue
    for (const item of items) {
      const key = typeof item?.model_item_key === 'string' ? item.model_item_key : ''
      const name = typeof item?.name === 'string' ? item.name.trim() : ''
      if (!looksLikeModelKey(key) || !looksLikeModelName(name) || UNAVAILABLE_ITEM_KEYS.has(key) || seen.has(key)) {
        continue
      }
      seen.add(key)
      const mode = typeof item.default_mode === 'string' ? item.default_mode : undefined
      const rate = rateOf(item.tag_list)
      const reasoningOptions = reasoningOptionsOf(item.reasoning_effort_config)
      const extraParams = item.model_extra_params && typeof item.model_extra_params === 'object'
        ? item.model_extra_params
        : undefined
      const totalWindow = Number(extraParams?.total_window_size)
      out.push({
        key,
        name,
        taskOnly: name.startsWith('工作任务') || mode === '3',
        ...(mode ? { mode } : {}),
        ...(rate ? { rate } : {}),
        ...(reasoningOptions ? { reasoningOptions } : {}),
        ...(extraParams ? { extraParams } : {}),
        ...(Number.isFinite(totalWindow) && totalWindow > 0 ? { contextWindow: totalWindow } : {}),
      })
    }
  }
  return out
}

/**
 * 把线上菜单条目与静态 {@link MODELS} 合并成完整的模型映射表。
 * @param {Array<object>} entries - `parseBriefListResponse` 结果。
 * @param {Record<string, object>} [baseModels] - 静态基准表。
 * @returns {Record<string, object>} 合并后的模型表（不改动入参）。
 */
export function mergeDiscoveredModels(entries = [], baseModels = MODELS) {
  const merged = {}
  const byItemKey = new Map()
  const usedIds = new Set()

  for (const [id, profile] of Object.entries(baseModels)) {
    merged[id] = { ...profile }
    usedIds.add(id)
    if (profile.itemKey) byItemKey.set(profile.itemKey, id)
  }

  for (const entry of entries) {
    const existingId = byItemKey.get(entry.key)
    const levels = entry.reasoningOptions?.map(o => o.level).filter(l => [3, 4, 5, 6, 7, 8].includes(l))
    if (existingId && merged[existingId]) {
      const prev = merged[existingId]
      const rateSuffix = entry.rate?.text ? `（${entry.rate.text}）` : ''
      const cleanDesc = String(prev.desc ?? prev.name ?? '').replace(/（[^）]*x[^）]*）$/i, '').trim()
      merged[existingId] = {
        ...prev,
        ...(entry.rate ? { rate: entry.rate, desc: `${cleanDesc || entry.name}${rateSuffix}` } : {}),
        ...(levels?.length ? { levels, effort: levels[0] } : {}),
        ...(entry.contextWindow ? { contextWindow: entry.contextWindow } : {}),
      }
      continue
    }

    const isChatOnly = entry.mode === '1' && !entry.taskOnly
    const newId = toCanonicalSlug(entry, usedIds)
    usedIds.add(newId)
    byItemKey.set(entry.key, newId)
    const rateSuffix = entry.rate?.text ? `（${entry.rate.text}）` : ''
    merged[newId] = {
      kind: 'chat',
      itemKey: entry.key,
      name: entry.name,
      desc: `${entry.name}${rateSuffix}`,
      modeId: entry.mode ?? (isChatOnly ? '1' : '3'),
      agentMode: isChatOnly ? 2 : 1,
      convMode: isChatOnly ? 1 : 3,
      effort: levels?.[0] ?? 3,
      deepThink: isChatOnly ? (levels?.length ? 1 : 0) : 4,
      levels: levels?.length ? levels : (isChatOnly ? [] : [3, 4, 5]),
      extraParams: entry.extraParams ?? (isChatOnly ? undefined : { memory_profile: '256k', total_window_size: '256000' }),
      contextWindow: entry.contextWindow ?? (isChatOnly ? 131_072 : 256_000),
      ...(entry.rate ? { rate: entry.rate } : {}),
      discovered: true,
    }
  }

  return merged
}

let cachedEntries = []
let lastRefreshedAt = 0
let inFlightPromise = null

/** 返回合并了最近一次线上发现结果的完整模型表（离线时就是静态 {@link MODELS}）。 */
export function getEffectiveModels() {
  return cachedEntries.length > 0 ? mergeDiscoveredModels(cachedEntries, MODELS) : MODELS
}

/** 获取最近一次线上发现状态。 */
export function getDiscoveryState() {
  return {
    discoveredCount: cachedEntries.length,
    totalCount: Object.keys(getEffectiveModels()).length,
    lastRefreshedAt,
  }
}

/**
 * 导出适合设置页「模型」标签页直接展示的模型清单（含在线新模型与实时倍率）。
 * @returns {{discovery: object, models: Array<object>}} 模型目录快照。
 */
export function describeEffectiveCatalog() {
  const effective = getEffectiveModels()
  const models = Object.entries(effective).map(([id, m]) => ({
    id,
    name: m.name ?? id,
    key: m.itemKey ?? '',
    work: m.agentMode === 1,
    ctx: Number(m.contextWindow ?? 131_072),
    levels: Array.isArray(m.levels) && m.levels.length ? m.levels.join('/') : '—',
    rate: modelRateText(m),
    discovered: m.discovered === true,
  }))
  return { discovery: getDiscoveryState(), models }
}

/** 清空内存缓存（测试或重新登录后使用）。 */
export function invalidateDiscovery() {
  cachedEntries = []
  lastRefreshedAt = 0
}

/** 手动注入发现条目（测试用）。 */
export function setDiscoveredEntries(entries) {
  cachedEntries = Array.isArray(entries) ? [...entries] : []
  lastRefreshedAt = cachedEntries.length > 0 ? Date.now() : 0
}

/**
 * 通过直连 JSON 接口刷新豆包线上模型菜单，失败或未登录时静默返回当前模型表。
 * @param {object} opts - `{ postJson, force, now, botId }`。
 * @returns {Promise<{ok: boolean, models: Record<string, object>, discovered: number, error?: string}>} 刷新结果。
 */
export async function refreshDiscovery(opts = {}) {
  const { postJson, force = false, now = Date.now(), botId = DEFAULT_BOT_ID } = opts
  if (!force && cachedEntries.length > 0 && now - lastRefreshedAt < DISCOVERY_TTL_MS) {
    return { ok: true, models: getEffectiveModels(), discovered: cachedEntries.length }
  }
  if (!force && inFlightPromise) return inFlightPromise

  const run = (async () => {
    if (typeof postJson !== 'function') {
      return { ok: false, models: getEffectiveModels(), discovered: cachedEntries.length, error: 'missing postJson' }
    }
    try {
      const res = await postJson(BRIEF_LIST_PATH, { language_code: 'zh', bot_id: botId })
      if (!res?.ok) {
        return { ok: false, models: getEffectiveModels(), discovered: cachedEntries.length, error: res?.message ?? 'request failed' }
      }
      const parsed = parseBriefListResponse(res.data)
      if (parsed.length > 0) {
        cachedEntries = parsed
        lastRefreshedAt = Date.now()
      }
      return { ok: true, models: getEffectiveModels(), discovered: cachedEntries.length }
    } catch (error) {
      return { ok: false, models: getEffectiveModels(), discovered: cachedEntries.length, error: error?.message ?? 'unknown error' }
    }
  })()

  if (!force) inFlightPromise = run
  try {
    return await run
  } finally {
    if (inFlightPromise === run) inFlightPromise = null
  }
}

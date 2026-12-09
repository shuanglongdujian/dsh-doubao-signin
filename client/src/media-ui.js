function PluginIcon(props) {
  const size = typeof props?.size === 'number' ? props.size : 16
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    style: { borderRadius: '4px', display: 'block', opacity: props?.active === false ? 0.75 : 1 },
  }, h('path', {
    d: 'M12 2.5c-2.2 3.4-5.3 5-9 5 1.9 4.6 4.6 8.1 9 14 4.4-5.9 7.1-9.4 9-14-3.7 0-6.8-1.6-9-5z',
    fill: 'currentColor', opacity: 0.9,
  }))
}

// —— 聊天内联媒体播放器（支持 Windows/POSIX 路径 + HTTP 206 Range 路由） ——
const MEDIA_STYLE_ID = 'dsh-doubao-signin-media-styles'
const MEDIA_CSS = `
.dsdb-media-row{display:flex;flex-direction:column;gap:6px;min-width:0}
.dsdb-media-turn{display:flex;flex-direction:column;gap:12px;margin:10px 0 4px}
.dsdb-media-head{display:flex;align-items:baseline;gap:8px;min-width:0}
.dsdb-media-title{font-weight:600;font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary,#e6e6e6)}
.dsdb-media-badge{font-size:11px;color:var(--dsw-alias-label-caption,#999);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsdb-media-hint{font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary,#999);overflow-wrap:anywhere}
.dsdb-media-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary,#5686fe);flex:none}
.dsdb-media-video{display:block;width:100%;max-width:560px;max-height:420px;border-radius:8px;background:#000}
.dsdb-media-image{display:block;max-width:100%;max-height:420px;border-radius:8px}
.dsdb-media-path{font-size:11px;line-height:15px;color:var(--dsw-alias-label-caption,#999);overflow-wrap:anywhere;opacity:.8}
.dsdb-media-link{font-size:12px;color:var(--dsw-alias-brand-primary,#5686fe);text-decoration:underline;overflow-wrap:anywhere}
`

function ensureMediaStyles() {
  if (typeof document === 'undefined' || !document.head) return
  if (typeof document.getElementById === 'function' && document.getElementById(MEDIA_STYLE_ID)) return
  const s = document.createElement('style')
  s.id = MEDIA_STYLE_ID
  s.textContent = MEDIA_CSS
  document.head.appendChild(s)
}

function mediaBaseName(p) {
  const parts = String(p ?? '').split(/[\\/]/)
  return parts[parts.length - 1] || String(p ?? '')
}

function mediaExtOf(p) {
  const clean = String(p ?? '').split(/[?#]/)[0]
  const dot = clean.lastIndexOf('.')
  return dot === -1 ? '' : clean.slice(dot + 1).toLowerCase()
}

function mediaKindOf(p) {
  return MEDIA_KIND_BY_EXT[mediaExtOf(p)]
}

const QUOTED_LOCAL_PATH_RE = /"((?:[A-Za-z]:[\\/]|\/)[^"\n]+?\.(?:mp4|mov|m4v|webm|mkv|mp3|wav|m4a|flac|ogg|opus|aac|png|jpe?g|webp|gif|avif|bmp))"/gi
const BARE_LOCAL_PATH_RE = /((?:[A-Za-z]:\\|\/)[^\s()"'<>|]+?\.(?:mp4|mov|m4v|webm|mkv|mp3|wav|m4a|flac|ogg|opus|aac|png|jpe?g|webp|gif|avif|bmp))/gi

function extractMediaPaths(text) {
  if (typeof text !== 'string' || !text) return []
  const seen = new Set()
  const out = []
  for (const re of [QUOTED_LOCAL_PATH_RE, BARE_LOCAL_PATH_RE]) {
    re.lastIndex = 0
    let m
    while ((m = re.exec(text)) !== null) {
      const p = m[1]
      if (p && !seen.has(p) && mediaKindOf(p)) {
        seen.add(p)
        out.push(p)
      }
    }
  }
  return out
}

function extractTextFromContent(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(item => item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string')
    .map(item => item.text)
    .join('\n')
}

function mediaCandidates(p, fallbackUrl) {
  const base = (typeof document !== 'undefined' && document.baseURI) ? document.baseURI : 'http://127.0.0.1/'
  const list = []
  if (p) {
    try { list.push(new URL(`${MEDIA_ROUTE_PATH}?path=${encodeURIComponent(p)}`, base).href) } catch {}
    try { list.push(new URL(`/api/file?path=${encodeURIComponent(p)}`, base).href) } catch {}
  }
  if (fallbackUrl && /^https?:\/\//i.test(String(fallbackUrl))) list.push(String(fallbackUrl))
  return list
}

function MediaBody({ kind, path, url, title }) {
  const candidates = react.useMemo(() => mediaCandidates(path, url), [path, url])
  const [index, setIndex] = react.useState(0)
  const src = candidates[index]
  const label = title ?? (path ? mediaBaseName(path) : url ?? 'media')
  if (!src) {
    return h('a', { className: 'dsdb-media-link', href: candidates[0] ?? url ?? '#', title: path || url || '' }, path ? mediaBaseName(path) : (url ?? label))
  }
  const onError = () => setIndex(i => i + 1)
  if (kind === 'image') {
    return h('img', { className: 'dsdb-media-image', src, alt: label, loading: 'lazy', onError })
  }
  if (kind === 'audio') {
    return h('audio', { controls: true, preload: 'metadata', src, onError })
  }
  return h('video', { className: 'dsdb-media-video', controls: true, preload: 'metadata', playsInline: true, src, onError })
}

function MediaToolRow(props) {
  const block = props?.block
  const phase = props?.phase
  const toolName = props?.toolName
  if (phase !== 'result') {
    const label = toolName === 'doubao_video'
      ? '正在调用豆包生成视频…'
      : toolName === 'doubao_image'
        ? '正在调用豆包生成图片…'
        : '正在准备媒体预览…'
    return h('div', { className: 'dsdb-media-row' },
      h('div', { className: 'dsdb-media-head' },
        h('span', { className: 'dsdb-media-dot', 'aria-hidden': 'true' }),
        h('span', { className: 'dsdb-media-title' }, label)))
  }
  if (block?.isError) {
    return h('div', { className: 'dsdb-media-row' },
      h('div', { className: 'dsdb-media-hint' }, extractTextFromContent(block.content).slice(0, 300) || '调用失败'))
  }
  const metaPaths = Array.isArray(block?.meta?.localPaths) ? block.meta.localPaths : (block?.meta?.local_path ? [block.meta.local_path] : [])
  const paths = metaPaths.length ? metaPaths.filter(p => mediaKindOf(p)) : extractMediaPaths(extractTextFromContent(block?.content))
  if (!paths.length) {
    return h('div', { className: 'dsdb-media-row' },
      h('div', { className: 'dsdb-media-hint' }, extractTextFromContent(block?.content).slice(0, 400)))
  }
  return h('div', { className: 'dsdb-media-row' },
    ...paths.map((p, idx) => h('div', { key: `${p}-${idx}`, className: 'dsdb-media-row' },
      h('div', { className: 'dsdb-media-head' },
        h('span', { className: 'dsdb-media-title' }, toolName === 'doubao_video' ? '豆包视频' : toolName === 'doubao_image' ? '豆包生图' : mediaBaseName(p)),
        h('span', { className: 'dsdb-media-badge' }, mediaKindOf(p))),
      h(MediaBody, { kind: mediaKindOf(p), path: p }),
      h('div', { className: 'dsdb-media-path', title: p }, p))))
}

const mediaTurnDefinition = {
  kind: 'doubao-media-shown',
  match: event => {
    if (event?.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
    if (event?.type === 'tool/call' || event?.type === 'tool/result' || event?.type === 'assistant/message') {
      return { id: String(event.data.turn), role: 'update' }
    }
    return null
  },
  start: (_context, match) => ({ turn: match.event.data.turn, calls: new Map(), items: [] }),
  update: (context, match) => {
    if (match.event.type === 'tool/call') {
      const calls = new Map(context.state.calls)
      calls.set(String(match.event.data.callId), { name: match.event.data.name })
      return { ...context.state, calls }
    }
    if (match.event.type === 'assistant/message') {
      const message = match.event.data?.message
      if (!message || message.role !== 'assistant') return context.state
      const text = extractTextFromContent(message.content)
      const paths = extractMediaPaths(text)
      if (!paths.length) return context.state
      const nextItems = [...context.state.items]
      const hasHttpMarkdownImg = /!\[[^\]]*\]\(\s*https?:\/\//i.test(text)
      for (const p of paths) {
        const kind = mediaKindOf(p)
        // 若正文已有可加载的 http(s) Markdown 图片，不重复渲染；本地文件/file:// 一律挂载真实图片卡片
        if (!kind || (kind === 'image' && hasHttpMarkdownImg)) continue
        if (nextItems.some(x => x.path === p)) continue
        nextItems.push({ callId: `msg:${match.event.data?.step ?? 0}:${nextItems.length}`, path: p, kind, tool: 'doubao-selector' })
      }
      return nextItems.length === context.state.items.length ? context.state : { ...context.state, items: nextItems }
    }
    if (match.event.type !== 'tool/result') return context.state
    const message = match.event.data?.message
    if (!message || message.isError === true) return context.state
    const callId = String(message.source?.callId ?? '')
    const call = context.state.calls.get(callId)
    if (!call || !MEDIA_TOOLS.has(call.name)) return context.state
    const paths = extractMediaPaths(extractTextFromContent(message.content))
    if (!paths.length) return context.state
    const nextItems = [...context.state.items]
    for (const p of paths) {
      if (nextItems.some(x => x.path === p)) continue
      const kind = mediaKindOf(p)
      if (kind) nextItems.push({ callId: `${callId}:${nextItems.length}`, path: p, kind, tool: call.name })
    }
    return { ...context.state, items: nextItems }
  },
  buildLocationData: (context, scope, previous) => {
    if (scope !== 'turn' || !context.state) return null
    if (previous?.kind === 'turn' && previous.turn === context.state.turn && previous.key === 'doubao-media-shown' && previous.value.items === context.state.items) {
      return previous
    }
    return { kind: 'turn', turn: context.state.turn, key: 'doubao-media-shown', value: { items: context.state.items } }
  },
}

function TurnMediaCard(props) {
  const data = props?.turn?.data?.get?.('doubao-media-shown')
  const items = Array.isArray(data?.items) ? data.items : []
  if (!items.length) return null
  return h('div', { className: 'dsdb-media-turn' },
    ...items.map(item => h('div', { key: item.callId, className: 'dsdb-media-row' },
      h('div', { className: 'dsdb-media-head' },
        h('span', { className: 'dsdb-media-title' }, item.kind === 'video' ? '豆包视频' : item.kind === 'audio' ? '豆包音频' : '豆包生图'),
        h('span', { className: 'dsdb-media-badge' }, mediaBaseName(item.path))),
      h(MediaBody, { kind: item.kind, path: item.path }),
      h('div', { className: 'dsdb-media-path', title: item.path }, item.path))))
}

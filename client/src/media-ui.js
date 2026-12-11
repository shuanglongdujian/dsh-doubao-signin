const DOUBAO_ICON_URI = 'data:image/png;base64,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'

function PluginIcon(props) {
  const size = typeof props?.size === 'number' ? props.size : 16
  return h('img', {
    src: DOUBAO_ICON_URI,
    alt: '豆包',
    width: size,
    height: size,
    style: { width: size + 'px', height: size + 'px', borderRadius: '50%', objectFit: 'cover', display: 'block', opacity: props?.active === false ? 0.78 : 1 },
  })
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
.dsdb-media-btn{font-size:11px;line-height:16px;padding:2px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-primary,rgba(128,128,128,.35));background:transparent;color:var(--dsw-alias-label-primary,#e6e6e6);cursor:pointer}
.dsdb-media-btn:hover{opacity:.85}
.dsdb-media-fallback{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:8px;border:1px dashed var(--dsw-alias-border-primary,rgba(128,128,128,.35));font-size:12px;color:var(--dsw-alias-label-tertiary,#999)}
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

// Consume angle-bracket Markdown targets whole, even when they are relative.
// Bare paths must start at a text boundary so inner slashes do not start a card.
const MEDIA_REFERENCE_RE = /<([^<>\r\n]+)>|"((?:file:\/\/|[A-Za-z]:[\\/]|\/)[^"\r\n]+)"|(?:^|(?<=[\s(（"'`：]))((?:file:\/\/|[A-Za-z]:[\\/]|\/)[^\s()"'`<>|]+)/gi

function extractMediaPaths(text) {
  if (typeof text !== 'string' || !text) return []
  const paths = new Set()
  for (const [, angle, quoted, bare] of text.matchAll(MEDIA_REFERENCE_RE)) {
    const target = angle ?? quoted ?? bare.replace(/[.,;!?，。；！？、]+$/u, '')
    const p = target.replace(/^file:\/\/(?:\/(?=[A-Za-z]:[\\/]))?/i, '')
    if (/^(?:[A-Za-z]:[\\/]|\/)/.test(p) && mediaKindOf(p)) paths.add(p)
  }
  return [...paths]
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

function revealLocalMedia(p) {
  if (!p || typeof fetch !== 'function') return
  try {
    void fetch(MEDIA_REVEAL_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ path: p }),
    })
  } catch { /* ignore */ }
}

function MediaBody({ kind, path, url, title, onMissing }) {
  const candidates = react.useMemo(() => mediaCandidates(path, url), [path, url])
  const [index, setIndex] = react.useState(0)
  const src = candidates[index]
  const label = title ?? (path ? mediaBaseName(path) : url ?? 'media')
  if (!src) {
    if (typeof onMissing === 'function') {
      return null
    }
    return h('div', { className: 'dsdb-media-fallback' },
      h('span', null, '当前无法内联预览该文件（可能编码暂不支持或文件已移动）'),
      path ? h('button', { type: 'button', className: 'dsdb-media-btn', onClick: () => revealLocalMedia(path) }, '打开所在文件夹') : null)
  }
  const onError = () => {
    const next = index + 1
    setIndex(next)
    if (next >= candidates.length && typeof onMissing === 'function') {
      onMissing()
    }
  }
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
        nextItems.push({ callId: `msg:${match.event.data?.step ?? 0}:${nextItems.length}`, path: p, kind })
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
  const canProbe = typeof fetch === 'function' && typeof document !== 'undefined'
  const [probeMap, setProbeMap] = react.useState(() => ({}))
  const probeKey = items.filter(it => !it.tool && it.path).map(it => it.path).join('\n')

  react.useEffect(() => {
    if (!canProbe || !probeKey) return
    let alive = true
    const targets = probeKey.split('\n').filter(Boolean)
    for (const p of targets) {
      if (probeMap[p]) continue
      const probeUrl = mediaCandidates(p)[0]
      if (!probeUrl) {
        setProbeMap(cur => ({ ...cur, [p]: 'missing' }))
        continue
      }
      fetch(probeUrl, { method: 'HEAD', credentials: 'same-origin' })
        .then(res => {
          if (alive) setProbeMap(cur => ({ ...cur, [p]: res && res.ok ? 'ok' : 'missing' }))
        })
        .catch(() => {
          if (alive) setProbeMap(cur => ({ ...cur, [p]: 'missing' }))
        })
    }
    return () => { alive = false }
  }, [canProbe, probeKey])

  if (!items.length) return null
  const visible = items.filter(item => {
    if (!canProbe || item.tool || !item.path) return true
    return probeMap[item.path] !== 'missing'
  })
  if (!visible.length) return null
  return h('div', { className: 'dsdb-media-turn' },
    ...visible.map(item => {
      const name = mediaBaseName(item.path)
      const title = item.tool === 'doubao_video' ? '豆包视频' : item.tool === 'doubao_image' ? '豆包生图' : ''
      return h('div', { key: item.callId, className: 'dsdb-media-row' },
        h('div', { className: 'dsdb-media-head' },
          h('span', { className: 'dsdb-media-title' }, title || name),
          title ? h('span', { className: 'dsdb-media-badge' }, name) : null,
          item.path ? h('button', {
            type: 'button',
            className: 'dsdb-media-btn',
            style: { marginLeft: 'auto' },
            onClick: () => revealLocalMedia(item.path),
          }, '打开目录') : null),
        h(MediaBody, {
          kind: item.kind,
          path: item.path,
          onMissing: !item.tool ? () => setProbeMap(cur => ({ ...cur, [item.path]: 'missing' })) : undefined,
        }),
        h('div', { className: 'dsdb-media-path', title: item.path }, item.path))
    }))
}

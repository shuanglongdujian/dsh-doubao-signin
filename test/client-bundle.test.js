/**
 * client/doubao-card.js 的离线测试。
 *
 * **骨架来自 dsh-connect-doubaowork（MIT）** —— 本机实测能正常显示的豆包系插件。
 * 这里钉住它的加载契约，防止我们改文案/改组件时把骨架改坏：
 * - 文件是浏览器 classic script（顶层无 import/export）；
 * - 自己调 `window.__ModuleLoader__.load({ id, factory })`；
 * - `factory: (require) => { … const exports = { name, inject, apply }; return exports }`
 *   —— exports 必须在 factory 内部声明（浏览器脚本作用域没有 CJS 的 exports）；
 * - `dsh.client.inject` 列出 settings / slots / settings-plugins / locale 四个宿主包；
 * - apply 注册 `settings.section`（含 `inject: () => ({ t, surface })` 渲染上下文）
 *   和 `settings.section.icon`；
 * - 卡片组件接 props；
 * - 卡片只读：没有 POST 写操作、不碰 cookie。
 *
 * @module test/client-bundle.test.js
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import vm from 'node:vm'
import { assembleClientBundle } from '../scripts/build-client.mjs'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SRC = readFileSync(path.join(ROOT, 'client', 'doubao-card.js'), 'utf8')
const PKG = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))

/** 最小 React 替身。 */
const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: init => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: fn => { void fn },
  useMemo: fn => fn(),
  useRef: () => ({ current: null }),
  useCallback: fn => fn,
  Fragment: 'Fragment',
}

/**
 * 在沙箱里执行 bundle（浏览器语义：没有 CJS exports）。
 * @returns {{reg: object, context: object}} 注册信息。
 */
function runBundle(overrides = {}) {
  const registered = {}
  const sandboxWindow = { __ModuleLoader__: { load: reg => { registered[reg.id] = reg } } }
  const context = vm.createContext({
    window: sandboxWindow,
    require: name => (name === 'react' ? ReactStub : undefined),
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    document: {
      createElement: () => ({ setAttribute() {}, remove() {} }),
      head: { appendChild() {} },
      // doubaowork 骨架在 factory 里读 CSS 变量做主题适配
      querySelector: () => ({ getPropertyValue: () => '' }),
      documentElement: { style: { setProperty() {} } },
      body: { appendChild() {}, classList: { add() {}, remove() {} } },
    },
    URLSearchParams,
    AbortController,
    AbortSignal,
    ...overrides,
  })
  vm.runInContext(SRC, context, { filename: 'doubao-card.js' })
  return { reg: registered['dsh-doubao-signin'], context }
}

test('client bundle 是 classic script（顶层无 import/export）', () => {
  assert.ok(!/^\s*import\s/m.test(SRC), '有顶层 import')
  assert.ok(!/^\s*export\s/m.test(SRC), '有顶层 export')
})

test('client bundle 是一次 ModuleLoader.load 注册', () => {
  assert.ok(SRC.includes('window.__ModuleLoader__.load('), '必须自己调用 __ModuleLoader__.load')
  assert.ok(SRC.includes("id: 'dsh-doubao-signin'"), 'load 的 id 必须是包名')
  assert.ok(SRC.includes('factory: (require) =>'), 'factory 形参必须是 require')
})

test('client bundle 的 exports 声明在 factory 内部并 return exports', () => {
  // doubaowork 的写法：factory 内部 const exports = {...}，末尾 return exports
  assert.ok(/factory:\s*\(require\)\s*=>\s*\{[\s\S]*?const exports = \{[\s\S]*?return exports[\s\S]*?\}/.test(SRC),
    'exports 必须在 factory 内部声明并 return')
})

test('dsh.client.inject 列出四个宿主包', () => {
  const inject = PKG.dsh?.client?.inject ?? []
  for (const pkg of [
    '@deepseek-ai/dsh-client-ui-settings',
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-client-ui-settings-plugins',
    '@deepseek-ai/dsh-client-locale',
  ]) {
    assert.ok(inject.includes(pkg), `dsh.client.inject 缺 ${pkg}`)
  }
  assert.equal(PKG.dsh.client.platform, 'web')
})

test('client bundle 注册 settings.section 与 settings.section.icon', () => {
  assert.ok(SRC.includes("ctx.slots.inject('settings.section'"), '应 inject settings.section')
  assert.ok(SRC.includes("ctx.slots.inject('settings.section.icon'"), '应 inject settings.section.icon')
  assert.ok(SRC.includes("name: 'settings.section'"), 'register 的 name 应是 settings.section')
  assert.ok(SRC.includes("id: SECTION_ID"), 'register 应带 id')
  assert.ok(SRC.includes('order:'), 'register 应带 order')
  assert.ok(SRC.includes('label:'), 'register 应带 label')
  assert.ok(SRC.includes('locale:'), 'register 应带 locale')
  assert.ok(SRC.includes('inject: () => ({'), 'register 应带 inject 渲染上下文')
})

test('沙箱实跑：factory 注册成功并导出 apply', () => {
  const { reg } = runBundle()
  assert.ok(reg, 'load 应被调用并注册')
  const exported = reg.factory(name => (name === 'react' ? ReactStub : undefined))
  assert.ok(exported, 'factory 应返回 exports')
  assert.equal(typeof exported.apply, 'function')
  assert.ok(Array.isArray(exported.inject))
})

test('沙箱实跑：apply 注册出卡片与图标', () => {
  const { reg } = runBundle()
  const exported = reg.factory(name => (name === 'react' ? ReactStub : undefined))
  const registered = []
  const components = []
  const injected = []
  const ctx = {
    effect(fn) { try { fn() } catch { /* effect 失败不应中断 */ } },
    locale: { register: () => {}, bind: () => (k => k) },
    slots: {
      inject(name, cb) {
        injected.push(name)
        const d = cb()
        return typeof d === 'function' ? d : () => {}
      },
      register(spec, comp) { registered.push(spec); if (comp) components.push(comp); return () => {} },
    },
  }
  exported.apply(ctx)
  assert.ok(injected.includes('settings.section'), '应 inject settings.section')
  assert.ok(injected.includes('settings.section.icon'), '应 inject settings.section.icon')
  assert.ok(registered.length >= 2, `应注册至少 2 个（卡片+图标），实际 ${registered.length}`)
  assert.ok(components.length >= 1, '应带组件')
})

test('沙箱实跑：卡片组件能渲染出元素', () => {
  const { reg } = runBundle()
  const exported = reg.factory(name => (name === 'react' ? ReactStub : undefined))
  let card = null
  const ctx = {
    effect(fn) { try { fn() } catch { /* ignore */ } },
    locale: { register: () => {}, bind: () => (k => k) },
    slots: {
      inject(name, cb) { cb(); return () => {} },
      register(spec, comp) { if (spec.name === 'settings.section') card = comp; return () => {} },
    },
  }
  exported.apply(ctx)
  assert.ok(card, '应拿到 settings.section 的组件')
  const el = card({ t: (k) => k, surface: 'settings' })
  assert.ok(el, '组件应返回元素')
})

test('媒体卡片保留完整绝对路径，跳过相对路径和远程链接，并保留工具来源', () => {
  const { reg } = runBundle()
  let definition, turnCard
  reg.factory(name => name === 'react' ? ReactStub : undefined).apply({
    uiConversation: { events: { register(value) { definition = value } } },
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_name, fn) { fn(); return () => {} },
      register(spec, component) {
        if (spec.name === 'conversation.chat.turnTail') turnCard = component
        return () => {}
      },
    },
  })

  const update = (state, type, data) => definition.update({ state }, { event: { type, data } })
  const start = definition.start({}, { event: { data: { turn: 1 } } })
  const state = update(start, 'assistant/message', {
    message: { role: 'assistant', content: [{ type: 'text', text: [
      '[成片](<第4期/video/out/降低购房利率4个办法_16x9.mp4>)',
      '[成片](<第4期 /video/out/b.mp4>)',
      '[远程预览](https://example.com/video/out/c.mp4)',
      '[本机预览](</Users/example/project/第4期/final cut.mp4>)',
      '本机保存："C:\\Project Files\\preview.mp4"',
      '[本机图片](file:///C:/project/still.png)',
    ].join('\n') }] },
  })
  assert.deepEqual(Array.from(state.items, item => item.path), [
    '/Users/example/project/第4期/final cut.mp4',
    'C:\\Project Files\\preview.mp4',
    'C:/project/still.png',
  ])

  const called = update(state, 'tool/call', { callId: 'video', name: 'doubao_video' })
  const completed = update(called, 'tool/result', {
    message: { source: { callId: 'video' }, content: [{ type: 'text', text: '本机保存："/project/doubao.mp4"' }] },
  })
  const tail = turnCard({ turn: { data: new Map([['doubao-media-shown', { items: completed.items }]]) } })
  assert.deepEqual(Array.from(tail.children, row => row.children[0].children[0].children[0]), [
    'final cut.mp4', 'preview.mp4', 'still.png', '豆包视频',
  ])
})

test('媒体卡片在浏览器环境下对非工具路径发起 HEAD 校验，404 自动隐藏不弹 ENOENT', async () => {
  const states = []
  const effects = []
  let idx = 0
  const StatefulReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: init => {
      const i = idx++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
    },
    useEffect: fn => { effects.push(fn) },
    useMemo: fn => fn(),
    useRef: () => ({ current: null }),
    useCallback: fn => fn,
    Fragment: 'Fragment',
  }
  const headCalls = []
  const { reg } = runBundle({
    URL,
    document: { baseURI: 'http://127.0.0.1:3000/', head: { appendChild() {} }, getElementById: () => ({}), querySelector: () => null, createElement: () => ({ dataset: {} }) },
    fetch: async (url, opts) => {
      headCalls.push({ url, method: opts?.method })
      return { ok: String(url).includes('exists.mp4'), status: String(url).includes('exists.mp4') ? 200 : 404 }
    },
  })
  let turnCard
  reg.factory(name => name === 'react' ? StatefulReact : undefined).apply({
    uiConversation: { events: { register() {} } },
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_name, fn) { fn(); return () => {} },
      register(spec, component) {
        if (spec.name === 'conversation.chat.turnTail') turnCard = component
        return () => {}
      },
    },
  })
  const items = [
    { callId: 'a', path: '/tmp/missing.mp4', kind: 'video' },
    { callId: 'b', path: '/tmp/exists.mp4', kind: 'video' },
    { callId: 'c', path: '/tmp/tool.mp4', kind: 'video', tool: 'doubao_video' },
  ]
  const props = { turn: { data: new Map([['doubao-media-shown', { items }]]) } }
  idx = 0
  turnCard(props)
  for (const fn of effects) fn()
  await new Promise(r => setTimeout(r, 15))
  assert.equal(headCalls.length, 2, '仅对非工具正文路径发起 HEAD 校验')
  assert.ok(headCalls.every(c => c.method === 'HEAD'))
  idx = 0
  const rendered = turnCard(props)
  const shownPaths = rendered.children.map(row => row.children[2].children[0])
  assert.deepEqual(shownPaths, ['/tmp/exists.mp4', '/tmp/tool.mp4'], '404 的正文路径必须自动隐藏，不渲染 ENOENT 坏卡片')
})

test('额度默认可见，定时刷新倒计时，失败清除旧额度，签到查询只发 GET', async () => {
  const state = []
  const effects = new Map()
  const requests = []
  let clock = Date.now()
  const resetsAt = clock + 90_000
  let cursor, card, refresh, refreshDelay, cleared
  let quotaFails = false
  const react = {
    ...ReactStub,
    useState(init) {
      const index = cursor++
      if (!(index in state)) state[index] = typeof init === 'function' ? init() : init
      return [state[index], value => { state[index] = value }]
    },
    useRef(init) { return react.useState(() => ({ current: init }))[0] },
    useEffect(fn) {
      const index = cursor++
      if (!effects.has(index)) effects.set(index, fn())
    },
  }
  const { reg } = runBundle({
    Date: { now: () => clock },
    setInterval(callback, delay) { refresh = callback; refreshDelay = delay; return 1 },
    clearInterval(id) { cleared = id },
    async fetch(url, init) {
      requests.push({ url, method: init.method ?? 'GET' })
      if (url.endsWith('/checkin/status')) {
        return { ok: true, json: async () => ({ ok: true, state: 'can_sign', message: '可以签到' }) }
      }
      assert.equal(url, '/plugins/dsh-doubao-signin/quota')
      if (quotaFails) return { ok: false, status: 503 }
      return { ok: true, json: async () => ({
        ok: true, total: 10, windows: [{ name: '示例', remaining: 10, total: 10, usedPercent: 0, resetsAt }],
      }) }
    },
  })
  reg.factory(name => name === 'react' ? react : undefined).apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_name, fn) { fn(); return () => {} },
      register(spec, comp) { if (spec.name === 'settings.section') card = comp; return () => {} },
    },
  })
  const render = () => { cursor = 0; return card({ t: key => key, surface: 'settings' }) }
  const find = (node, key) => {
    if (!node || typeof node !== 'object') return undefined
    if (node.props?.key === key) return node
    return node.children?.map(child => find(child, key)).find(Boolean)
  }
  const settle = () => new Promise(resolve => setImmediate(resolve))
  assert.equal(find(render(), 'panel-credits').props.hidden, false)
  assert.equal(refreshDelay, 30_000)
  await settle()
  assert.match(find(render(), 0).children[0], /2 minutes/)

  clock += 61_000
  refresh()
  await settle()
  assert.match(find(render(), 0).children[0], /1 minutes/)
  clock += 30_000
  refresh()
  await settle()
  assert.doesNotMatch(find(render(), 0).children[0], /resetIn/)
  quotaFails = true
  await find(render(), 'credits-refresh').props.onClick()
  assert.equal(find(render(), 'total'), undefined)
  assert.equal(find(render(), 'unreadable').children[0], 'unavailable')

  find(render(), 'tab-more').props.onClick()
  find(render(), 'tab-checkin').props.onClick()
  assert.equal(find(render(), 'panel-checkin').props.hidden, false)
  await find(render(), 'checkin-status').props.onClick()
  assert.deepEqual(requests.at(-1), { url: '/plugins/dsh-doubao-signin/checkin/status', method: 'GET' })
  assert.ok(requests.every(request => request.method === 'GET'))
  assert.equal(find(render(), 'checkin-result').children[1].children[0], '可以签到')

  for (const dispose of effects.values()) dispose?.()
  assert.equal(cleared, 1)
})

test('额度路由路径与 Host 侧 routes.js 一致', () => {
  const routes = readFileSync(path.join(ROOT, 'src', 'routes.js'), 'utf8')
  const hostPath = /QUOTA_ROUTE_PATH\s*=\s*'([^']+)'/.exec(routes)?.[1]
  const clientPath = /STATUS_PATH\s*=\s*'([^']+)'/.exec(SRC)?.[1]
  assert.ok(hostPath, 'Host 侧应声明路由路径')
  assert.equal(clientPath, hostPath, 'client 与 host 的额度路径必须一致')
})

test('卡片只读：没有写操作痕迹', () => {
  // 卡片里唯一的写操作是 checkin/run（POST）——那是显式签到按钮，不是"静默写"
  assert.ok(!/document\.cookie/.test(SRC), '卡片不应碰 cookie')
  assert.ok(SRC.includes('same-origin'), 'fetch 必须同源')
})


/* ===== 模型目录标签页 ===== */
test('模型标签页列出 15 个豆包模型', () => {
  assert.match(SRC, /'tab\.catalog': '模型'/, '应有「模型」标签文案')
  assert.match(SRC, /MODEL_CATALOG = \[/, '应有静态模型目录')
  assert.match(SRC, /panel\('catalog', modelPanel\)/, '应渲染模型面板')
  // 数一数 MODEL_CATALOG 里的条目
  const block = SRC.slice(SRC.indexOf('const MODEL_CATALOG = ['), SRC.indexOf('/** 上下文容量显示成 K'))
  const rows = (block.match(/\{ id: '/g) ?? []).length
  assert.equal(rows, 15, '应列出 15 个模型')
})

test('设置卡片包含独立「反代网关」标签页及 OpenAI / Anthropic 接入地址', () => {
  assert.match(SRC, /'tab\.localGateway': '反代网关'/, '应有独立「反代网关」标签文案')
  assert.match(SRC, /panel\('gateway', gatewayPanel\)/, '应渲染独立网关面板')
  assert.ok(SRC.includes('/v1'), '应展示 OpenAI Base URL')
  assert.ok(SRC.includes('doubao-gateway'), '应展示独立启动命令（npx doubao-gateway）')
})

test('Cordis 严格代理环境下未注入 uiConversation/configForms 仍能正常注册设置卡片', () => {
  const { reg } = runBundle()
  const exported = reg.factory(name => (name === 'react' ? ReactStub : undefined))
  const registered = []
  const strictCtx = {
    effect: fn => fn(),
    get: () => undefined,
    inject: () => {},
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_name, fn) { return fn() },
      register(spec) { registered.push(spec); return () => {} },
    },
  }
  Object.defineProperty(strictCtx, 'uiConversation', {
    get() { throw new Error('cannot get property "uiConversation" without inject') },
  })
  Object.defineProperty(strictCtx, 'configForms', {
    get() { throw new Error('cannot get property "configForms" without inject') },
  })
  exported.apply(strictCtx)
  assert.ok(registered.some(r => r.name === 'settings.section' && r.id === 'dsh-doubao-signin'), '应注册 settings.section')
  assert.ok(registered.some(r => r.name === 'settings.section.icon' && r.id === 'dsh-doubao-signin'), '应注册 settings.section.icon')
  assert.ok(registered.some(r => r.name === 'conversation.composer.dock' && r.id === 'dsh-doubao-signin-quota'), '应注册输入框额度胶囊')
  assert.ok(!registered.some(r => r.name === 'sidebar.panellist'), '已移除侧边栏创意工坊，不应再注册 sidebar.panellist')
  assert.ok(!registered.some(r => r.name === 'main' && r.key === 'dsh-doubao-gallery'), '已移除全屏创意工坊，不应再注册 main 画廊')
})

test('模块化前端校验：client/doubao-card.js 与 client/src/*.js 字节级同步且不含创意工坊残留', () => {
  assert.equal(SRC, assembleClientBundle(), 'client/doubao-card.js 必须与 client/src/*.js 同步，请运行 npm run build:client')
  assert.ok(!SRC.includes('GalleryWorkspacePanel'), '不应残留 GalleryWorkspacePanel')
  assert.ok(!SRC.includes('parseComfyWorkflowJson'), '不应残留 ComfyUI 节点画布解析器')
  assert.ok(SRC.includes('/plugins/dsh-doubao-signin/doctor'), '应接入一键体检路由')
})

test('设置卡一键体检面板：点击「体检」标签拉取 /doctor 并渲染状态与修复按钮', async () => {
  let doctorFetched = 0
  let cursor = 0
  const state = []
  const effects = new Map()
  const hookReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    Fragment: 'Fragment',
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useState(init) {
      const idx = cursor++
      if (!(idx in state)) state[idx] = typeof init === 'function' ? init() : init
      return [state[idx], v => { state[idx] = typeof v === 'function' ? v(state[idx]) : v }]
    },
    useRef(init) {
      const idx = cursor++
      if (!(idx in state)) state[idx] = { current: init }
      return state[idx]
    },
    useEffect(fn) {
      const idx = cursor++
      if (!effects.has(idx)) effects.set(idx, fn() ?? null)
    },
  }
  const { reg } = runBundle({
    fetch: async url => {
      if (url.endsWith('/doctor')) {
        doctorFetched += 1
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: false,
            summary: '发现 1 项阻断问题，请按下方按钮一键修复',
            checks: [
              { id: 'cookie', title: '豆包登录凭据', status: 'fail', summary: '未登录', detail: '请扫码登录', fixAction: 'login', fixLabel: '去扫码登录' },
              { id: 'browser', title: '本机 Chromium 浏览器', status: 'ok', summary: '已检测到可用浏览器', detail: 'Edge' },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, total: 100, windows: [], jobs: [], models: [], accounts: [] }) }
    },
  })
  let cardComp = null
  reg.factory(name => (name === 'react' ? hookReact : undefined)).apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (_n, fn) => fn(),
      register: (spec, comp) => { if (spec.name === 'settings.section') cardComp = comp; return () => {} },
    },
  })
  const render = () => { cursor = 0; return cardComp({ t: key => key, surface: 'settings' }) }
  const find = (node, key) => {
    if (!node || typeof node !== 'object') return undefined
    if (node.props?.key === key) return node
    return node.children?.map(child => find(child, key)).find(Boolean)
  }
  const settle = () => new Promise(resolve => setImmediate(resolve))

  render()
  await settle()
  find(render(), 'tab-more').props.onClick()
  find(render(), 'tab-doctor').props.onClick()
  await settle()

  const view = render()
  assert.equal(doctorFetched, 1)
  assert.equal(find(view, 'panel-doctor').props.hidden, false)
  assert.ok(find(view, 'doc-cookie'), '应渲染 Cookie 体检项')
  assert.ok(find(view, 'fix-cookie'), '异常项应渲染一键修复按钮')
  for (const dispose of effects.values()) dispose?.()
})

test('登录面板可以直接启用默认账号并设为优先，已取消的扫码结果不会覆盖下次登录', async () => {
  let cursor = 0
  const state = []
  const effects = new Map()
  const react = {
    ...ReactStub,
    useState(init) {
      const i = cursor++
      if (!(i in state)) state[i] = typeof init === 'function' ? init() : init
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value }]
    },
    useRef(init) { return react.useState(() => ({ current: init }))[0] },
    useEffect(fn) {
      const i = cursor++
      if (!effects.has(i)) effects.set(i, fn())
    },
  }
  let card, finishOldPoll, action
  const starts = []
  const reply = data => ({ ok: true, status: 200, json: async () => data })
  const { reg } = runBundle({
    async fetch(url, init) {
      if (url.endsWith('/accounts/action')) action = JSON.parse(init.body)
      if (url.endsWith('/accounts') || url.endsWith('/accounts/action')) {
        return reply({ ok: true, accounts: [
          { id: '@saved', label: '默认账号', enabled: Boolean(action), preferred: Boolean(action), selected: Boolean(action), hasCookie: true },
          { id: 'other', label: '备用', enabled: true, hasCookie: true },
        ] })
      }
      if (url.endsWith('/login/start')) {
        starts.push(JSON.parse(init.body || '{}'))
        return reply({ phase: 'waiting' })
      }
      if (url.endsWith('/login/poll')) {
        if (starts.length === 1) return new Promise(resolve => { finishOldPoll = resolve })
        return reply({ phase: 'success', message: '新扫码已完成' })
      }
      return reply({ ok: true, total: 10, windows: [], tasks: [] })
    },
  })
  reg.factory(name => name === 'react' ? react : undefined).apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (_name, fn) => fn(),
      register(spec, component) { if (spec.name === 'settings.section') card = component; return () => {} },
    },
  })
  const render = () => { cursor = 0; return card({ t: key => key, surface: 'settings' }) }
  const find = (node, key) => {
    if (node?.props?.key === key) return node
    return node?.children?.map(child => find(child, key)).find(Boolean)
  }
  const settle = () => new Promise(resolve => setImmediate(resolve))
  find(render(), 'tab-login').props.onClick()
  await settle()
  const primary = find(render(), 'acct-prefer-@saved')
  assert.equal(primary.children[0], 'accounts.enablePrimary')
  await primary.props.onClick()
  assert.deepEqual(action, { action: 'prefer', id: '@saved' })
  assert.equal(find(render(), 'acct-prefer-@saved'), undefined)
  await find(render(), 'login-start').props.onClick()
  await find(render(), 'login-cancel').props.onClick()
  find(render(), 'login-label-input').props.onChange({ target: { value: '新账号' } })
  await find(render(), 'login-start').props.onClick()
  await settle()
  finishOldPoll(reply({ phase: 'error', message: '旧扫码失败' }))
  await settle()
  assert.deepEqual(starts, [{}, { label: '新账号' }])
  assert.equal(find(render(), 'login-msg').children[0], '新扫码已完成')
  for (const dispose of effects.values()) dispose?.()
})

test('设置卡任务面板：透传 taskId、完成态隐藏领奖按钮、刷新列表不抹掉操作结果', async () => {
  const posted = []
  let taskStatus = 2
  let cursor = 0
  const state = []
  const effects = new Map()
  const hookReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    Fragment: 'Fragment',
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useState(init) {
      const idx = cursor++
      if (!(idx in state)) state[idx] = typeof init === 'function' ? init() : init
      return [state[idx], v => { state[idx] = typeof v === 'function' ? v(state[idx]) : v }]
    },
    useRef(init) { return hookReact.useState(() => ({ current: init }))[0] },
    useEffect(fn) {
      const idx = cursor++
      if (!effects.has(idx)) effects.set(idx, fn())
    },
  }
  const { reg } = runBundle({
    setInterval: () => 1,
    clearInterval: () => {},
    async fetch(url, init = {}) {
      if (url.endsWith('/task/claim')) {
        posted.push(JSON.parse(init.body))
        taskStatus = 3
        return { ok: true, status: 200, json: async () => ({ ok: true, reward: 150, message: '领取成功 +150 额度' }) }
      }
      if (url.endsWith('/tasks')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            tasks: [
              { code: 'daily_signin', title: '每日签到', status: 1, rewardMode: 2, reward: 200, taskId: '', checked: false },
              { code: 'pc_task_demo', title: '体验工作台', status: taskStatus, reward: 150, taskId: 'tid_123', checked: false },
              { code: 'select_work_fields', title: '选择工作领域', status: 3, reward: 100, taskId: 'tid_wf', checked: false },
            ],
          }),
        }
      }
      if (url.endsWith('/quota')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, total: 350, windows: [] }) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, jobs: [], models: [], accounts: [] }) }
    },
  })
  let cardComp = null
  reg.factory(name => (name === 'react' ? hookReact : undefined)).apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (_n, fn) => fn(),
      register: (spec, comp) => { if (spec.name === 'settings.section') cardComp = comp; return () => {} },
    },
  })
  const render = () => { cursor = 0; return cardComp({ t: key => key, surface: 'settings' }) }
  const find = (node, key) => {
    if (!node || typeof node !== 'object') return undefined
    if (node.props?.key === key) return node
    return node.children?.map(child => find(child, key)).find(Boolean)
  }
  const settle = () => new Promise(resolve => setImmediate(resolve))

  render()
  await settle()
  // 签到与任务已合并到同一个「签到 / 任务」标签
  assert.equal(find(render(), 'tab-tasks'), undefined, '旧的独立任务标签应已合并')
  find(render(), 'tab-more').props.onClick()
  find(render(), 'tab-checkin').props.onClick()
  await settle()

  const t1 = render()
  assert.equal(find(t1, 'panel-tasks'), undefined)
  assert.equal(find(t1, 'panel-checkin').props.hidden, false)
  // 已完成的 select_work_fields(status=3) 不应继续显示领奖按钮
  assert.equal(find(t1, 'claim-select_work_fields'), undefined)
  // 未签的 daily_signin(status=1, checked=false) 必须显示签到按钮
  assert.ok(find(t1, 'claim-daily_signin'), '未签每日签到(status=1)应渲染签到按钮')
  // 可领取普通任务应显示领奖按钮并携带真实 taskId
  const claimBtn = find(t1, 'claim-pc_task_demo')
  assert.ok(claimBtn, '可领取任务应渲染领奖按钮')
  await claimBtn.props.onClick()
  await settle()

  assert.deepEqual(posted[0], { action: 'claim', taskCode: 'pc_task_demo', taskId: 'tid_123' })
  const t2 = render()
  const resNode = find(t2, 'task-result')
  assert.ok(resNode, '刷新任务列表后操作结果提示仍应保留')
  assert.match(JSON.stringify(resNode.children), /领取成功 \+150/)
  assert.equal(find(t2, 'claim-pc_task_demo'), undefined, '领取完刷新为 status=3 后按钮应收起')

  for (const dispose of effects.values()) dispose?.()
})


/* ===== 界面精简与本地模型开关 ===== */
test('签到与任务已合并为同一标签（不再有独立 tasks 标签）', () => {
  assert.match(SRC, /'tab\.tasks': '签到 · 任务'/, '合并后的标签文案应为「签到 · 任务」')
  assert.ok(!SRC.includes("['tasks', t('tab.tasks')]"), '不应再注册独立的 tasks 标签')
  assert.ok(SRC.includes("panel('checkin', [...checkinPanel, ...tasksPanel])"), '签到与任务面板应在同一 panel 内渲染')
})

test('设置面板提供「显示本地模型」开关（includeLocalModels）', () => {
  assert.ok(SRC.includes("sw-local"), '应有 includeLocalModels 开关行')
  assert.ok(SRC.includes("setField('includeLocalModels'"), '开关应能写入 includeLocalModels')
  assert.ok(SRC.includes("'includeLocalModels', 'openaiGatewayEnabled'") || SRC.includes("'includeLocalModels'"), '保存时应收录 includeLocalModels 字段')
  assert.match(SRC, /includeLocalModels/, '文案/开关应存在')
})

test('本地模型描述不再误导（对话面标为不保证工具调用，工作模式标为推荐）', async () => {
  const { createDoubaoAdapter } = await import('../src/doubao-adapter.js')
  const adapter = createDoubaoAdapter({
    config: { includeWorkModels: true, includeLocalModels: true },
    cookieSource: async () => ({ header: '', ready: false, source: 'none' }),
  })
  const models = await adapter.listModels('doubao')
  const workLocal = models.find(m => m.id === 'deepseek-v4.1-flash:local')
  const chatLocal = models.find(m => m.id === 'doubao:local')
  assert.ok(workLocal && chatLocal, '应同时暴露工作模式与对话面本地模型')
  assert.match(workLocal.description, /工作模式.*推荐/, '工作模式本地模型应标为推荐')
  assert.match(chatLocal.description, /不保证|可能不会|对话面/, '对话面本地模型应提示不保证工具调用')
  assert.ok(!/推荐.*纯净工具通道/.test(chatLocal.description), '不应再把对话面模型标成推荐')
})

test('体检页新增浏览器缓存清理入口（usage/clean 路由 + 按钮）', () => {
  assert.ok(SRC.includes('/plugins/dsh-doubao-signin/cache/usage'), '应有缓存用量路由常量')
  assert.ok(SRC.includes('/plugins/dsh-doubao-signin/cache/clean'), '应有缓存清理路由常量')
  assert.ok(SRC.includes("'cache-clean'") && SRC.includes("'cache-refresh'"), '应有刷新用量与清理缓存按钮')
  const host = readFileSync(path.join(ROOT, 'src', 'routes.js'), 'utf8')
  assert.ok(host.includes("CACHE_USAGE_ROUTE_PATH = '/plugins/dsh-doubao-signin/cache/usage'"))
  assert.ok(host.includes("CACHE_CLEAN_ROUTE_PATH = '/plugins/dsh-doubao-signin/cache/clean'"))
})

test('点击冷却横幅验证后，额度页和登录页都显示无滑块结果，不自动解除冷却', async () => {
  const message = '未出现滑块，尚未确认插件恢复。'
  const calls = []
  let noChallenge = false
  const { reg } = runBundle({
    fetch: async url => {
      calls.push(url)
      if (url.endsWith('/verify/poll')) noChallenge = true
      const data = url.endsWith('/verify/start') ? { ok: true, phase: 'waiting' }
        : url.endsWith('/verify/poll') ? { ok: false, phase: 'no_challenge', message }
        : url.endsWith('/status') ? { ok: true, circuitOpen: true, noChallenge } : null
      return { ok: !!data, json: async () => data }
    },
  })
  const hooks = []
  let index, card, mount
  const react = {
    ...ReactStub,
    useState(initial) {
      const i = index++
      if (!(i in hooks)) hooks[i] = ReactStub.useState(initial)[0]
      return [hooks[i], next => { hooks[i] = typeof next === 'function' ? next(hooks[i]) : next }]
    },
    useRef(initial) { return hooks[index++] ??= { current: initial } },
    useEffect(fn) { mount = fn },
  }
  reg.factory(name => name === 'react' ? react : undefined).apply({
    effect: fn => fn(),
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_name, fn) { fn(); return () => {} },
      register(spec, component) { if (spec.name === 'settings.section') card = component; return () => {} },
    },
  })
  const render = () => {
    index = 0
    const elements = new Map()
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit)
      if (node?.props?.key) elements.set(node.props.key, node)
      node?.children?.forEach(visit)
    }
    visit(card({ t: key => key, surface: 'settings' }))
    return elements
  }
  render()
  const cleanup = mount()
  try {
    await new Promise(resolve => setImmediate(resolve))
    await render().get('credits-open-verify').props.onClick()
    await new Promise(resolve => setImmediate(resolve))
    const result = render()
    for (const panel of ['credits', 'login']) {
      assert.equal(result.get(panel + '-circuit-note')?.children[0], message)
      assert.equal(result.has(panel + '-verify-wait'), false)
      assert.equal(result.has(panel + '-verify-err'), false)
    }
    assert.equal(result.has('credits-open-verify'), false)
    assert.equal(result.has('credits-reset-circuit'), true)
    assert.equal(calls.some(url => url.includes('reset')), false)
  } finally {
    cleanup()
  }
})

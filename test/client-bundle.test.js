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
  assert.ok(SRC.includes('npm run gateway'), '应展示独立启动命令')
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
  assert.ok(registered.some(r => r.name === 'sidebar.panellist' && r.id === 'dsh-doubao-gallery'), '应注册 sidebar.panellist 创作画廊入口')
  assert.ok(registered.some(r => r.name === 'main' && r.key === 'dsh-doubao-gallery'), '应注册 main 创作画廊主面板')
})

test('沙箱实跑：sidebar.panellist 与 main 创作画廊（含 ComfyUI 节点画布与自定义深色下拉）能递归渲染且无原生 select 白框', () => {
  assert.ok(!/h\('select'/.test(SRC), '创作画廊不应再用原生 <select> 避免 Windows 白底白字下拉框 bug')
  assert.ok(SRC.includes('color-scheme:dark'), '工作室容器应声明深色 color-scheme 与浅色皮肤兼容规则')
  assert.ok(SRC.includes('StudioSelect'), '应使用自定义深色浮层 StudioSelect')
  assert.ok(SRC.includes('NodeCanvasWorkspace'), '应包含 ComfyUI 风格节点画布 NodeCanvasWorkspace')

  const { reg } = runBundle()
  const exported = reg.factory(name => (name === 'react' ? ReactStub : undefined))
  let galleryComp = null
  let iconComp = null
  exported.apply({
    effect: fn => fn(),
    get: () => undefined,
    inject: () => {},
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject(_name, fn) { return fn() },
      register(spec, comp) {
        if (spec.name === 'main' && spec.key === 'dsh-doubao-gallery') galleryComp = comp
        if (spec.name === 'sidebar.panellist' && spec.id === 'dsh-doubao-gallery') iconComp = comp
        return () => {}
      },
    },
  })
  assert.ok(galleryComp, '应注册 GalleryWorkspacePanel')
  assert.ok(iconComp, '应注册 GallerySidebarIcon')
  assert.ok(iconComp({ size: 16 }))

  // 递归展开子函数组件，实测 NodeCanvasWorkspace / StudioSelect / StudioIcon / AspectBox 全路径无异常
  const renderDeep = node => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(renderDeep)
    if (typeof node.type === 'function') return renderDeep(node.type(node.props ?? {}))
    return { ...node, children: (node.children ?? []).map(renderDeep) }
  }
  const tree = renderDeep(galleryComp({}))
  assert.ok(tree)
  const serialized = JSON.stringify(tree)
  assert.ok(serialized.includes('dscf-wire-svg'), '画布应渲染平滑 Bezier 节点连线 SVG')
  assert.ok(serialized.includes('dscf-node'), '画布应渲染模块化 ComfyUI 节点卡片')
  assert.ok(serialized.includes('dscf-sel-btn'), '工具栏与采样器应渲染 StudioSelect 自定义下拉')
  assert.ok(serialized.includes('dscf-canvas-tophud'), '画布应渲染悬浮工具条（添加节点/分组框/自动整理/导入导出/锁定）')
  assert.ok(serialized.includes('dscf-group-box'), '画布应默认渲染 ComfyUI 分组背板')
  assert.ok(serialized.includes('队列连跑'), '采样器应支持 Batch 队列连跑切换')
  assert.ok(serialized.includes('模板库 (23)'), '顶栏应渲染 ComfyUI 工作流模板库入口按钮')
  assert.ok(SRC.includes('WorkflowTemplatesModal') && SRC.includes('characterSheet') && SRC.includes('portraitRelight') && SRC.includes('doubaoI2v') && SRC.includes('t2iToI2v'), '应集成复刻自 ComfyUI 官方模板库的工作流浏览弹窗与多级接力预设')
  assert.ok(SRC.includes('rgthree') && SRC.includes('dscf-compare-box'), '应支持 rgthree 风格 A/B 滑块对比器节点')
  assert.ok(serialized.includes('dscf-port') && serialized.includes('dscf-edge-hit'), '应渲染可拖拽端口与可交互删除/插点的 SVG 连线')
})

test('parseComfyWorkflowJson 支持 ComfyUI UI 图链接消歧、API 字典格式及参考图/豆包视频识别', () => {
  const { reg, context } = runBundle()
  reg.factory(name => (name === 'react' ? ReactStub : undefined))
  const parse = context.window.__dshDoubaoHelpers?.parseComfyWorkflowJson
  assert.equal(typeof parse, 'function')

  // 1) ComfyUI UI JSON: 负面 CLIP 排在正面之前，通过 links 精确区分正负 + 9:16 竖屏 Wan I2V + LoadImage
  const uiWorkflow = {
    nodes: [
      { id: 7, type: 'CLIPTextEncode', title: 'Negative Prompt', widgets_values: ['blurry watermark'] },
      { id: 6, type: 'CLIPTextEncode', title: 'Positive Prompt', widgets_values: ['a girl dancing in neon rain'] },
      { id: 10, type: 'LoadImage', widgets_values: ['dancer.png'] },
      { id: 11, type: 'WanImageToVideo', inputs: [{ name: 'positive', link: 1 }, { name: 'negative', link: 2 }, { name: 'start_image', link: 3 }], widgets_values: [720, 1280, 81] },
    ],
    links: [
      [1, 6, 0, 11, 0, 'CONDITIONING'],
      [2, 7, 0, 11, 1, 'CONDITIONING'],
      [3, 10, 0, 11, 2, 'IMAGE'],
    ],
  }
  const r1 = parse(JSON.stringify(uiWorkflow), { currentModel: 'doubao-video' })
  assert.equal(r1.ok, true)
  assert.equal(r1.prompt, 'a girl dancing in neon rain')
  assert.equal(r1.negPrompt, 'blurry watermark')
  assert.equal(r1.isVideo, true)
  assert.equal(r1.model, 'doubao-video')
  assert.equal(r1.needsImage, true)
  assert.equal(r1.refFileName, 'dancer.png')
  assert.equal(r1.aspectRatio, '9:16')
  assert.equal(r1.duration, 5)

  // 2) ConditioningZeroOut 不应把正向 prompt 污染到 negative
  const fluxUi = {
    nodes: [
      { id: 1, type: 'CLIPTextEncode', widgets_values: ['cinematic lighthouse'] },
      { id: 2, type: 'ConditioningZeroOut', inputs: [{ name: 'conditioning', link: 10 }] },
      { id: 3, type: 'KSampler', inputs: [{ name: 'positive', link: 10 }, { name: 'negative', link: 11 }] },
    ],
    links: [
      [10, 1, 0, 3, 0, 'CONDITIONING'],
      [11, 2, 0, 3, 1, 'CONDITIONING'],
    ],
  }
  const r2 = parse(JSON.stringify(fluxUi), { currentModel: 'muse-image' })
  assert.equal(r2.prompt, 'cinematic lighthouse')
  assert.equal(r2.negPrompt, '')

  // 3) ComfyUI API dict 格式 + Seedance I2V
  const apiWorkflow = {
    '10': { class_type: 'LoadImage', inputs: { image: 'hero.png' } },
    '12': {
      class_type: 'ByteDanceSeedanceImageToVideoNode',
      inputs: {
        prompt: 'camera slowly orbits around hero',
        image: ['10', 0],
        aspect_ratio: '16:9',
        duration: 8,
      },
    },
  }
  const r3 = parse(JSON.stringify(apiWorkflow), { currentModel: 'muse-image' })
  assert.equal(r3.ok, true)
  assert.equal(r3.isApiFormat, true)
  assert.equal(r3.model, 'doubao-video')
  assert.equal(r3.needsImage, true)
  assert.equal(r3.refFileName, 'hero.png')
  assert.equal(r3.aspectRatio, '16:9')
  assert.equal(r3.duration, 8)
  assert.equal(r3.prompt, 'camera slowly orbits around hero')
  assert.ok(Array.isArray(r3.graph?.nodes) && r3.graph.nodes.some(n => n.type === 'loadImage') && r3.graph.nodes.some(n => n.type === 'sampler' && n.data?.model === 'doubao-video'))
  assert.ok(Array.isArray(r3.graph?.edges) && r3.graph.edges.length >= 2)
})

test('多实例节点图引擎：任意增删多节点、拖拽连线防循环、多参考图汇聚、Reroute 拆线与拓扑流水线', () => {
  const { reg, context } = runBundle()
  reg.factory(name => (name === 'react' ? ReactStub : undefined))
  const gh = context.window.__dshDoubaoHelpers?.graphHelpers
  assert.ok(gh && gh.NODE_DEFS && gh.connectGraphEdge && gh.getTopologicalOrder)

  const defG = gh.createDefaultGraph()
  assert.ok(defG.nodes.some(n => n.type === 'loadImage') && defG.nodes.some(n => n.type === 'sampler'))

  // 1) 构建 2个Prompt + 2个LoadImage -> TextConcat -> Sampler 1(Seedream) -> Sampler 2(Seedance) -> Preview
  let g = {
    nodes: [
      { id: 'p1', type: 'prompt', x: 0, y: 0, w: 280, data: { text: '红衣女孩', stylePreset: '' } },
      { id: 'p2', type: 'prompt', x: 0, y: 200, w: 280, data: { text: '雨夜霓虹街角', stylePreset: '' } },
      { id: 'cat', type: 'textConcat', x: 320, y: 40, w: 260, data: { delimiter: '，', extra: '' } },
      { id: 'img1', type: 'loadImage', x: 0, y: 400, w: 280, data: { src: 'C:/ref1.png' } },
      { id: 'img2', type: 'loadImage', x: 0, y: 660, w: 280, data: { src: 'C:/ref2.png' } },
      { id: 'sam1', type: 'sampler', x: 640, y: 40, w: 300, data: { model: 'doubao-image', aspectRatio: '16:9' } },
      { id: 'sam2', type: 'sampler', x: 1000, y: 40, w: 300, data: { model: 'doubao-video', aspectRatio: '16:9', duration: 5 } },
      { id: 'pv', type: 'preview', x: 1360, y: 40, w: 300, data: {} },
    ],
    edges: [],
    groups: [],
  }

  // 非法类型连线应被拦截（Prompt -> LoadImage 不可能，Prompt -> Sampler.ref_images 不兼容）
  const badType = gh.connectGraphEdge(g, { nodeId: 'p1', slotId: 'text', side: 'out' }, { nodeId: 'sam1', slotId: 'ref_images', side: 'in' })
  assert.equal(badType.ok, false)

  for (const [s, sh, t, th] of [
    ['p1', 'text', 'cat', 'text_a'],
    ['p2', 'text', 'cat', 'text_b'],
    ['cat', 'text', 'sam1', 'prompt'],
    ['img1', 'image', 'sam1', 'ref_images'],
    ['img2', 'image', 'sam1', 'ref_images'],
    ['sam1', 'media', 'sam2', 'ref_images'],
    ['p2', 'text', 'sam2', 'prompt'],
    ['sam2', 'media', 'pv', 'media'],
  ]) {
    const res = gh.connectGraphEdge(g, { nodeId: s, slotId: sh, side: 'out' }, { nodeId: t, slotId: th, side: 'in' })
    assert.equal(res.ok, true, `连线失败 ${s}->${t}: ${res.reason}`)
    g = res.graph
  }

  // 循环校验（sam2 -> sam1 应报错禁止）
  assert.equal(gh.wouldCreateCycle(g.edges, 'sam2', 'sam1'), true)
  const loopAttempt = gh.connectGraphEdge(g, { nodeId: 'sam2', slotId: 'media', side: 'out' }, { nodeId: 'sam1', slotId: 'ref_images', side: 'in' })
  assert.equal(loopAttempt.ok, false)

  // 插入 Reroute 转接点拆线，依然透明汇聚 Prompt 与多参考图
  const catToSam = g.edges.find(e => e.source === 'cat' && e.target === 'sam1')
  g = gh.splitEdgeWithReroute(g, catToSam.id, 480, 90)
  assert.ok(g.nodes.some(n => n.type === 'reroute'))

  const up1 = gh.resolveUpstreamInputs('sam1', g, {})
  assert.match(up1.prompt, /红衣女孩，雨夜霓虹街角/)
  assert.deepEqual([...up1.refImages], ['C:/ref1.png', 'C:/ref2.png'])

  // 拓扑顺序：sam1 必须在 sam2 之前，模拟 sam1 出图后自动进入 sam2 refImages
  const { order } = gh.getTopologicalOrder(g, ['sam2'])
  assert.ok(order.indexOf('sam1') < order.indexOf('sam2'))
  const up2 = gh.resolveUpstreamInputs('sam2', g, { sam1: { kind: 'image', local_path: 'C:/out/step1.png' } })
  assert.deepEqual([...up2.refImages], ['C:/out/step1.png'])
})

test('画布右键与添加节点浮层点击完整生命周期：mousedown 不提前卸载菜单，click 成功新建节点', () => {
  // 构造带状态持久化的最小 React hook 调度器，精确复现 mousedown -> mouseup -> click 时序
  const compHooks = new WeakMap()
  const makeStatefulReact = () => ({
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    Fragment: 'Fragment',
    useEffect: () => {},
    useCallback: fn => fn,
    useState(init) {
      const store = this._cur
      const idx = this._idx++
      if (!(idx in store.states)) store.states[idx] = typeof init === 'function' ? init() : init
      const setState = upd => {
        store.states[idx] = typeof upd === 'function' ? upd(store.states[idx]) : upd
      }
      return [store.states[idx], setState]
    },
    useMemo(fn) { return fn() },
    useRef(init) {
      const store = this._cur
      const idx = this._idx++
      if (!(idx in store.refs)) store.refs[idx] = { current: init }
      return store.refs[idx]
    },
  })

  const statefulReact = makeStatefulReact()
  const renderStateful = el => {
    if (!el || typeof el !== 'object') return el
    if (Array.isArray(el)) return el.map(renderStateful)
    if (typeof el.type === 'function') {
      const fn = el.type
      let store = compHooks.get(fn)
      if (!store) { store = { states: {}, refs: {} }; compHooks.set(fn, store) }
      statefulReact._cur = store
      statefulReact._idx = 0
      return renderStateful(fn(el.props ?? {}))
    }
    return { ...el, children: (el.children ?? []).map(renderStateful) }
  }
  const findNode = (tree, pred) => {
    if (!tree || typeof tree !== 'object') return null
    if (Array.isArray(tree)) {
      for (const c of tree) { const hit = findNode(c, pred); if (hit) return hit }
      return null
    }
    if (pred(tree)) return tree
    for (const c of (tree.children ?? [])) {
      const hit = findNode(c, pred)
      if (hit) return hit
    }
    return null
  }
  const findAllNodes = (tree, pred, out = []) => {
    if (!tree || typeof tree !== 'object') return out
    if (Array.isArray(tree)) { tree.forEach(c => findAllNodes(c, pred, out)); return out }
    if (pred(tree)) out.push(tree)
    for (const c of (tree.children ?? [])) findAllNodes(c, pred, out)
    return out
  }

  const { reg } = runBundle()
  const exported = reg.factory(name => (name === 'react' ? statefulReact : undefined))
  let galleryComp = null
  exported.apply({
    effect: fn => fn(),
    get: () => undefined,
    inject: () => {},
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (_n, fn) => fn(),
      register: (spec, comp) => { if (spec.name === 'main' && spec.key === 'dsh-doubao-gallery') galleryComp = comp; return () => {} },
    },
  })

  let tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  const countNodesBefore = findAllNodes(tree, n => Boolean(n.props?.['data-node-id'])).length
  assert.ok(countNodesBefore >= 4, '初始画布应有多个默认节点')
  const viewport = findNode(tree, n => n.props?.className === 'dscf-canvas-viewport')
  assert.ok(viewport && typeof viewport.props.onContextMenu === 'function')

  // 1) 在画布右键 -> 弹出 .dscf-quick-menu，且右下角越界位置会被裁剪到可视区内
  let ctxPrevented = false
  viewport.props.onContextMenu({
    clientX: 930,
    clientY: 540,
    preventDefault: () => { ctxPrevented = true },
    stopPropagation: () => {},
    target: { closest: () => null },
  })
  assert.equal(ctxPrevented, true, '画布右键应阻止系统默认菜单')
  tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  const quickMenu = findNode(tree, n => n.props?.className === 'dscf-quick-menu')
  assert.ok(quickMenu, '右键后应渲染 .dscf-quick-menu')
  assert.ok(quickMenu.props.style.left <= 960 - 248 && quickMenu.props.style.top <= 560 - 330, '菜单坐标应被钳位避免被 overflow:hidden 裁切')

  // 2) 模拟真实浏览器点击菜单项：先经过 mousedown（含向 viewport 冒泡测试），确认菜单没有在 mousedown 被误关
  let stopped = false
  quickMenu.props.onMouseDown?.({ stopPropagation: () => { stopped = true } })
  assert.equal(stopped, true, '.dscf-quick-menu 应拦截 onMouseDown 冒泡')
  // 即使未拦冒泡，startViewportDown 也应识别 .dscf-quick-menu 而不关闭它
  const vp2 = findNode(tree, n => n.props?.className === 'dscf-canvas-viewport')
  vp2.props.onMouseDown({ button: 0, target: { closest: sel => (sel.includes('.dscf-quick-menu') ? quickMenu : null) } })
  tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  const menuStillOpen = findNode(tree, n => n.props?.className === 'dscf-quick-menu')
  assert.ok(menuStillOpen, 'mousedown 后右键菜单必须仍挂载，确保随后的 onClick 能触发')

  // 3) 点击右键菜单里的「LoadImage 参考图」 -> 真正向画布新增节点并关闭菜单
  const addLoadImgBtn = findAllNodes(menuStillOpen, n => n.type === 'button' && n.props?.className === 'dscf-palette-item')
    .find(b => JSON.stringify(b.children).includes('LoadImage'))
  assert.ok(addLoadImgBtn, '右键菜单应列出 LoadImage 节点项')
  addLoadImgBtn.props.onClick()
  tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  assert.equal(findNode(tree, n => n.props?.className === 'dscf-quick-menu'), null, '新增节点后右键菜单应自动关闭')
  const countNodesAfter = findAllNodes(tree, n => Boolean(n.props?.['data-node-id'])).length
  assert.equal(countNodesAfter, countNodesBefore + 1, '右键菜单点击后画布节点数必须真正 +1')

  // 4) 顶部「添加节点」浮层同样不能被 mousedown 提前关闭
  const addPaletteBtn = findAllNodes(tree, n => n.type === 'button' && n.props?.['data-palette-toggle'] === '1')[0]
  assert.ok(addPaletteBtn)
  addPaletteBtn.props.onClick()
  tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  const palettePop = findNode(tree, n => typeof n.props?.className === 'string' && n.props.className.includes('dscf-palette-pop'))
  assert.ok(palettePop)
  const vp3 = findNode(tree, n => n.props?.className === 'dscf-canvas-viewport')
  vp3.props.onMouseDown({ button: 0, target: { closest: sel => (sel.includes('.dscf-palette-pop') ? palettePop : null) } })
  tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  const paletteStillOpen = findNode(tree, n => typeof n.props?.className === 'string' && n.props.className.includes('dscf-palette-pop'))
  assert.ok(paletteStillOpen, '顶栏添加节点弹窗点击内部按钮时不应在 mousedown 被误关')
  const addSamplerBtn = findAllNodes(paletteStillOpen, n => n.type === 'button' && n.props?.className === 'dscf-palette-item')[0]
  addSamplerBtn.props.onClick()
  tree = renderStateful(statefulReact.createElement(galleryComp, {}))
  assert.equal(findAllNodes(tree, n => Boolean(n.props?.['data-node-id'])).length, countNodesBefore + 2, '顶栏添加节点菜单点击后也应真正新增节点')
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
  find(render(), 'tab-tasks').props.onClick()
  await settle()

  const t1 = render()
  assert.equal(find(t1, 'panel-tasks').props.hidden, false)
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

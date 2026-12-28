/**
 * 前端修复回归测试（设置页 save/subscribe/effect 依赖、表头 CSS、胶囊 can_sign、i18n 与入口重绑）。
 * 全部离线执行，不向豆包 / Muse 发真实网络请求。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import vm from 'node:vm'
import { assembleClientBundle } from '../scripts/build-client.mjs'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const readSrc = rel => readFileSync(path.join(ROOT, rel), 'utf8')
const BUNDLE = assembleClientBundle()

function loadCopy() {
  const src = readSrc('client/src/copy.js')
  const sandbox = {}
  vm.runInNewContext(`${src}\nthis.COPY = COPY;`, sandbox)
  return sandbox.COPY
}

function runApply(react, fetchImpl) {
  const registered = {}
  const sandbox = {
    window: { __ModuleLoader__: { load: reg => { registered[reg.id] = reg } } },
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    URLSearchParams,
    AbortController,
    AbortSignal,
    fetch: fetchImpl ?? (async () => ({ ok: false, status: 503, json: async () => ({}) })),
    document: {
      createElement: () => ({ setAttribute() {}, remove() {} }),
      head: { appendChild() {} },
      querySelector: () => ({ getPropertyValue: () => '' }),
      documentElement: { style: { setProperty() {} } },
      body: { appendChild() {} },
    },
  }
  vm.runInNewContext(BUNDLE, vm.createContext(sandbox), { filename: 'doubao-card.js' })
  const exports = registered['dsh-doubao-signin'].factory(name => (name === 'react' ? react : undefined))
  const components = {}
  exports.apply({
    effect: fn => fn(),
    get: () => undefined,
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (_name, fn) => { fn(); return () => {} },
      register: (spec, comp) => {
        if (spec?.name === 'settings.section') components.card = comp
        if (spec?.name === 'conversation.composer.dock') components.capsule = comp
        return () => {}
      },
    },
  })
  return { exports, ...components }
}

function visit(node, fn) {
  if (!node || typeof node !== 'object') return
  fn(node)
  for (const child of node.children ?? []) visit(child, fn)
}

function findAll(root, pred) {
  const out = []
  visit(root, node => { if (pred(node)) out.push(node) })
  return out
}

const byKey = key => node => node.props?.key === key

/** 手动驱动渲染的最小 hooks 环境：setState 不自动 render，由测试显式调用 render()。 */
function createHarness({ settingsScope, useSync = true }) {
  const states = []
  const effectSlots = []
  const cleanups = new Map()
  let cursor = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
    useState(init) {
      const i = cursor++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], next => {
        const value = typeof next === 'function' ? next(states[i]) : next
        states[i] = value
      }]
    },
    useRef(init) {
      const i = cursor++
      if (!(i in states)) states[i] = { current: init }
      return states[i]
    },
    useMemo(fn, deps) {
      const i = cursor++
      const prev = states[i]
      if (!prev || (deps && prev.deps?.some((d, k) => !Object.is(d, deps[k])))) {
        states[i] = { deps, value: fn() }
      }
      return states[i].value
    },
    useCallback(fn, deps) { return react.useMemo(() => fn, deps) },
    useEffect(fn, deps) {
      const i = cursor++
      const prev = effectSlots[i]
      const changed = !prev || !deps || !prev.deps
        || deps.length !== prev.deps.length
        || deps.some((d, k) => !Object.is(d, prev.deps[k]))
      effectSlots[i] = { deps }
      if (changed) {
        if (typeof cleanups.get(i) === 'function') cleanups.get(i)()
        cleanups.set(i, fn())
      }
    },
    useSyncExternalStore: useSync ? (subscribe, getSnapshot) => {
      const i = cursor++
      const slot = states[i] ?? (states[i] = { value: getSnapshot(), unsub: null, cb: null })
      slot.value = getSnapshot()
      if (!slot.unsub) {
        slot.unsub = subscribe(() => { slot.value = getSnapshot() })
        cleanups.set(i, () => { slot.unsub?.(); slot.unsub = null })
      }
      return slot.value
    } : undefined,
  }
  const { card } = runApply(react)
  let tree = null
  const render = () => {
    cursor = 0
    tree = card({ t: key => key, settingsScope, surface: 'settings' })
    return tree
  }
  render()
  return {
    render,
    find: key => findAll(tree, byKey(key))[0],
    findAll: pred => findAll(tree, pred),
    unmount() {
      for (const cb of cleanups.values()) { if (typeof cb === 'function') cb() }
      cleanups.clear()
    },
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 5))

/* 1. i18n 与网关命令 */
test('所有 t(\'字面量\') 在 zh 与 en 字典中均存在，里程碑状态文案准确', () => {
  const COPY = loadCopy()
  for (const file of ['client/src/settings-card.js', 'client/src/capsule.js']) {
    const src = readSrc(file)
    for (const m of src.matchAll(/\bt\(\s*'([^']+)'/g)) {
      const key = m[1]
      assert.ok(Object.prototype.hasOwnProperty.call(COPY.zh, key), `${file} 缺少 zh key: ${key}`)
      assert.ok(Object.prototype.hasOwnProperty.call(COPY.en, key), `${file} 缺少 en key: ${key}`)
    }
  }
  assert.equal(COPY.zh['tasks.status.done'], '已完成')
  assert.equal(COPY.zh['tasks.status.ready'], '可领取')
  assert.equal(COPY.en['tasks.status.done'], 'Done')
  assert.equal(COPY.en['tasks.status.ready'], 'Ready to claim')
})

test('网关接入页展示真实可用的 npx 命令而非仓库内 npm run 脚本', () => {
  const settingsSrc = readSrc('client/src/settings-card.js')
  assert.ok(!settingsSrc.includes("copyRow('stdio-mcp', t('gw.stdioMcp'), 'npm run mcp')"))
  assert.ok(!settingsSrc.includes("copyRow('cli', t('gw.cli'), 'npm run gateway')"))
  assert.ok(!settingsSrc.includes("copyRow('comfyui', t('gw.comfyui'), 'npm run install:comfyui')"))
  assert.ok(settingsSrc.includes('npx -y --package dsh-doubao-signin doubao-muse-mcp'))
  assert.ok(settingsSrc.includes('npx -y --package dsh-doubao-signin doubao-gateway'))
})

/* 2. 表格 CSS 与列数 */
test('模型目录表格 CSS 为 5 列且表头使用独立 class', () => {
  const styles = readSrc('client/src/styles.js')
  const settings = readSrc('client/src/settings-card.js')
  const rowRule = styles.match(/\.dsm-doubao-signin-table-row\{([^}]+)\}/)?.[1] ?? ''
  assert.match(rowRule, /grid-template-columns:\s*minmax\(0,1fr\)\s+54px\s+62px\s+66px\s+\d+px/)
  assert.ok(!styles.includes('.dsm-doubao-signin-table-row:first-child'))
  assert.match(styles, /\.dsm-doubao-signin-table-head\{/)
  assert.ok(settings.includes("className: 'dsm-doubao-signin-table-row dsm-doubao-signin-table-head'"))
})

/* 3. 胶囊 can_sign */
test('胶囊识别 can_sign 状态并支持点击触发签到', async () => {
  const posts = []
  const states = []
  let cursor = 0
  let effectRan = false
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
    useState(init) {
      const i = cursor++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], next => {
        states[i] = typeof next === 'function' ? next(states[i]) : next
      }]
    },
    useCallback: fn => fn,
    useEffect: fn => { if (!effectRan) { effectRan = true; fn() } },
  }
  const { capsule } = runApply(react, async (url, init = {}) => {
    if (init.method === 'POST') {
      posts.push(url)
      return { ok: true, json: async () => ({ state: 'already', message: '已签' }) }
    }
    if (url.endsWith('/checkin/status')) return { ok: true, json: async () => ({ ok: true, state: 'can_sign', message: '今日可签' }) }
    if (url.endsWith('/quota')) return { ok: true, json: async () => ({ ok: true, total: 123 }) }
    return { ok: true, json: async () => ({ ok: true, usableCount: 0 }) }
  })
  cursor = 0
  let tree = capsule()
  await settle()
  cursor = 0
  tree = capsule()
  const actionTag = findAll(tree, n => String(n.props?.className ?? '').includes('is-action'))[0]
  assert.ok(actionTag, 'can_sign 状态应渲染「领签到」操作标签')
  await findAll(tree, n => n.type === 'button')[0].props.onClick()
  await settle()
  assert.ok(posts.some(u => u.endsWith('/checkin/run')), '点击胶囊应触发签到 POST')
})

/* 4. save() 原子提交 / 失败保留 draft / 端口过滤 / 订阅 */
test('save() 优先用 mutate 原子提交（含 contextWindow* 与 revision），成功后清空草稿并订阅快照', async () => {
  const mutateCalls = []
  const setCalls = []
  let configValue = { openaiGatewayPort: 8793, contextWindowPreset: 'auto' }
  let notify = () => {}
  let subscribed = false
  const scope = {
    getSnapshot: () => ({ revision: 11, value: configValue }),
    subscribe: cb => { subscribed = true; notify = cb; return () => { subscribed = false } },
    mutate: async (ops, rev) => { mutateCalls.push({ ops, rev }); return true },
    set: (k, v) => { setCalls.push([k, v]); return Promise.resolve(true) },
  }
  const ui = createHarness({ settingsScope: scope })
  assert.equal(subscribed, true)
  assert.ok(ui.find('ctx-128k'))
  ui.find('ctx-128k').props.onClick()
  ui.render()
  assert.equal(ui.find('save').props.disabled, false)
  await ui.find('save').props.onClick()
  await settle()
  ui.render()

  assert.equal(mutateCalls.length, 1, 'mutate 应只调用一次')
  assert.equal(mutateCalls[0].rev, 11)
  assert.ok(mutateCalls[0].ops.some(op => op.path[0] === 'contextWindowPreset' && op.value === '128k'))
  assert.equal(setCalls.length, 0)
  // 成功后草稿清空：dirty=false，若切到 gateway 页保存按钮 disabled
  ui.find('tab-gateway').props.onClick()
  ui.render()
  assert.equal(ui.find('save').props.disabled, true, '成功后草稿清空')

  // 外部快照变化能驱动 UI 更新（例如 includeLocalModels 开关）
  configValue = { ...configValue, includeLocalModels: true }
  notify()
  ui.render()
  const localInput = findAll(ui.render(), n => n.props?.key === 'sw-local')
    .flatMap(n => findAll(n, c => c.type === 'input'))[0]
  assert.equal(localInput.props.checked, true)
  ui.unmount()
  assert.equal(subscribed, false, '卸载时取消订阅')
})

test('save() 在 mutate 返回 false 或 reject 时保留 draft 并在保存栏报错；非法端口不写入', async () => {
  for (const mode of ['false', 'reject']) {
    const opsSeen = []
    const scope = {
      getSnapshot: () => ({ revision: 3, value: { openaiGatewayPort: 8793 } }),
      subscribe: () => () => {},
      mutate: async ops => {
        opsSeen.push(ops)
        if (mode === 'reject') throw new Error('conflict')
        return false
      },
    }
    const ui = createHarness({ settingsScope: scope })
    const portInput = findAll(ui.render(), n => n.type === 'input' && n.props?.type === 'number')[0]
    portInput.props.onChange({ target: { value: '0' } })
    ui.find('ctx-64k').props.onClick()
    ui.render()
    await ui.find('save').props.onClick()
    await settle()
    ui.render()

    assert.equal(opsSeen.length, 1)
    assert.ok(!opsSeen[0].some(op => op.path[0] === 'openaiGatewayPort'), '端口 0 不应写入')
    assert.ok(opsSeen[0].some(op => op.path[0] === 'contextWindowPreset' && op.value === '64k'))
    assert.ok(ui.find('save-error'), '保存失败应在保存栏显示错误提示')
    assert.equal(ui.find('save').props.disabled, false, '失败后 draft 保留，保存按钮仍可用')
    ui.unmount()
  }
})

test('无 mutate 时回退 settings.set 并检查返回值；theme 切换保留直接 set', async () => {
  let fail = true
  const calls = []
  const scope = {
    getSnapshot: () => ({ value: {} }),
    subscribe: () => () => {},
    set: async (k, v) => { calls.push([k, v]); return !(fail && k === 'contextWindowPreset') },
  }
  const ui = createHarness({ settingsScope: scope, useSync: false })
  ui.find('ctx-64k').props.onClick()
  ui.render()
  await ui.find('save').props.onClick()
  await settle()
  ui.render()
  assert.ok(calls.length >= 1)
  assert.ok(ui.find('save-error'))

  fail = false
  await ui.find('save').props.onClick()
  await settle()
  ui.render()
  assert.equal(ui.find('save-error'), undefined)
  ui.find('tab-gateway').props.onClick()
  ui.render()
  assert.equal(ui.find('save').props.disabled, true)

  // theme 切换直接调 settingsScope.set('theme', next)
  ui.find('badge-theme').props.onClick()
  assert.ok(calls.some(([k, v]) => k === 'theme' && v === 'dark'))
  ui.unmount()
})

test('useSyncExternalStore 存在时优先使用，且未保存草稿不被外部快照覆盖', async () => {
  let configValue = { ephemeral: true }
  const listeners = new Set()
  let syncHookCalls = 0
  const scope = {
    getSnapshot: () => ({ revision: 2, value: configValue }),
    subscribe: cb => { listeners.add(cb); return () => listeners.delete(cb) },
    mutate: async () => true,
  }
  const base = createHarness
  // 包装 useSyncExternalStore 以确认被调用
  const states = []
  let cursor = 0
  const cleanups = new Map()
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
    useState(init) {
      const i = cursor++
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init
      return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
    },
    useRef(init) {
      const i = cursor++
      if (!(i in states)) states[i] = { current: init }
      return states[i]
    },
    useCallback: fn => fn,
    useEffect(fn, deps) {
      const i = cursor++
      if (!cleanups.has(i)) cleanups.set(i, fn())
      void deps
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      syncHookCalls++
      const snap = getSnapshot()
      subscribe(() => {})
      return snap
    },
  }
  void base
  const { card } = runApply(react)
  const render = () => card({ t: key => key, settingsScope: scope, surface: 'settings' })
  render()
  assert.ok(syncHookCalls >= 1, '应调用 react.useSyncExternalStore')
  cursor = 0
  let tree = card({ t: key => key, settingsScope: scope, surface: 'settings' })
  findAll(tree, byKey('ctx-64k'))[0].props.onClick()
  // 外部推送新快照，但本地 draft 不应被覆盖
  configValue = { ephemeral: false }
  for (const cb of listeners) cb()
  cursor = 0
  tree = card({ t: key => key, settingsScope: scope, surface: 'settings' })
  assert.ok(findAll(tree, byKey('ctx-64k'))[0].props.className.includes('primary'))
})

/* 5. entry.js 避免重复注册 */
test('entry.js 初次注册设置卡片且不发生多余 dispose', () => {
  let sectionRegisters = 0
  let sectionDisposes = 0
  const react = { createElement: () => ({}) }
  const registered = {}
  const sandbox = {
    window: { __ModuleLoader__: { load: reg => { registered[reg.id] = reg } } },
    console, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
    localStorage: { getItem: () => null, setItem() {} },
  }
  vm.runInNewContext(BUNDLE, vm.createContext(sandbox))
  const exports = registered['dsh-doubao-signin'].factory(name => (name === 'react' ? react : undefined))
  exports.apply({
    effect: fn => fn(),
    get: () => undefined,
    locale: { register() {}, bind: () => key => key },
    slots: {
      inject: (name, fn) => (name === 'settings.section' ? (fn(), () => {}) : () => {}),
      register: (spec) => {
        if (spec?.name === 'settings.section') {
          sectionRegisters++
          return () => { sectionDisposes++ }
        }
        return () => {}
      },
    },
  })
  assert.equal(sectionRegisters, 1)
  assert.equal(sectionDisposes, 0)
  const entrySrc = readSrc('client/src/entry.js')
  assert.ok(entrySrc.includes('boundScope === settingsScope'))
})

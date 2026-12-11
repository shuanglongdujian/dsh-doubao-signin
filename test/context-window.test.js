/**
 * GitHub Issue #2（模型上下文窗口档位与自定义设置）单元测试。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONTEXT_WINDOW_PRESETS,
  createDoubaoAdapter,
  resolveEffectiveContextWindow,
} from '../src/doubao-adapter.js'

describe('Issue #2: 模型上下文窗口档位与真实上游上限保护', () => {
  test('auto 档位保留模型真实上游上限（128K / 256K / 300K / 1M）', () => {
    assert.equal(resolveEffectiveContextWindow(131_072, { contextWindowPreset: 'auto' }), 131_072)
    assert.equal(resolveEffectiveContextWindow(256_000, { contextWindowPreset: 'auto' }), 256_000)
    assert.equal(resolveEffectiveContextWindow(300_000, { contextWindowPreset: 'auto' }), 300_000)
    assert.equal(resolveEffectiveContextWindow(1_048_576, { contextWindowPreset: 'auto' }), 1_048_576)
  })

  test('预设档位允许向下调档省流，默认严格不突破模型真实上游上限', () => {
    assert.equal(resolveEffectiveContextWindow(300_000, { contextWindowPreset: '64k' }), CONTEXT_WINDOW_PRESETS['64k'])
    assert.equal(resolveEffectiveContextWindow(300_000, { contextWindowPreset: '128k' }), 131_072)
    // 豆包对话面真实上限 128K，默认选 300K / 1M 时安全裁剪到 128K
    assert.equal(resolveEffectiveContextWindow(131_072, { contextWindowPreset: '300k' }), 131_072)
    assert.equal(resolveEffectiveContextWindow(300_000, { contextWindowPreset: '1m' }), 300_000)
    // Muse 直连 1M 模型选 1M 可完整放行
    assert.equal(resolveEffectiveContextWindow(1_048_576, { contextWindowPreset: '1m' }), 1_048_576)
  })

  test('自定义档位与实验性突破上限开关按预期生效', () => {
    assert.equal(resolveEffectiveContextWindow(300_000, { contextWindowPreset: 'custom', contextWindowCustom: 100_000 }), 100_000)
    assert.equal(resolveEffectiveContextWindow(300_000, { contextWindowPreset: 'custom', contextWindowCustom: 1_048_576 }), 300_000)
    assert.equal(
      resolveEffectiveContextWindow(300_000, {
        contextWindowPreset: 'custom',
        contextWindowCustom: 1_048_576,
        contextWindowAllowExceed: true,
      }),
      1_048_576,
    )
  })

  test('createDoubaoAdapter.resolveModel 实时应用上下文档位配置并在 listModels 描述中标明真实上限', async () => {
    const adapterAuto = createDoubaoAdapter({
      config: { contextWindowPreset: 'auto' },
      engine: { async *streamChat() {} },
    })
    assert.equal((await adapterAuto.resolveModel('doubao', 'doubao')).context.contextWindow, 131_072)
    assert.equal((await adapterAuto.resolveModel('doubao', 'doubao-2.1-pro')).context.contextWindow, 256_000)
    assert.equal((await adapterAuto.resolveModel('doubao', 'deepseek-v4.1-flash')).context.contextWindow, 300_000)
    assert.equal((await adapterAuto.resolveModel('doubao', 'muse-spark-1.3')).context.contextWindow, 1_048_576)

    const adapter64k = createDoubaoAdapter({
      config: { contextWindowPreset: '64k' },
      engine: { async *streamChat() {} },
    })
    assert.equal((await adapter64k.resolveModel('doubao', 'deepseek-v4.1-flash')).context.contextWindow, 65_536)

    const list = await adapterAuto.listModels('doubao')
    const ds = list.find(m => m.id === 'deepseek-v4.1-flash')
    assert.match(ds?.description ?? '', /300K/)
  })
})

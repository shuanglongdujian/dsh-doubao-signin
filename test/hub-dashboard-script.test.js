/**
 * /ui 控制台内联脚本回归测试（issue #3）。
 *
 * renderHubDashboardHtml 用模板字符串生成整页 HTML，内嵌脚本里的正则字面量
 * 必须写成 `\\/`，否则求值后反斜杠被吃掉，浏览器报 SyntaxError，整段脚本不执行。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderHubDashboardHtml } from '../src/hub-dashboard.js'

test('/ui 控制台内联脚本能被解析（issue #3 回归）', () => {
  const html = renderHubDashboardHtml({ version: '1.7.1', port: 8793 })
  const blocks = html.match(/<script>[\s\S]*?<\/script>/g) ?? []
  assert.ok(blocks.length >= 1, '应至少有一个内联 script 块')
  for (const block of blocks) {
    const code = block.replace(/^<script>/, '').replace(/<\/script>$/, '')
    assert.doesNotThrow(() => new Function(code), '内联脚本不应有语法错误')
  }
})

test('/ui 的 safeMediaSrc 正则保留转义（模板字符串不吃掉反斜杠）', () => {
  const html = renderHubDashboardHtml({ version: '1.7.1', port: 8793 })
  assert.ok(html.includes('https?:\\/\\/'), 'https?:\\/\\/ 的转义应保留')
  assert.ok(html.includes('\\/v1\\/media\\/'), '/v1/media/ 的转义应保留')
})

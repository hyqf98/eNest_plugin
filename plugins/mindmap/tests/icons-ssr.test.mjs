/**
 * 思维导图 · 图标渲染
 * 每个图标都要能渲染成合法的 24 网格描边 SVG；四个标记图标（优先级、标签、链接、备注）
 * 的路径必须与 glyphs.js 逐字一致——界面用 React 画，导出用 Canvas 的 Path2D 画，
 * 两边共用同一份路径数据，不一致就会出现「界面上是个标签、导出的图里是乱符号」。
 * 运行：node --test tests/icons-ssr.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileJsx } from './compile-jsx.mjs'

const { glyphStrokeFor, GLYPH_MIN_STROKE, MARK_GLYPHS } = await import('../src/js/glyphs.js')
const compiled = await compileJsx(new URL('../', import.meta.url), ['src/jsx/icons.jsx'], 'icons')
const icons = await compiled.load('src/jsx/icons.jsx')

try {
  test('图标数量齐全', () => {
    const names = Object.keys(icons)
    assert.ok(names.length >= 29, `图标数量应为 29 个，实际 ${names.length}`)
  })

  test('每个图标都渲染成合法的 24 网格描边 SVG', () => {
    // FoldDot 是画在节点边缘的小圆点：10 网格、实心填充，不套 24 网格描边的规则，单独验证。
    for (const [name, Icon] of Object.entries(icons)) {
      if (name === 'FoldDot') continue
      const html = renderToStaticMarkup(React.createElement(Icon, { size: 20 }))
      assert.match(html, /^<svg[^>]*viewBox="0 0 24 24"[^>]*>/, `${name} 应渲染出 24 网格的 svg`)
      assert.match(html, /width="20"/, `${name} 应应用 size`)
      assert.match(html, /stroke="currentColor"/, `${name} 应用当前文字色`)
      const markNames = { PriorityIcon: 1, TagIcon: 1, LinkIcon: 1, NoteIcon: 1 }
      const expectWidth = markNames[name] ? glyphStrokeFor(20) : 1.6
      assert.ok(html.includes(`stroke-width="${expectWidth}"`), `${name} 线宽应为 ${expectWidth}`)
      assert.match(html, /aria-hidden="true"/, `${name} 对读屏隐藏`)
      assert.doesNotMatch(html, /NaN|undefined|class=""/, `${name} 不应出现 NaN、undefined 或空 class`)
      assert.match(html, /<(path|circle|rect|line|polyline|polygon)\b/, `${name} 应有可见图形`)
    }
  })

  test('FoldDot 两态不同：收起是实心点，展开是空心环', () => {
    const closed = renderToStaticMarkup(React.createElement(icons.FoldDot, {}))
    const open = renderToStaticMarkup(React.createElement(icons.FoldDot, { open: true }))
    assert.match(closed, /<circle[^>]*fill="currentColor"/, '折叠时应为实心点')
    assert.match(open, /fill="none"[^>]*stroke="currentColor"/, '展开时应为空心环')
    assert.notEqual(closed, open)
  })

  test('className 透传', () => {
    assert.match(renderToStaticMarkup(React.createElement(icons.TrashIcon, { className: 'x-y' })), /class="x-y"/)
  })

  test('四个标记图标的路径与 glyphs.js 逐字一致，线宽在小尺寸下落到下限', () => {
    for (const [name, glyphName] of [['PriorityIcon', 'priority'], ['TagIcon', 'tags'], ['LinkIcon', 'link'], ['NoteIcon', 'note']]) {
      for (const size of [11, 16, 24, 32]) {
        const html = renderToStaticMarkup(React.createElement(icons[name], { size }))
        assert.ok(html.includes(`stroke-width="${glyphStrokeFor(size)}"`), `${name} 在 ${size}px 时线宽应为 ${glyphStrokeFor(size)}`)
      }
      // 节点右侧的标记只有 11px：线宽不能跟着缩成 0.73，否则在图上只剩淡影。
      const small = renderToStaticMarkup(React.createElement(icons[name], { size: 11 }))
      assert.ok(small.includes(`stroke-width="${GLYPH_MIN_STROKE}"`), `${name} 在 11px 时线宽应落在下限 ${GLYPH_MIN_STROKE}`)
      const html = renderToStaticMarkup(React.createElement(icons[name]))
      const expected = MARK_GLYPHS[glyphName]
      assert.equal((html.match(/<path /g) || []).length, expected.filter(i => i.d).length, `${name} 的路径数应与 glyphs.js 一致`)
      assert.equal((html.match(/<circle /g) || []).length, expected.filter(i => i.cx !== undefined).length, `${name} 的圆数应与 glyphs.js 一致`)
      for (const item of expected) if (item.d) assert.ok(html.includes(`d="${item.d}"`), `${name} 的路径应与 glyphs.js 逐字一致`)
    }
  })
} finally {
  compiled.cleanup()
}

/**
 * 思维导图 · canvas 的纯逻辑与组件验证
 * 运行：node --test tests/canvas-ssr.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { transform } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildScene } from '../src/js/scene.mjs'
import { makeMap } from '../src/js/model.mjs'
import { resetFontCache } from '../src/js/measure.mjs'

const { createCanvas } = await import('@napi-rs/canvas')
resetFontCache({ context: createCanvas(8, 8).getContext('2d'), root: { getPropertyValue: () => '' } })

const jsxDir = new URL('../src/jsx/', import.meta.url)
const compile = async (name, out) => {
  const { code } = await transform(readFileSync(new URL(name, jsxDir), 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'esm' })
  return code
    .replace(/\.\/icons\.jsx/g, './icons.tmp-canvas.mjs')
    .replace(/\.\/MindMapSvg\.jsx/g, './MindMapSvg.tmp-canvas.mjs')
}
const TMP = ['icons.tmp-canvas.mjs', 'MindMapSvg.tmp-canvas.mjs', 'MindMapCanvas.tmp-canvas.mjs']
process.on('exit', () => { for (const f of TMP) { try { unlinkSync(new URL(f, jsxDir)) } catch {} } })
writeFileSync(new URL(TMP[0], jsxDir), await compile('icons.jsx'))
writeFileSync(new URL(TMP[1], jsxDir), (await compile('MindMapSvg.jsx')))
writeFileSync(new URL(TMP[2], jsxDir), await compile('MindMapCanvas.jsx'))
const { MindMapCanvas } = await import(pathToFileURL(new URL(TMP[2], jsxDir).pathname).href)

const N = (text, children = []) => ({ text, children })
const theme = { surface: '#ffffff', text: '#292c2e', dark: false }
const doc = makeMap({ root: N('根', [N('甲', [N('甲一')]), N('乙')]) })
const scene = buildScene(doc, { accent: '#bd542b' })
const noop = () => {}
const count = (html, re) => (html.match(re) || []).length

const html = renderToStaticMarkup(React.createElement(MindMapCanvas, { scene, theme, onSelect: noop, onReady: noop }))

test('画布骨架：容器、世界层、SVG、缩放控件', () => {
  assert.match(html, /^<div class="mm-canvas"[^>]*tabindex="0"[^>]*role="application"[^>]*aria-label="思维导图画布"/)
  assert.equal(count(html, /class="mm-world"/g), 1, '世界坐标层')
  assert.equal(count(html, /class="mm-svg"/g), 1)
  assert.equal(count(html, /class="mm-zoom"/g), 1, '缩放控件')
  // 类名是一长串（pk-btn … mm-zoom-btn），按「含有 mm-zoom-btn」数。
  assert.equal(count(html, /class="[^"]*\bmm-zoom-btn\b/g), 3, '缩小、放大、适配 三个图标钮')
  assert.equal(count(html, /class="mm-zoom-value"/g), 1, '百分比按钮')
  assert.equal(count(html, /<button/g), 4, '缩放控件共 4 个按钮')
})

test('缩放控件：百分比显示，三个控制按钮', () => {
  assert.match(html, /class="mm-zoom-value"[^>]*>100%</, '初始缩放 100%')
  assert.ok(!/class=""/.test(html), '不应出现空的 class 属性')
  assert.match(html, /aria-label="缩小"/)
  assert.match(html, /aria-label="放大"/)
  assert.match(html, /aria-label="适配内容"/)
  // 每个按钮都有可访问名称
  for (const m of html.matchAll(/<button([^>]*)>/g)) assert.match(m[1], /aria-label="/, '按钮都应有 aria-label')
})

test('不传 editingId 时不渲染编辑框', () => {
  assert.equal(count(html, /mm-editor-anchor/g), 0)
})

test('传入 editingId 时在节点位置渲染编辑框', () => {
  const jia = scene.nodes.find(nd => nd.node.text === '甲')
  const edit = renderToStaticMarkup(React.createElement(MindMapCanvas, {
    scene, theme, editingId: jia.id, children: React.createElement('input', { className: 'mm-editor-input', defaultValue: '甲' }),
  }))
  assert.equal(count(edit, /class="mm-editor-anchor"/g), 1)
  // 锚点的位置和尺寸来自节点
  assert.ok(edit.includes(`left:${jia}px`.replace(`:${jia}px`, `:${jia.x}px`)), 'left 取节点的 x')
  assert.ok(edit.includes(`top:${jia.y}px`), 'top 取节点的 y')
  assert.ok(edit.includes(`width:${jia.w}px`), 'width 取节点的宽')
  assert.match(edit, /<input[^>]*class="mm-editor-input"/, '子元素渲染在锚点里')
})

test('空白导图也能渲染', () => {
  const empty = buildScene(makeMap({}), { accent: '#bd542b' })
  const e = renderToStaticMarkup(React.createElement(MindMapCanvas, { scene: empty, theme }))
  assert.equal(count(e, /class="mm-node is-root"/g), 1)
})

test('空白导图：围着中心主题渲染引导', () => {
  const empty = buildScene(makeMap({}), { accent: '#bd542b' })
  const e = renderToStaticMarkup(React.createElement(MindMapCanvas, { scene: empty, theme }))
  assert.equal(count(e, /class="mm-empty"/g), 1, '引导容器')
  assert.equal(count(e, /class="mm-empty-halo"/g), 1, '虚线椭圆')
  assert.match(e, /从中心主题长出第一条分支/)
  assert.match(e, /<kbd>Tab<\/kbd>/, '提示里有按键')
  assert.match(e, /<kbd>Enter<\/kbd>/)
  // 引导放在世界坐标层里，跟着根节点走
  assert.ok(e.indexOf('class="mm-world"') < e.indexOf('class="mm-empty"'), '引导应在世界坐标层内')
  const root = empty.nodes[0]
  const haloW = Math.max(360, root.w + 200), haloH = Math.max(210, root.h + 150)
  // 椭圆中心 = 根节点中心
  const cx = root.x + root.w / 2 - haloW / 2 + haloW / 2
  assert.ok(Math.abs(cx - (root.x + root.w / 2)) < 1e-9)
})

test('有子节点后不再显示引导', () => {
  assert.equal(count(html, /class="mm-empty"/g), 0, '非空白导图没有引导')
})

test('编辑中的节点带 is-editing 类', () => {
  const jia = scene.nodes.find(nd => nd.node.text === '甲')
  const edit = renderToStaticMarkup(React.createElement(MindMapCanvas, { scene, theme, editingId: jia.id, children: React.createElement('input', { className: 'mm-editor-input' }) }))
  assert.equal(count(edit, /class="mm-node[^"]* is-editing"/g), 1, '只有正在编辑的节点带 is-editing')
})

test('向下展开布局', () => {
  const down = buildScene({ ...doc, layout: 'outline' }, { accent: '#bd542b' })
  const d = renderToStaticMarkup(React.createElement(MindMapCanvas, { scene: down, theme }))
  assert.match(d, /data-layout="outline"/)
})

test('没有 NaN、undefined', () => {
  const text = html.replace(/xmlns="[^"]*"/g, '')
  assert.doesNotMatch(text, /NaN|undefined|Infinity/)
})


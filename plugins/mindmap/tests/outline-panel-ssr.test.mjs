/**
 * 思维导图 · outline-panel 的纯逻辑与组件验证
 * 运行：node --test tests/outline-panel-ssr.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { transform } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { makeMap } from '../src/js/model.mjs'

const jsxDir = new URL('../src/jsx/', import.meta.url)
const compile = async name => (await transform(readFileSync(new URL(name, jsxDir), 'utf8'), { loader: 'jsx', jsx: 'automatic', format: 'esm' })).code
  .replace(/\.\/icons\.jsx/g, './icons.tmp-outline.mjs')
const TMP = ['icons.tmp-outline.mjs', 'OutlinePanel.tmp-outline.mjs']
process.on('exit', () => { for (const f of TMP) { try { unlinkSync(new URL(f, jsxDir)) } catch {} } })
writeFileSync(new URL(TMP[0], jsxDir), await compile('icons.jsx'))
writeFileSync(new URL(TMP[1], jsxDir), await compile('OutlinePanel.jsx'))
const { OutlinePanel, visibleRows } = await import(pathToFileURL(new URL(TMP[1], jsxDir).pathname).href)

const N = (text, children = [], extra = {}) => ({ text, children, ...extra })
const count = (html, re) => (html.match(re) || []).length
const doc = makeMap({ root: N('中心', [
  N('甲', [N('甲一', [N('甲一1')]), N('甲二', [], { note: '备注' })]),
  N('乙', [N('乙一'), N('乙二'), N('乙三')], { collapsed: true }),
  N('丙', [], { link: 'https://a.b', priority: 'high' }),
]) })
const noop = () => {}
const render = (root, props = {}) => renderToStaticMarkup(React.createElement(OutlinePanel, { root, onSelect: noop, onToggleFold: noop, onEdit: noop, colorOf: () => '#bd542b', ...props }))

test('visibleRows：先序、跳过折叠的后代、分支归属正确', () => {
  const rows = visibleRows(doc.root)
  assert.deepEqual(rows.map(r => r.node.text), ['中心', '甲', '甲一', '甲一1', '甲二', '乙', '丙'])
  assert.deepEqual(rows.map(r => r.depth), [0, 1, 2, 3, 2, 1, 1])
  assert.deepEqual(rows.map(r => r.branch), [doc.root.id, doc.root.children[0].id, doc.root.children[0].id, doc.root.children[0].id, doc.root.children[0].id, doc.root.children[1].id, doc.root.children[2].id])
})

test('visibleRows：全部展开时列出所有节点', () => {
  const all = makeMap({ root: N('根', [N('一', [N('一一')]), N('二')]) })
  assert.deepEqual(visibleRows(all.root).map(r => r.node.text), ['根', '一', '一一', '二'])
})

const html = render(doc.root, { selectedId: doc.root.children[0].id })

test('渲染：行数与可见节点一致，是无序列表结构', () => {
  assert.match(html, /<ul[^>]*class="mm-outline-list"[^>]*role="tree"/)
  assert.equal(count(html, /<li[^>]*role="treeitem"/g), 7)
  assert.ok(!html.includes('乙一') && !html.includes('乙二') && !html.includes('乙三'), '折叠的后代不列出')
})

test('缩进随深度增加', () => {
  const pads = [...html.matchAll(/padding-left:(\d+)px/g)].map(m => Number(m[1]))
  assert.deepEqual(pads, [4, 19, 34, 49, 34, 19, 19], '深度 × 15 + 4')
})

test('折叠行的数字是被藏起来的全部后代数，不只是直接子节点', () => {
  const deep = makeMap({ root: N('根', [N('甲', [N('一', [N('一1', [N('一1a')])]), N('二')], { collapsed: true })]) })
  const html = render(deep.root)
  assert.match(html, /class="mm-outline-kids"[^>]*>4</, '一、一1、一1a、二 共 4 个')
})

test('折叠的行带子节点数，展开的行不带', () => {
  // 行上现在还有 tabindex 等属性，按「折叠行里的计数」找，不要求属性紧挨着
  const foldedRow = html.match(/<li[^>]*class="mm-outline-item is-folded"[^>]*>([\s\S]*?)<\/li>/)?.[1] || ''
  assert.ok(foldedRow.includes('乙'), '折叠的行是「乙」')
  assert.match(foldedRow, /class="mm-outline-kids" title="折叠了 3 个主题">3</, '计数与悬停提示')
  assert.ok(!html.includes('{countDescendants'), '不应出现没求值的表达式')
  assert.equal(count(html, /class="mm-outline-kids"/g), 1, '只有折叠的「乙」显示子节点数')
  assert.equal(count(html, /is-folded/g), 1)
})

test('标记图标与节点内容对应', () => {
  assert.equal(count(html, /mm-mark-note|mm-mark-link/g), 0, '大纲里不套用画布的标记类名')
  // 甲二有备注、丙有链接和优先级：共 3 个 svg 标记 + 7 个折叠箭头
  const svgs = count(html, /<svg/g)
  assert.equal(svgs, 7 + 3, '7 个行首箭头 + 3 个内容标记')
})

test('叶子节点的折叠按钮禁用；有子节点的行带展开状态', () => {
  // 没有子节点的行：甲一1、甲二、丙，共 3 个，它们的折叠按钮禁用。
  const gutters = [...html.matchAll(/<button([^>]*class="mm-outline-gutter"[^>]*)>/g)].map(m => m[1])
  assert.equal(gutters.length, 7, '每行都有一个行首按钮')
  assert.equal(gutters.filter(attrs => /disabled=""/.test(attrs)).length, 3, '叶子节点的按钮禁用')
  // 有子节点的 4 行：中心、甲、甲一、乙
  assert.equal(count(html, /aria-expanded="true"/g), 3, '展开的：中心、甲、甲一')
  assert.equal(count(html, /aria-expanded="false"/g), 1, '折叠的：乙')
})

test('每行都能用键盘聚焦（tabIndex），行首按钮不进 Tab 顺序', () => {
  const rows = [...html.matchAll(/<li([^>]*)>/g)].map(m => m[1])
  assert.equal(rows.length, 7)
  assert.ok(rows.every(attrs => /tabindex="0"/.test(attrs)), '每行 tabIndex=0')
  assert.equal(count(html, /class="mm-outline-gutter"[^>]*tabindex="-1"|tabindex="-1"[^>]*class="mm-outline-gutter"/g), 7, '行首按钮 tabIndex=-1')
})

test('选中行高亮', () => {
  assert.equal(count(html, /is-active/g), 1)
  assert.match(html, /aria-selected="true"/)
  assert.equal(count(render(doc.root), /is-active/g), 0, '不选中时没有高亮行')
})

test('分支色圆点的颜色来自 colorOf', () => {
  assert.equal(count(html, /class="mm-outline-swatch" style="background:#bd542b"/g), 7)
})

test('没有 NaN、undefined', () => {
  assert.doesNotMatch(html, /NaN|undefined|Infinity/)
})


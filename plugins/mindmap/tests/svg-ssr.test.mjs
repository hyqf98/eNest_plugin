/**
 * 思维导图 · svg 的纯逻辑与组件验证
 * 运行：node --test tests/svg-ssr.test.mjs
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

// 转译时不解析任何路径（保持原样），把产物写到源文件旁边，
// 这样组件里的相对引用（./icons.jsx、../js/edges.js）天然成立。
const jsxDir = new URL('../src/jsx/', import.meta.url)
const compile = async (name, out) => {
  const { code } = await transform(readFileSync(new URL(name, jsxDir), 'utf8'), {
    loader: 'jsx', jsx: 'automatic', format: 'esm',
  })
  // 把对 icons.jsx 的引用指向下面生成的临时产物
  writeFileSync(new URL(out, jsxDir), code.replace(/\.\/icons\.jsx/g, './icons.tmp-probe.mjs'))
}
const TMP = ['icons.tmp-probe.mjs', 'MindMapSvg.tmp-probe.mjs']
await compile('icons.jsx', TMP[0])
await compile('MindMapSvg.jsx', TMP[1])
const { MindMapSvg } = await import(pathToFileURL(new URL(TMP[1], jsxDir).pathname).href)

const N = (text, children = [], extra = {}) => ({ text, children, ...extra })
const doc = makeMap({
  root: N('中心主题', [
    N('市场', [N('竞品', [N('功能对比')]), N('价格', [], { note: '有备注' })]),
    N('技术', [N('选型', [], { link: 'https://a.b', priority: 'high' })]),
    N('运营'),
    N('财务', [N('成本'), N('收入')], { collapsed: true }),
  ]),
})
const theme = { surface: '#ffffff', text: '#292c2e', dark: false, border: 'rgba(0,0,0,.1)' }
const scene = buildScene(doc, { accent: '#bd542b', dark: false })
const count = (html, re) => (html.match(re) || []).length

const cleanup = () => { for (const f of TMP) { try { unlinkSync(new URL(f, jsxDir)) } catch { /* 已清理 */ } } }
process.on('exit', cleanup)

const html = renderToStaticMarkup(React.createElement(MindMapSvg, { scene, theme }))
test('渲染出 svg，连线与节点数量正确', () => {
  assert.match(html, /<svg[^>]*class="mm-svg"[^>]*data-layout="mindmap"/)
  // 可见节点：根 1 + 一级 4 + 市场下 2（竞品、价格）+ 竞品下 1（功能对比）+ 技术下 1（选型）= 9；连线 8。
  // 财务的两个后代被折叠，不在场景里。
  assert.equal(scene.nodes.length, 9)
  assert.equal(count(html, /class="mm-node[ "]/g), 9, '节点数')
  assert.equal(count(html, /class="mm-edge"/g), 8, '连线数')
  assert.ok(!html.includes('功能对比') === false)
  assert.ok(html.includes('成本') === false, '折叠的后代不应被画出来')
})

test('根节点与一级分支有底色，其余透明', () => {
  assert.equal(count(html, /class="mm-node is-root"/g), 1)
  // 类名后面可能还跟着 is-folded，按「含有 is-branch」数。
  assert.equal(count(html, /class="mm-node is-branch[" ]/g), 4)
  assert.equal(count(html, /class="mm-node-bg"/g), 5, '只有根与一级分支有底色块')
  assert.equal(count(html, /class="mm-node"/g), 4, '二级以下是纯文字节点（竞品、功能对比、价格、选型）')
})

test('连线颜色取自所属分支，线宽随深度递减', () => {
  const widths = [...html.matchAll(/class="mm-edge"[^>]*stroke-width="([\d.]+)"/g)].map(m => Number(m[1]))
  assert.equal(widths.length, 8)
  // 按真实深度分桶：这张图有 4 条第 1 层、3 条第 2 层、1 条第 3 层（根→功能对比那条经过两层）。
  const byDepth = { 1: [], 2: [], 3: [] }
  for (const m of html.matchAll(/data-to="([^"]+)"[^>]*stroke-width="([\d.]+)"/g)) {
    const node = scene.nodes.find(nd => nd.id === m[1])
    byDepth[node.depth].push(Number(m[2]))
  }
  // 第 1 层：市场、技术、运营、财务 = 4 条；第 2 层：竞品、价格、选型 = 3 条；第 3 层：功能对比 = 1 条。
  assert.deepEqual(byDepth[1], [2.25, 2.25, 2.25, 2.25])
  assert.deepEqual(byDepth[2], [1.5, 1.5, 1.5])
  assert.deepEqual(byDepth[3], [1.25], '第 3 层更细')
  // 四条一级连线各有自己的分支色
  const marketStroke = [...html.matchAll(/stroke="(#[0-9a-f]{6,8})"[^>]*stroke-width="2\.25"/g)].map(m => m[1])
  assert.equal(marketStroke.length, 4, '四条一级连线')
  assert.equal(new Set(marketStroke).size, 4, '四条一级连线各有自己的分支色')
})

test('文字在 foreignObject 里，带正确的字号与内边距', () => {
  assert.equal(count(html, /<foreignObject[^>]*class="mm-node-text-wrap"/g), 9)
  assert.match(html, /xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/, 'foreignObject 里的 HTML 要带 xmlns')
  assert.match(html, /font-size:19\.5px/, '根节点字号 = 13 × 1.5')
  assert.match(html, /line-height:[\d.]+px/)
  assert.ok(html.includes('中心主题') && html.includes('功能对比'))
})

test('右侧标记：备注、链接、优先级各画一个，位置在节点内', () => {
  assert.equal(count(html, /class="mm-mark mm-mark-note"/g), 1, '价格 有备注')
  assert.equal(count(html, /class="mm-mark mm-mark-link"/g), 1, '选型 有链接')
  assert.equal(count(html, /class="mm-mark mm-mark-priority"/g), 1, '选型 有优先级')
  assert.equal(count(html, /class="mm-mark mm-mark-tags"/g), 0, '这张图没有标签')
  // 选型有两个标记，标记区的平移量 = 节点宽 - 标记区宽 + 间距
  const xuan = scene.nodes.find(nd => nd.node.text === '选型')
  assert.deepEqual(xuan.markList, ['priority', 'link'])
  assert.equal(xuan.markerWidth, 2 * (11 + 3) + 2)
  assert.ok(html.includes(`translate(${xuan.w - xuan.markerWidth + 3} ${xuan.h / 2})`), '标记区贴在节点右侧')
})

test('折叠标记：只有带子节点且可见的节点才有，共 5 个', () => {
  // 根、市场、竞品、技术、财务 都有子节点 → 5 个折叠标记；运营、价格、选型 是叶子
  assert.equal(count(html, /class="mm-fold"/g), 5)
  assert.equal(count(html, /class="mm-fold-hit"/g), 5, '每个折叠标记都有放大的命中圆')
})

test('选中框包住所选节点', () => {
  const market = scene.nodes.find(nd => nd.node.text === '市场')
  const withSel = renderToStaticMarkup(React.createElement(MindMapSvg, { scene, theme, selectedId: market.id }))
  assert.equal(count(withSel, /class="mm-selection"/g), 1)
  assert.ok(withSel.includes(`x="${market.x - 3}" y="${market.y - 3}" width="${market.w + 6}" height="${market.h + 6}"`))
  // 选中的节点不存在时不画
  assert.equal(count(renderToStaticMarkup(React.createElement(MindMapSvg, { scene, theme, selectedId: 'nope' })), /mm-selection/g), 0)
})

test('高亮一组节点时其余变暗', () => {
  const ids = new Set(scene.nodes.filter(nd => nd.node.text === '市场' || nd.node.text === '竞品').map(nd => nd.id))
  const highlighted = renderToStaticMarkup(React.createElement(MindMapSvg, { scene, theme, highlightIds: ids }))
  assert.equal(count(highlighted, /is-dimmed/g), scene.nodes.length - ids.size)
  assert.equal(count(html, /is-dimmed/g), 0, '不传高亮集合时没有变暗的节点')
})

test('深色模式下底色用深色面板混色', () => {
  const dark = buildScene(doc, { accent: '#e98654', dark: true })
  const darkHtml = renderToStaticMarkup(React.createElement(MindMapSvg, { scene: dark, theme: { surface: '#1e2126', text: '#eef0f3', dark: true } }))
  assert.match(darkHtml, /class="mm-svg"/)
  assert.ok(darkHtml !== html, '深浅色渲染结果应不同')
})

test('向下展开布局同样能渲染', () => {
  const down = buildScene({ ...doc, layout: 'outline' }, { accent: '#bd542b' })
  const downHtml = renderToStaticMarkup(React.createElement(MindMapSvg, { scene: down, theme }))
  assert.match(downHtml, /data-layout="outline"/)
  assert.equal(count(downHtml, /class="mm-node[ "]/g), 9)
})

test('空白导图只画一个根节点', () => {
  const empty = buildScene(makeMap({}), { accent: '#bd542b' })
  const emptyHtml = renderToStaticMarkup(React.createElement(MindMapSvg, { scene: empty, theme }))
  assert.equal(count(emptyHtml, /class="mm-node is-root"/g), 1)
  assert.equal(count(emptyHtml, /class="mm-edge"/g), 0)
  assert.equal(count(emptyHtml, /class="mm-fold"/g), 0)
})

test('不出现 NaN、undefined 与内联样式表', () => {
  const text = html.replace(/xmlns="[^"]*"/g, '')
  assert.doesNotMatch(text, /NaN|undefined|Infinity/)
  assert.doesNotMatch(text, /<style|cssText|javascript:/)
})

for (const f of TMP) { try { unlinkSync(new URL(f, jsxDir)) } catch { /* 已清理 */ } }

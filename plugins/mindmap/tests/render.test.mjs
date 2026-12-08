/**
 * 思维导图 · render 的纯逻辑与组件验证
 * 运行：node --test tests/render.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { buildScene } from '../src/js/scene.mjs'
import { makeMap } from '../src/js/model.mjs'
import { resetFontCache } from '../src/js/measure.mjs'
import { sceneToImage, sceneToSvg, exportBounds, base64Bytes, MAX_DIM } from '../src/js/render.mjs'

resetFontCache({ context: createCanvas(8, 8).getContext('2d'), root: { getPropertyValue: () => '' } })
const N = (text, children = [], extra = {}) => ({ text, children, ...extra })
const doc = makeMap({ name: '导出测试', root: N('产品规划', [
  N('市场分析', [N('竞品调研', [N('功能对比'), N('价格区间', [], { note: '需要更新到 2026 年的数据' })]), N('用户画像', [], { tags: ['重要'] })]),
  N('技术方案', [N('架构选型', [], { link: 'https://example.com', priority: 'high' }), N('排期计划', [], { priority: 'medium' })]),
  N('运营策略'),
  N('财务预测', [N('成本'), N('收入', [N('第一年'), N('第二年')])]),
]) })
const scene = buildScene(doc, { accent: '#bd542b' })
const factory = (w, h) => createCanvas(w, h)


await test('exportBounds：范围比场景外扩，最长边不超过上限', () => {
  const b = exportBounds(scene, { scale: 2 })
  assert.ok(b.x <= scene.bounds.x && b.w >= scene.bounds.w, '外扩后包含场景')
  assert.ok(Math.max(b.w, b.h) * b.scale <= MAX_DIM + 1e-6)
  assert.equal(b.scale, 2, '没超限时用给定的缩放')
  const capped = exportBounds(scene, { scale: 2, maxDim: 400 })
  assert.ok(capped.scale < 2, '超限时自动缩小')
  assert.ok(Math.max(capped.w, capped.h) * capped.scale <= 400 + 1e-6)
})

const png = await sceneToImage(scene, { canvasFactory: factory, scale: 2 })
await test('PNG：尺寸正确、是合法 data URL', () => {
  assert.match(png.dataUrl, /^data:image\/png;base64,/)
  // 默认 maxDim 是 1600：这张图 2 倍会超过上限，所以被自动缩到 1600。
  const box = exportBounds(scene, { scale: 2, maxDim: 1600 })
  assert.equal(png.width, Math.ceil(box.w * box.scale))
  assert.equal(png.height, Math.ceil(box.h * box.scale))
  assert.equal(Math.max(png.width, png.height), 1600, '最长边正好落在上限')
  assert.ok(png.bytes > 1000, `体积应大于 1KB，实际 ${png.bytes}`)
  assert.equal(png.data.length % 4 === 0 || png.data.includes('='), true)
})

const jpeg = await sceneToImage(scene, { canvasFactory: factory, format: 'jpeg', scale: 2 })
await test('JPEG：格式正确，比 PNG 小', () => {
  assert.match(jpeg.dataUrl, /^data:image\/jpeg;base64,/)
  assert.equal(jpeg.mimeType, 'image/jpeg')
  assert.ok(jpeg.bytes < png.bytes, `JPEG ${jpeg.bytes} 应小于 PNG ${png.bytes}`)
})

await test('maxDim 限制最长边', async () => {
  const small = await sceneToImage(scene, { canvasFactory: factory, maxDim: 600 })
  assert.ok(Math.max(small.width, small.height) <= 600, `最长边 ${Math.max(small.width, small.height)} 应 ≤ 600`)
})

await test('空白导图也能导出，尺寸很小', async () => {
  const empty = buildScene(makeMap({}), { accent: '#bd542b' })
  const img = await sceneToImage(empty, { canvasFactory: factory, scale: 2 })
  assert.ok(img.width > 0 && img.height > 0)
  assert.ok(img.width < 700 && img.height < 400, `空白导图 ${img.width}×${img.height} 应很小`)
})

const svg = sceneToSvg(scene)
await test('SVG：结构完整、自包含、不含外部资源', () => {
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.match(svg, /<\/svg>\n$/)
  const w = Number(/width="(\d+)"/.exec(svg)[1]), h = Number(/height="(\d+)"/.exec(svg)[1])
  assert.equal(w, Math.ceil(exportBounds(scene).w))
  assert.equal(h, Math.ceil(exportBounds(scene).h))
  // 这张图没有折叠，全部节点都在：根 1 + 市场 5 + 技术 3 + 运营 1 + 财务 5 = 15。
  assert.equal(scene.nodes.length, 15)
  assert.equal((svg.match(/<text /g) || []).length, 15, '每个节点一个 text')
  assert.equal((svg.match(/<tspan /g) || []).length, 15, '没有折行时每节点一行')
  assert.equal(scene.edges.length, 14)
  assert.equal((svg.match(/class="edges"[\s\S]*?<\/g>/)[0].match(/<path /g) || []).length, 14, '连线数 = 节点数 - 1')
  for (const word of ['产品规划', '市场分析', '竞品调研', '功能对比', '第二年', '运营策略']) assert.ok(svg.includes(word), `应包含「${word}」`)
  assert.doesNotMatch(svg, /<script|<foreignObject|<image|url\(https?:|@import|href=/, '不应有脚本、位图或外部引用')
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/)
})

await test('SVG：文字里的特殊字符被转义', () => {
  const tricky = buildScene(makeMap({ root: N(`A&B <标签> "引号" '单引'`) }), { accent: '#bd542b' })
  const out = sceneToSvg(tricky)
  // & < > " 都被转义成实体；单引号在元素内容里不需要转义，原样保留。
  assert.ok(out.includes(`A&amp;B &lt;标签&gt; &quot;引号&quot; '单引'`), '特殊字符按 XML 规则转义')
  // 把实体还原回去应得到原文：说明转义没有丢字、没有多字。
  const decoded = /<tspan[^>]*>([^<]*)<\/tspan>/.exec(out)[1]
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  assert.equal(decoded, tricky.nodes[0].node.text, '还原后与原文逐字一致')
  assert.doesNotMatch(out, /<标签>/, '不能把用户文字当成标签解析')
})

await test('折行的文字导出为多个 tspan', () => {
  const long = buildScene(makeMap({ root: N('根', [N('这是一个非常非常长的一级分支名称'.repeat(4))]) }), { accent: '#bd542b' })
  const node = long.nodes.find(nd => nd.depth === 1)
  assert.ok(node.lines.length > 1, '长文字应折成多行')
  const out = sceneToSvg(long)
  assert.equal((out.match(/<tspan /g) || []).length, 1 + node.lines.length)
})

await test('深色主题导出', async () => {
  const dark = buildScene(doc, { accent: '#e98654', dark: true })
  const DARK = { surface: '#17191b', text: '#eef0f3', text2: '#c3c8d0', dark: true }
  const img = await sceneToImage(dark, { canvasFactory: factory, theme: DARK })
  assert.match(img.dataUrl, /^data:image\/png;base64,/)
  const out = sceneToSvg(dark, DARK)
  assert.ok(out.includes('#17191b'), 'SVG 背景是深色')
  assert.notEqual(out, svg)
})

await test('base64Bytes 估算', () => {
  // 与真实解码结果逐个对照
  for (const bytes of [Buffer.alloc(0), Buffer.from('a'), Buffer.from('ab'), Buffer.from('abc'), Buffer.from('abcd'), Buffer.alloc(257, 7)]) {
    assert.equal(base64Bytes(bytes.toString('base64')), bytes.length, `${bytes.length} 字节的 base64 长度估算`)
  }
})

// 把产物写出来，亲眼看
/* 预览图写到被忽略的验证目录（.cache/verification），不落在 tests/ 里。 */
const previewDir = new URL('../../../.cache/verification/mindmap/', import.meta.url)
mkdirSync(previewDir, { recursive: true })
writeFileSync(new URL('./render-preview.png', previewDir), Buffer.from(png.data, 'base64'))
writeFileSync(new URL('./render-preview-dark.png', previewDir), Buffer.from((await sceneToImage(buildScene(doc, { accent: '#e98654', dark: true }), { canvasFactory: factory, theme: { surface: '#17191b', text: '#eef0f3', text2: '#c3c8d0', dark: true } })).data, 'base64'))
writeFileSync(new URL('./render-preview.svg', previewDir), svg)

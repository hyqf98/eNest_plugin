/**
 * 思维导图 · scene 的纯逻辑与组件验证
 * 运行：node --test tests/scene.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildScene, sceneStats, branchTint, deepen, SCENE_PADDING } from '../src/js/scene.mjs'
import { makeMap } from '../src/js/model.mjs'
import { resetFontCache } from '../src/js/measure.mjs'
import { parseHex, contrastRatio, rgbToOklch } from '../src/js/palette.mjs'
import { edgePath } from '../src/js/edges.js'

// 真实字宽
const { createCanvas } = await import('@napi-rs/canvas')
resetFontCache({ context: createCanvas(8, 8).getContext('2d'), root: { getPropertyValue: () => '' } })

const N = (text, children = [], extra = {}) => ({ text, children, ...extra })

const doc = makeMap({
  name: '测试', layout: 'mindmap',
  root: N('中心主题', [
    N('市场分析', [N('竞品调研', [N('功能对比'), N('价格区间', [], { note: '备注内容' })]), N('用户画像', [], { tags: ['重要'] })], { collapsed: false }),
    N('技术方案', [N('架构选型', [], { link: 'https://example.com' }), N('排期计划', [], { priority: 'high' })]),
    N('运营策略'),
    N('财务预测', [N('成本'), N('收入', [N('第一年')])], { collapsed: true }),
  ]),
})
const scene = buildScene(doc, { accent: '#bd542b', dark: false })

test('空白导图：只有一个根节点，范围有限且为正', () => {
  const empty = buildScene(makeMap({}), { accent: '#bd542b' })
  assert.equal(empty.nodes.length, 1)
  assert.equal(empty.edges.length, 0)
  const b = empty.bounds
  assert.ok(b.w > 0 && b.h > 0 && Number.isFinite(b.x) && Number.isFinite(b.y))
  assert.ok(b.w < 600 && b.h < 200, `空白首屏的范围应很小，实际 ${b.w}×${b.h}`)
  assert.equal(empty.nodes[0].depth, 0)
})

test('节点与连线数量：折叠的子树不在场景里', () => {
  // 可见：根 1 + 一级 4 + 市场下 2 + 竞品下 2 + 技术下 2 = 11；财务的 3 个后代被折叠。
  assert.equal(scene.nodes.length, 11)
  assert.equal(scene.edges.length, 10, '每个非根节点一条连线')
  assert.ok(scene.nodes.every(nd => !['成本', '收入', '第一年'].includes(nd.node.text)))
})

test('每个节点都带坐标、尺寸、行与颜色', () => {
  for (const nd of scene.nodes) {
    for (const key of ['x', 'y', 'w', 'h', 'fontSize', 'lineHeight', 'padX', 'padY']) assert.ok(Number.isFinite(nd[key]), `${nd.node.text}.${key} 应为有限数`)
    assert.ok(nd.w > 0 && nd.h > 0)
    assert.ok(Array.isArray(nd.lines) && nd.lines.length >= 1)
    assert.match(nd.color, /^#[0-9a-f]{6}$/)
    // 根节点没有方向；其余节点的方向取决于布局方式。
    if (nd.depth === 0) assert.equal(nd.side, null)
    else assert.ok(['right', 'left', 'down'].includes(nd.side), `${nd.node.text} 的方向应是 right/left/down，实际 ${nd.side}`)
    assert.ok(nd.flags && typeof nd.flags.fold === 'boolean', '节点应有 flags.fold')
    assert.ok(Array.isArray(nd.markList), '节点应有 markList 数组')
  }
})

test('场景范围包住所有节点，并留出边距', () => {
  const { bounds } = scene
  for (const nd of scene.nodes) {
    assert.ok(nd.x >= bounds.x - 1e-6 && nd.y >= bounds.y - 1e-6, `${nd.node.text} 的左上角应在范围外沿之内`)
    assert.ok(nd.x + nd.w <= bounds.x + bounds.w + 1e-6 && nd.y + nd.h <= bounds.y + bounds.h + 1e-6, `${nd.node.text} 的右下角应在范围外沿之内`)
  }
  // 外沿到最靠边的节点应正好是 SCENE_PADDING
  const minX = Math.min(...scene.nodes.map(nd => nd.x))
  assert.ok(Math.abs(minX - bounds.x - SCENE_PADDING) < 1e-6)
})

test('分支色：同一一级分支的整棵子树同色，不同分支不同色', () => {
  const byText = text => scene.nodes.find(nd => nd.node.text === text)
  const market = byText('市场分析').color
  assert.equal(byText('竞品调研').color, market, '子孙继承一级分支的色')
  assert.equal(byText('价格区间').color, market)
  const tech = byText('技术方案').color
  assert.equal(byText('排期计划').color, tech)
  assert.notEqual(market, tech, '不同一级分支颜色不同')
  // 根节点色块单独一档明度：与第 0 个分支色同色相，但更沉，好让白字有足够对比度。
  assert.equal(byText('中心主题').color, scene.rootColor, '根节点用单独的 rootColor')
  assert.notEqual(scene.rootColor, scene.colors[0], '根色块不等于第 0 个分支色')
  assert.ok(Math.abs(rgbToOklch(parseHex(scene.rootColor)).H - rgbToOklch(parseHex(scene.colors[0])).H) < 1.5, '与第 0 个分支色同色相')
  assert.ok(rgbToOklch(parseHex(scene.rootColor)).L < rgbToOklch(parseHex(scene.colors[0])).L, '根色块比分支色更沉')
})

test('分支色跟随强调色变化', () => {
  const copper = buildScene(doc, { accent: '#bd542b' }).colors
  const blue = buildScene(doc, { accent: '#2563eb' }).colors
  const teal = buildScene(doc, { accent: '#0d9488' }).colors
  assert.notDeepEqual(copper, blue)
  assert.notDeepEqual(copper, teal)
  // 第 0 个分支色的色相 ≈ 强调色的色相
  const hueGap = (a, b) => { const d = Math.abs(rgbToOklch(parseHex(a)).H - rgbToOklch(parseHex(b)).H); return Math.min(d, 360 - d) }
  assert.ok(hueGap('#2563eb', blue[0]) < 1.5, `蓝色强调色下第 0 分支色相偏差 ${hueGap('#2563eb', blue[0]).toFixed(2)}°`)
})

test('根节点文字：浅色与深色模式下都用白字，对比度达标', () => {
  // 这是看预览图发现的问题：深色下根色块偏亮时只能配纯黑文字，在深色主题里很突兀。
  for (const dark of [false, true]) {
    for (const accent of ['#bd542b', '#e98654', '#2563eb', '#0d9488', '#7a1fa2', '#c8d600', '#111111', '#f5f0e6']) {
      const s = buildScene(makeMap({}), { accent, dark })
      const root = s.nodes[0]
      assert.equal(root.ink, '#ffffff', `强调色 ${accent} 深色=${dark} 下根节点应用白字，实际 ${root.ink}`)
      const ratio = contrastRatio(parseHex(root.ink), parseHex(root.color))
      assert.ok(ratio >= 4.5, `强调色 ${accent} 深色=${dark} 下根节点文字对比度 ${ratio.toFixed(2)} 应 ≥ 4.5`)
    }
  }
})

test('深色模式下分支色更亮', () => {
  const light = buildScene(doc, { accent: '#bd542b', dark: false }).colors.map(c => rgbToOklch(parseHex(c)).L)
  const dark = buildScene(doc, { accent: '#e98654', dark: true }).colors.map(c => rgbToOklch(parseHex(c)).L)
  const avg = list => list.reduce((a, b) => a + b, 0) / list.length
  assert.ok(avg(dark) > avg(light) + 0.12, `深色平均明度 ${avg(dark).toFixed(3)} 应明显高于浅色 ${avg(light).toFixed(3)}`)
})

test('根节点上的文字与色块对比度可读', () => {
  const root = scene.nodes[0]
  const ratio = contrastRatio(parseHex(root.ink), parseHex(root.color))
  assert.ok(ratio >= 4.5, `根节点文字对比度 ${ratio.toFixed(2)} 应 ≥ 4.5`)
  for (const dark of [false, true]) {
    for (const accent of ['#bd542b', '#2563eb', '#0d9488', '#111111', '#f0e6d2']) {
      const r = buildScene(makeMap({}), { accent, dark }).nodes[0]
      assert.ok(contrastRatio(parseHex(r.ink), parseHex(r.color)) >= 4.5, `强调色 ${accent} 深色=${dark} 下根节点文字对比度不足`)
    }
  }
})

test('标记位：折叠、备注、链接、优先级、标签各自正确', () => {
  const byText = text => scene.nodes.find(nd => nd.node.text === text)
  assert.equal(byText('财务预测').flags.fold, true)
  assert.equal(byText('财务预测').node.collapsed, true)
  assert.equal(byText('运营策略').flags.fold, false, '叶子节点没有折叠标记')
  assert.equal(byText('价格区间').flags.note, true)
  assert.equal(byText('架构选型').flags.link, true)
  assert.equal(byText('排期计划').flags.priority, true)
  assert.equal(byText('用户画像').flags.tags, true)
  assert.equal(byText('竞品调研').flags.note, false)
  // 右侧要画的图标与 flags 一致
  assert.deepEqual(byText('价格区间').markList, ['note'])
  assert.deepEqual(byText('运营策略').markList, [])
})

test('连线：每条都有合法路径、起点在父节点边缘', () => {
  const byId = new Map(scene.nodes.map(nd => [nd.id, nd]))
  for (const e of scene.edges) {
    const d = edgePath(e.geo)
    assert.match(d, /^M[\d.-]+ [\d.-]+C/)
    const parent = byId.get(e.from), child = byId.get(e.to)
    assert.ok(parent && child)
    assert.equal(child.parentId, e.from)
    if (child.side === 'right') assert.ok(Math.abs(e.geo.x0 - (parent.x + parent.w)) < 1e-6 && Math.abs(e.geo.x1 - child.x) < 1e-6)
    if (child.side === 'left') assert.ok(Math.abs(e.geo.x0 - parent.x) < 1e-6 && Math.abs(e.geo.x1 - (child.x + child.w)) < 1e-6)
  }
})

test('向下展开布局同样可用', () => {
  const down = buildScene({ ...doc, layout: 'outline' }, { accent: '#bd542b' })
  assert.equal(down.layout, 'outline')
  assert.equal(down.nodes.length, 11)
  assert.ok(down.nodes.filter(nd => nd.depth > 0).every(nd => nd.side === 'down'))
  // 根在顶上：根的 y 是所有节点里最小的
  const minY = Math.min(...down.nodes.map(nd => nd.y))
  assert.equal(down.nodes[0].y, minY)
})

test('sceneStats：总数、可见数、最大深度', () => {
  // 全部节点：根 1 + 市场 5 + 技术 3 + 运营 1 + 财务 4 = 14；可见 11。
  const s = sceneStats(doc)
  assert.equal(s.total, 14)
  assert.equal(s.visible, 11)
  assert.equal(s.maxDepth, 3, '根 → 市场 → 竞品调研 → 功能对比 是第 3 层')
  assert.equal(s.withNote, 1)
  assert.equal(s.withLink, 1)
  assert.equal(sceneStats(makeMap({})).total, 1)
  assert.equal(sceneStats(makeMap({})).maxDepth, 0)
})

test('折叠后最大深度不缩水', () => {
  const deep = makeMap({ root: N('根', [N('一', [N('二', [N('三', [N('四')])])])]) })
  const before = sceneStats(deep).maxDepth
  deep.root.children[0].collapsed = true
  assert.equal(sceneStats(deep).maxDepth, before, '折叠不应改变「这张图有几层」')
  assert.equal(sceneStats(deep).visible, 2, '折叠后只剩根和那个一级分支')
})

test('branchTint 与 deepen', () => {
  const tint = branchTint('#bd542b', '#ffffff', 0.14)
  assert.match(tint, /^#[0-9a-f]{6}$/)
  assert.ok(contrastRatio(parseHex(tint), parseHex('#ffffff')) < contrastRatio(parseHex('#bd542b'), parseHex('#ffffff')), '淡色比原色更接近背景')
  assert.equal(branchTint('#000000', '#ffffff', 0), '#ffffff', '混合比例为 0 时就是背景色')
  // deepen：浅色模式变暗、深色模式变亮
  const base = parseHex('#bd542b')
  assert.ok(rgbToOklch(parseHex(deepen('#bd542b', false))).L < rgbToOklch(base).L)
  assert.ok(rgbToOklch(parseHex(deepen('#e98654', true))).L > rgbToOklch(parseHex('#e98654')).L)
})

test('自定义 measure 时不读字体与画布（导出、测试可用）', () => {
  const flat = buildScene(doc, { accent: '#bd542b', measure: () => ({ w: 80, h: 20, lines: ['x'], fontSize: 12, padX: 4, padY: 2, lineHeight: 16, markerWidth: 0 }) })
  assert.ok(flat.nodes.every(nd => nd.w === 80 && nd.h === 20))
})


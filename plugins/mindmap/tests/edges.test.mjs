/**
 * 思维导图 · edges 的纯逻辑与组件验证
 * 运行：node --test tests/edges.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { edgeWidth, edgeGeometry, edgePath, buildEdges, boundsOf } from '../src/js/edges.js'
import { layoutMindmap, layoutOutline } from '../src/js/layout.mjs'

const near = (a, b) => Math.abs(a - b) < 1e-9

test('线宽随深度递减', () => {
  assert.equal(edgeWidth(0), 3)
  assert.equal(edgeWidth(1), 2.25)
  assert.equal(edgeWidth(2), 1.5)
  assert.equal(edgeWidth(9), 1.25, '超出范围沿用最后一个')
  for (let d = 1; d < 9; d += 1) assert.ok(edgeWidth(d) <= edgeWidth(d - 1))
})

test('向右的连线：贴父右边缘与子左边缘，两端切线水平', () => {
  const parent = { x: 0, y: 0, w: 100, h: 40 }
  const child = { x: 160, y: 80, w: 80, h: 30 }
  const g = edgeGeometry(parent, child, 'right')
  assert.ok(near(g.x0, 100) && near(g.y0, 20), '起点在父节点右边缘中点')
  assert.ok(near(g.x1, 160) && near(g.y1, 95), '终点在子节点左边缘中点')
  assert.ok(near(g.c1y, g.y0) && near(g.c2y, g.y1), '两个控制点与各自端点等高 → 两端切线水平')
  assert.ok(g.c1x > g.x0 && g.c2x < g.x1, '控制点朝对方拉开')
})

test('向左的连线：镜像', () => {
  const parent = { x: 0, y: 0, w: 100, h: 40 }
  const child = { x: -240, y: 80, w: 80, h: 30 }
  const g = edgeGeometry(parent, child, 'left')
  assert.ok(near(g.x0, 0) && near(g.y0, 20), '起点在父节点左边缘')
  assert.ok(near(g.x1, -160) && near(g.y1, 95), '终点在子节点右边缘')
  assert.ok(near(g.c1y, g.y0) && near(g.c2y, g.y1))
  assert.ok(g.c1x < g.x0 && g.c2x > g.x1, '控制点朝对方拉开（向左）')
})

test('向下的连线：贴父下边缘与子上边缘，两端切线竖直', () => {
  const parent = { x: 0, y: 0, w: 100, h: 40 }
  const child = { x: 160, y: 120, w: 80, h: 30 }
  const g = edgeGeometry(parent, child, 'down')
  assert.ok(near(g.x0, 50) && near(g.y0, 40), '起点在父节点下边缘中点')
  assert.ok(near(g.x1, 200) && near(g.y1, 120), '终点在子节点上边缘中点')
  assert.ok(near(g.c1x, g.x0) && near(g.c2x, g.x1), '控制点与各自端点等横坐标 → 两端切线竖直')
  assert.ok(g.c1y > g.y0 && g.c2y < g.y1)
})

test('间距很近时控制点仍有最小弯曲量，不会变成直线戳出去', () => {
  const parent = { x: 0, y: 0, w: 100, h: 40 }
  const child = { x: 104, y: 2, w: 80, h: 30 }
  const g = edgeGeometry(parent, child, 'right')
  assert.ok(g.c1x - g.x0 >= 18 - 1e-9 && g.x1 - g.c2x >= 18 - 1e-9)
})

test('edgePath 输出合法的 SVG 路径', () => {
  const g = edgeGeometry({ x: 0, y: 0, w: 100, h: 40 }, { x: 160.333, y: 80, w: 80, h: 30 }, 'right')
  const d = edgePath(g)
  assert.match(d, /^M[\d.-]+ [\d.-]+C[\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+$/)
  assert.ok(!d.includes('NaN') && !d.includes('Infinity'))
  // 数值保留两位小数，避免浮点噪声把路径撑长。
  assert.ok(d.length < 120, `路径应保持精简，实际 ${d.length} 个字符`)
})

const N = (id, text, children = [], collapsed = false) => ({ id, text, children, collapsed })
const fixed = () => ({ w: 100, h: 30 })

test('buildEdges：横向导图每条连线的方向与父子关系正确', () => {
  const root = N('r', '根', [N('a', '甲', [N('a1', '甲一')]), N('b', '乙', [N('b1', '乙一')]), N('c', '丙')])
  const { nodes } = layoutMindmap(root, fixed)
  const edges = buildEdges(nodes)
  // 可见节点：r a a1 b b1 c 共 6 个 → 5 条连线（每个非根节点一条）。
  assert.equal(nodes.length, 6)
  assert.equal(edges.length, 5, '每个非根节点一条连线')
  const byId = new Map(nodes.map(nd => [nd.id, nd]))
  for (const e of edges) {
    const parent = byId.get(e.from), child = byId.get(e.to)
    assert.equal(child.parentId, e.from, `${e.to} 的父节点应是 ${e.from}`)
    assert.equal(child.side, parent.side ?? child.side)
    if (e.to === 'a1') assert.equal(e.from, 'a')
    if (e.to === 'b1') assert.equal(e.from, 'b')
  }
  // 一级分支两侧都有
  assert.ok(nodes.some(nd => nd.side === 'right' && nd.depth === 1))
  assert.ok(nodes.some(nd => nd.side === 'left' && nd.depth === 1))
})

test('buildEdges：折叠的子树不产生连线', () => {
  const root = N('r', '根', [N('a', '甲', [N('a1', '甲一'), N('a2', '甲二')], true), N('b', '乙')])
  const { nodes } = layoutMindmap(root, fixed)
  const edges = buildEdges(nodes)
  assert.equal(nodes.length, 3, '折叠的后代不在结果里')
  assert.equal(edges.length, 2)
  assert.ok(edges.every(e => e.to !== 'a1' && e.to !== 'a2'))
})

test('buildEdges：向下展开全部是 down', () => {
  const root = N('r', '根', [N('a', '甲', [N('a1', '甲一')]), N('b', '乙')])
  const { nodes } = layoutOutline(root, fixed)
  const edges = buildEdges(nodes)
  assert.equal(edges.length, 3)
  assert.ok(nodes.filter(nd => nd.depth > 0).every(nd => nd.side === 'down'))
  for (const e of edges) {
    const g = e.geo
    assert.ok(near(g.c1x, g.x0) && near(g.c2x, g.x1), '向下的连线两端切线竖直')
  }
})

test('buildEdges：没有 side 字段时按相对位置推断，仍能画出', () => {
  const nodes = [
    { id: 'r', node: N('r', '根'), parentId: null, depth: 0, x: -50, y: -15, w: 100, h: 30 },
    { id: 'a', node: N('a', '甲'), parentId: 'r', depth: 1, x: 100, y: -15, w: 100, h: 30 },
    { id: 'b', node: N('b', '乙'), parentId: 'r', depth: 1, x: -200, y: -15, w: 100, h: 30 },
  ]
  const edges = buildEdges(nodes)
  assert.equal(edges.length, 2)
  assert.ok(edges.find(e => e.to === 'a').geo.x0 > 0, '右边的分支连线从父节点右侧出发')
  assert.ok(edges.find(e => e.to === 'b').geo.x0 < 0, '左边的分支连线从父节点左侧出发')
})

test('boundsOf：包围盒与留白', () => {
  assert.equal(boundsOf([]), null)
  // 两个盒子：x 从 -5 到 10（宽 15），y 从 0 到 34（高 34）；四周各留 10。
  const b = boundsOf([{ x: 0, y: 0, w: 10, h: 20 }, { x: -5, y: 30, w: 4, h: 4 }], 10)
  assert.deepEqual(b, { x: -15, y: -10, w: 35, h: 54 })
})


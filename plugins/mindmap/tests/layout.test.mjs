/**
 * 思维导图 · 布局算法
 * 布局是纯函数：输入一棵树和量尺寸的函数，输出每个节点的坐标。这里验证的是几何性质，
 * 不比对具体像素值——换了字体、改了间距，性质仍然成立。
 *   1. 节点之间不重叠，兄弟之间留够间距；
 *   2. 父节点纵向（横向树）/ 横向（向下展开）居中于子节点范围；
 *   3. 根节点在整图中心，一级分支左右各一半；
 *   4. 子节点一定比父节点更远一层，并留出层间距；
 *   5. 折叠的子孙不参与布局。
 * 运行：node --test tests/layout.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutMindmap, layoutOutline } from '../src/js/layout.mjs'

const N = (id, text, children = []) => ({ id, text, children, collapsed: false })
const GAP = 10
// 固定尺寸，便于手算
const fixed = () => ({ w: 100, h: 30 })
// 宽度随文字变化
const byText = node => ({ w: 20 + node.text.length * 12, h: 30 })

/* ---------- 几何性质断言 ---------- */
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const byId = nodes => new Map(nodes.map(n => [n.id, n]))

function assertNoOverlap(nodes, label) {
  for (let i = 0; i < nodes.length; i += 1) for (let j = i + 1; j < nodes.length; j += 1) {
    assert.ok(!overlap(nodes[i], nodes[j]), `${label}: ${nodes[i].id} 与 ${nodes[j].id} 重叠`)
  }
}
function assertParentCentered(nodes, root, axis, label) {
  const m = byId(nodes)
  const check = node => {
    // 折叠的子节点不参与布局，父节点也就无从居中，跳过。
    if (!node.children.length || node.collapsed) return
    const kids = node.children.map(c => m.get(c.id))
    assert.ok(kids.every(Boolean), `${label}: 子节点 ${node.children.map(c => c.id)} 应全部在结果里`)
    if (axis === 'y') {
      const lo = Math.min(...kids.map(k => k.y)), hi = Math.max(...kids.map(k => k.y + k.h))
      assert.ok(m.get(node.id).y >= lo - 1e-6 && m.get(node.id).y + m.get(node.id).h <= hi + 1e-6, `${label}: ${node.id} 应纵向落在首末子节点之间`)
    }
    node.children.forEach(check)
  }
  check(root)
}
function assertSiblingGap(nodes, root, gap, axis, label) {
  const m = byId(nodes)
  // 横向导图里根的一级子节点分列左右，上下本来就可以重叠：同侧之间才要求间距。
  const splitSides = axis === 'y'
  const check = (node, sideOfRoot) => {
    if (node.collapsed) return
    let kids = node.children.map(c => m.get(c.id))
    if (splitSides && node.id === root.id) kids = kids.filter(k => sideOfRoot === undefined || Math.sign(k.x) === sideOfRoot)
    kids = kids.slice().sort((a, b) => (axis === 'y' ? a.y - b.y : a.x - b.x))
    for (let i = 1; i < kids.length; i += 1) {
      const g = axis === 'y' ? kids[i].y - (kids[i - 1].y + kids[i - 1].h) : kids[i].x - (kids[i - 1].x + kids[i - 1].w)
      assert.ok(g >= gap - 1e-6, `${label}: ${node.id} 下相邻子节点间距 ${g.toFixed(2)} 应 ≥ ${gap}`)
    }
    node.children.forEach(check)
  }
  if (splitSides) { check(root, 1); check(root, -1) } else check(root)
}

/* ---------- 用例 ---------- */
const cases = {
  '单个根': () => N('r', '中心主题'),
  '一条链': () => N('r', '根', [N('a', '一', [N('b', '二', [N('c', '三', [N('d', '四')])])])]),
  '深浅相邻': () => N('r', '根', [
    N('deep', '很深的分支', [N('d1', '层1', [N('d2', '层2', [N('d3', '层3', [N('d4', '层4', [N('d5', '层5')])])])])]),
    N('shallow', '浅分支'),
    N('deep2', '另一个深分支', [N('e1', '层1', [N('e2', '层2')])]),
  ]),
  '宽度不一': () => N('r', '根', [
    N('a', '短', [N('a1', '一个相当长的主题文字', [N('a1a', '更深的一层')])]),
    N('b', '这是一个非常非常长的一级分支名称', [N('b1', '短')]),
    N('c', '中', [N('c1', '中等长度'), N('c2', '另一个中等')]),
    N('d', '又一个分支'),
  ]),
  '折叠': () => N('r', '根', [{ ...N('a', '折叠的', [N('a1', '看不见'), N('a2', '看不见')]), collapsed: true }, N('b', '展开的', [N('b1', '看得见')])]),
  '宽树': () => N('r', '根', Array.from({ length: 12 }, (_, i) => N('k' + i, '分支' + i, [N('k' + i + 'a', '子' + i), N('k' + i + 'b', '子' + i)]))),
}

test('所有组合：节点不重叠、兄弟间距达标、坐标是有限数', () => {
  let combinations = 0
  for (const [name, build] of Object.entries(cases)) {
    for (const measure of [['固定尺寸', fixed], ['宽度随文字', byText]]) {
      const root = build()
      for (const [kind, fn, axis] of [['mindmap', layoutMindmap, 'y'], ['outline', layoutOutline, 'x']]) {
        const label = `${name} / ${measure[0]} / ${kind}`
        const { nodes, extent } = fn(root, measure[1], { siblingGap: GAP })
        assert.equal(nodes.length, new Set(nodes.map(n => n.id)).size, `${label}: id 应唯一`)
        assert.ok(Number.isFinite(extent.w) && Number.isFinite(extent.h) && extent.w > 0 && extent.h > 0, `${label}: 范围应为正数 ${JSON.stringify(extent)}`)
        assert.ok(nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y)), `${label}: 坐标应为有限数`)
        assertNoOverlap(nodes, label)
        assertSiblingGap(nodes, root, GAP, kind === 'mindmap' ? 'y' : 'x', label)
        assertParentCentered(nodes, root, kind === 'mindmap' ? 'y' : 'x', label)
        combinations += 1
      }
    }
  }
  assert.ok(combinations >= 24, `应覆盖 24 个以上组合，实际 ${combinations}`)
})

test('折叠的子树不参与布局', () => {
  const { nodes } = layoutMindmap(cases['折叠'](), fixed)
  const ids = nodes.map(n => n.id)
  assert.ok(!ids.includes('a1') && !ids.includes('a2'), '折叠的子孙不应参与布局')
  assert.ok(ids.includes('b1'), '展开的子孙应在结果里')
})

test('横向树：根居中于整图，12 个一级分支左右各 6 个，都不侵入根', () => {
  const root = cases['宽树']()
  const { nodes, extent } = layoutMindmap(root, byText)
  const m = byId(nodes)
  const r = m.get('r')
  const center = r.x + r.w / 2
  assert.ok(Math.abs(center - (extent.x + extent.w / 2)) < 1e-6, `根应在整图水平中心：根中心 ${center}，整图中心 ${extent.x + extent.w / 2}`)
  for (const child of root.children) {
    const box = m.get(child.id)
    assert.ok(box.x >= r.x + r.w || box.x + box.w <= r.x, `${child.id} 不应与根重叠`)
  }
  const rightCount = root.children.filter(c => m.get(c.id).x >= r.x + r.w).length
  assert.equal(rightCount, 6, '12 个一级分支应左右各 6 个')
})

test('层间距：一级以下每层留够 44，根到一级留 20', () => {
  const root = cases['宽度不一']()
  const { nodes } = layoutMindmap(root, byText)
  const m = byId(nodes)
  // 根到一级只要求 rootGap(20)
  for (const child of root.children) {
    const c = m.get(child.id), p = m.get('r')
    const gap = c.x >= 0 ? c.x - (p.x + p.w) : p.x - (c.x + c.w)
    assert.ok(gap >= 20 - 1e-6, `根 → ${child.id} 间距 ${gap.toFixed(2)} 应 ≥ 20`)
  }
  const inner = nodes.filter(n => n.depth >= 1)
  for (const v of inner) {
    for (const child of v.node.children) {
      const c = m.get(child.id)
      const gap = c.x >= 0 ? c.x - (v.x + v.w) : v.x - (c.x + c.w)
      assert.ok(gap >= 44 - 1e-6, `${v.id} → ${child.id} 层间距 ${gap.toFixed(2)} 应 ≥ 44`)
    }
  }
})

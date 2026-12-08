/**
 * 思维导图 · model 的纯逻辑与组件验证
 * 运行：node --test tests/model.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  makeNode, normalizeTree, makeMap, normalizeIndex, isValidMap, findPath, findNode, depthOf,
  branchOf, countNodes, flattenTree, updateNode, insertNodes, removeNode, reorderChild, moveNode,
} from '../src/js/model.mjs'

const T = (id, text, children = []) => ({ id, text, note: '', link: '', tags: [], priority: 'none', collapsed: false, children, createdAt: 'x' })
//        root
//      /  |   \
//     a   b    c
//   / \        \
//  a1  a2      c1
const raw = T('root', '中心', [T('a', 'A', [T('a1', 'A1'), T('a2', 'A2')]), T('b', 'B'), T('c', 'C', [T('c1', 'C1')])])
const tree = normalizeTree(raw, { keepId: true, date: 'now' })

test('归一化保留 id、不吞子树', () => {
  assert.equal(tree.id, 'root')
  assert.deepEqual(tree.children.map(c => c.id), ['a', 'b', 'c'])
  assert.equal(tree.children[0].children[1].text, 'A2')
})
test('countNodes / flattenTree', () => {
  assert.equal(countNodes(tree), 7)
  assert.equal(flattenTree(tree).length, 7)
})
test('findPath 返回根到目标的链', () => {
  assert.deepEqual(findPath(tree, 'a2').map(x => x.id), ['root', 'a', 'a2'])
  assert.equal(findPath(tree, 'zzz'), null)
  assert.equal(depthOf(tree, 'a2'), 2)
  assert.equal(depthOf(tree, 'zzz'), -1)
})
test('branchOf', () => {
  assert.equal(branchOf(tree, 'a2'), 'a')
  assert.equal(branchOf(tree, 'a'), 'a')
  assert.equal(branchOf(tree, 'root'), 'root')
})
test('updateNode 改字段，未改子树保持引用', () => {
  const next = updateNode(tree, 'b', b => ({ ...b, text: 'B2' }))
  assert.equal(next.children[1].text, 'B2')
  assert.equal(next.children[0], tree.children[0], 'a 子树应保持原引用')
  assert.equal(tree.children[1].text, 'B', '原树不应被改动')
  assert.equal(updateNode(tree, 'zzz', x => x), null)
})
test('removeNode 移除整棵子树', () => {
  const r = removeNode(tree, 'a')
  assert.deepEqual(r.root.children.map(c => c.id), ['b', 'c'])
  assert.equal(r.removed.id, 'a')
  assert.equal(countNodes(r.root), 4)
  assert.equal(removeNode(tree, 'root'), null, '根不可删')
  assert.equal(removeNode(tree, 'zzz'), null)
  assert.deepEqual(tree.children.map(c => c.id), ['a', 'b', 'c'], '原树不应被改动')
})
test('insertNodes 追加与指定位置', () => {
  const node = makeNode({ text: 'N' })
  const appended = insertNodes(tree, 'b', [node])
  assert.equal(appended.children[1].children.length, 1)
  const at0 = insertNodes(tree, 'a', [node], 0)
  assert.equal(at0.children[0].children[0].text, 'N')
  const over = insertNodes(tree, 'a', [node], 99)
  assert.equal(over.children[0].children.length, 3)
  assert.equal(insertNodes(tree, 'zzz', [node]), null)
})
test('reorderChild', () => {
  const next = reorderChild(tree, 'root', 0, 2)
  assert.deepEqual(next.children.map(c => c.id), ['b', 'c', 'a'])
  assert.equal(reorderChild(tree, 'root', 0, 9), null, '越界返回 null')
  assert.equal(reorderChild(tree, 'root', 1, 1), null, '原位不动返回 null')
})
test('moveNode 跨分支移动', () => {
  const next = moveNode(tree, 'a1', 'c')
  assert.deepEqual(next.children[2].children.map(c => c.id), ['c1', 'a1'])
  assert.deepEqual(next.children[0].children.map(c => c.id), ['a2'])
})
test('moveNode 移到根下指定位置', () => {
  const next = moveNode(tree, 'c1', 'root', 0)
  assert.deepEqual(next.children.map(c => c.id), ['c1', 'a', 'b', 'c'])
})
test('moveNode 新父节点在自身子树内 → 拒绝', () => {
  assert.equal(moveNode(tree, 'a', 'a1'), null)
  assert.equal(moveNode(tree, 'a', 'a'), null)
  assert.equal(moveNode(tree, 'root', 'a'), null)
})
test('归一化：非法链接丢弃、标签去重截断、超长文字截断', () => {
  const node = normalizeTree({ text: 'x'.repeat(600), link: 'javascript:alert(1)', tags: ['a', 'a', ' ', 'b'], priority: 'urgent', children: 'not-array' })
  assert.equal(node.text.length, 500)
  assert.equal(node.link, '')
  assert.deepEqual(node.tags, ['a', 'b'])
  assert.equal(node.priority, 'none')
  assert.deepEqual(node.children, [])
})
test('归一化：节点上限截断', () => {
  const big = normalizeTree({ text: 'r', children: Array.from({ length: 6000 }, (_, i) => ({ text: 'c' + i })) })
  assert.equal(countNodes(big), 5000)
})
test('makeMap 默认根与布局', () => {
  const map = makeMap({})
  assert.equal(map.root.text, '中心主题')
  assert.equal(map.layout, 'mindmap')
  assert.equal(map.name, '未命名导图')
  assert.equal(makeMap({ layout: 'bogus' }).layout, 'mindmap')
  assert.equal(makeMap({ layout: 'outline' }).layout, 'outline')
})
test('isValidMap', () => {
  assert.equal(isValidMap(makeMap({})), true)
  assert.equal(isValidMap({ id: 'x', name: 'n', root: { text: 'r' } }), false, 'children 缺失')
  assert.equal(isValidMap(null), false)
})
test('normalizeIndex', () => {
  const idx = normalizeIndex({ maps: [{ id: 'a', name: 'A' }, { id: 'a', name: 'dup' }, { name: 'no-id' }, 'junk'], activeId: 'zzz' })
  assert.deepEqual(idx.maps.map(m => m.id), ['a'])
  assert.equal(idx.activeId, 'a', '活动 id 无效时回落到第一个')
  assert.deepEqual(normalizeIndex(null), { maps: [], activeId: null })
})

/**
 * 思维导图 · store 的纯逻辑与组件验证
 * 运行：node --test tests/store.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore, MAP_LIMIT } from '../src/js/store.mjs'
import { INDEX_KEY, docKey, NODE_LIMIT } from '../src/js/model.mjs'


/* 内存版存储：模拟真实语义——不存在的键 get 返回 null，commit 原子写入，可注入失败。 */
function fakeStorage(seed = {}) {
  const data = structuredClone(seed)
  const calls = []
  let failNext = 0
  return {
    data, calls,
    failNextCommits(count) { failNext = count },
    async get(key) { return key in data ? structuredClone(data[key]) : null },
    async commit(operations) {
      calls.push(structuredClone(operations))
      if (failNext > 0) { failNext -= 1; throw new Error('storage quota exceeded') }
      for (const op of operations) { if (op.op === 'set') data[op.key] = structuredClone(op.value); else delete data[op.key] }
      return { commitId: 'c', committedAt: 1, committedKeys: operations.length }
    },
  }
}
const hooksOf = () => { const h = { errors: [], saves: [], logs: [] }; return { h, hooks: { onLoadError: m => h.errors.push(m), onSaveError: e => h.saves.push(e), log: (l, m) => h.logs.push([l, m]) } } }
const docIds = s => Object.keys(s.data).filter(k => k.startsWith('mindmap.doc.') && !k.includes('.backup.'))
const N = (text, children = []) => ({ text, children })
const settle = () => new Promise(r => setTimeout(r, 0))

await test('首次使用：建一张空白导图并落盘', async () => {
  const s = fakeStorage(); const { hooks } = hooksOf()
  const store = createStore(s, hooks)
  assert.equal(await store.load(), true)
  assert.equal(store.listMaps().length, 1)
  assert.equal(store.active.root.text, '中心主题')
  assert.equal(store.active.root.children.length, 0, '首屏是空白画布')
  assert.deepEqual(Object.keys(s.data).sort(), [INDEX_KEY, docKey(store.active.id)].sort())
  assert.equal(s.calls.length, 1, '文档与索引应在同一次提交里')
})

await test('再次载入：读回原来的导图', async () => {
  const a = fakeStorage(); const store = createStore(a)
  await store.load()
  const id = store.active.id
  store.addNode(store.active.root.id, { text: '分支一' })
  store.renameMap(id, '我的导图')
  await settle()
  // 用同一份存储重新打开，相当于重启应用
  const reopened = createStore({ get: async k => (k in a.data ? structuredClone(a.data[k]) : null) })
  await reopened.load()
  assert.equal(reopened.active.id, id)
  assert.equal(reopened.active.name, '我的导图')
  assert.equal(reopened.active.root.children[0].text, '分支一')
})

await test('读索引失败：停止写入，不覆盖任何东西', async () => {
  const s = fakeStorage({ [INDEX_KEY]: { maps: [], activeId: null } })
  const before = structuredClone(s.data)
  const broken = { get: async () => { throw new Error('disk io error') }, commit: s.commit }
  const { h, hooks } = hooksOf()
  const store = createStore(broken, hooks)
  assert.equal(await store.load(), false)
  assert.equal(store.blocked, true)
  assert.equal(h.errors.length, 1)
  assert.match(h.errors[0], /读取本地数据失败/)
  assert.throws(() => store.renameMap('x', 'y'), /载入失败/)
  assert.deepEqual(s.data, before, '存储内容不应被改动')
})

await test('读失败后：每一个变更入口都拒绝写入，存储不被改动', async () => {
  // 先正常建好一张带内容的导图，再让「读文档」失败，模拟数据损坏。
  const s = fakeStorage(); const seed = createStore(s); await seed.load()
  const id = seed.active.id
  seed.applyOutline('# 根\n## 甲\n### 甲一\n## 乙')
  await settle()
  const before = structuredClone(s.data)
  const broken = { get: async key => { if (key === docKey(id)) throw new Error('read error'); return key in before ? structuredClone(before[key]) : null }, commit: s.commit }
  const store = createStore(broken); await store.load()
  assert.equal(store.blocked, true)
  const root = 'n0', child = 'n1'
  const attempts = [
    () => store.renameMap(id, 'x'),
    () => store.setLayout(id, 'outline'),
    () => store.addNode(root, { text: 'x' }),
    () => store.updateNode(root, { text: 'x' }),
    () => store.deleteNode(child),
    () => store.reorderChild(root, 0, 1),
    () => store.moveNode(child, root),
    () => store.applyOutline('# x'),
    () => store.replaceRoot(N('x')),
    () => store.setAllCollapsed(true),
    () => store.createMap({ name: 'x' }),
    () => store.setActive(id),
    () => store.deleteMap(id),
  ]
  for (const attempt of attempts) {
    await assert.rejects(async () => attempt(), /载入失败/)
  }
  assert.deepEqual(s.data, before, '所有写入都被拦下，存储一字未改')
  assert.equal(await store.undo(), false, '撤销栈是空的')
})

await test('文档读失败：同样停止写入', async () => {
  const s = fakeStorage(); const first = createStore(s); await first.load()
  const id = first.active.id
  await settle()
  const saved = structuredClone(s.data)
  const broken = { get: async key => { if (key === docKey(id)) throw new Error('boom'); return key in saved ? structuredClone(saved[key]) : null } }
  const { h, hooks } = hooksOf()
  const store = createStore(broken, hooks)
  assert.equal(await store.load(), false)
  assert.equal(store.blocked, true)
  assert.equal(h.errors.length, 1)
})

await test('格式异常：先备份原数据，再重建为空白', async () => {
  const s = fakeStorage(); const first = createStore(s); await first.load()
  const id = first.active.id
  await settle()
  // 把文档改坏，并让索引里的 nodeCount 与实际对不上
  s.data[docKey(id)] = { id, name: '坏数据', root: { text: '没有 children 字段' } }
  const { h, hooks } = hooksOf()
  const store = createStore(s, hooks)
  assert.equal(await store.load(), true)
  assert.equal(store.blocked, false)
  const backups = Object.keys(s.data).filter(k => k.includes('.backup.'))
  assert.equal(backups.length, 1, '原数据应备份到独立键')
  assert.deepEqual(s.data[backups[0]], { id, name: '坏数据', root: { text: '没有 children 字段' } }, '备份的应是原样的坏数据')
  assert.equal(store.active.id, id, '沿用原来的导图 id')
  assert.equal(store.active.root.text, '中心主题')
  assert.equal(store.active.name, '坏数据', '名字保留')
})

await test('格式异常且备份也失败：停止载入', async () => {
  const s = fakeStorage()
  s.data[INDEX_KEY] = { maps: [{ id: 'm1', name: 'x', updatedAt: 't', nodeCount: 1 }], activeId: 'm1' }
  s.data[docKey('m1')] = { bad: true }
  const before = structuredClone(s.data)
  s.failNextCommits(1)
  const { h, hooks } = hooksOf()
  const store = createStore(s, hooks)
  assert.equal(await store.load(), false)
  assert.equal(store.blocked, true)
  assert.match(h.errors[0], /备份失败/)
  assert.deepEqual(s.data, before, '失败的提交不应改动存储')
})

await test('索引里有但文档读不到：从列表移除并记日志', async () => {
  const s = fakeStorage()
  s.data[INDEX_KEY] = { maps: [{ id: 'm1', name: '在', updatedAt: 't', nodeCount: 1 }, { id: 'm2', name: '丢了', updatedAt: 't', nodeCount: 1 }], activeId: 'm1' }
  s.data[docKey('m1')] = { id: 'm1', name: '在', layout: 'mindmap', createdAt: 't', updatedAt: 't', root: N('根') }
  const { h, hooks } = hooksOf()
  const store = createStore(s, hooks)
  await store.load()
  assert.deepEqual(store.listMaps().map(m => m.id), ['m1'])
  assert.ok(h.logs.some(([level, msg]) => level === 'warn' && /m2/.test(msg)))
  assert.equal(store.index.activeId, 'm1')
})

await test('新建导图：落盘、设为活动、可撤销', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const firstId = store.active.id
  const doc = await store.createMap({ name: '第二张' })
  assert.equal(store.listMaps().length, 2)
  assert.equal(store.active.id, doc.id)
  assert.equal(store.active.name, '第二张')
  await settle()
  assert.deepEqual(docIds(s).sort(), [docKey(firstId), docKey(doc.id)].sort())
  assert.equal(s.data[INDEX_KEY].activeId, doc.id)
  assert.equal(store.canUndo(), true, '新建应进撤销栈')
  assert.equal(await store.undo(), true)
  assert.equal(store.listMaps().length, 1, '撤销新建后导图被移除')
  assert.equal(store.active.id, firstId, '活动导图回到原来那张')
  await settle()
  assert.deepEqual(docIds(s), [docKey(firstId)], '磁盘上也应移除')
  assert.equal(await store.redo(), true)
  assert.equal(store.listMaps().length, 2)
  assert.equal(store.active.id, doc.id)
})

await test('新建时 activate=false 不切换活动导图', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const firstId = store.active.id
  await store.createMap({ name: '背景建图', activate: false })
  assert.equal(store.active.id, firstId)
})

await test('新建时可直接带一棵子树', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const doc = await store.createMap({ name: '带内容', root: N('中心', [N('甲', [N('甲一')]), N('乙')]) })
  assert.equal(doc.root.text, '中心')
  assert.deepEqual(doc.root.children.map(c => c.text), ['甲', '乙'])
  assert.equal(doc.root.children[0].children[0].text, '甲一')
})

await test('删除导图：进撤销栈，撤销后完整回到删除前', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const a = store.active.id
  // createMap 默认把新建的设为活动导图，所以删除之前活动的是 b。
  const b = (await store.createMap({ name: 'B' })).id
  assert.equal(store.index.activeId, b)
  await store.deleteMap(a)
  assert.equal(store.listMaps().length, 1)
  assert.equal(store.active.id, b)
  await settle()
  assert.deepEqual(docIds(s), [docKey(b)])
  assert.equal(await store.undo(), true)
  assert.equal(store.listMaps().length, 2, '被删的导图回来了')
  assert.equal(store.active.id, b, '活动导图保持为删除前的那张')
  assert.equal(store.active.name, 'B')
  await settle()
  assert.deepEqual(docIds(s).sort(), [docKey(a), docKey(b)].sort())
  assert.equal(s.data[INDEX_KEY].activeId, b, '磁盘上的索引也回到删除前')
  assert.equal(await store.redo(), true)
  assert.equal(store.listMaps().length, 1)
  assert.equal(store.active.id, b)
})

await test('删除非活动导图：撤销后两张都在、活动导图不变', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const a = store.active.id
  const b = (await store.createMap({ name: 'B' })).id
  await store.deleteMap(a)
  assert.equal(store.active.id, b, '删的不是活动导图，活动导图不变')
  await store.undo()
  assert.equal(store.listMaps().length, 2)
  assert.equal(store.active.id, b)
})

await test('最后一张导图不能删', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  await assert.rejects(() => store.deleteMap(store.active.id), /至少保留一张/)
})

await test('加节点：默认追加到末尾，可指定位置，可带子树', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  const a = store.addNode(root, { text: '甲' }).root.children[0]
  const b = store.addNode(root, { text: '乙' }).root.children[1]
  const c = store.addNode(root, { text: '丙', index: 0 }).root.children[0]
  assert.deepEqual([c, a, b].map(x => x.text), ['丙', '甲', '乙'])
  const withTree = store.addNode(a.id, { text: '带子树', children: [N('孙一'), N('孙二', [N('重孙')])] })
  const added = withTree.root.children[1].children[0]
  assert.deepEqual(added.children.map(x => x.text), ['孙一', '孙二'])
  assert.equal(added.children[1].children[0].text, '重孙')
  assert.throws(() => store.addNode('不存在', { text: 'x' }), /节点不存在/)
})

await test('改节点：只改给出的字段，子树保留', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  const a = store.addNode(root, { text: '原标题', note: '原备注' }).root.children[0]
  store.addNode(a.id, { text: '孩子' })
  const next = store.updateNode(a.id, { text: '新标题', priority: 'high', tags: ['x', 'x', 'y'] }).root.children[0]
  assert.equal(next.text, '新标题')
  assert.equal(next.note, '原备注', '没给出的字段不变')
  assert.equal(next.priority, 'high')
  assert.deepEqual(next.tags, ['x', 'y'], '标签去重')
  assert.equal(next.children.length, 1)
  assert.equal(next.children[0].text, '孩子')
  assert.throws(() => store.updateNode(a.id, {}), /至少提供/)
  assert.throws(() => store.updateNode(a.id, { color: 'red' }), /至少提供/)
  store.updateNode(a.id, { link: 'javascript:alert(1)' })
  assert.equal(store.getDoc().root.children[0].link, '', '非法链接被丢弃')
})

await test('删节点：连带子树；中心主题不能删', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  const a = store.addNode(root, { text: '甲', children: [N('子')] }).root.children[0]
  assert.equal(store.deleteNode(a.id).root.children.length, 0)
  assert.throws(() => store.deleteNode(root), /中心主题不能删除/)
  assert.throws(() => store.deleteNode('不存在'), /节点不存在/)
})

await test('移动节点：换父节点、调整顺序、防成环', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  const a = store.addNode(root, { text: '甲', children: [N('a1'), N('a2')] }).root.children[0]
  const b = store.addNode(root, { text: '乙', children: [N('b1')] }).root.children[1]
  let doc = store.moveNode(a.children[0].id, b.id, { index: 0 })
  assert.deepEqual(doc.root.children[1].children.map(x => x.text), ['a1', 'b1'])
  doc = store.moveNode(a.id, root, { index: 1 })
  assert.deepEqual(doc.root.children.map(x => x.text), ['乙', '甲'])
  const deep = store.getDoc().root.children[1].children[0]
  assert.throws(() => store.moveNode(a.id, deep.id), /不能把节点移到它自己或它的子节点下/)
  assert.throws(() => store.moveNode(root, a.id), /中心主题不能移动/)
  doc = store.reorderChild(root, 0, 1)
  assert.deepEqual(doc.root.children.map(x => x.text), ['甲', '乙'])
  assert.throws(() => store.reorderChild(root, 0, 9), /位置超出范围/)
})

await test('大纲写入：replace 与 append', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  let doc = store.applyOutline('# 计划\n## 市场\n### 竞品\n## 技术')
  assert.equal(doc.root.text, '计划')
  assert.deepEqual(doc.root.children.map(x => x.text), ['市场', '技术'])
  const market = doc.root.children[0]
  doc = store.applyOutline('- 细分一\n  - 细分二', { mode: 'append', parentId: market.id })
  assert.deepEqual(doc.root.children[0].children.map(x => x.text), ['竞品', '细分一'])
  assert.equal(doc.root.children[0].children[1].children[0].text, '细分二')
  assert.throws(() => store.applyOutline('   '), /无法识别/)
  assert.throws(() => store.applyOutline('# x', { mode: 'bogus' }), /mode 只支持/)
})

await test('整图折叠与展开：叶子不带折叠标记', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  store.applyOutline('# 根\n## 甲\n### 甲一\n## 乙')
  let doc = store.setAllCollapsed(true)
  assert.equal(doc.root.collapsed, true)
  assert.equal(doc.root.children[0].collapsed, true)
  assert.equal(doc.root.children[0].children[0].collapsed, false, '叶子不应折叠')
  assert.equal(doc.root.children[1].collapsed, false, '叶子不应折叠')
  doc = store.setAllCollapsed(false)
  assert.equal(doc.root.collapsed, false)
  assert.equal(doc.root.children[0].collapsed, false)
})

await test('撤销与重做：多步、栈深封顶、新操作清空重做栈', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  assert.equal(await store.undo(), false, '空栈无可撤销')
  store.addNode(root, { text: '一' })
  store.addNode(root, { text: '二' })
  store.updateNode(root, { text: '改名' })
  assert.equal(store.active.root.children.length, 2)
  await store.undo(); assert.equal(store.active.root.text, '中心主题')
  await store.undo(); assert.equal(store.active.root.children.length, 1)
  await store.undo(); assert.equal(store.active.root.children.length, 0)
  assert.equal(await store.undo(), false)
  assert.equal(await store.redo(), true); assert.equal(store.active.root.children.length, 1)
  store.addNode(root, { text: '新操作' })
  assert.equal(store.canRedo(), false, '新操作应清空重做栈')
  assert.equal(await store.redo(), false)
  for (let i = 0; i < 70; i += 1) store.addNode(root, { text: 'n' + i })
  assert.equal(store.history.undo.length, 60, '撤销栈封顶 60')
})

await test('落盘失败：通知界面、写日志，内存里保留新值', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const { h, hooks } = hooksOf()
  const store2 = createStore(s, hooks); await store2.load()
  s.failNextCommits(1)
  store2.addNode(store2.active.root.id, { text: '会保存失败' })
  await settle()
  assert.equal(h.saves.length, 1)
  assert.match(h.saves[0].message, /quota/)
  assert.ok(h.logs.some(([level]) => level === 'error'))
  assert.equal(store2.active.root.children[0].text, '会保存失败', '内存保留新值')
  // 存储恢复后，下一次变更会把最新的文档整体写回去
  store2.addNode(store2.active.root.id, { text: '再来一个' })
  await settle()
  assert.equal(s.data[docKey(store2.active.id)].root.children.length, 2, '后续写入带上之前的修改')
})

await test('连续变更按顺序落盘，后一次包含前一次的结果', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  store.addNode(root, { text: '一' })
  store.addNode(root, { text: '二' })
  store.addNode(root, { text: '三' })
  await settle()
  assert.equal(s.data[docKey(store.active.id)].root.children.length, 3)
  assert.equal(s.data[INDEX_KEY].maps[0].nodeCount, 4, '索引里的节点数是最新的')
})

await test('节点上限', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const root = store.active.root.id
  const big = N('大', Array.from({ length: NODE_LIMIT }, () => N('子')))
  assert.throws(() => store.addNode(root, { text: 'x', children: [big] }), /不能超过/)
})

await test('导图数量上限', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  for (let i = store.listMaps().length; i < MAP_LIMIT; i += 1) await store.createMap({ name: 'm' + i })
  await assert.rejects(() => store.createMap({ name: '超了' }), /不能超过 300/)
})

await test('变更通知：提交、撤销重做、新建、切换活动导图各发一次，原因可区分', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  const seen = []
  const off = store.subscribe(reason => seen.push(reason))
  store.addNode(store.active.root.id, { text: '一' })
  assert.deepEqual(seen, ['commit'], '提交发 commit')
  seen.length = 0
  await store.undo(); await store.redo()
  assert.deepEqual(seen, ['history', 'history'], '撤销重做发 history')
  seen.length = 0
  await store.createMap({ name: '新图', activate: false })
  assert.deepEqual(seen, ['commit', 'maps'], '新建既提交了文档又改了索引')
  seen.length = 0
  await store.setActive(store.active.id === store.listMaps()[0].id ? store.listMaps()[1].id : store.listMaps()[0].id)
  assert.deepEqual(seen, ['maps'], '切换活动导图只发 maps，不算内容修改')
  // 取消订阅后不再收到
  off(); seen.length = 0
  store.addNode(store.active.root.id, { text: '二' })
  assert.deepEqual(seen, [], '取消订阅后没有通知')
})

await test('变更通知：订阅方抛错不影响数据层，也不影响其它订阅方', async () => {
  const s = fakeStorage(); const store = createStore(s); await store.load()
  let good = 0
  store.subscribe(() => { throw new Error('订阅方出错了') })
  store.subscribe(() => { good += 1 })
  const doc = store.addNode(store.active.root.id, { text: '一' })
  assert.equal(doc.root.children.length, 1, '数据层的改动照常完成')
  assert.equal(good, 1, '另一个订阅方照常收到')
  assert.equal(typeof store.subscribe(null), 'function', '传入非函数时返回空的取消函数，不抛错')
})


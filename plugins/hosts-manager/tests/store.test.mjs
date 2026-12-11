/**
 * Hosts 管理 · 数据模型与存储层
 * 运行：node --test tests/store.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore, COMMON_ID, STORAGE_KEY, SYSTEM_ID } from '../src/js/store.js'
import { composeContent, makeEmptyState, normalizeState, starterContent, validateName, NAME_MAX } from '../src/js/model.js'

/* 内存版存储：不传适配器时 store 自己有一份，这里提供一份可检查落盘内容的。 */
function fakeStorage(seed = {}) {
  const data = structuredClone(seed)
  let failNext = 0
  return {
    data,
    failNextSaves(count) { failNext = count },
    async get(key) { return key in data ? structuredClone(data[key]) : null },
    async set(key, value) {
      if (failNext > 0) { failNext -= 1; throw new Error('storage quota exceeded') }
      data[key] = structuredClone(value)
      return true
    },
    async flush() { return true },
  }
}

/* ---------------- 内容拼接 ---------------- */

test('公共在上、环境在下，中间空一行，结尾一个换行', () => {
  assert.equal(composeContent('# 公共\n10.0.0.1 a.com', '# 环境\n127.0.0.1 b.com'), '# 公共\n10.0.0.1 a.com\n\n# 环境\n127.0.0.1 b.com\n')
})

test('只有一段有内容时不留空行', () => {
  assert.equal(composeContent('', '127.0.0.1 b.com'), '127.0.0.1 b.com\n')
  assert.equal(composeContent('10.0.0.1 a.com', ''), '10.0.0.1 a.com\n')
})

test('两段都空时得到空串，不产生只有一个换行的文件', () => {
  assert.equal(composeContent('', ''), '')
  assert.equal(composeContent('\n\n', '  \n'), '')
})

test('拼接时去掉两段结尾的空白，中间内容原样保留', () => {
  assert.equal(composeContent('a\n\n\n', 'b\n  '), 'a\n\nb\n')
})

/* ---------------- 名字校验 ---------------- */

test('名字不能为空', () => {
  assert.equal(validateName('', []), '名字不能为空')
  assert.equal(validateName('   ', []), '名字不能为空')
  assert.equal(validateName(null, []), '名字不能为空')
})

test('名字不能超长', () => {
  assert.equal(validateName('a'.repeat(NAME_MAX), []), '')
  assert.equal(validateName('a'.repeat(NAME_MAX + 1), []), `名字不能超过 ${NAME_MAX} 个字符`)
})

test('名字不能换行', () => {
  assert.equal(validateName('开发\n环境', []), '名字不能换行')
})

test('不许和其他环境重名，改名时不算自己', () => {
  const environments = [{ id: 'a', name: '开发' }, { id: 'b', name: '测试' }]
  assert.equal(validateName('开发', environments), '已经有同名环境')
  assert.equal(validateName('开发', environments, 'a'), '')
  assert.equal(validateName('测试', environments, 'a'), '已经有同名环境')
  assert.equal(validateName(' 生产 ', environments), '')
})

/* ---------------- 载入时修正坏数据 ---------------- */

test('丢弃 null 条目和重复 id，内容不是字符串时置空', () => {
  const fixed = normalizeState({ environments: [null, { id: 'a', name: 'A', content: 1 }, { id: 'a', name: '重复' }, { id: 'b', name: 'B', content: 'ok' }] })
  assert.equal(fixed.environments.length, 2)
  assert.deepEqual(fixed.environments.map(item => item.name), ['A', 'B'])
  assert.deepEqual(fixed.environments.map(item => item.content), ['', 'ok'])
})

test('生效环境指向不存在的 id 时清空，避免界面显示一个已删除的环境在生效', () => {
  assert.equal(normalizeState({ environments: [{ id: 'a', name: 'A' }], switchedTo: '不存在' }).switchedTo, null)
  assert.equal(normalizeState({ environments: [{ id: 'a', name: 'A' }], switchedTo: 'a' }).switchedTo, 'a')
})

test('完全没有数据时得到空状态', () => {
  assert.deepEqual(normalizeState(null), makeEmptyState())
  assert.deepEqual(normalizeState('不是对象'), makeEmptyState())
})

test('没有 id 的条目补一个 id', () => {
  const fixed = normalizeState({ environments: [{ name: 'A' }, { name: 'B' }] })
  assert.equal(fixed.environments.length, 2)
  assert.notEqual(fixed.environments[0].id, fixed.environments[1].id)
})

/* ---------------- 存储 ---------------- */

test('第一次打开是空列表，查看项落在「系统当前」', async () => {
  const store = createStore(fakeStorage())
  assert.equal(await store.load(), true)
  assert.equal(store.ready, true)
  assert.equal(store.selected, SYSTEM_ID)
  assert.deepEqual(store.data.environments, [])
})

test('新建环境：带两行注释，成为当前查看项，落盘到固定的键', async () => {
  const storage = fakeStorage()
  const store = createStore(storage)
  await store.load()
  const created = await store.createEnvironment('开发环境')
  assert.equal(created.name, '开发环境')
  assert.equal(created.content, starterContent('开发环境'))
  assert.equal(created.content, '# 开发环境\n# 127.0.0.1  example.com\n')
  assert.equal(store.selected, created.id)
  assert.equal(storage.data[STORAGE_KEY].environments.length, 1)
})

test('重名环境建不了', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  await store.createEnvironment('开发')
  await assert.rejects(() => store.createEnvironment('开发'), /同名/)
  assert.equal(store.data.environments.length, 1)
})

test('连着新建两个，查看项是后建的那个', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const first = await store.createEnvironment('一')
  const second = await store.createEnvironment('二')
  assert.notEqual(store.selected, first.id)
  assert.equal(store.selected, second.id)
})

test('改名：校验重名，改名后内容不变', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  await store.createEnvironment('测试')
  await store.saveContent(dev.id, '127.0.0.1 dev')
  await assert.rejects(() => store.renameEnvironment(dev.id, '测试'), /同名/)
  await store.renameEnvironment(dev.id, ' 开发环境 ')
  assert.equal(store.environment(dev.id).name, '开发环境')
  assert.equal(store.environment(dev.id).content, '127.0.0.1 dev')
})

test('切换生效环境不改变当前查看项', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  const test = await store.createEnvironment('测试')
  await store.markSwitched(dev.id)
  assert.equal(store.data.switchedTo, dev.id)
  assert.equal(store.selected, test.id, '查看项还是最后建的那个')
})

test('要写进系统的内容是「公共 + 该环境」，不是当前查看的环境', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  const test = await store.createEnvironment('测试')
  await store.saveContent(COMMON_ID, '10.0.0.1 inner')
  await store.saveContent(dev.id, '127.0.0.1 dev')
  await store.saveContent(test.id, '127.0.0.2 test')
  assert.equal(store.contentFor(dev.id), '10.0.0.1 inner\n\n127.0.0.1 dev\n')
  assert.equal(store.contentFor(test.id), '10.0.0.1 inner\n\n127.0.0.2 test\n')
})

test('删除当前查看的环境后，查看项落到剩下的第一个', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  await store.createEnvironment('测试')
  await store.deleteEnvironment(dev.id)
  assert.equal(store.selected, store.data.environments[0].id)
})

test('删光环境后查看项回到「系统当前」', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  await store.deleteEnvironment(dev.id)
  assert.equal(store.selected, SYSTEM_ID)
  assert.deepEqual(store.data.environments, [])
})

test('删掉的是生效中的环境时，不再认它为生效环境', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  await store.markSwitched(dev.id)
  await store.deleteEnvironment(dev.id)
  assert.equal(store.data.switchedTo, null)
})

test('删掉的不是生效环境时，生效环境不变', async () => {
  const store = createStore(fakeStorage())
  await store.load()
  const dev = await store.createEnvironment('开发')
  const test = await store.createEnvironment('测试')
  await store.markSwitched(dev.id)
  await store.deleteEnvironment(test.id)
  assert.equal(store.data.switchedTo, dev.id)
})

test('数据能存下来并在重新打开后读回', async () => {
  const storage = fakeStorage()
  const first = createStore(storage)
  await first.load()
  const dev = await first.createEnvironment('开发')
  await first.saveContent(COMMON_ID, '10.0.0.1 inner')
  await first.saveContent(dev.id, '127.0.0.1 dev')
  await first.markSwitched(dev.id)

  const second = createStore(storage)
  await second.load()
  assert.equal(second.data.environments.length, 1)
  assert.equal(second.data.environments[0].name, '开发')
  assert.equal(second.data.switchedTo, dev.id)
  assert.equal(second.contentFor(dev.id), '10.0.0.1 inner\n\n127.0.0.1 dev\n')
})

test('读存储失败时拒绝一切写入，不覆盖原有数据', async () => {
  const storage = fakeStorage()
  storage.get = async () => { throw new Error('disk error') }
  const errors = []
  const store = createStore(storage, { onLoadError: message => errors.push(message) })
  assert.equal(await store.load(), false)
  assert.equal(store.blocked, true)
  assert.equal(store.ready, false)
  assert.equal(errors.length, 1)
  await assert.rejects(() => store.createEnvironment('开发'), /载入失败/)
  assert.equal(storage.data[STORAGE_KEY], undefined)
})

test('保存失败不丢内存里的改动，并通知界面', async () => {
  const storage = fakeStorage()
  const store = createStore(storage, { onSaveError: () => {} })
  const errors = []
  const failing = createStore(storage, { onSaveError: error => errors.push(error) })
  await failing.load()
  storage.failNextSaves(1)
  await failing.createEnvironment('开发')
  assert.equal(failing.data.environments.length, 1, '内存里还在')
  assert.equal(errors.length, 1)
  assert.equal(store.data.environments.length, 0)
})

test('订阅者在每次变更后收到通知', async () => {
  const store = createStore(fakeStorage())
  const reasons = []
  store.subscribe(reason => reasons.push(reason))
  await store.load()
  const dev = await store.createEnvironment('开发')
  await store.saveContent(dev.id, 'x')
  await store.markSwitched(dev.id)
  await store.renameEnvironment(dev.id, '新名')
  await store.deleteEnvironment(dev.id)
  assert.deepEqual(reasons, ['load', 'create', 'save', 'switch', 'rename', 'delete'])
})

test('两次紧挨着的保存按顺序落盘，后一次不会先完成', async () => {
  const storage = fakeStorage()
  const store = createStore(storage)
  await store.load()
  const dev = await store.createEnvironment('开发')
  await Promise.all([store.saveContent(dev.id, '第一次'), store.saveContent(dev.id, '第二次')])
  assert.equal(storage.data[STORAGE_KEY].environments[0].content, '第二次')
})

/**
 * 思维导图 · context-menu 的纯逻辑与组件验证
 * 运行：node --test tests/context-menu.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildContextMenu } from '../src/js/contextMenu.js'
import { resolveShortcut } from '../src/js/shortcuts.js'

const keysOf = items => items.filter(i => !i.sep).map(i => i.key)
const sel = { hasSelection: true, canUndo: true, canRedo: true }

test('没有选中节点：在空白处右键', () => {
  const items = buildContextMenu()
  assert.deepEqual(keysOf(items), ['addChild', 'paste', 'fit', 'selectAll', 'export', 'import'])
  const paste = items.find(i => i.key === 'paste')
  assert.equal(paste.disabled, true, '剪贴板为空时粘贴禁用')
  assert.equal(buildContextMenu({ hasClipboard: true }).find(i => i.key === 'paste').disabled, false)
  assert.equal(items.find(i => i.key === 'addChild').label, '新建一级主题', '没有选中节点时说明挂在中心主题下')
  // 分隔符不在开头也不在结尾，且不连续
  const seq = items.map(i => Boolean(i.sep))
  assert.equal(seq[0], false); assert.equal(seq[seq.length - 1], false)
  for (let i = 1; i < seq.length; i += 1) assert.ok(!(seq[i] && seq[i - 1]), '分隔符不应连续')
})

test('选中的是普通节点', () => {
  const items = buildContextMenu({ hasSelection: true, canFold: true, folded: false, hasClipboard: true })
  assert.deepEqual(keysOf(items), ['addChild', 'addSibling', 'edit', 'toggleFold', 'cut', 'copy', 'paste', 'delete'])
  assert.equal(items.find(i => i.key === 'addChild').label, '新建子主题')
  assert.equal(items.find(i => i.key === 'toggleFold').label, '折叠', '未折叠时给「折叠」')
  assert.equal(items.find(i => i.key === 'delete').danger, true, '删除是危险操作')
})

test('折叠的节点给「展开」', () => {
  assert.equal(buildContextMenu({ hasSelection: true, canFold: true, folded: true }).find(i => i.key === 'toggleFold').label, '展开')
})

test('叶子节点没有折叠项', () => {
  const items = buildContextMenu({ hasSelection: true, canFold: false })
  assert.ok(!keysOf(items).includes('toggleFold'))
})

test('选中的是中心主题：不能建同级、不能删除', () => {
  const items = buildContextMenu({ hasSelection: true, isRoot: true, canFold: true })
  const by = Object.fromEntries(items.filter(i => !i.sep).map(i => [i.key, i]))
  assert.equal(by.addChild.label, '新建一级主题')
  assert.equal(by.addSibling.disabled, true, '中心主题没有同级')
  assert.equal(by.delete.disabled, true, '中心主题不能删')
})

test('每个菜单项的 key 在同一个菜单里唯一', () => {
  for (const opts of [{}, { hasSelection: true }, { hasSelection: true, isRoot: true, canFold: true }, { hasSelection: true, canFold: true, folded: true, hasClipboard: true }]) {
    const keys = keysOf(buildContextMenu(opts))
    assert.equal(new Set(keys).size, keys.length, `key 应唯一：${keys}`)
  }
})

test('菜单项里写的快捷键提示，与快捷键规则表对得上', () => {
  // 提示里写了按键的条目，按那个键必须真的触发同一个动作（或对应的动作）
  const all = [{}, { hasSelection: true, canFold: true, folded: false }, { hasSelection: true, isRoot: false }]
    .flatMap(opts => buildContextMenu(opts)).filter(i => i.hint && !i.disabled)
  const macKey = hint => ({ 'Tab': 'Tab', 'Enter': 'Enter', 'F2': 'F2', 'Space': ' ', 'Del': 'Delete' }[hint])
  for (const item of all) {
    if (macKey(item.hint)) {
      const action = resolveShortcut({ key: macKey(item.hint), metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }, sel)
      assert.equal(action, item.key, `「${item.label}」提示 ${item.hint}，按下去应触发 ${item.key}，实际 ${action}`)
    } else if (item.hint === '⌘0') {
      assert.equal(resolveShortcut({ key: '0', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, sel), item.key)
    } else if (item.hint === '⌘A') {
      assert.equal(resolveShortcut({ key: 'a', metaKey: true, ctrlKey: false, shiftKey: false, altKey: false }, sel), item.key)
    } else assert.fail(`未知的快捷键提示：${item.hint}`)
  }
  assert.ok(all.length >= 5, '应有若干带提示的条目')
})


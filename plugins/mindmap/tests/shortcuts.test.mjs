/**
 * 思维导图 · shortcuts 的纯逻辑与组件验证
 * 运行：node --test tests/shortcuts.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveShortcut, isTypingTarget, shortcutHints } from '../src/js/shortcuts.js'
import { setupDom } from './dom-env.mjs'
const env = await setupDom()

const key = (k, over = {}) => ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, defaultPrevented: false, ...over })
const sel = { hasSelection: true, canUndo: true, canRedo: true }

await test('编辑类：Tab 加子主题、回车加同级、F2 编辑、空格折叠、删除', () => {
  assert.equal(resolveShortcut(key('Tab'), sel), 'addChild')
  assert.equal(resolveShortcut(key('Enter'), sel), 'addSibling')
  assert.equal(resolveShortcut(key('F2'), sel), 'edit')
  assert.equal(resolveShortcut(key(' '), sel), 'toggleFold')
  assert.equal(resolveShortcut(key('Delete'), sel), 'delete')
  assert.equal(resolveShortcut(key('Backspace'), sel), 'delete')
})

await test('没有选中节点时：只有 Tab 触发（落在中心主题上），其余编辑类按键不触发', () => {
  const none = { hasSelection: false, canUndo: false, canRedo: false }
  // 空白导图的引导写着「按 Tab 新建子主题」，没有选中节点时它必须能用。
  assert.equal(resolveShortcut(key('Tab'), none), 'addChild')
  for (const k of ['Enter', 'F2', ' ', 'Delete', 'Backspace']) assert.equal(resolveShortcut(key(k), none), null, `${k} 需要一个选中的节点，不应触发`)
})

await test('撤销重做：⌘Z、⇧⌘Z、⌘Y，栈空时不触发', () => {
  assert.equal(resolveShortcut(key('z', { metaKey: true }), sel), 'undo')
  assert.equal(resolveShortcut(key('z', { ctrlKey: true }), sel), 'undo', 'Windows 用 Ctrl')
  assert.equal(resolveShortcut(key('z', { metaKey: true, shiftKey: true }), sel), 'redo')
  assert.equal(resolveShortcut(key('y', { metaKey: true }), sel), 'redo')
  assert.equal(resolveShortcut(key('Z', { metaKey: true }), sel), 'undo', '大小写都认')
  assert.equal(resolveShortcut(key('z', { metaKey: true }), { hasSelection: true, canUndo: false }), null, '没有可撤销的不触发')
  assert.equal(resolveShortcut(key('z', { metaKey: true, shiftKey: true }), { hasSelection: true, canRedo: false }), null)
  assert.equal(resolveShortcut(key('y', { metaKey: true }), { hasSelection: true, canRedo: false }), null)
})

await test('带修饰键的：搜索、全选、适配、放大、缩小', () => {
  assert.equal(resolveShortcut(key('f', { metaKey: true }), sel), 'search')
  assert.equal(resolveShortcut(key('a', { metaKey: true }), sel), 'selectAll')
  assert.equal(resolveShortcut(key('0', { metaKey: true }), sel), 'fit')
  assert.equal(resolveShortcut(key('=', { metaKey: true }), sel), 'zoomIn')
  assert.equal(resolveShortcut(key('+', { metaKey: true }), sel), 'zoomIn')
  assert.equal(resolveShortcut(key('-', { metaKey: true }), sel), 'zoomOut')
})

await test('方向键：四个方向移动选择，不带修饰键', () => {
  assert.equal(resolveShortcut(key('ArrowUp'), sel), 'selectUp')
  assert.equal(resolveShortcut(key('ArrowDown'), sel), 'selectDown')
  assert.equal(resolveShortcut(key('ArrowLeft'), sel), 'selectLeft')
  assert.equal(resolveShortcut(key('ArrowRight'), sel), 'selectRight')
  assert.equal(resolveShortcut(key('ArrowLeft'), { hasSelection: false }), 'selectLeft', '没有选中也能按方向键（App 会先落到根）')
  assert.equal(resolveShortcut(key('ArrowUp', { shiftKey: true }), sel), 'selectUp', 'Shift 不改变方向键的含义')
})

await test('Escape 归到这里', () => {
  assert.equal(resolveShortcut(key('Escape'), sel), 'escape')
})

await test('编辑文字时：回车确认、Esc 取消，其余交给输入框', () => {
  const editing = { ...sel, editing: true }
  assert.equal(resolveShortcut(key('Enter'), editing), 'commitEdit')
  assert.equal(resolveShortcut(key('Escape'), editing), 'cancelEdit')
  assert.equal(resolveShortcut(key('Enter', { shiftKey: true }), editing), null, 'Shift+回车是换行，不确认')
  for (const k of ['Tab', ' ', 'Delete', 'F2', 'ArrowLeft', 'ArrowUp']) assert.equal(resolveShortcut(key(k), editing), null, `编辑时 ${k} 不应触发画布动作`)
  // 带修饰键的照常生效
  assert.equal(resolveShortcut(key('z', { metaKey: true }), editing), null, '编辑时撤销交给输入框自己')
})

await test('不触发的情况：输入法组合中、已被处理、带 Alt', () => {
  assert.equal(resolveShortcut(key('Tab', { isComposing: true }), sel), null)
  assert.equal(resolveShortcut(key('Tab', { defaultPrevented: true }), sel), null)
  assert.equal(resolveShortcut(key('Tab', { altKey: true }), sel), null)
  assert.equal(resolveShortcut(key('Enter', { altKey: true }), editingOf(sel)), null)
})

await test('不认识的键返回 null', () => {
  for (const k of ['a', '1', 'q', 'Home', 'End', 'PageUp', ',', '.']) assert.equal(resolveShortcut(key(k), sel), null, `${k} 不应触发`)
  assert.equal(resolveShortcut(key('z', { metaKey: true, altKey: true }), sel), null)
})

await test('isTypingTarget：输入框、文本域、下拉、可编辑、对话框、菜单', async () => {
  // 这个函数依赖真实的 element.closest，用假 DOM 去模拟选择器匹配测不出它本身。
  // 放到 linkedom 的真实文档里测，closest 是按标准实现的。
  const { document } = env
  const cases = [
    ['<input type="text">', true], ['<textarea class="x">', true], ['<select>', true],
    ['<div contenteditable="true">', true], ['<div role="dialog">', true], ['<div role="menu">', true],
    ['<div data-input-context="overlay">', true],
    ['<div class="mm-node">', false], ['<button>', false], ['<a href="#">', false], ['<svg>', false],
  ]
  for (const [html, expected] of cases) {
    const host = document.createElement('div')
    host.innerHTML = html + 'x</div>'
    const el = host.firstElementChild
    assert.ok(el, `应能创建 ${html}`)
    // 目标既可以是这个元素本身，也可以是它里面的子节点（closest 会向上找）
    const child = document.createElement('span'); el.appendChild(child)
    assert.equal(isTypingTarget(el), expected, `${html} 本身`)
    assert.equal(isTypingTarget(child), expected, `${html} 里的子节点`)
  }
  // 嵌套：输入框在一个普通容器里，容器本身不算输入态
  const wrap = document.createElement('div'); wrap.innerHTML = '<section><input></section>'
  assert.equal(isTypingTarget(wrap.firstElementChild), false, '包裹输入框的容器不算')
  assert.equal(isTypingTarget(wrap.querySelector('input')), true)
  assert.equal(isTypingTarget(null), false)
  assert.equal(isTypingTarget(undefined), false)
  assert.equal(isTypingTarget({}), false, '没有 closest 方法的对象')
})

await test('提示列表：只含快捷键，每条都有按键与说明', () => {
  for (const isMac of [true, false]) {
    const hints = shortcutHints(isMac)
    assert.ok(hints.length >= 6)
    for (const [keys, label] of hints) { assert.ok(keys && label, '每条都应有按键和说明'); assert.ok(!/双击|点击|右键/.test(keys), `${keys} 不是快捷键`) }
    assert.ok(hints.some(([k]) => k.includes(isMac ? '⌘' : 'Ctrl')), '按平台给出修饰键')
  }
})


function editingOf(ctx) { return { ...ctx, editing: true } }

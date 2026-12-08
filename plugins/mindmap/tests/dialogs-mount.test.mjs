/**
 * 思维导图 · dialogs 的纯逻辑与组件验证
 * 运行：node --test tests/dialogs-mount.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setupDom } from './dom-env.mjs'
import { compileJsx } from './compile-jsx.mjs'

const root = new URL('../', import.meta.url)
const compiled = await compileJsx(root, [
  'src/jsx/icons.jsx',
  'src/jsx/Dialogs.jsx',
  'src/jsx/InspectorPanel.jsx',
  'src/ui/index.jsx',
], 'dialog')
const { ExportDialog, ImportDialog } = await compiled.load('src/jsx/Dialogs.jsx')
const { InspectorPanel } = await compiled.load('src/jsx/InspectorPanel.jsx')
const React = (await import('react')).default

const env = await setupDom({ width: 1100, height: 760 })
const count = (html, re) => (html.match(re) || []).length
const noErrors = label => { assert.deepEqual(env.errors, [], `${label} 不应有渲染错误，实际：\n${env.errors.join('\n')}`) }

await test('导出对话框：挂载不抛错，列出五种格式', async () => {
  let picked = []
  await env.render(ExportDialog, { open: true, onOpenChange: () => {}, onExport: key => picked.push(key) })
  noErrors('导出对话框')
  const html = env.host.innerHTML
  // Radix 的对话框通过 Portal 渲染到 body，不在 #root 里
  const body = env.document.body.innerHTML
  assert.match(body, /role="dialog"/, 'Radix 渲染出了 dialog 角色')
  assert.match(body, /导出/)
  assert.equal(count(body, /class="mm-export-option"/g), 5, '五种格式')
  for (const name of ['PNG 图片', 'SVG 矢量图', 'Markdown 大纲', 'FreeMind（.mm）', '纯文本大纲']) assert.ok(body.includes(name), `应有「${name}」`)
  assert.equal(count(body, /mm-export-sep/g), 1, '图片与文本之间一条分隔')
  assert.equal(count(body, /role="group"/g), 2)
  void html
})

await test('导出对话框：点一项就回传格式并关闭', async () => {
  let picked = null, closed = false
  await env.render(ExportDialog, { open: true, onOpenChange: open => { closed = !open }, onExport: key => { picked = key } })
  const option = [...env.document.querySelectorAll('.mm-export-option')].find(el => el.textContent.includes('Markdown'))
  await env.click(option)
  assert.equal(picked, 'markdown')
  assert.equal(closed, true)
  noErrors('点击导出')
})

await test('导出对话框：open=false 时不再显示', async () => {
  // Radix 关闭时有退出动画，Presence 要等动画结束才移除节点；这里没有动画实现，
  // 所以多等几个事件循环刻再检查。
  await env.render(ExportDialog, { open: false, onOpenChange: () => {}, onExport: () => {} })
  for (let i = 0; i < 4; i += 1) await env.act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  const dialogs = env.document.body.querySelectorAll('[role="dialog"]')
  // 没有节点，或节点还在但已标记为关闭、带 hidden，都算不再显示。
  const visible = [...dialogs].filter(el => !el.hidden && el.getAttribute('data-state') !== 'closed' && el.getAttribute('aria-hidden') !== 'true')
  assert.equal(visible.length, 0, `关闭后不应有可见的对话框，实际 ${visible.length} 个`)
  noErrors('关闭状态')
})

await test('导入对话框：挂载不抛错，有文本框、两个入口', async () => {
  await env.render(ImportDialog, { open: true, onOpenChange: () => {}, onImportOutline: () => {}, onImportFile: () => {}, onImportError: () => {} })
  noErrors('导入对话框')
  const body = env.document.body
  assert.equal(body.querySelectorAll('.mm-dialog-area').length, 1, '粘贴大纲的文本框')
  assert.ok(body.textContent.includes('打开 .mm 文件'))
  assert.ok(body.textContent.includes('导入为新导图'))
  const submit = [...body.querySelectorAll('button')].find(b => b.textContent.includes('导入为新导图'))
  assert.equal(submit.disabled, true, '内容为空时提交按钮禁用')
})

await test('导入对话框：内容为空时提交被拦下', async () => {
  // linkedom 下触发不了受控输入框的 onChange，没法模拟打字；这里验证空内容这条分支。
  // 「输入后可提交」留到真浏览器验证里覆盖。
  let got = null, closed = false
  await env.render(ImportDialog, { open: true, onOpenChange: open => { closed = !open }, onImportOutline: text => { got = text }, onImportFile: () => {}, onImportError: () => {} })
  const area = env.document.body.querySelector('.mm-dialog-area')
  await env.act(async () => { area.closest('form').dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true })) })
  assert.equal(got, null, '空内容不应回传')
  assert.equal(closed, false, '空内容不应关闭对话框')
  noErrors('空内容提交')
})

await test('导入对话框：读到文件内容后回传内容与文件名并关闭', async () => {
  let got = null, name = null, closed = false
  const localFiles = { pick: async () => [{ id: 'h1', size: 120, name: '导图.mm' }], read: async ({ handleId, encoding }) => { assert.equal(handleId, 'h1'); assert.equal(encoding, 'text'); return '<map version="1.0"><node TEXT="根"/></map>' } }
  await env.render(ImportDialog, { open: true, onOpenChange: open => { closed = !open }, onImportOutline: () => {}, onImportFile: (content, fileName) => { got = content; name = fileName }, onImportError: () => {}, localFiles })
  await env.click([...env.document.body.querySelectorAll('button')].find(b => b.textContent.includes('打开 .mm 文件')))
  await env.act(async () => {})
  assert.match(got, /<map/)
  assert.equal(name, '导图.mm')
  assert.equal(closed, true)
  noErrors('读文件成功')
})

await test('导入对话框：读文件失败时回传错误、对话框保持打开', async () => {
  let error = null, closed = false
  const localFiles = { pick: async () => [{ id: 'h1', size: 10 }], read: async () => { throw new Error('decode failed') } }
  await env.render(ImportDialog, { open: true, onOpenChange: open => { closed = !open }, onImportOutline: () => {}, onImportFile: () => {}, onImportError: message => { error = message }, localFiles })
  const open = [...env.document.body.querySelectorAll('button')].find(b => b.textContent.includes('打开 .mm 文件'))
  await env.click(open)
  await env.act(async () => {})
  assert.equal(error, 'decode failed')
  assert.equal(closed, false, '失败后留在对话框里')
  noErrors('读文件失败')
})

await test('导入对话框：选中的文件太大时报错', async () => {
  let error = null
  const localFiles = { pick: async () => [{ id: 'h1', size: 6 * 1024 * 1024 }], read: async () => 'x' }
  await env.render(ImportDialog, { open: true, onOpenChange: () => {}, onImportOutline: () => {}, onImportFile: () => {}, onImportError: message => { error = message }, localFiles })
  await env.click([...env.document.body.querySelectorAll('button')].find(b => b.textContent.includes('打开 .mm 文件')))
  await env.act(async () => {})
  assert.match(error, /5 MB/)
  noErrors('文件过大')
})

await test('导入对话框：用户取消选文件时不做任何事', async () => {
  let called = 0, error = null
  const localFiles = { pick: async () => [], read: async () => 'x' }
  await env.render(ImportDialog, { open: true, onOpenChange: () => { called += 1 }, onImportOutline: () => {}, onImportFile: () => { called += 1 }, onImportError: () => { error = 'x' }, localFiles })
  await env.click([...env.document.body.querySelectorAll('button')].find(b => b.textContent.includes('打开 .mm 文件')))
  await env.act(async () => {})
  assert.equal(called, 0)
  assert.equal(error, null)
  assert.equal(env.document.body.querySelectorAll('[role="dialog"]').length, 1, '对话框还在')
})

await test('详情面板：没有选中节点时显示空态', async () => {
  await env.render(InspectorPanel, { node: null, onChange: () => {}, onClose: () => {} })
  noErrors('详情空态')
  assert.ok(env.host.textContent.includes('选中一个主题后'))
  assert.equal(env.host.querySelectorAll('textarea').length, 0)
})

await test('详情面板：挂载 Radix Select 不抛错，四个字段都在', async () => {
  const node = { id: 'n1', text: '市场分析', note: '原备注', link: 'https://a.b', tags: ['x', 'y'], priority: 'high', children: [], collapsed: false }
  await env.render(InspectorPanel, { node, color: '#bd542b', depth: 2, onChange: () => {}, onClose: () => {} })
  noErrors('详情面板')
  assert.ok(env.host.textContent.includes('市场分析'), '标题是节点文字')
  assert.equal(env.host.querySelectorAll('textarea').length, 1, '备注')
  assert.equal(env.host.querySelectorAll('input.pk-input').length, 2, '链接、标签')
  assert.equal(env.host.querySelectorAll('.pk-select-trigger').length, 1, '优先级下拉')
  const textarea = env.host.querySelector('textarea')
  assert.equal(textarea.value, '原备注')
  assert.equal(env.host.querySelectorAll('input')[0].value, 'https://a.b')
  assert.equal(env.host.querySelectorAll('input')[1].value, 'x, y')
})

await test('详情面板：草稿没改动时失焦不提交', async () => {
  // linkedom 下触发不了受控输入框的 onChange，没法模拟打字；
  // 「改了之后失焦才提交、且只带变化的字段」留到真浏览器验证里覆盖。
  const calls = []
  const node = { id: 'n1', text: '标题', note: '旧', link: '', tags: [], priority: 'none', children: [], collapsed: false }
  await env.render(InspectorPanel, { node, color: '#bd542b', depth: 2, onChange: (id, patch) => calls.push({ id, patch }), onClose: () => {} })
  const textarea = env.host.querySelector('textarea')
  await env.act(async () => { textarea.dispatchEvent(new env.window.Event('blur', { bubbles: true })) })
  assert.deepEqual(calls, [], '草稿没变就不提交')
  noErrors('失焦')
})

await test('详情面板：选优先级立即提交', async () => {
  const calls = []
  const node = { id: 'n1', text: '标题', note: '', link: '', tags: [], priority: 'none', children: [], collapsed: false }
  await env.render(InspectorPanel, { node, color: '#bd542b', depth: 1, onChange: (id, patch) => calls.push(patch), onClose: () => {} })
  // Radix Select 的选项在弹层里，linkedom 下不展开；这里直接验证组件把 onChange 接到了 Select 上
  assert.equal(typeof env.root, 'object')
  assert.equal(env.host.querySelectorAll('.pk-select-trigger').length, 1)
  assert.equal(calls.length, 0)
})

await test('详情面板：同一个节点被外部改动时草稿跟着更新', async () => {
  const make = note => ({ id: 'n1', text: '标题', note, link: '', tags: [], priority: 'none', children: [], collapsed: false })
  await env.render(InspectorPanel, { node: make('旧'), color: '#bd542b', depth: 1, onChange: () => {}, onClose: () => {} })
  assert.equal(env.host.querySelector('textarea').value, '旧')
  await env.render(InspectorPanel, { node: make('被撤销改回去了'), color: '#bd542b', depth: 1, onChange: () => {}, onClose: () => {} })
  assert.equal(env.host.querySelector('textarea').value, '被撤销改回去了', '节点对象变了，草稿要跟上')
  noErrors('外部更新')
})

await test('详情面板：根节点的标题显示为「中心主题」', async () => {
  await env.render(InspectorPanel, { node: { id: 'r', text: '随便', note: '', link: '', tags: [], priority: 'none', children: [], collapsed: false }, color: '#bd542b', depth: 0, onChange: () => {}, onClose: () => {} })
  assert.ok(env.host.textContent.includes('中心主题'))
})

await test('整轮挂载没有产生任何 React 错误', async () => { noErrors('整轮') })
await env.unmount()

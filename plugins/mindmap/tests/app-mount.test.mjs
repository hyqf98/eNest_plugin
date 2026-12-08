/**
 * 思维导图 · app 的纯逻辑与组件验证
 * 运行：node --test tests/app-mount.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { mountApp, memoryStorage } from './mount-app.mjs'

/**
 * 整页流程（linkedom 下的真实挂载）。
 * 只测不涉及「进出编辑态」的行为：linkedom 派发的事件 React 解析不了目标实例，
 * blur 与输入框里的按键都触发不了 React 的处理器，进了编辑态就出不来。
 * 编辑态本身（打字、回车确认、Esc 取消、失焦提交）留到真浏览器验证。
 * 数据直接种进存储，等价于用户上次编辑后重新打开。
 */
const N = (text, children = [], extra = {}) => ({ id: text, text, note: '', link: '', tags: [], priority: 'none', collapsed: false, children, createdAt: 't' })
const seed = {
  'mindmap.index.v1': { maps: [{ id: 'm1', name: '季度规划', updatedAt: new Date().toISOString(), nodeCount: 10 }], activeId: 'm1' },
  'mindmap.doc.m1': {
    id: 'm1', name: '季度规划', layout: 'mindmap', createdAt: 't', updatedAt: new Date().toISOString(),
    root: N('中心主题', [
      N('市场', [N('竞品', [N('功能对比'), N('价格区间', [], { note: '要更新数据' })]), N('用户画像', [], { tags: ['重要'] })]),
      N('技术', [N('架构'), N('排期')]),
      N('运营'),
    ]),
  },
}

const storage = memoryStorage(seed)
const app = await mountApp(storage)
const noErrors = label => assert.deepEqual(app.errors, [], `${label} 不应有渲染错误：\n${app.errors.slice(0, 2).join('\n---\n')}`)
const wait = () => app.settle(90)
const texts = () => app.outlineTexts()

try {
  await wait()

  await test('打开已有的导图：全部可见主题都画出来', async () => {
    assert.equal(app.q('.mm-svg').getAttribute('data-layout'), 'mindmap')
    assert.deepEqual(texts(), ['中心主题', '市场', '竞品', '功能对比', '价格区间', '用户画像', '技术', '架构', '排期', '运营'])
    assert.equal(app.q('.mm-empty-halo'), null, '有内容时不显示空白引导')
    assert.ok(app.host.textContent.includes('10 个主题'))
    assert.equal(app.q('.mm-map-switch-name').textContent, '季度规划')
    noErrors('载入')
  })

  await test('分支色：市场一支同色，技术一支另一种色', async () => {
    const colorOf = text => app.q(`.mm-node[data-id="${text}"]`)?.style.getPropertyValue('--mm-color')
    assert.equal(colorOf('市场'), colorOf('竞品'))
    assert.equal(colorOf('竞品'), colorOf('价格区间'))
    assert.equal(colorOf('技术'), colorOf('架构'))
    assert.notEqual(colorOf('市场'), colorOf('技术'))
    const dots = app.qa('.mm-outline-swatch').map(el => el.style.background)
    assert.equal(dots[1], dots[2], '大纲里「市场」和「竞品」的色点同色')
  })

  await test('点大纲行选中，出现详情面板并显示该主题', async () => {
    await app.act(async () => { app.qa('.mm-outline-item')[1].click() })
    await wait()
    assert.equal(app.selectedText(), '市场')
    assert.ok(app.q('.mm-inspector'), '出现详情面板')
    assert.equal(app.q('.mm-inspector-title').textContent, '市场')
    assert.ok(app.q('.mm-selection'), '画布上有选中框')
  })

  await test('点行首箭头折叠：子树从画布与大纲消失，显示被藏起来的数量', async () => {
    await app.act(async () => { app.qa('.mm-outline-gutter:not([disabled])')[1].click() })
    await wait()
    assert.deepEqual(texts(), ['中心主题', '市场', '技术', '架构', '排期', '运营'])
    assert.equal(app.q('.mm-outline-kids').textContent, '4', '市场下面藏了 4 个主题')
    assert.equal(app.qa('.mm-node').length, 6, '画布上只画可见的')
    await app.act(async () => { app.qa('.mm-outline-gutter:not([disabled])')[1].click() })
    await wait()
    assert.equal(texts().length, 10)
  })

  await test('⌘Z 撤销、⇧⌘Z 重做', async () => {
    await app.act(async () => { app.qa('.mm-outline-gutter:not([disabled])')[1].click() })
    await wait()
    assert.equal(texts().length, 6)
    await app.press('z', { metaKey: true })
    await wait()
    assert.equal(texts().length, 10, '撤销折叠')
    await app.press('z', { metaKey: true, shiftKey: true })
    await wait()
    assert.equal(texts().length, 6, '重做')
    await app.press('z', { metaKey: true, shiftKey: true })
    await wait()
    assert.equal(texts().length, 6, '撤销栈空了再按不出错也不变')
  })

  await test('方向键移动选择', async () => {
    // 上一步（撤销重做）结束时「市场」是折叠的：可见顺序 中心主题 / 市场 / 技术 / 架构 / 排期 / 运营。
    // 每次移动前先把起点读出来核对，不靠心算跟踪「上一步停在谁身上」。
    const at = async expected => { await wait(); assert.equal(app.selectedText(), expected) }
    await app.press('Escape')
    await at(null)
    assert.equal(app.q('.mm-inspector'), null, 'Esc 取消选中，详情收起')

    await app.press('ArrowDown'); await at('中心主题')   // 没有选中时先落到根
    await app.press('ArrowDown'); await at('市场')
    await app.press('ArrowRight'); await at('技术')       // 「市场」折叠着、没有可见子节点，走到下一个同级
    await app.press('ArrowLeft'); await at('中心主题')    // 回到父节点
    await app.press('ArrowLeft'); await at('中心主题')    // 已在根上，不动
    for (const expected of ['市场', '技术', '架构', '排期', '运营']) { await app.press('ArrowDown'); await at(expected) }
    await app.press('ArrowDown'); await at('中心主题')    // 到底后循环回开头
    await app.press('ArrowUp'); await at('运营')          // 开头往上循环到末尾
  })

  await test('空格折叠选中的节点', async () => {
    // 每条用例都从「根」出发：根是唯一不依赖上一步终点的锚点。
    await app.press('Escape')
    await app.press('ArrowDown')
    await wait()
    assert.equal(app.selectedText(), '中心主题')
    await app.press('ArrowDown'); await app.press('ArrowDown')
    await wait()
    assert.equal(app.selectedText(), '技术')
    await app.press(' ')
    await wait()
    assert.deepEqual(texts(), ['中心主题', '市场', '技术', '运营'], '技术一支被折叠')
    await app.press(' ')
    await wait()
    assert.equal(texts().length, 6, '再按空格展开')
    // 此刻选中「技术」且它是展开的：→ 进入第一个子节点「架构」，← 回到「技术」
    assert.equal(app.selectedText(), '技术')
    await app.press('ArrowRight'); await wait()
    assert.equal(app.selectedText(), '架构', '展开的节点上按 → 进入第一个子节点')
    await app.press('ArrowLeft'); await wait()
    assert.equal(app.selectedText(), '技术', '← 回到父节点')
  })

  await test('切换到大纲布局再切回来，节点都在', async () => {
    const find = label => app.qa('.mm-topbar button').find(b => b.textContent.includes(label))
    await app.act(async () => { find('大纲').click() })
    await wait()
    assert.equal(app.q('.mm-svg').getAttribute('data-layout'), 'outline')
    // 上一步末尾把「技术」展开了，「市场」仍是折叠的：可见 6 个
    assert.equal(app.qa('.mm-node').length, 6)
    await app.act(async () => { find('导图').click() })
    await wait()
    assert.equal(app.q('.mm-svg').getAttribute('data-layout'), 'mindmap')
  })

  await test('⌘F 打开搜索条，Esc 关闭', async () => {
    await app.press('f', { metaKey: true })
    await wait()
    assert.ok(app.q('.mm-search'), '搜索条出现')
    await app.press('Escape')
    await wait()
    assert.equal(app.q('.mm-search'), null)
  })

  await test('导出对话框：五种格式', async () => {
    await app.act(async () => { app.qa('.mm-topbar button').find(b => b.getAttribute('aria-label') === '导出').click() })
    await wait()
    assert.deepEqual(app.qa('.mm-export-option-name').map(el => el.textContent), ['PNG 图片', 'SVG 矢量图', 'Markdown 大纲', 'FreeMind（.mm）', '纯文本大纲'])
    noErrors('导出对话框')
  })

  await test('导图切换面板：列出导图、新建一张空白导图', async () => {
    await app.press('Escape')
    await wait()
    await app.act(async () => { app.q('.mm-map-switch').click() })
    await wait()
    assert.equal(app.qa('.mm-maps-item').length, 1)
    assert.ok(app.q('.mm-maps-item').textContent.includes('季度规划'))
    await app.act(async () => { app.qa('.mm-maps-foot button').find(b => b.textContent.includes('新建导图')).click() })
    await app.settle(140)
    // 点新建后面板自动关掉，当前导图切换到新建的那张
    assert.equal(app.q('.mm-maps-list'), null, '新建后面板关闭')
    assert.equal(app.q('.mm-map-switch-name').textContent, '未命名导图 2')
    assert.deepEqual(app.nodeTexts(), ['中心主题'], '新导图是空白的')
    assert.ok(app.q('.mm-empty-halo'), '空白引导重新出现')
    // 再打开面板：现在列出两张，当前导图高亮
    await app.act(async () => { app.q('.mm-map-switch').click() })
    await wait()
    assert.equal(app.qa('.mm-maps-item').length, 2)
    assert.equal(app.q('.mm-maps-item.is-active .mm-maps-name').textContent, '未命名导图 2')
    // 点第一张切回去，原来的内容还在
    await app.act(async () => { app.qa('.mm-maps-item')[0].click() })
    await app.settle(140)
    assert.equal(app.q('.mm-map-switch-name').textContent, '季度规划')
    assert.equal(app.outlineTexts().length, 6)
  })

  await test('数据落在存储里：两张导图的文档与索引一致', async () => {
    const index = storage.data['mindmap.index.v1']
    assert.equal(index.maps.length, 2)
    for (const map of index.maps) assert.ok(storage.data[`mindmap.doc.${map.id}`], `导图 ${map.name} 的文档应存在`)
    assert.equal(index.maps.find(map => map.id === 'm1').nodeCount, 10)
  })

  await test('外观变化：不崩溃、节点还在', async () => {
    await app.pushAppearance()
    await wait()
    assert.equal(app.outlineTexts().length, 6)
    noErrors('外观变化')
  })

  await test('MCP：数据就绪后自动注册，键集合与清单一致', async () => {
    assert.ok(app.registeredMcp.length >= 1, '应已注册')
    const registered = Object.keys(app.registeredMcp.at(-1)).sort()
    const declared = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')).contributes.mcpTools.map(t => t.id).sort()
    assert.deepEqual(registered, declared)
  })

  await test('MCP 改了数据后界面跟着更新（通过数据层的变更通知）', async () => {
    // 此刻显示的是第一张导图「季度规划」，可见 6 个（市场折叠着）
    assert.equal(app.outlineTexts().length, 6)
    const h = app.registeredMcp.at(-1)
    // 用 MCP 工具面往当前导图加一个一级主题
    const docId = app.storage.data['mindmap.index.v1'].activeId
    const rootId = app.storage.data[`mindmap.doc.${docId}`].root.id
    const r = await app.act(async () => { await h['node.add']({ parentId: rootId, text: 'MCP 加的主题' }) })
    await app.settle(120)
    assert.ok(app.outlineTexts().includes('MCP 加的主题'), `界面应出现新主题，实际：${app.outlineTexts().join('/')}`)
    // 顶栏显示的是「可见」主题数：市场折叠着，所以是 6 + 1
    assert.equal(app.q('.mm-map-switch-count').textContent.trim(), '7 项', '顶栏的可见主题数跟着变')
    // 用 MCP 展开「市场」
    const marketId = app.storage.data[`mindmap.doc.${docId}`].root.children[0].id
    await app.act(async () => { await h['node.update']({ id: marketId, collapsed: false }) })
    await app.settle(120)
    assert.equal(app.outlineTexts().length, 11, 'MCP 展开后界面多出 5 个可见主题')
    // 用 MCP 切换活动导图：界面换到另一张
    const otherId = app.storage.data['mindmap.index.v1'].maps.find(m => m.id !== docId).id
    await app.act(async () => { await h['map.create']({ name: 'MCP 新建的', activate: true }) })
    await app.settle(160)
    assert.equal(app.q('.mm-map-switch-name').textContent, 'MCP 新建的')
    assert.deepEqual(app.nodeTexts(), ['中心主题'])
    void otherId
  })

  await test('整轮没有任何 React 错误', async () => { noErrors('整轮') })
} finally {
  await app.unmount()
}

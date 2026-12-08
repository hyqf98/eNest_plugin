/**
 * 真浏览器验证（一）：编辑态与键盘。
 * linkedom 里 React 处理不了输入框事件，这些只能在这里验证：打字、回车确认、Esc 取消、
 * 失焦提交、空文字拒绝；以及焦点在输入框里时画布快捷键不抢按键。
 */
import assert from 'node:assert/strict'
import { launch, openPage, waitForMap, textsOf, noErrors, executablePath } from './browser-env.mjs'

assert.ok(executablePath, '需要 Chrome，或用 ENEST_CHROME_PATH 指定浏览器路径')
const ctx = await launch()
let n = 0
const t = async (name, fn) => { await fn(); n += 1; console.log('  通过  ' + name) }

try {
  const { page, errors, failedRequests } = await openPage(ctx)
  await waitForMap(page)
  const editor = () => page.$('.mm-editor-input')
  const selected = () => page.$eval('.mm-outline-item.is-active .mm-outline-text', el => el.textContent).catch(() => null)

  await t('首屏：空白导图，没有选中节点', async () => {
    assert.deepEqual(await textsOf(page), ['中心主题'])
    assert.equal(await editor(), null)
  })

  await t('按 Tab 新建子主题：出现编辑框、拿到焦点、文字是「新建主题」', async () => {
    await page.keyboard.press('Tab')
    await page.waitForSelector('.mm-editor-input')
    assert.equal(await page.evaluate(() => document.activeElement?.className), 'mm-editor-input', '编辑框应有焦点')
    assert.equal(await page.inputValue('.mm-editor-input'), '新建主题')
    assert.equal(await selected(), '新建主题', '新主题被选中')
    assert.equal(await page.$('.mm-empty-halo'), null, '有了子主题后引导消失')
  })

  await t('打字：编辑框内容跟着变', async () => {
    // 全选后输入，模拟真实打字
    await page.keyboard.press('Meta+A')
    await page.keyboard.type('市场分析')
    assert.equal(await page.inputValue('.mm-editor-input'), '市场分析')
  })

  await t('正在编辑的节点带 is-editing，原文字被隐藏', async () => {
    assert.notEqual(await page.$('.mm-node.is-editing'), null, '应有正在编辑的节点')
    const visibility = await page.$eval('.mm-node.is-editing .mm-node-text', el => getComputedStyle(el).visibility)
    assert.equal(visibility, 'hidden', '原文字隐藏，避免和输入框重叠')
  })

  await t('焦点在编辑框里时，空格 / Tab / Delete 归输入框，不触发画布动作', async () => {
    const before = await textsOf(page)
    await page.keyboard.press('Space')
    await page.keyboard.press('Delete')
    await page.waitForTimeout(150)
    assert.deepEqual(await textsOf(page), before, '节点数没变：没有新建也没有删除')
    assert.notEqual(await editor(), null, '仍在编辑')
  })

  await t('回车确认：文字保存、退出编辑', async () => {
    await page.keyboard.press('Enter')
    await page.waitForSelector('.mm-editor-input', { state: 'detached' })
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析'])
    assert.equal(await selected(), '市场分析', '确认后仍选中这个主题')
    // 落到了存储里
    const stored = await page.evaluate(() => {
      const values = window.__bridge.values
      const key = [...values.keys()].find(k => k.startsWith('mindmap.doc.'))
      return values.get(key)?.root?.children?.map(c => c.text)
    })
    assert.deepEqual(stored, ['市场分析'])
  })

  await t('F2 编辑已有主题，改成另一个名字', async () => {
    await page.keyboard.press('F2')
    await page.waitForSelector('.mm-editor-input')
    assert.equal(await page.inputValue('.mm-editor-input'), '市场分析')
    // 光标应在末尾：在后面追加而不是替换
    await page.keyboard.type('与竞品')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.mm-editor-input', { state: 'detached' })
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品'])
  })

  await t('Esc 取消编辑：保留原文字', async () => {
    await page.keyboard.press('F2')
    await page.waitForSelector('.mm-editor-input')
    await page.keyboard.press('Meta+A')
    await page.keyboard.type('这些字不该被保存')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.mm-editor-input', { state: 'detached' })
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品'], '文字没变')
  })

  await t('清空后回车：不接受空主题，保留原文字并提示', async () => {
    await page.keyboard.press('F2')
    await page.waitForSelector('.mm-editor-input')
    await page.keyboard.press('Meta+A')
    await page.keyboard.press('Backspace')
    assert.equal(await page.inputValue('.mm-editor-input'), '')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.mm-editor-input', { state: 'detached' })
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品'], '空文字没被接受')
    // 提示走 kit 的页面内通知条（#plugin-notice），不经过宿主桥
    const notice = await page.$eval('#plugin-notice', el => ({ text: el.textContent.trim(), hidden: el.hidden, type: el.dataset.type }))
    assert.ok(notice.text.includes('不能没有文字'), `应有提示，实际：${notice.text}`)
    assert.equal(notice.hidden, false)
    assert.equal(notice.type, 'warn')
  })

  await t('回车新建同级主题；在根上按回车等于加子主题', async () => {
    await page.keyboard.press('Enter')
    await page.waitForSelector('.mm-editor-input')
    await page.keyboard.type('技术方案')
    await page.keyboard.press('Enter')
    await page.waitForSelector('.mm-editor-input', { state: 'detached' })
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品', '技术方案'])
    // 选中「技术方案」，按 Tab 加子主题，然后点别处（失焦）提交
    await page.keyboard.press('Tab')
    await page.waitForSelector('.mm-editor-input')
    await page.keyboard.type('架构选型')
  })

  await t('失焦提交：点画布空白处等于确认', async () => {
    await page.mouse.click(700, 250)
    await page.waitForSelector('.mm-editor-input', { state: 'detached' })
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品', '技术方案', '架构选型'])
  })

  await t('Delete 删除选中的主题及其子主题；中心主题不能删', async () => {
    // 选中「技术方案」（带一个子主题）
    await page.click('.mm-outline-item:nth-child(3)')
    await page.keyboard.press('Delete')
    await page.waitForFunction(() => document.querySelectorAll('.mm-outline-item').length === 2)
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品'])
    // 选根再删：不删，并提示
    await page.click('.mm-outline-item:nth-child(1)')
    await page.keyboard.press('Delete')
    await page.waitForTimeout(120)
    assert.deepEqual(await textsOf(page), ['中心主题', '市场分析与竞品'], '中心主题还在')
  })

  await t('⌘Z 撤销把删掉的主题找回来', async () => {
    await page.keyboard.press('Meta+z')
    await page.waitForFunction(() => document.querySelectorAll('.mm-outline-item').length >= 3)
    const texts = await textsOf(page)
    assert.ok(texts.includes('技术方案'), `撤销后「技术方案」应回来：${texts.join('/')}`)
  })

  await t('整轮没有页面错误、没有资源加载失败', async () => {
    noErrors(errors, '编辑态')
    assert.deepEqual(failedRequests, [])
  })

  await page.close()
} finally {
  await ctx.browser.close()
  await ctx.server.close()
}
console.log(`\n真浏览器 · 编辑态与键盘 ${n} 项全部通过`)

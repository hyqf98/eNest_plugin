import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(5000)
  await page.addInitScript(() => {
    const storage = new Map()
    const files = new Map()
    const file = { displayPath: '/example/笔记.md' }
    window.enest = {
      storage: {
        get: async key => storage.get(key),
        set: async (key, value) => storage.set(key, structuredClone(value)),
        flush: async () => {},
      },
      localFiles: { pick: async () => [file], pickSave: async () => file },
      backend: {
        call: async (name, [path, text]) => {
          if (name === 'doc.open') return { text: files.get(path) }
          if (name === 'doc.saveAs' || name === 'doc.save') {
            files.set(path, text)
            return { path }
          }
          return { list: [], roots: [], themes: [] }
        },
      },
    }
  })
  await page.goto('/plugins/markdown/index.html')
  await page.waitForFunction(() => !!window.__mdView)
})

async function prepare(page, text, anchor = text.length, head = anchor) {
  await page.evaluate(({ text, anchor, head }) => {
    const view = window.__mdView
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor, head }, scrollIntoView: true })
    view.focus()
  }, { text, anchor, head })
}

const source = page => page.evaluate(() => window.__mdView.state.doc.toString())
const selection = page => page.evaluate(() => {
  const { anchor, head } = window.__mdView.state.selection.main
  return [anchor, head]
})

async function checkCaret(page, expected) {
  await expect(page.locator('#write')).toBeFocused()
  expect(await selection(page)).toEqual([expected, expected])
  const geometry = await page.evaluate(() => {
    const view = window.__mdView
    const { head, assoc } = view.state.selection.main
    const caret = view.coordsAtPos(head, assoc || 1)
    const rect = document.getSelection().getRangeAt(0).getBoundingClientRect()
    return { height: rect.height, horizontal: Math.abs(rect.left - caret.left), vertical: Math.abs(rect.top - caret.top) }
  })
  expect(geometry.height).toBeGreaterThan(0)
  expect(geometry.horizontal).toBeLessThan(1)
  expect(geometry.vertical).toBeLessThan(1)
}

test('首行点击落在中文粗体中间，输入法组字、方向键、源码和撤销保留实际选区', async ({ page }) => {
  await page.setViewportSize({ width: 880, height: 590 })
  const text = '前 **粗体** 后\n\n末行'
  await prepare(page, text)
  await page.locator('.md-sidebar-handle').click()
  await expect(page.locator('.md-sidebar-fab')).toBeVisible()
  await page.locator('.md-strong').click()
  await checkCaret(page, 5)
  await expect(page.locator('.md-syntax-marker')).toHaveCount(2)
  const session = await page.context().newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
  await session.send('Input.imeSetComposition', { text: 'pinyin', selectionStart: 6, selectionEnd: 6 })
  await session.send('Input.insertText', { text: '拼音' })
  await session.detach()
  await page.waitForFunction(() => !window.__mdView.compositionStarted)
  await checkCaret(page, 7)
  expect(await source(page)).toBe('前 **粗拼音体** 后\n\n末行')
  await page.keyboard.press('Shift+ArrowLeft')
  expect(await selection(page)).toEqual([7, 6])
  await page.keyboard.press('ControlOrMeta+/')
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-md-source', 'on')
  expect(await selection(page)).toEqual([7, 6])
  await page.keyboard.press('ControlOrMeta+/')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await source(page)).toBe(text)
  await page.keyboard.press('End')
  await expect(page.locator('.md-syntax-marker')).toHaveCount(0)
})

test('拖选时保持原排版，松开鼠标才展开标记；正反向均精确选中两个中文字', async ({ page }) => {
  for (const [marker, selector] of [['**', '.md-strong'], ['==', '.md-highlight'], ['*', '.md-em'], ['~~', '.md-strike']]) {
    const text = `前 ${marker}文本示例${marker} 后\n\n尾行`
    for (const reverse of [false, true]) {
      await prepare(page, text)
      const label = page.locator(selector)
      const bounds = await label.boundingBox()
      const start = bounds.x + bounds.width * (reverse ? .75 : .25)
      const end = bounds.x + bounds.width * (reverse ? .25 : .75)
      const position = bounds.y + bounds.height / 2
      await page.mouse.move(start, position)
      await page.mouse.down()
      await page.mouse.move(end, position, { steps: 6 })
      expect((await label.boundingBox()).x).toBe(bounds.x)
      await page.mouse.up()
      const from = text.indexOf('本示')
      expect(await selection(page)).toEqual(reverse ? [from + 2, from] : [from, from + 2])
      expect(await page.evaluate(() => document.getSelection().toString())).toBe('本示')
      await expect(page.locator('.md-syntax-marker')).toHaveCount(2)
    }
  }
})

test('列表和引用续写后再回车回到正文，代码和公式补齐结束标记且不改变源码模式', async ({ page }) => {
  for (const [first, continuation] of [['- [x] 完成', '- [ ] '], ['1. 待办', '2. '], ['- 条目', '- '], ['> 引文', '> ']]) {
    await prepare(page, first)
    await page.keyboard.press('Enter')
    expect(await source(page)).toBe(`${first}\n${continuation}`)
    await page.keyboard.press('Enter')
    expect(await source(page)).toBe(`${first}\n`)
    await page.keyboard.insertText('正文')
    await checkCaret(page, first.length + 3)
  }
  for (const [first, end] of [['```js', '```'], ['~~~~', '~~~~'], ['$$', '$$']]) {
    await prepare(page, first)
    await page.keyboard.press('Enter')
    expect(await source(page)).toBe(`${first}\n\n${end}`)
    await page.keyboard.insertText('内容')
    expect(await source(page)).toBe(`${first}\n内容\n${end}`)
    await checkCaret(page, first.length + 3)
    await prepare(page, `${first}\n后文`, first.length)
    await page.keyboard.press('Enter')
    expect(await source(page)).toBe(`${first}\n\n${end}\n后文`)
    expect(await selection(page)).toEqual([first.length + 1, first.length + 1])
    await prepare(page, `${first}\n原文\n${end}`, first.length)
    await page.keyboard.press('Enter')
    expect(await source(page)).toBe(`${first}\n\n原文\n${end}`)
  }
  await page.keyboard.press('ControlOrMeta+/')
  await prepare(page, '```js')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('```js\n')
})

test('反向选择后叠加粗斜体，逐层撤销和重做不多选星号', async ({ page }) => {
  const redo = await page.evaluate(() => /Mac/.test(navigator.platform)) ? 'Meta+Shift+z' : 'Control+y'
  await prepare(page, '前 中文 后', 4, 2)
  for (const [key, width] of [
    ['ControlOrMeta+b', 2], ['ControlOrMeta+i', 3], ['ControlOrMeta+z', 2], ['ControlOrMeta+z', 0],
    [redo, 2], [redo, 3], ['ControlOrMeta+i', 2], ['ControlOrMeta+b', 0],
  ]) {
    await page.keyboard.press(key)
    const marker = '*'.repeat(width)
    expect(await source(page)).toBe(`前 ${marker}中文${marker} 后`)
    expect(await selection(page)).toEqual([4 + width, 2 + width])
    expect(await page.evaluate(() => document.getSelection().toString())).toBe('中文')
  }
})

test('有嵌套标记时只取消指定层，空选区也能逐层切换', async ({ page }) => {
  await prepare(page, '**_斜体_ 正文**', 2, 9)
  await page.keyboard.press('ControlOrMeta+b')
  expect(await source(page)).toBe('_斜体_ 正文')
  expect(await selection(page)).toEqual([0, 7])
  await prepare(page, '***正文***', 8, 0)
  await page.keyboard.press('ControlOrMeta+b')
  expect(await source(page)).toBe('*正文*')
  expect(await selection(page)).toEqual([4, 0])
  await prepare(page, '前  后', 2)
  for (const [key, width] of [['b', 2], ['i', 3], ['i', 2], ['b', 0]]) {
    await page.keyboard.press(`ControlOrMeta+${key}`)
    expect(await source(page)).toBe(`前 ${'*'.repeat(width * 2)} 后`)
    expect(await selection(page)).toEqual([2 + width, 2 + width])
  }
})

test('光标在粗体起止标记中间时，斜体快捷键不拆掉星号', async ({ page }) => {
  const text = '**正文**'
  for (const [start, key, offset] of [[0, 'ArrowRight', 1], [text.length, 'ArrowLeft', text.length - 1]]) {
    await prepare(page, text, start)
    await page.keyboard.press(key)
    await checkCaret(page, offset)
    await page.keyboard.press('ControlOrMeta+i')
    expect(await source(page)).toBe(text)
    await checkCaret(page, offset)
  }
  for (const key of ['i', 'b', 'e']) {
    await prepare(page, '甲乙', 1)
    const marker = { i: '*', b: '**', e: '`' }[key]
    await page.keyboard.press(`ControlOrMeta+${key}`)
    expect(await source(page)).toBe(`甲${marker.repeat(2)}乙`)
    expect(await selection(page)).toEqual([1 + marker.length, 1 + marker.length])
    await page.keyboard.press(`ControlOrMeta+${key}`)
    expect(await source(page)).toBe('甲乙')
    await checkCaret(page, 1)
  }
})

test('跨段格式逐段切换，保留空行、反选和撤销后的选区', async ({ page }) => {
  for (const [key, marker, gap, reverse] of [['b', '**', '\n\n', true], ['i', '*', '\n \t\n', false], ['e', '`', '\n\n\n', true]]) {
    const text = `甲${gap}乙`
    const formatted = `${marker}甲${marker}${gap}${marker}乙${marker}`
    const original = reverse ? [text.length, 0] : [0, text.length]
    const result = [marker.length, formatted.length - marker.length]
    if (reverse) result.reverse()
    await prepare(page, text, ...original)
    await page.keyboard.press(`ControlOrMeta+${key}`)
    expect(await source(page)).toBe(formatted)
    expect(await selection(page)).toEqual(result)
    await page.keyboard.press(`ControlOrMeta+${key}`)
    expect(await source(page)).toBe(text)
    expect(await selection(page)).toEqual(original)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await source(page)).toBe(formatted)
    expect(await selection(page)).toEqual(result)
  }
})

test('反选转代码块后向右缩选保留末端锚点', async ({ page }) => {
  await prepare(page, '甲乙', 2, 0)
  await page.keyboard.press('ControlOrMeta+Shift+l')
  expect(await source(page)).toBe('```\n甲乙\n```')
  expect(await selection(page)).toEqual([6, 4])
  await page.keyboard.press('Shift+ArrowRight')
  expect(await selection(page)).toEqual([6, 5])
  expect(await page.evaluate(() => document.getSelection().toString())).toBe('乙')
})

async function pasteImage(page) {
  await page.locator('#write').evaluate(async editor => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const image = await new Promise(resolve => canvas.toBlob(resolve))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([image], 'example.png', { type: 'image/png' }))
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.md-upload-menu')).toBeVisible()
}

test('图片粘贴确认时仍使用原插入点，不覆盖新选中的内容', async ({ page }) => {
  await prepare(page, '甲乙丙', 1)
  await pasteImage(page)
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowRight')
  expect(await selection(page)).toEqual([1, 3])
  await page.getByRole('button', { name: '转 base64 内联' }).click()
  const result = await source(page)
  expect(result).toMatch(/^甲!\[\]\(data:image\/png;base64,[^)]+\)乙丙$/)
  expect(await selection(page)).toEqual([result.length - 2, result.length])
})

test('图片粘贴等待本地保存时正文已被修改，返回后不改写新正文', async ({ page }) => {
  await prepare(page, '甲乙丙', 1)
  await page.evaluate(() => {
    const previous = window.enest.backend.call
    window.enest.backend.call = (name, args) => name === 'upload.local'
      ? new Promise(resolve => { window.finishSave = () => resolve({ markdown: '![](example.png)' }) })
      : previous(name, args)
  })
  await pasteImage(page)
  await page.getByRole('button', { name: '存本地 assets' }).click()
  await page.waitForFunction(() => !!window.finishSave)
  await page.locator('#write').focus()
  await page.keyboard.insertText('新')
  await page.keyboard.press('Shift+ArrowRight')
  await page.evaluate(() => window.finishSave())
  expect(await source(page)).toBe('甲新乙丙')
  expect(await selection(page)).toEqual([2, 3])
})

test('图片粘贴只替换原选区，新建文稿和取消都清掉待确认的图片', async ({ page }) => {
  await prepare(page, '甲乙丙', 2, 1)
  await pasteImage(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('.md-upload-menu')).toHaveCount(0)
  expect(await source(page)).toBe('甲乙丙')
  expect(await selection(page)).toEqual([2, 1])
  await pasteImage(page)
  await page.getByRole('button', { name: '转 base64 内联' }).click()
  const result = await source(page)
  expect(result).toMatch(/^甲!\[\]\(data:image\/png;base64,[^)]+\)丙$/)
  expect(await selection(page)).toEqual([result.length - 1, result.length - 1])
  await page.locator('#write').focus()
  await pasteImage(page)
  await page.keyboard.press('ControlOrMeta+n')
  await expect(page.locator('.md-upload-menu')).toHaveCount(0)
  expect(await source(page)).toBe('')
})

test('粘贴替换反选文字后重做，再输入不会覆盖刚粘贴的内容', async ({ page }) => {
  const redo = await page.evaluate(() => /Mac/.test(navigator.platform)) ? 'Meta+Shift+z' : 'Control+y'
  await prepare(page, '前 甲乙丙 后', 5, 2)
  await page.locator('#write').evaluate(editor => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '例文')
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  expect(await source(page)).toBe('前 例文 后')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await selection(page)).toEqual([5, 2])
  await page.keyboard.press(redo)
  await checkCaret(page, 4)
  await page.keyboard.insertText('续')
  expect(await source(page)).toBe('前 例文续 后')
})

test('链接地址替换后重做保留插入点，不覆盖已填写的网址', async ({ page }) => {
  const redo = await page.evaluate(() => /Mac/.test(navigator.platform)) ? 'Meta+Shift+z' : 'Control+y'
  await prepare(page, '前 中文 后', 4, 2)
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.insertText('#本地')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await source(page)).toBe('前 [中文](url) 后')
  expect(await selection(page)).toEqual([7, 10])
  await page.keyboard.press(redo)
  await checkCaret(page, 10)
  await page.keyboard.insertText('地址')
  expect(await source(page)).toBe('前 [中文](#本地地址) 后')
})

test('有序列表分层连续编号，再切换时还原原缩进', async ({ page }) => {
  const original = '甲\n  乙\n  丙\n丁'
  await prepare(page, original, 0, original.length)
  await page.keyboard.press('ControlOrMeta+Shift+9')
  expect(await source(page)).toBe('1. 甲\n  1. 乙\n  2. 丙\n2. 丁')
  await page.keyboard.press('ControlOrMeta+Shift+9')
  expect(await source(page)).toBe(original)
  expect(await selection(page)).toEqual([0, original.length])
  for (const [before, after] of [['1. 甲\n乙\n2. 丙', '1. 甲\n2. 乙\n3. 丙'], ['3) 甲\n乙\n4) 丙', '3) 甲\n4) 乙\n5) 丙']]) {
    await prepare(page, before, 0, before.length)
    await page.keyboard.press('ControlOrMeta+Shift+9')
    expect(await source(page)).toBe(after)
    expect(await selection(page)).toEqual([0, after.length])
  }
})

test('侧栏拖动、窄窗快览、菜单键盘操作和回到正文不遮挡首行', async ({ page }) => {
  await prepare(page, '# 标题\n\n选择内容', 6, 10)
  const handle = await page.locator('.md-sidebar-handle').boundingBox()
  const center = handle.x + handle.width / 2
  await page.mouse.move(center, handle.y + 20)
  await page.mouse.down()
  await page.mouse.move(center + 100, handle.y + 20, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.enest.storage.get('md.sidebarWidth'))).toBe(332)
  await page.setViewportSize({ width: 480, height: 340 })
  expect((await page.locator('.md-editor-pane').boundingBox()).width).toBeGreaterThanOrEqual(300)
  await page.locator('.md-sidebar-handle').click()
  const trigger = page.locator('.md-sidebar-fab')
  await trigger.hover()
  await expect(page.locator('.md-sidebar-peek')).toBeVisible()
  await trigger.click()
  await expect(page.locator('.md-sidebar-docked')).toBeVisible()
  await page.locator('.md-p').click({ button: 'right', position: { x: 22, y: 12 } })
  const menu = page.getByRole('menu', { name: '正文格式' })
  await expect(menu).toBeVisible()
  const bounds = await menu.boundingBox()
  expect(bounds.y + bounds.height).toBeLessThan(340)
  await page.keyboard.press('End')
  await expect(menu.getByRole('menuitem', { name: /图片/ })).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  expect(await source(page)).toBe('# 标题\n\n**选择内容**')
  await page.locator('.md-more-btn').click()
  await page.getByRole('menuitemcheckbox', { name: /源码模式/ }).click()
  await expect(page.locator('.cm-editor')).toHaveAttribute('data-md-source', 'on')
  await expect(page.locator('#write')).toBeFocused()
  expect(await selection(page)).toEqual([8, 12])
})

test('打字机模式首末段居中；标题大纲跳转、表格编辑及前后切换保持文稿位置', async ({ page }) => {
  const text = '# 标题\n\n| 甲 | 乙 |\n| --- | --- |\n| 重复 | 重复 |\n\n末行'
  await prepare(page, text)
  await page.keyboard.press('F8')
  const offset = () => page.evaluate(() => {
    const view = window.__mdView
    const caret = view.coordsAtPos(view.state.selection.main.head)
    const visible = view.scrollDOM.getBoundingClientRect()
    return Math.abs((caret.top + caret.bottom - visible.top - visible.bottom) / 2)
  })
  await expect.poll(offset).toBeLessThan(10)
  await page.getByRole('button', { name: '标题' }).click()
  await expect.poll(offset).toBeLessThan(10)
  await checkCaret(page, 2)
  await page.keyboard.press('F8')
  await page.locator('td').first().click()
  const cell = page.locator('.md-table-cell-editor')
  await expect(cell).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('td').last().locator('textarea')).toBeFocused()
  await cell.fill('新值')
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('td').first().locator('textarea')).toBeFocused()
  await page.keyboard.press('Escape')
  expect(await source(page)).toBe(text.replace('重复 | 重复', '重复 | 新值'))
})

test('菜单切换文档、存取、设置往返和大纲保留编辑结果', async ({ page }) => {
  const choose = async name => {
    await page.locator('.md-more-btn').click()
    await page.getByRole('menuitem', { name }).click()
  }
  await choose(/新建/)
  await expect(page.locator('#write')).toBeFocused()
  await page.keyboard.insertText('# 会议\n\n结论')
  await choose(/^保存/)
  await expect(page.locator('.md-docname')).toContainText('笔记.md')
  await choose(/新建/)
  expect(await source(page)).toBe('')
  await choose(/打开/)
  await expect.poll(() => source(page)).toBe('# 会议\n\n结论')
  await page.getByRole('button', { name: '会议' }).click()
  await checkCaret(page, 2)
  await choose(/设置/)
  await page.getByRole('button', { name: /返回编辑器/ }).click()
  await expect.poll(() => selection(page)).toEqual([2, 2])
})

test('粘贴中文后第一次回车就查找，关闭面板时选区回到正文', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 340 })
  const text = '# 标题\n\n第一处内容\n\n第二处内容'
  await prepare(page, text, 2)
  await page.keyboard.press('F9')
  await expect(page.locator('.md-app')).toHaveAttribute('data-focus-mode', 'on')
  await page.keyboard.press('ControlOrMeta+f')
  await page.getByRole('textbox', { name: '查找' }).fill('内容')
  await expect(page.getByRole('button', { name: '上一个' })).toBeVisible()
  await page.keyboard.press('Enter')
  expect(await selection(page)).toEqual([text.indexOf('内容'), text.indexOf('内容') + 2])
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.locator('#write')).toBeFocused()
  expect(await selection(page)).toEqual([text.lastIndexOf('内容'), text.length])
  expect(await page.evaluate(() => document.getSelection().toString())).toBe('内容')
})

test('大纲折叠与资源锚点指向相同标题，深色搜索框和减少动效模式随设置切换', async ({ page }) => {
  const text = '# 标题\n\n## 次节\n\n[跳转](#次节)\n\n==高亮==\n\n末行'
  await prepare(page, text)
  await page.getByRole('button', { name: '折叠子级' }).click()
  await expect(page.locator('.md-outline-text')).toHaveCount(1)
  await page.getByRole('button', { name: '展开子级' }).click()
  await expect(page.locator('.md-outline-text')).toHaveCount(2)
  await page.getByRole('tab', { name: /资源/ }).click()
  await expect(page.locator('.md-asset-anchor svg')).toBeVisible()
  await page.locator('.md-asset-anchor').click()
  await checkCaret(page, text.indexOf('次节'))
  await page.getByRole('tab', { name: '大纲' }).click()
  await page.locator('.md-more-btn').click()
  await page.getByRole('menuitemcheckbox', { name: /深色/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-md-theme', 'enest-minimal-dark')
  const channels = await page.locator('.md-outline-search').evaluate(element => getComputedStyle(element).backgroundColor.match(/\d+/g).map(Number))
  expect(Math.max(...channels)).toBeLessThan(100)
  await page.evaluate(() => {
    const root = document.documentElement
    root.dataset.mdMotion = 'on'
    root.dataset.mdMotionPreset = 'both'
    root.dataset.mdMotionScope = 'highlight'
  })
  const highlight = page.locator('.md-highlight')
  await expect(highlight).toHaveCSS('animation-name', 'md-breathe-mark')
  await page.evaluate(() => { document.documentElement.dataset.anim = 'low' })
  await expect(highlight).toHaveCSS('animation-name', 'none')
  await page.evaluate(() => { document.documentElement.dataset.anim = 'high' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(highlight).toHaveCSS('animation-name', 'none')
  await expect(highlight).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

/**
 * 真浏览器验证（三）：右侧详情、导出对话框、导图切换、设置框。
 * 这几块都是 Radix 的对话框与下拉，只在真浏览器里才能验证「点得开、关得掉、值进得了数据层」。
 * 每条用例一个新页面，页面里的存储是内存的，互不污染。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { launch, openPage, waitForMap, settleMap, textsOf, noErrors, executablePath, shotDir } from './browser-env.mjs'

assert.ok(executablePath, '需要 Chrome，或用 ENEST_CHROME_PATH 指定浏览器路径')

const N = (text, children = [], extra = {}) => ({ id: text, text, note: '', link: '', tags: [], priority: 'none', collapsed: false, children, createdAt: '2026-12-01T00:00:00.000Z', ...extra })
const ROOT = N('产品规划', [
  N('市场分析', [N('竞品调研'), N('用户画像')]),
  N('技术方案', [N('架构选型')]),
  N('运营策略'),
])
const TOTAL = 7
const MAP_ID = 'demo-map'
const storage = {
  'mindmap.index.v1': {
    maps: [
      { id: MAP_ID, name: '产品规划', updatedAt: '2026-12-01T00:00:00.000Z', nodeCount: TOTAL },
      { id: 'second-map', name: '读书笔记', updatedAt: '2026-11-20T00:00:00.000Z', nodeCount: 2 },
    ],
    activeId: MAP_ID,
  },
  [`mindmap.doc.${MAP_ID}`]: { id: MAP_ID, name: '产品规划', layout: 'mindmap', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', root: ROOT },
  'mindmap.doc.second-map': {
    id: 'second-map', name: '读书笔记', layout: 'mindmap',
    createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:00.000Z',
    root: N('笔记', [N('第一章')]),
  },
}

const ctx = await launch()
let n = 0
const errorsSeen = []

async function withPage(run, options = {}) {
  const opened = await openPage(ctx, { storage, viewport: { width: 1200, height: 800 }, ...options })
  const page = opened.page
  try {
    await waitForMap(page, { minimum: 2 })
    await settleMap(page)
    await run(page)
    errorsSeen.push(...opened.errors, ...opened.failedRequests)
  } catch (error) {
    errorsSeen.push(...opened.errors, ...opened.failedRequests)
    throw error
  } finally {
    await page.close().catch(() => {})
  }
  n += 1
}

/** 数据层里的当前导图根节点。 */
const rootOf = page => page.evaluate(id => window.__bridge.values.get(`mindmap.doc.${id}`)?.root, MAP_ID)
/** 按文字找数据层里的节点。 */
const nodeByText = async (page, text) => {
  const root = await rootOf(page)
  const walk = node => node.text === text ? node : node.children.map(walk).find(Boolean)
  return walk(root)
}
/** 点大纲里的某个主题。 */
const clickOutline = async (page, text) => {
  await page.evaluate(target => {
    const item = [...document.querySelectorAll('.mm-outline-item')].find(el => el.querySelector('.mm-outline-text')?.textContent === target)
    item?.querySelector('.mm-outline-text')?.click()
  }, text)
  await page.waitForTimeout(150)
}
/** 在下拉里按文字点一个选项。 */
const pickOption = async (page, text) => {
  const clicked = await page.evaluate(target => {
    const option = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent.trim().replace(/[✓\s]/g, '') === target)
    if (!option) return false
    option.click()
    return true
  }, text)
  assert.ok(clicked, `下拉里应有「${text}」`)
  await page.waitForTimeout(300)
}

try {
  await withPage(async page => {
    // 点节点 → 详情出现，标题正确
    await clickOutline(page, '竞品调研')
    assert.equal(await page.$eval('.mm-inspector-title', el => el.textContent), '竞品调研')

    // 备注：打字只改草稿，失焦才落库
    await page.fill('.mm-inspector textarea', '这是备注内容')
    assert.equal((await nodeByText(page, '竞品调研')).note, '', '打字期间不写数据层')
    await page.click('.mm-canvas', { position: { x: 20, y: 20 } })
    await page.waitForTimeout(250)
    assert.equal((await nodeByText(page, '竞品调研')).note, '这是备注内容', '失焦后写进数据层')

    // 链接
    await clickOutline(page, '竞品调研')
    await page.fill('.mm-inspector input[type="url"]', 'https://example.com/report')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    assert.equal((await nodeByText(page, '竞品调研')).link, 'https://example.com/report')

    // 标签：逗号分隔（中文逗号也认）
    await page.fill('.mm-inspector input[type="text"]', '重点，待定, 已验证')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    assert.deepEqual((await nodeByText(page, '竞品调研')).tags, ['重点', '待定', '已验证'])

    // 优先级走 Select：选「高」之后节点上出现优先级标记
    await clickOutline(page, '竞品调研')
    await page.click('.mm-inspector button[role="combobox"][aria-label="优先级"]')
    await page.waitForTimeout(250)
    await pickOption(page, '高')
    assert.equal((await nodeByText(page, '竞品调研')).priority, 'high')
    assert.ok(await page.$('.mm-node[data-id="竞品调研"] .mm-mark'), '节点上出现优先级标记')
  })
  console.log('  通过  详情面板：备注 / 链接 / 标签 / 优先级都写进数据层')

  await withPage(async page => {
    // 备注在数据层里，取消选中再选回来还在
    await clickOutline(page, '市场分析')
    await page.fill('.mm-inspector textarea', '保留这段')
    await page.click('.mm-canvas', { position: { x: 20, y: 20 } })
    await page.waitForTimeout(200)
    assert.equal(await page.$('.mm-inspector'), null, '取消选中后详情不占位')
    await clickOutline(page, '市场分析')
    assert.equal(await page.$eval('.mm-inspector textarea', el => el.value), '保留这段')
  })
  console.log('  通过  取消选中后详情收起，再选回来内容还在')

  await withPage(async page => {
    // 导出对话框：五种格式都在，点一种就走保存
    await page.click('button[aria-label="导出"]')
    await page.waitForSelector('.mm-dialog')
    const names = await page.$$eval('.mm-export-option-name', els => els.map(el => el.textContent))
    assert.deepEqual(names, ['PNG 图片', 'SVG 矢量图', 'Markdown 大纲', 'FreeMind（.mm）', '纯文本大纲'])
    await page.screenshot({ path: path.join(shotDir, 'export-dialog.png') })

    await page.click('.mm-export-option:has-text("Markdown 大纲")')
    await page.waitForTimeout(600)
    const saves = await page.evaluate(() => window.__bridge.saves)
    assert.equal(saves.length, 1, `应保存一次，实际 ${saves.length}`)
    assert.equal(saves[0].kind, 'text')
    assert.ok(saves[0].defaultName.endsWith('.md'), `文件名应是 .md：${saves[0].defaultName}`)
    assert.ok(saves[0].content.includes('产品规划'), '内容带导图名')
    assert.ok(saves[0].content.includes('市场分析'), '内容带分支')
    assert.equal(await page.$('.mm-dialog'), null, '导出后对话框关掉')
  })
  console.log('  通过  导出：五种格式齐全，Markdown 落到保存调用')

  await withPage(async page => {
    // PNG 走 saveFile（二进制），且给出的是 dataUrl
    await page.click('button[aria-label="导出"]')
    await page.waitForSelector('.mm-dialog')
    await page.click('.mm-export-option:has-text("PNG 图片")')
    await page.waitForTimeout(1500)
    const saves = await page.evaluate(() => window.__bridge.saves)
    assert.equal(saves.length, 1)
    assert.equal(saves[0].kind, 'file')
    assert.ok(saves[0].defaultName.endsWith('.png'))
    assert.ok(saves[0].bytes > 5000, `图片不该是空的，实际约 ${saves[0].bytes} 字节`)
  })
  console.log('  通过  导出 PNG：走二进制保存，内容非空')

  await withPage(async page => {
    // 用户在保存框取消：不弹错误、不提示失败
    await page.evaluate(() => window.__bridge.cancelNextSave())
    await page.click('button[aria-label="导出"]')
    await page.waitForSelector('.mm-dialog')
    await page.click('.mm-export-option:has-text("纯文本大纲")')
    await page.waitForTimeout(500)
    const toasts = await page.evaluate(() => window.__bridge.toasts)
    assert.deepEqual(toasts, [], `取消不该弹提示，实际：${JSON.stringify(toasts)}`)
  })
  console.log('  通过  导出时在保存框取消：静默，不弹提示')

  await withPage(async page => {
    // 导图切换：两张都在，当前高亮，点另一张切过去
    await page.click('.mm-map-switch')
    await page.waitForSelector('.mm-maps-list')
    const items = await page.$$eval('.mm-maps-item', els => els.map(el => ({ name: el.querySelector('.mm-maps-name').textContent, active: el.classList.contains('is-active') })))
    assert.deepEqual(items, [{ name: '产品规划', active: true }, { name: '读书笔记', active: false }])
    await page.screenshot({ path: path.join(shotDir, 'map-switch.png') })

    await page.click('.mm-maps-item:has-text("读书笔记")')
    await page.waitForTimeout(500)
    assert.equal(await page.$eval('.mm-map-switch-name', el => el.textContent), '读书笔记')
    assert.deepEqual(await textsOf(page), ['笔记', '第一章'])
    const index = await page.evaluate(() => window.__bridge.values.get('mindmap.index.v1'))
    assert.equal(index.activeId, 'second-map', '活动导图记到索引里')
  })
  console.log('  通过  导图切换：列表、当前高亮、切过去内容跟着换')

  await withPage(async page => {
    // 新建导图：从切换面板底部
    await page.click('.mm-map-switch')
    await page.waitForSelector('.mm-maps-list')
    await page.click('.mm-maps-foot button')
    await page.waitForTimeout(400)
    // 新建会问名字（PromptDialog）
    if (await page.$('.pk-prompt')) {
      await page.fill('.pk-prompt input', '第三张')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(400)
    }
    const index = await page.evaluate(() => window.__bridge.values.get('mindmap.index.v1'))
    assert.equal(index.maps.length, 3, `应有 3 张导图，实际 ${index.maps.length}`)
    assert.deepEqual(await textsOf(page), ['中心主题'], '新导图只有中心主题')
  })
  console.log('  通过  新建导图：索引里多一张，画布是空白首屏')

  await withPage(async page => {
    // 设置框：打开后能看到分节，关掉回到原样
    assert.ok(await page.$('.mm-outline-item'), '默认显示大纲栏')
    await page.click('.pk-set-trigger')
    await page.waitForTimeout(400)
    const panel = await page.$('.pk-set-panel, .pk-set-popover, [role="dialog"]')
    assert.ok(panel, '设置面板应打开')
    const labels = await page.$$eval('.pk-set-panel .pk-set-label, .pk-set-label', els => els.map(el => el.textContent.trim()))
    assert.ok(labels.length > 0, `设置面板应有条目，实际：${JSON.stringify(labels)}`)
    await page.screenshot({ path: path.join(shotDir, 'settings.png') })
    // Esc 关掉
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    assert.equal(await page.$('.pk-set-panel, .pk-set-popover'), null, 'Esc 关掉设置面板')
  })
  console.log('  通过  设置面板能打开、有条目、Esc 关掉')

  await withPage(async page => {
    // 导入：粘贴一段大纲，建成新导图
    await page.click('button[aria-label="导入"]')
    await page.waitForSelector('.mm-dialog')
    await page.fill('.mm-dialog-area', '# 学习计划\n## 前端\n### React\n## 后端\n### Node')
    await page.click('.mm-dialog button[type="submit"]')
    await page.waitForTimeout(600)
    const index = await page.evaluate(() => window.__bridge.values.get('mindmap.index.v1'))
    assert.equal(index.maps.length, 3, '多了一张导入的导图')
    const texts = await textsOf(page)
    assert.deepEqual(texts, ['学习计划', '前端', 'React', '后端', 'Node'], `导入后画布内容：${texts.join('/')}`)
  })
  console.log('  通过  导入：粘贴 Markdown 大纲建成新导图')

  noErrors(errorsSeen, '详情与对话框')
  n += 1
  console.log('  通过  全部页面没有错误、没有资源加载失败')
} finally {
  await ctx.browser.close()
  await ctx.server.close()
}
console.log(`\n真浏览器 · 详情与对话框 ${n} 项全部通过`)

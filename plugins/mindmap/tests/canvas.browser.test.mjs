/**
 * 真浏览器验证（二）：画布手势。
 * 滚轮缩放（以指针位置为中心）、触控板滚动平移、中键拖动、⌘0 适配内容、
 * 拖动节点换父节点、点折叠标记、点节点选中、搜索命中后展开。
 *
 * 每条用例自己开一个新页面、跑完关掉：页面里的存储是内存的，新页面就是干净状态。
 * 共用辅助函数都接收 page 参数，用例之间不共享任何可变状态。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { launch, openPage, waitForMap, settleMap, textsOf, noErrors, executablePath, shotDir } from './browser-env.mjs'

assert.ok(executablePath, '需要 Chrome，或用 ENEST_CHROME_PATH 指定浏览器路径')

const N = (text, children = [], extra = {}) => ({ id: text, text, note: '', link: '', tags: [], priority: 'none', collapsed: false, children, createdAt: '2026-12-01T00:00:00.000Z', ...extra })
const MAP_ID = 'demo-map'
const ROOT = N('产品规划', [
  N('市场分析', [N('竞品调研', [N('功能对比'), N('价格区间', [], { note: '要更新到今年的数据' })]), N('用户画像', [], { tags: ['重要'] })]),
  N('技术方案', [N('架构选型', [], { link: 'https://example.com', priority: 'high' }), N('排期计划', [], { priority: 'medium' })]),
  N('运营策略'),
  N('财务预测', [N('成本预算'), N('收入预估', [N('第一年'), N('第二年')])]),
])
const countNodes = node => 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0)
const TOTAL = countNodes(ROOT)
/** 「市场分析」折叠后还看得见的：根 + 4 个一级 + 技术下 2 个 + 财务下 4 个。 */
const AFTER_FOLD_MARKET = 1 + 4 + 2 + 4

const storage = {
  'mindmap.index.v1': { maps: [{ id: MAP_ID, name: '产品规划', updatedAt: '2026-12-01T00:00:00.000Z', nodeCount: TOTAL }], activeId: MAP_ID },
  [`mindmap.doc.${MAP_ID}`]: { id: MAP_ID, name: '产品规划', layout: 'mindmap', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', root: ROOT },
}

const ctx = await launch()
let n = 0
const errorsSeen = []

/** 每条用例一个干净页面。 */
async function withPage(run) {
  const opened = await openPage(ctx, { storage, viewport: { width: 1200, height: 800 } })
  const page = opened.page
  try {
    await waitForMap(page, { minimum: TOTAL })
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

const zoomOf = async page => Number((await page.$eval('.mm-zoom-value', el => el.textContent)).replace('%', '')) / 100
const transformOf = page => page.$eval('.mm-world', el => el.style.transform)
const centerOf = (page, id) => page.$eval(`.mm-node[data-id="${id}"]`, el => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
const boxOf = page => page.$eval('.mm-canvas', el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })
const nodesInCanvas = async page => {
  const box = await boxOf(page)
  const rects = await page.$$eval('.mm-node', els => els.map(el => { const r = el.getBoundingClientRect(); return { l: r.x, t: r.y, r: r.x + r.width, b: r.y + r.height } }))
  return rects.every(r => r.l >= box.x - 1 && r.r <= box.x + box.w + 1 && r.t >= box.y - 1 && r.b <= box.y + box.h + 1)
}

try {
  await withPage(async page => {
    assert.equal((await textsOf(page)).length, TOTAL, `全部 ${TOTAL} 个可见主题都在`)
    const zoom = await zoomOf(page)
    assert.ok(zoom > 0.2 && zoom <= 1, `适配后的缩放应在合理范围，实际 ${zoom}`)
    assert.ok(await nodesInCanvas(page), '自动适配后全部节点都在画布内')
  })
  console.log('  通过  打开带内容的导图：全部主题都在，自动适配内容')

  await withPage(async page => {
    const z0 = await zoomOf(page)
    const target = await centerOf(page, '技术方案')
    await page.mouse.move(target.x, target.y)
    await page.keyboard.down('Meta')
    await page.mouse.wheel(0, -240)
    await page.keyboard.up('Meta')
    await page.waitForTimeout(220)
    const z1 = await zoomOf(page)
    assert.ok(z1 > z0, `⌘加滚轮向上应放大：${z0} → ${z1}`)
    // 以指针为锚：指针下那个节点的屏幕位置不该明显漂移
    const after = await centerOf(page, '技术方案')
    const drift = Math.hypot(after.x - target.x, after.y - target.y)
    assert.ok(drift < 14, `指针下的节点不应漂移太远，实际 ${drift.toFixed(1)}px`)
  })
  console.log('  通过  ⌘加滚轮：以指针位置为中心缩放，指针下的内容不动')

  await withPage(async page => {
    // 点缩放控件上的按钮推到极限：它走画布自己的 zoomIn / zoomOut，
    // 不受浏览器对 ⌘- 的页面缩放、也不受滚轮事件合并的影响。
    // 每次点击后读一次：React 的状态更新是批量的，连续同步点击会读到同一个旧值、
    // 多出来的点击被合并掉。真实用户也不可能毫秒级连点。
    let guard = 0
    const upSeq = []
    while ((await zoomOf(page)) < 4 && guard++ < 40) { await page.click('button[aria-label="放大"]'); upSeq.push(await zoomOf(page)) }
    console.log('    放大序列:', upSeq.join(' '))
    assert.equal(await zoomOf(page), 4, '一直放大到最大 400% 后不再变化')
    guard = 0
    const downSeq = []
    while ((await zoomOf(page)) > 0.2 && guard++ < 40) { await page.click('button[aria-label="缩小"]'); downSeq.push(await zoomOf(page)) }
    console.log('    缩小序列:', downSeq.join(' '))
    assert.equal(await zoomOf(page), 0.2, '一直缩小到最小 20% 后不再变化')
  })
  console.log('  通过  缩放有上下限，到顶后不再变化')

  await withPage(async page => {
    // 滚到最小：每次滚完读一次值再滚下一次。起始缩放约 97%，每次除以 1.1，
    // 到 20% 需要约 17 次；写死 10 次只会到 37%，所以按「读数还在降」来循环。
    const box0 = await boxOf(page)
    await page.mouse.move(box0.x + box0.w / 2, box0.y + box0.h / 2)
    let previous = await zoomOf(page)
    let guard = 0
    while (previous > 0.2 && guard++ < 40) {
      await page.keyboard.down('Meta')
      await page.mouse.wheel(0, 400)
      await page.keyboard.up('Meta')
      await page.waitForTimeout(40)
      const current = await zoomOf(page)
      if (current === previous) break
      previous = current
    }
    assert.equal(await zoomOf(page), 0.2, '一直缩小到最小 20%')
    // ⌘加滚轮向上一次就该离开下限，证明下限不是卡死
    await page.keyboard.down('Meta')
    await page.mouse.wheel(0, -400)
    await page.keyboard.up('Meta')
    await page.waitForTimeout(120)
    assert.ok((await zoomOf(page)) > 0.2, '从下限能再放大')
    await page.keyboard.press('Meta+0')
    await page.waitForTimeout(250)
    const zoom = await zoomOf(page)
    assert.ok(zoom > 0.2 && zoom <= 1, `⌘0 后应回到适配缩放，实际 ${zoom}`)
    assert.ok(await nodesInCanvas(page), '适配后全部节点在画布内')
  })
  console.log('  通过  ⌘加滚轮缩到下限 20%，⌘0 适配内容')

  await withPage(async page => {
    const z0 = await zoomOf(page)
    const before = await transformOf(page)
    const box = await boxOf(page)
    await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2)
    await page.mouse.wheel(0, 120)
    await page.waitForTimeout(180)
    assert.equal(await zoomOf(page), z0, '缩放不变')
    assert.notEqual(await transformOf(page), before, '平移量变了')
  })
  console.log('  通过  触控板滚动（不带修饰键）：平移画布，不缩放')

  await withPage(async page => {
    const z0 = await zoomOf(page)
    await page.click('button[aria-label="放大"]')
    await page.waitForTimeout(180)
    const z1 = await zoomOf(page)
    assert.ok(z1 > z0, `放大按钮：${z0} → ${z1}`)
    await page.click('button[aria-label="缩小"]')
    await page.waitForTimeout(180)
    assert.ok(Math.abs(await zoomOf(page) - z0) < 0.02, '缩小按钮回到原处')
    // 点百分比等于适配内容
    await page.click('button[aria-label="放大"]')
    await page.waitForTimeout(120)
    await page.click('.mm-zoom-value')
    await page.waitForTimeout(200)
    assert.ok(Math.abs(await zoomOf(page) - z0) < 0.02, '点百分比等于适配内容')
  })
  console.log('  通过  缩放控件：放大、缩小、点百分比适配')

  await withPage(async page => {
    const before = await transformOf(page)
    const box = await boxOf(page)
    const sx = box.x + box.w / 2, sy = box.y + box.h / 2
    await page.mouse.move(sx, sy)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(sx + 90, sy + 40, { steps: 6 })
    await page.mouse.up({ button: 'middle' })
    await page.waitForTimeout(150)
    assert.notEqual(await transformOf(page), before, '平移量变了')
    assert.equal(await page.$('.mm-canvas.is-panning'), null, '松开后不再是抓手状态')
  })
  console.log('  通过  中键拖动：平移画布')

  await withPage(async page => {
    // 把「运营策略」拖到「技术方案」上：它带着自己的子树成为技术方案的子主题
    const from = await centerOf(page, '运营策略')
    const to = await centerOf(page, '技术方案')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 8, from.y + 4, { steps: 3 })
    await page.mouse.move(to.x, to.y, { steps: 14 })
    await page.mouse.up()
    await page.waitForTimeout(300)
    const stored = await page.evaluate(id => {
      const doc = window.__bridge.values.get(`mindmap.doc.${id}`)
      const find = (node, text) => node.text === text ? node : node.children.map(child => find(child, text)).find(Boolean)
      return { underTech: find(doc.root, '技术方案').children.map(c => c.text), firstLevel: doc.root.children.map(c => c.text) }
    }, MAP_ID)
    assert.ok(stored.underTech.includes('运营策略'), `应挪到「技术方案」下，实际：${JSON.stringify(stored.underTech)}`)
    assert.ok(!stored.firstLevel.includes('运营策略'), '不再是一级主题')
    // ⌘Z 撤销这次移动
    await page.keyboard.press('Meta+z')
    await page.waitForTimeout(300)
    const undone = await page.evaluate(id => window.__bridge.values.get(`mindmap.doc.${id}`).root.children.map(c => c.text), MAP_ID)
    assert.ok(undone.includes('运营策略'), `撤销后回到一级：${undone.join('/')}`)
  })
  console.log('  通过  拖动一个主题放到另一个主题上：带着子树挪过去，可撤销')

  await withPage(async page => {
    const count0 = (await textsOf(page)).length
    // 每次点击前重新读标记位置：折叠后子树消失、布局重排，标记会挪位。
    const foldPos = () => page.$eval('.mm-fold[data-id="市场分析"]', el => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    let at = await foldPos()
    await page.mouse.click(at.x, at.y)
    await page.waitForFunction(count => document.querySelectorAll('.mm-outline-item').length < count, count0, { timeout: 3000 })
    const count1 = (await textsOf(page)).length
    assert.ok(count1 < count0, `折叠后可见主题变少：${count0} → ${count1}`)
    assert.equal(await page.$eval('.mm-outline-kids', el => el.textContent), String(count0 - count1), '大纲里标出被藏起来的主题数')
    // 再点一次展开（隔开，别被判成双击）
    await page.waitForTimeout(400)
    at = await foldPos()
    await page.mouse.click(at.x, at.y)
    await page.waitForFunction(count => document.querySelectorAll('.mm-outline-item').length === count, count0, { timeout: 3000 })
    assert.equal((await textsOf(page)).length, count0, '展开后恢复')
  })
  console.log('  通过  点折叠标记：单击收起子树，再点展开')

  await withPage(async page => {
    const p = await centerOf(page, '竞品调研')
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(200)
    assert.ok(await page.$('.mm-inspector'), '出现详情面板')
    assert.equal(await page.$eval('.mm-inspector-title', el => el.textContent), '竞品调研')
    assert.ok(await page.$('.mm-selection'), '画布上有选中框')
    const box = await boxOf(page)
    await page.mouse.click(box.x + 30, box.y + box.h - 60)
    await page.waitForTimeout(200)
    assert.equal(await page.$('.mm-inspector'), null, '点空白处取消选中')
  })
  console.log('  通过  点节点选中出现详情面板；点空白处取消')

  await withPage(async page => {
    // 先把「市场分析」折叠起来，让命中的主题藏在里面
    await page.click('.mm-outline-item:nth-child(2) .mm-outline-gutter')
    await page.waitForTimeout(250)
    assert.equal((await textsOf(page)).length, AFTER_FOLD_MARKET, `折叠后可见 ${AFTER_FOLD_MARKET} 个`)
    await page.keyboard.press('Meta+f')
    await page.waitForSelector('.mm-search input')
    await page.keyboard.type('价格')
    await page.waitForTimeout(350)
    const texts = await textsOf(page)
    assert.ok(texts.includes('价格区间'), `命中的主题被自动展开：${texts.join('/')}`)
    assert.ok(await page.$('.mm-node.is-dimmed'), '未命中的主题变暗')
    assert.equal(await page.$eval('.mm-search-count', el => el.textContent), '1 / 1')
    await page.screenshot({ path: path.join(shotDir, 'search.png') })
    await page.keyboard.press('Escape')
    await page.waitForSelector('.mm-search', { state: 'detached' })
    assert.equal(await page.$('.mm-node.is-dimmed'), null, '关闭搜索后不再变暗')
  })
  console.log('  通过  ⌘F 搜索：命中后自动展开并高亮')

  noErrors(errorsSeen, '画布手势')
  n += 1
  console.log('  通过  全部页面没有错误、没有资源加载失败')
} finally {
  await ctx.browser.close()
  await ctx.server.close()
}
console.log(`\n真浏览器 · 画布手势 ${n} 项全部通过`)

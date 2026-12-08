/**
 * 拍市场截图：npm run screenshot
 *
 * 1200×800、1 倍像素、浅色、减少动效，与官方截图工具一致。
 * 数据用一份内容完整的演示导图（首屏按用户要求是空白画布，但市场图要展示能力）。
 */
import { launch, openPage, waitForMap, settleMap } from '../tests/browser-env.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const N = (text, children = [], extra = {}) => ({ id: text, text, note: '', link: '', tags: [], priority: 'none', collapsed: false, children, createdAt: '2026-12-01T00:00:00.000Z', ...extra })
const ROOT = N('产品发布计划', [
  N('市场调研', [
    N('竞品分析', [N('功能对比'), N('定价策略')], { tags: ['重点'] }),
    N('用户访谈', [], { note: '完成 12 场，整理成需求池' }),
  ]),
  N('产品设计', [
    N('交互稿', [], { priority: 'high' }),
    N('视觉稿', [], { link: 'https://example.com/design' }),
  ]),
  N('开发排期', [
    N('前端', [N('第 1-3 周'), N('第 4-6 周')]),
    N('后端', [N('接口联调')]),
  ]),
  N('上线推广', [N('内测'), N('公开发布')]),
])
const storage = {
  'mindmap.index.v1': { maps: [{ id: 'm1', name: '产品发布计划', updatedAt: '2026-12-08T00:00:00.000Z', nodeCount: 17 }], activeId: 'm1' },
  'mindmap.doc.m1': { id: 'm1', name: '产品发布计划', layout: 'mindmap', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-08T00:00:00.000Z', root: ROOT },
}

const ctx = await launch()
const { page, errors } = await openPage(ctx, {
  storage, theme: 'light', viewport: { width: 1200, height: 800 }, scale: 1,
})
await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
await waitForMap(page, { minimum: 17 })
await settleMap(page)
// 市场图以导图本身为主：收起右侧详情，画布占满中段。
// 用设置面板里的开关关掉详情栏（关的是偏好，不是临时隐藏），关完再把设置关掉。
await page.click('.pk-set-trigger')
await page.waitForTimeout(300)
const toggled = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.pk-set-row, .pk-set-item, label')]
  const row = rows.find(el => el.textContent.includes('显示详情面板'))
  const button = row?.querySelector('button[role="switch"], input[type="checkbox"], button')
  if (!button) return false
  button.click()
  return true
})
if (!toggled) console.log('警告：没找到「显示详情面板」开关')
await page.keyboard.press('Escape')
await page.waitForTimeout(600)
// 把焦点从设置齿轮上挪走：截图里不该留着焦点环。
// 不点画布——那会把焦点给画布，出现画布的焦点框。直接清掉焦点就行。
await page.evaluate(() => document.activeElement?.blur())
await page.screenshot({ path: path.join(here, '..', 'public/assets/market/screenshots/01-main.png') })
if (errors.length) console.log('页面错误:', errors)
const size = await page.evaluate(() => [innerWidth, innerHeight])
console.log('已保存 01-main.png，视口', size.join('×'))
await ctx.browser.close(); await ctx.server.close()

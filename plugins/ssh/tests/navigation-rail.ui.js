import { expect, test } from '@playwright/test'
import { sshFixture } from './ssh-fixture.js'

async function openWorkspace(page, mode = 'shell') {
  await page.addInitScript(() => {
    const install = host => {
      if (host) host.backend = { call(method, args) {
        if (method.startsWith('ssh.monitor.')) return Promise.resolve([])
        const parts = method.split('.').slice(1), domain = parts.slice(0,-1).reduce((owner, key) => owner?.[key], host.ssh)
        return Promise.resolve(domain?.[parts.at(-1)]?.(...args))
      } }
      return host
    }
    let api = install(window.enest)
    Object.defineProperty(window, 'enest', { configurable: true, get: () => api, set: value => { api = install(value) } })
  })
  await sshFixture(page, mode)
  const app = page.locator('#app'), rail = page.getByRole('navigation', { name: 'SSH 工作区导航' }), nav = id => rail.locator(`[data-navigation="${id}"]`)
  const current = async id => {
    await expect(rail.locator('[aria-current=true]')).toHaveCount(1)
    await expect(nav(id)).toHaveClass(/\bactive\b/)
  }
  const connect = async () => {
    if (await app.getAttribute('data-sidebar-open') !== 'true') await nav('connections').click()
    await page.locator('#tree [data-profile=dev]').dblclick()
    await expect.poll(() => page.evaluate(() => { const session = window.SshWorkbenchBridge.activeSession(); return [session?.profileId,session?.status] })).toEqual(['dev','connected'])
    await page.evaluate(mode => window.__enter({code:'main',mode}),mode)
    await expect(nav('files')).toBeEnabled()
  }
  return { app, rail, nav, current, connect }
}

test('rail routes replace transient panels; the collection remembers its tab and only the topmost menu handles Escape', async ({ page }) => {
  await page.setViewportSize({ width: 860, height: 570 })
  const { app, rail, nav, current, connect } = await openWorkspace(page)
  await expect(nav('resources')).toHaveAttribute('aria-disabled','true'); await connect()
  const drawer = page.locator('#drawer'), more = rail.getByRole('button',{name:'更多操作'}), menu = page.locator('#ctx-menu')
  const geometry = () => page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect()
    return { main: box('.main').width, gap: box('#side-body').left - box('#side-rail').right }
  })
  const base = await geometry(); await nav('connections').click(); await current('connections'); await expect(page.locator('#search-input')).toBeFocused()
  await expect.poll(async () => Math.abs((await geometry()).gap)).toBeLessThan(2)
  expect(Math.abs((await geometry()).main - base.main)).toBeLessThan(2)
  await more.click(); await expect(menu).toBeVisible(); await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await expect(app).toHaveAttribute('data-sidebar-open','true'); await expect(more).toBeFocused()
  await nav('history').click(); await current('history'); await expect(app).toHaveAttribute('data-sidebar-open','false'); await expect(page.locator('#right-search')).toBeFocused()
  await drawer.getByRole('tab',{name:'常用'}).click(); await nav('history').click(); await expect(drawer).toBeHidden(); await nav('history').click(); await expect(drawer.getByRole('tab',{name:'常用'})).toHaveAttribute('aria-selected','true')
  await nav('library').click(); await current('library'); await expect(drawer).toBeHidden(); await expect(page.locator('.ssh-packs')).toBeVisible()
  await nav('settings').click(); await nav('history').click(); await page.keyboard.press('Escape'); await expect(nav('history')).toBeFocused(); await current('settings'); await expect(page.locator('.wb-settings-page')).toBeVisible()
  await more.click(); await expect(menu).toBeVisible(); await more.click(); await expect(menu).toBeHidden()
  await more.click(); await menu.getByRole('menuitem',{name:'SFTP',exact:true}).click(); await current('files'); await expect(page.locator('.wb-remote-explorer')).toBeVisible()
  await more.click(); await menu.getByRole('menuitem',{name:'监控',exact:true}).click(); await current('resources'); await expect(page.locator('.wb-tool-body')).toContainText('application-worker')
  await nav('resources').click(); await current('terminal'); await expect(page.locator('.wb-right')).toBeHidden(); await expect(page.locator('.xterm-helper-textarea')).toBeFocused()
  expect(await page.evaluate(() => window.__calls.filter(([kind]) => kind === 'connect' || kind === 'disconnect').map(([kind]) => kind))).toEqual(['connect'])
})

test('Quick rail restores the files page after settings and remains reachable in a short window',async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 300 })
  const { app, rail, nav, current, connect } = await openWorkspace(page,'quick'); await connect()
  const files = page.locator('.wb-remote-explorer'), settings = page.locator('.wb-settings-page')
  await nav('files').click(); await current('files'); await expect(files).toBeVisible()
  await nav('settings').click(); await expect(settings).toBeVisible(); await expect(files).toBeHidden()
  await settings.locator('[data-back]').click(); await current('files'); await expect(files).toBeVisible(); await expect(nav('settings')).toBeFocused()
  await nav('connections').click(); await current('connections'); await expect(files).toBeHidden(); await expect(page.locator('#tree [data-profile=dev]')).toBeVisible()
  await nav('terminal').click(); await current('terminal'); await expect(app).toHaveAttribute('data-sidebar-open','false'); await expect(page.locator('.xterm-helper-textarea')).toBeFocused()
  await page.setViewportSize({ width: 480, height: 240 }); await rail.getByRole('button',{name:'更多操作'}).click(); await expect(page.locator('#ctx-menu')).toBeVisible()
  const bounds = await page.locator('#ctx-menu').boundingBox(); expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.y + bounds.height).toBeLessThanOrEqual(240)
})

test('wide rail keeps a pinned connection list and can open a destination from its hover menu', async ({ page }) => {
  await page.setViewportSize({ width: 1620, height: 760 }); const { app, nav, current, connect } = await openWorkspace(page); await connect()
  await expect(app).toHaveAttribute('data-compact-navigation','false'); await expect(nav('connections')).toHaveAttribute('aria-expanded','true')
  const width = () => page.locator('.main').evaluate(element => element.clientWidth), pinned = await width()
  await nav('connections').click(); await expect.poll(width).toBeGreaterThan(pinned + 210)
  const hover = page.getByRole('menu',{name:'SSH 工作区导航与连接'}); await nav('files').hover(); await nav('connections').hover(); await expect(hover).toBeVisible(); await hover.getByRole('menuitemcheckbox',{name:'命令库'}).click()
  await current('library'); await expect(hover).toBeHidden(); await expect(page.locator('.ssh-packs')).toBeVisible()
  await nav('files').click(); await nav('connections').click(); await expect(nav('connections')).toHaveAttribute('aria-expanded','true'); await current('files'); await expect(page.locator('#tree [data-profile=dev]')).toBeVisible()
  const menu = page.locator('#ctx-menu')
  await nav('settings').click(); await page.locator('#tree [data-profile=dev]').click({button:'right'}); await menu.getByRole('menuitem',{name:'SFTP',exact:true}).click(); await current('files'); await expect(page.locator('.wb-settings-page')).toBeHidden()
  await page.locator('#tree [data-profile=ops]').click({button:'right'}); await expect(menu.getByRole('menuitem',{name:'SFTP',exact:true})).toBeDisabled(); await expect(menu.getByRole('menuitem',{name:'监控',exact:true})).toBeDisabled(); await page.keyboard.press('Escape')
  expect(await page.evaluate(() => window.SshWorkbenchBridge.activeSession()?.profileId)).toBe('dev')
  await page.locator('#tree [data-profile=ops]').dblclick(); await expect.poll(() => page.evaluate(() => window.SshWorkbenchBridge.activeSession()?.status)).toBe('connected'); await expect.poll(() => page.evaluate(() => window.SshWorkbenchBridge.activeSession()?.profileId)).toBe('ops')
  await page.locator('#tree [data-profile=dev]').click({button:'right'}); await menu.getByRole('menuitem',{name:'SFTP',exact:true}).click(); await current('files')
  expect(await page.evaluate(() => window.SshWorkbenchBridge.activeSession()?.profileId)).toBe('dev')
})

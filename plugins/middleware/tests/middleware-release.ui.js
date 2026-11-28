import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fixture, openConnection, openPage } from './middleware-fixture.js'

test('Kafka settings save offline, reload, and apply to the next session', async ({ page }) => {
  await fixture(page)
  await page.locator('[data-open-settings]').click()
  await page.getByRole('button', { name: '驱动设置', exact: true }).click()
  await page.getByRole('button', { name: '设置 Apache Kafka', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Apache Kafka 设置' })
  await expect(settings.getByRole('spinbutton')).toHaveValue('20000')
  await settings.getByRole('spinbutton').fill('1350')
  await settings.getByRole('button', { name: '保存', exact: true }).click()
  await expect(settings).toHaveCount(0)
  expect(await page.evaluate(() => window.__mwCalls.some(call => call.action === 'session.open'))).toBe(false)
  await page.reload()
  await expect(page.locator('[data-page-panel=settings]')).toBeVisible()
  await page.getByRole('button', { name: '驱动市场', exact: true }).click()
  const market = page.getByRole('dialog', { name: '驱动市场' })
  await market.getByText('已安装 (4)', { exact: true }).click({ timeout: 5000 })
  await market.getByRole('listitem').filter({ hasText: 'Apache Kafka' }).getByRole('button', { name: '设置', exact: true }).click()
  await expect(settings.getByRole('spinbutton')).toHaveValue('1350')
  await settings.getByRole('button', { name: '取消' }).click()
  await market.getByRole('button', { name: '关闭' }).click()
  expect(await page.evaluate(() => window.__mwCalls.some(call => call.action === 'session.open'))).toBe(false)
  await openConnection(page)
  await expect.poll(() => page.evaluate(() => window.__mwSessions['mw:orders']?.settings?.requestTimeoutMs)).toBe(1350)
})

test('Kafka dynamic header candidates require explicit input and discard stale responses', async ({ page }) => {
  await fixture(page)
  await openConnection(page)
  const publish = await openPage(page, 'publish')
  const header = publish.getByPlaceholder('header 名')
  const suggestions = page.locator('.mw-suggestions:visible')
  await publish.getByLabel('消息内容').fill('private fixture payload')
  await header.fill('ce_t'); await header.press('End')
  expect(await page.evaluate(() => window.__mwExtensionCalls)).toEqual([])
  await header.press('Control+Space')
  await expect(suggestions).toContainText('ce_type')
  await suggestions.getByRole('option').filter({ hasText: 'ce_type' }).click()
  await expect(header).toHaveValue('ce_type')
  expect(await page.evaluate(() => window.__mwExtensionCalls[0])).toEqual({ method: 'extensions.completion', input: { id: 'kafka', sessionKey: 'mw:orders', field: 'header', value: 'ce_t', caret: 4 } })
  await page.evaluate(() => { window.__deferCompletion = true })
  await header.fill('ce_t'); await header.press('End'); await header.press('Control+Space')
  await expect.poll(() => page.evaluate(() => typeof window.__resolveCompletion)).toBe('function')
  await header.fill('other'); await page.evaluate(() => window.__resolveCompletion())
  await expect(suggestions).toHaveCount(0)
  await expect(header).toHaveValue('other')
  expect(await page.evaluate(() => window.__mwCalls.some(call => call.action === 'messages.send'))).toBe(false)
})

test('late Kafka completion preserves local candidates and their scroll position', async ({ page }) => {
  await fixture(page)
  await openConnection(page)
  await page.evaluate(() => {
    const workbench = window.__mwWorkbench, call = window.enest.backend.call
    window.__mwWorkbench = request => request.action === 'topics.list' ? Promise.resolve(Array.from({ length: 9 }, (_, index) => ({ name: `events-${index}` }))) : workbench(request)
    window.enest.backend.call = (method, ...args) => method === 'extensions.completion' ? new Promise(resolve => { window.__resolveTopicCompletion = resolve }) : call(method, ...args)
  })
  const publish = await openPage(page, 'publish'), target = publish.getByLabel('发布目标')
  const list = page.locator('.mw-suggestions:visible')
  const options = list.getByRole('option')
  await target.fill('events')
  for (const providerItems of [[], [{ from: 0, to: 6, text: 'events-remote', label: 'events-remote' }]]) {
    await target.press('Control+Space')
    await page.waitForFunction(() => typeof window.__resolveTopicCompletion === 'function')
    await expect(options).toHaveCount(10)
    const scroll = await list.evaluate(async (element, items) => {
      const firstOption = element.firstElementChild
      element.scrollTop = element.scrollHeight
      const before = element.scrollTop
      window.__resolveTopicCompletion(items)
      delete window.__resolveTopicCompletion
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { before, after: element.scrollTop, sameFirstOption: element.firstElementChild === firstOption }
    }, providerItems)
    expect(scroll.before).toBeGreaterThan(0)
    expect(scroll.after).toBe(scroll.before)
    expect(scroll.sameFirstOption).toBe(true)
    await expect(options).toHaveCount(10 + providerItems.length)
  }
  await options.last().click()
  await expect(target).toHaveValue('events-remote')
})

test('Kafka brokers view uses a sandboxed read-only port and refreshes live topology', async ({ page, baseURL }) => {
  const mime = new Map([['/index.html', 'text/html'], ['/brokers.css', 'text/css'], ['/brokers.js', 'text/javascript']])
  const assets = new Map([...mime.keys()].map(path => [path, readFileSync(new URL(`../../../extensions/middleware/kafka/views/brokers${path}`, import.meta.url))]))
  const viewServer = createServer((request, response) => {
    const path = request.url
    if (!assets.has(path)) { response.writeHead(404).end(); return }
    response.writeHead(200, {
      'Content-Type': mime.get(path), 'Content-Security-Policy': `default-src 'none'; sandbox allow-scripts; script-src ${origin}; style-src ${origin}; connect-src 'none'`, 'Access-Control-Allow-Origin': '*'
    }).end(assets.get(path))
  })
  await new Promise(resolve => viewServer.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${viewServer.address().port}`
  const previewServer = createServer(async (request, response) => {
    if (!request.url.startsWith('/plugins/middleware/')) { response.writeHead(404).end(); return }
    try {
      const upstream = await fetch(new URL(request.url, baseURL))
      const csp = upstream.headers.get('content-security-policy')
      const headers = { 'Content-Type': upstream.headers.get('content-type') || 'text/plain' }
      if (csp) headers['Content-Security-Policy'] = csp.replace("frame-src 'none'", `frame-src ${origin}`)
      response.writeHead(upstream.status, headers).end(Buffer.from(await upstream.arrayBuffer()))
    } catch { response.writeHead(502).end() }
  })
  try {
    await new Promise(resolve => previewServer.listen(0, '127.0.0.1', resolve))
    await fixture(page, 'shell', `http://127.0.0.1:${previewServer.address().port}/plugins/middleware/index.html`)
    await page.evaluate(origin => {
      const call = window.enest.backend.call
      let reads = 0
      window.enest.backend.call = async (method, args, options) => {
        if (!method.startsWith('extensions.view.')) return call(method, args, options)
        const [input] = args
        window.__mwExtensionCalls.push({ method, input })
        if (method === 'extensions.view.open' && input.id === 'kafka' && input.viewId === 'brokers' && input.type === 'view' && window.__mwSessions[input.sessionKey]) return { token: 'fixture-view', url: `${origin}/index.html`, actions: ['overview'] }
        if (method === 'extensions.view.invoke' && input.token === 'fixture-view' && input.action === 'overview') return { clusterName: 'fixture cluster', brokers: [{ id: ++reads, host: `broker-${reads}.fixture`, roles: 'controller', alive: true }] }
        if (method === 'extensions.view.close' && input.token === 'fixture-view') return true
        throw new Error('Unexpected view capability')
      }
    }, origin)
    await openConnection(page)
    await page.getByRole('button', { name: 'Broker 拓扑', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Broker 拓扑' }), frame = dialog.locator('iframe')
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    const topology = dialog.frameLocator('iframe')
    await expect(topology.locator('tbody')).toContainText('broker-1.fixture')
    await topology.getByRole('button', { name: '刷新' }).click()
    await expect(topology.locator('tbody')).toContainText('broker-2.fixture')
    await dialog.getByRole('button', { name: '关闭' }).click()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.__mwExtensionCalls.map(entry => entry.method))).toEqual(['extensions.view.open', 'extensions.view.invoke', 'extensions.view.invoke', 'extensions.view.close'])
  } finally {
    for (const server of [previewServer, viewServer]) {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
  }
})

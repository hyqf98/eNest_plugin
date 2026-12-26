#!/usr/bin/env node
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { repositoryRoot, pluginIds, readManifest } from './plugin-contract.mjs'
import { createPreviewServer } from './dev-server.mjs'
import { installPreviewFixture } from './preview-fixture.mjs'
import { buildPlugin } from './build-plugin.mjs'
import { runMarketScenario } from './market-scenarios.mjs'

// 共用尺寸便于比对，另测插件声明的最小窗口。宽高与共用尺寸相同时只检查一次。
function windowScenarios(id) {
  const manifest = readManifest(join(repositoryRoot, 'plugins', id))
  const { minWidth, minHeight } = manifest.window ?? {}
  const checks = [['shell', 720, 420, 13], ['shell', 480, 320, 13], ['shell', 960, 640, 13], ['quick', 720, 420, 13], ['quick', 480, 320, 13]]
  if (minWidth && minHeight) {
    for (const mode of manifest.views?.layouts ?? ['shell', 'quick']) {
      if (!checks.some(([surface, width, height]) => surface === mode && width === minWidth && height === minHeight)) {
        checks.push([mode, minWidth, minHeight, 13])
      }
    }
  }
  checks.push(['shell', 720, 420, 20])
  return checks
}

const requested = process.argv.slice(2).filter(value => !value.startsWith('--')), ids = requested.length ? requested : pluginIds()
if (process.argv.includes('--build')) for (const id of ids) await buildPlugin(id, { release: false, runtime: false })
const executablePath = process.env.CHROME_PATH || (existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome') ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined)
const browser = await chromium.launch({ executablePath, headless: true })
const { server, url } = await createPreviewServer()
const results = []
try {
  for (const id of ids) {
    let page, timings, scenario = 'Scenario did not complete', phase = 'create page'
    const errors = [], resources = [], csp = [], sizes = []
    try {
      page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light', reducedMotion: 'reduce' })
      page.on('pageerror', error => errors.push(error.message))
      page.on('response', response => { if (response.status() >= 400) resources.push(`${response.status()} ${response.url()}`) })
      page.on('console', message => { if (message.type() === 'error' && /Content Security Policy|Refused to/.test(message.text())) csp.push(message.text()) })
      phase = 'initialize preview'
      // 只收集时间和计数。网络空闲等待、截图和自动化脚本自身的耗时不计入首屏。
      await page.addInitScript(() => {
        const timings = { longTasks: 0, longestTaskMs: 0 }
        window.__marketTimings = timings
        if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
          new PerformanceObserver(list => {
            for (const task of list.getEntries()) {
              timings.longTasks++
              timings.longestTaskMs = Math.max(timings.longestTaskMs, Math.round(task.duration))
            }
          }).observe({ type: 'longtask', buffered: true })
        }
      })
      await page.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort())
      await page.addInitScript(installPreviewFixture, { pluginId: id, mode: id === 'dsh' ? 'quick' : 'shell' })
      await page.goto(`${url}/plugins/${id}/index.html`, { waitUntil: 'networkidle' })
      await page.evaluate(() => window.__preview.enter()).catch(error => errors.push(error.message))
      phase = 'market scenario'
      scenario = await runMarketScenario(page, id)
      await page.waitForTimeout(250)
      timings = await page.evaluate(() => {
        const navigation = performance.getEntriesByType('navigation')[0]
        const paint = performance.getEntriesByName('first-contentful-paint')[0]
        return {
          ...window.__marketTimings,
          firstContentMs: paint ? Math.round(paint.startTime) : null,
          domReadyMs: Math.round(navigation.domContentLoadedEventEnd),
          loadMs: Math.round(navigation.loadEventEnd),
        }
      })
      phase = 'capture screenshot'
      const destination = process.argv.includes('--check') ? join(repositoryRoot, 'dist/visuals', id) : join(repositoryRoot, 'plugins', id, 'public/assets/market/screenshots')
      await mkdir(destination, { recursive: true })
      await page.screenshot({ path: join(destination, '01-main.png'), fullPage: false })
      for (const [mode, width, height, font] of windowScenarios(id)) {
        phase = `measure ${mode} ${width}x${height} font ${font}`
        await page.setViewportSize({ width, height })
        await page.evaluate(({ mode, font }) => { window.__preview.mode(mode); document.documentElement.style.setProperty('--font-size-base', font + 'px'); document.documentElement.style.fontSize = font + 'px' }, { mode, font }).catch(error => errors.push(error.message))
        // 切换布局后等容器尺寸回调生效，避免读取上一个窗口的几何信息。
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const measurements = await page.evaluate(() => {
          // 只看 DOM 上的显式标记。<html data-mode> 由 kit 的 bindModeMirror 维护，
          // 是唯一事实源；过去给 ccswitch 额外读 body 的 quick-mode 类，而那个类早已
          // 不再使用，恒为「未命中」，切到 quick 时会拼出 quick,shell 造成误判。
          const modeMarkers = [...document.querySelectorAll('[data-mode="quick"], [data-mode="shell"], [data-launch-mode], [data-surface="quick"], [data-surface="shell"]')].map(node => node.dataset.mode || node.dataset.launchMode || node.dataset.surface)
          const root = document.documentElement
          const heightClipped = root.scrollHeight > innerHeight + 1 && ['clip', 'hidden'].includes(getComputedStyle(root).overflowY)
          return { width: innerWidth, height: innerHeight, overflow: root.scrollWidth > innerWidth + 1 || heightClipped, heightClipped, content: document.body.innerText.trim().length, modeMarkers }
        })
        if (!measurements.modeMarkers.length || measurements.modeMarkers.some(value => value !== mode)) errors.push(`Mode transition to ${mode} did not update the rendered surface: ${measurements.modeMarkers.join(',')}`)
        sizes.push({ mode, font, ...measurements })
      }
    } catch (error) {
      errors.push(`${phase}: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (page) await page.close().catch(error => errors.push(`close page: ${error.message}`))
    }
    results.push({ id, scenario, timings, errors: [...new Set(errors)], resources: [...new Set(resources)], csp: [...new Set(csp)], sizes })
    console.log(`${errors.length || resources.length || csp.length || sizes.some(size => size.overflow || !size.content) ? 'FAIL' : 'OK'} ${id} ${errors.join('; ')}`)
  }
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)) }
await mkdir(join(repositoryRoot, 'dist'), { recursive: true })
await writeFile(join(repositoryRoot, 'dist/visual-audit.json'), JSON.stringify({ fixtures: 'Isolated demonstration data; no user resources or real services', results }, null, 2))
if (results.some(item => item.errors.length || item.resources.length || item.csp.length || item.sizes.some(size => size.overflow || !size.content))) process.exitCode = 1

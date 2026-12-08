/**
 * 真浏览器验证的环境：用 vite 起思维导图页面，用 Chrome 驱动。
 * 不碰用户的 eNest 实例（不启动 Electron 应用），只是把插件页面当普通网页打开。
 *
 * 这是浏览器测试共用的环境模块，不是测试用例本身（文件名不带 .test.）。
 *
 * 仓库的 preview-fixture 不直接用：它的存储只实现了 get / set / remove，
 * 而 commit 与 flush 没有实现（声明了成员、调用会落到兜底分支返回 true），
 * 数据层和 kit 的偏好设置都依赖 commit。这里给思维导图写一个内存桥，
 * 分发结构照夹具来（按「命名空间.方法」登记处理器），但存储是完整的。
 */

import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.resolve(here, '..')
/* 截图等验证产物落在仓库约定的被忽略目录，不进 tests/ 也不进 src/。 */
const repoRoot = path.resolve(pluginRoot, '..', '..')
export const shotDir = path.join(repoRoot, '.cache/verification/mindmap')
mkdirSync(shotDir, { recursive: true })

export const executablePath = process.env.ENEST_CHROME_PATH
  || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync)

/** 与仓库截图工具一致的主题令牌：模拟宿主 themeAware 注入到 :root。 */
const TOKENS = {
  light: {
    '--bg': '#f6f7f9', '--surface': '#ffffff', '--surface-2': '#f0f2f5', '--surface-3': '#e6e9ee',
    '--text': '#252a32', '--text-2': '#747c88', '--text-3': '#98a0ac',
    '--border': '#d9dfe6', '--border-strong': '#c2c9d2',
    '--accent': '#bd542b', '--accent-soft': 'rgba(189,84,43,.12)', '--accent-contrast': '#ffffff',
    '--warn': '#b07c2a', '--danger': '#b44c50', '--ok': '#3e9c61',
    '--font': 'Inter, "PingFang SC", sans-serif', '--font-mono': 'Menlo, monospace',
  },
  dark: {
    '--bg': '#1c2129', '--surface': '#252b35', '--surface-2': '#2c333f', '--surface-3': '#353d4a',
    '--text': '#e8ecf2', '--text-2': '#aab4c2', '--text-3': '#8b95a3',
    '--border': '#3a4250', '--border-strong': '#4a5464',
    '--accent': '#e0763f', '--accent-soft': 'rgba(224,118,63,.16)', '--accent-contrast': '#1c2129',
    '--warn': '#d9a441', '--danger': '#e07a7e', '--ok': '#5cb87e',
    '--font': 'Inter, "PingFang SC", sans-serif', '--font-mono': 'Menlo, monospace',
  },
}

/**
 * 导航前注入到页面里。这个函数会被序列化后在页面中执行，所以必须自包含，
 * 不能引用模块里的任何变量；需要的东西都通过参数传入。
 */
function installBridge({ seed, appearance }) {
  const values = new Map(Object.entries(seed || {}))
  const events = new Map()
  const toasts = []
  const saves = []
  let mcpHandlers = null
  const subscribe = (name, callback) => {
    if (!events.has(name)) events.set(name, new Set())
    events.get(name).add(callback)
    return () => events.get(name)?.delete(callback)
  }
  const emit = (name, payload) => { for (const callback of events.get(name) ?? []) callback(payload) }

  const handlers = {
    getPluginId: () => 'com.github.eNest.mindmap',
    getEnterCode: () => 'main',
    getLaunchMode: () => 'shell',
    // —— 存储：完整的内存实现 ——
    'storage.get': async key => values.has(key) ? structuredClone(values.get(key)) : null,
    'storage.set': async (key, value) => { values.set(key, structuredClone(value)); return true },
    'storage.remove': async key => values.delete(key),
    'storage.clear': async () => { values.clear(); return true },
    'storage.keys': async () => [...values.keys()],
    'storage.flush': async () => ({ commitId: 'flush', committedAt: Date.now(), committedKeys: 0 }),
    'storage.commit': async operations => {
      for (const op of operations) {
        if (op.op === 'set') values.set(op.key, structuredClone(op.value))
        else if (op.op === 'remove') values.delete(op.key)
      }
      return { commitId: 'commit-' + operations.length, committedAt: Date.now(), committedKeys: operations.length }
    },
    // —— 主题 ——
    'theme.getAppearance': async () => structuredClone(window.__appearance),
    'theme.onAppearanceChange': callback => subscribe('theme.change', callback),
    // —— MCP ——
    'mcp.registerHandlers': async h => { mcpHandlers = h },
    // —— 保存文件：不弹系统对话框，只记录 ——
    'shell.saveTextFile': async ({ defaultName, content }) => { saves.push({ kind: 'text', defaultName, content }); return { ok: true, path: `/fake/${defaultName}` } },
    'shell.saveFile': async ({ defaultName, dataUrl }) => { saves.push({ kind: 'file', defaultName, bytes: Math.floor(dataUrl.length * 0.75) }); return { ok: true, path: `/fake/${defaultName}` } },
    // —— 文件选择：测试可以通过 window.__bridge.pickResult 指定 ——
    'localFiles.pick': async () => window.__bridge?.pickResult ?? [],
    'localFiles.read': async ({ handleId }) => {
      const file = (window.__bridge?.pickResult || []).find(item => item.id === handleId)
      if (!file) throw new Error('未知文件句柄')
      return file.content
    },
    // —— 界面 ——
    'ui.toast': async payload => { toasts.push(payload); return true },
    'ui.setTitle': async () => true,
    'ui.setInputContext': async () => true,
    'ui.getPlacement': async () => 'shell',
  }

  // 与夹具相同：按「命名空间.方法」分发，未登记的 on* 当作订阅，其余返回空函数或 true。
  function api(pathname = '') {
    const target = function (...args) {
      if (handlers[pathname]) return handlers[pathname](...args)
      const last = pathname.split('.').at(-1)
      if (/^on[A-Z]/.test(last)) return subscribe(pathname, args[0])
      if (pathname === 'on') return subscribe(args[0], args[1])
      if (pathname === 'off') return events.get(args[0])?.delete(args[1])
      return Promise.resolve(true)
    }
    return new Proxy(target, { get: (obj, key) => {
      if (key === 'then') return undefined
      if (typeof key !== 'string' || Reflect.has(obj, key)) return Reflect.get(obj, key)
      return api(pathname ? pathname + '.' + key : key)
    } })
  }
  window.enest = api()
  window.__appearance = appearance
  window.__bridge = {
    values, toasts, saves, subscribe,
    pickResult: [],
    setAppearance(next) { window.__appearance = next; emit('theme.change', structuredClone(next)) },
    mcp: () => mcpHandlers,
    /** 模拟用户在保存框点了取消：下一次保存返回 null。 */
    cancelNextSave() { handlers['shell.saveTextFile'] = async () => null; handlers['shell.saveFile'] = async () => null },
  }
}

export async function launch() {
  const server = await createServer({ root: pluginRoot, base: './', server: { port: 0, strictPort: false }, logLevel: 'error' })
  await server.listen()
  const baseUrl = Array.isArray(server.resolvedUrls?.local) ? server.resolvedUrls.local[0] : server.resolvedUrls.local
  const browser = await chromium.launch({ executablePath })
  return { server, browser, baseUrl }
}

/** 外观快照：与 kit 的 appearance 适配器约定的结构（version 2）。tokens 不能为空，否则颜色全退回兜底值。 */
export function appearanceOf(mode) {
  return {
    version: 2, revision: Date.now(),
    theme: { source: 'enest.builtin', id: 'default', name: '默认', version: 1, legacy: false },
    requestedMode: mode, mode,
    tokens: TOKENS[mode],
    fonts: { body: TOKENS[mode]['--font'], heading: TOKENS[mode]['--font'], mono: 'Menlo, monospace', scale: 1 },
    components: { controlRadius: 8, cardRadius: 12, panelRadius: 10, borderWidth: 1 },
    background: { media: null, effect: 'none', texture: 'none', intensity: .45, speed: 1, direction: 0 },
    layout: { variant: 'default', density: 1, gap: 12, sidebarWidth: 232, contentWidth: 1440, columns: 3 },
    animation: { requested: 'medium', effective: 'medium', continuous: false },
    home: { source: 'enest.builtin', id: 'home', variant: 'default' },
    diagnostics: [],
  }
}

/**
 * 打开一个新页面。storage 是预置的键值（模拟用户上次留下的数据）。
 */
export async function openPage(ctx, { theme = 'light', viewport = { width: 1200, height: 800 }, storage = null, scale = 2 } = {}) {
  const { browser, baseUrl } = ctx
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale })
  const errors = []
  page.on('pageerror', error => errors.push(String(error).slice(0, 400)))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const text = message.text()
    // 浏览器会自动请求 /favicon.ico，vite 没有这个文件。52 个官方插件的入口页都不声明站点图标
    // （宿主加载时由协议处理负责），所以这条 404 是「把插件页当普通网页打开」带来的，不是插件的问题。
    if (/Failed to load resource/.test(text) && !text.includes('localhost:') && !text.includes('127.0.0.1:')) return
    errors.push('[console] ' + text.slice(0, 400))
  })
  // 资源加载失败单独记：控制台只会说「404」，不带网址。
  const failedRequests = []
  page.on('response', response => { if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`) })
  page.on('requestfailed', request => failedRequests.push(`FAILED ${request.url()} ${request.failure()?.errorText || ''}`))
  // 从源头消除站点图标的 404：给这个请求返回一个空图标。
  await page.route('**/favicon.ico', route => route.fulfill({ status: 200, contentType: 'image/x-icon', body: '' }))
  await page.addInitScript(installBridge, { seed: storage, appearance: appearanceOf(theme) })
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  return { page, errors, failedRequests }
}

/** 等到插件把导图画出来（或确认它停在空白首屏）。 */
export async function waitForMap(page, { minimum = 1, timeout = 8000 } = {}) {
  await page.waitForFunction(n => document.querySelectorAll('.mm-node').length >= n, minimum, { timeout })
  // 场景计算带防抖，再等它稳定
  await page.waitForTimeout(120)
}

/** 等大纲与画布的主题数一致且不再变化：两处分别渲染，画布的场景计算带防抖，会比大纲慢一拍。 */
export async function settleMap(page, stableMs = 180) {
  let last = -1
  for (let i = 0; i < 40; i += 1) {
    const [outline, canvas] = await page.evaluate(() => [document.querySelectorAll('.mm-outline-item').length, document.querySelectorAll('.mm-node').length])
    if (outline === canvas && outline === last) return outline
    last = outline === canvas ? outline : -1
    await page.waitForTimeout(stableMs / 2)
  }
  return last
}

export const textsOf = page => page.$$eval('.mm-outline-item .mm-outline-text', els => els.map(el => el.textContent))
export const noErrors = (errors, label) => { if (errors.length) throw new Error(`${label} 有页面错误：\n${errors.join('\n')}`) }

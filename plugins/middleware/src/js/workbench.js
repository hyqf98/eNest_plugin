/**
 * workbench.js — 插件构建入口（vite lib entry → assets/app/workbench.js）
 * 职责：主题注入 / store 恢复 / Tab+树首绘 / 生命周期（onEnter/onBeforeClose/onDestroy）
 *       quick 模式（body[data-mode=quick] + 只读约束）/ 全局快捷键（Mod+F 聚焦搜索、Mod+W 关 Tab、Esc 层级退出）
 *       恢复标签描述，显式打开后建立独立会话
 */
import { commands, isComposing } from './commands.js'
import api from './api.js'
import { logError, errorText } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import store from './store.js'
import { closeContextMenu, emptyState } from './components.js'
import { renderAll, closeTaskTab, disposePanels, openSettings, watchTabsOverflow, initializeHome, flushHome } from './tabs.js'
import { applyTreeWidth, initializeNavigation, closeNavigation, disposeNavigation, focusConnectionNavigation } from './tree.js'
import { applyWorkbenchPaper } from '@enest/plugin-kit/paper-settings'
import { refreshDrivers } from './extensions.js'
import { applyMode, currentMode } from './mode.js'
import { createMiddlewareAssistant, togglePanel, disposeAssistant } from './ai/index.mjs'

let booted = false
const registry = commands

/* ———————————————— 快捷键 ———————————————— */

function focusSearch() {
  const page = document.querySelector('#page-host .mw-active-pane:not([hidden])')
  const input = page?.querySelector('.search input, input[type="search"]') || page?.querySelector('input[type="text"]')
  if (input) {
    input.focus()
    input.select?.()
  } else if (document.getElementById('connection-search')) {
    focusConnectionNavigation(true)
  }
}

function makeCommands() {
  registry.configure(store.ui.productivity.shortcuts)
  registry.register('mw.focusSearch', { element: document, run: focusSearch })
  registry.register('mw.settings', { element: document, run: openSettings })
  registry.register('mw.closeTab', {
    element: document, run: () => {
      if (store.activeTask) closeTaskTab(store.activeTask)
    },
    isActive: () => !!store.activeTask
  })
}
function escapeLayers() {
  if (closeNavigation()) return true
  if (document.querySelector('#ctx-root .ctxmenu')) {
    closeContextMenu()
    return true
  }
  return false
}

function bindKeys() {
  document.addEventListener('keydown', (event) => {
    // 弹窗内的键盘事件由 createDialog 自行处理（stopPropagation）
    if (isComposing(event) || event.defaultPrevented) return
    if (document.querySelector('dialog[open]')) return
    if (event.key === 'Escape') {
      if (escapeLayers()) event.preventDefault()
      return
    }
    registry.handle(event)
  })
  window.addEventListener('mw-command-error', event => { void api.toast(event.detail?.message || '操作失败', 'error') })
}

/* ———————————————— boot ———————————————— */

async function boot() {
  if (booted) return
  booted = true

  applyMode(await api.mode())
  await refreshDrivers().catch(() => {})
  await store.load()
  await initializeHome()
  applyWorkbenchPaper(store.ui.paper)
  // Runtime sessions are opened per surface and per connection.
  initializeNavigation(currentMode())
  document.addEventListener('mw-drivers-changed', renderAll)

  makeCommands()
  bindKeys()
  watchTabsOverflow()
  api.onModeChange((next) => {
    applyMode(next)
    renderAll()
  })

  applyTreeWidth(currentMode()) // store.load() 之前那次用的还是默认宽度，这里以恢复后的 ui.treeWidth 重算
  // AI 助手：先装配（不加载面板），竖条「助手」格第一次点开时才加载面板模块
  createMiddlewareAssistant()
  document.getElementById('mw-ai-rail')?.addEventListener('click', () => { void togglePanel().catch(error => api.toast('AI 助手加载失败：' + (error?.message || error), 'error')) })
  renderAll()

  void api.setTitle('中间件控制台').catch(() => {})
  // renderAll lazily opens the active task.

  /* —— 生命周期 —— */
  api.onEnter(event => {
    if (event?.mode && currentMode() !== event.mode) applyMode(event.mode)
    // 从设置页等回到插件：刷新树/页面（连接可能被外部改）
    renderAll()
  })
  api.onBeforeClose(async () => {
    try {
      await Promise.all([store.flush(), flushHome()])
    } catch { /* ignore */ }
  })
  api.onDestroy(() => {
    document.removeEventListener('mw-drivers-changed', renderAll)
    disposeNavigation()
    disposePanels()
    disposeAssistant()
    try {
      void store.flush()
    } catch { /* ignore */ }
  })
  window.addEventListener('pagehide', () => {
    document.removeEventListener('mw-drivers-changed', renderAll)
    disposeNavigation()
    disposePanels()
    try {
      void store.flush()
    } catch { /* ignore */ }
  })

}

function fatal(e) {
  // boot 崩溃也要保证基本可读；渲染页 console 宿主不采集，经 kit 日志桥持久化一份
  console.error('[middleware] boot failed:', e)
  void logError('boot', `工作台启动失败：${errorText(e)}`)
  const root = document.getElementById('page-host')
  root?.replaceChildren(emptyState('插件启动失败', { hint: pluginErrorMessage(e, '请重新打开中间件控制台。'), role: 'alert' }))
}

/** React 壳挂载后调用（App.jsx useEffect，commit 后骨架 DOM 已就绪）；booted 守卫保证幂等 */
export { boot, fatal, registry, renderAll }

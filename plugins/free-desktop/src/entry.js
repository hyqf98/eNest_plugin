// 自由桌面入口：同一个工作区切换器跟随当前视图的操作工具。
// 进入插件时按 URL 的 code 决定先显示哪一页；画布相关操作（框选、浮动窗口）都在画布页内完成。
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './shell.css'
import './canvas/manager.css'
import '@enest/plugin-kit'
import { pkIconNode } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { mountCanvasManager } from './canvas/manager.js'
import { mountDesktop } from './desktop/studio.js'

const api = window.enest
const canvasCode = new Set(['canvas', 'board'])
const tabs = [...document.querySelectorAll('[role="tab"][data-tab]')]
const panels = [...document.querySelectorAll('[data-panel]')]
let current = null
const canvasRoot = document.getElementById('canvas')
const switcher = document.querySelector('.fd-tabs')
const desktopBar = document.querySelector('.fd-studio')
// 桌面首次绘制时会检查工具组是否为空，切换器要和它并排放。
desktopBar.append(document.querySelector('#desk .studio-tools'))

function show(name) {
  const next = name === 'canvas' ? 'canvas' : 'desktop'
  if (next === current) return
  const restoreFocus = switcher.contains(document.activeElement)
  current = next
  for (const tab of tabs) {
    const active = tab.dataset.tab === next
    tab.setAttribute('aria-selected', String(active))
    tab.tabIndex = active ? 0 : -1
  }
  for (const panel of panels) panel.hidden = panel.dataset.panel !== next
  if (next === 'canvas') startCanvas()
  else mountDesktop()
  const toolbar = next === 'canvas' ? canvasRoot.querySelector('.canvas-head') : desktopBar
  toolbar.prepend(switcher)
  if (restoreFocus) switcher.querySelector('[aria-selected="true"]').focus({ preventScroll: true })
}

let canvasStarted = false
function startCanvas() {
  if (canvasStarted) return
  canvasStarted = true
  void mountCanvasManager(canvasRoot).catch(error => {
    canvasStarted = false
    const line = canvasRoot.querySelector('.canvas-grid > .pk-loading-state') || document.createElement('p')
    line.className = 'canvas-status'
    line.setAttribute('role', 'alert')
    line.textContent = pluginErrorMessage(error, '画布读取失败，请重新打开画布。')
    if (!line.isConnected) canvasRoot.append(line)
  })
}

for (const tab of tabs) {
  tab.prepend(pkIconNode(tab.dataset.tab === 'desktop' ? 'monitor' : 'frame'))
  tab.tabIndex = tab.dataset.tab === 'desktop' ? 0 : -1
  tab.addEventListener('click', () => show(tab.dataset.tab))
  tab.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const index = tabs.indexOf(tab), step = event.key === 'ArrowRight' ? 1 : -1
    const target = tabs[(index + step + tabs.length) % tabs.length]
    show(target.dataset.tab)
  })
}

window.PluginKit.useAppearanceLayout({ plugin: 'free-desktop', family: 'flow' })
const requested = api?.getEnterCode?.() || new URLSearchParams(location.search).get('code') || ''
show(canvasCode.has(requested) ? 'canvas' : 'desktop')

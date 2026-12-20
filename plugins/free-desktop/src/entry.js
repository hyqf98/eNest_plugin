// 自由桌面入口：桌面视图与画布视图共用一个插件，用顶部标签切换。
// 进入插件时按 URL 的 code 决定先显示哪一页；画布相关操作（框选、浮动窗口）都在画布页内完成。
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './shell.css'
import './canvas/manager.css'
// 自由桌面是全屏画布，不套玻璃卡；只借共享层的环境光画布和控件基线
import './glass.css'
document.documentElement.dataset.appearanceLayout = 'glass'
import { bindModeMirror } from '@enest/plugin-kit/mode-mirror'
import { mountCanvasManager } from './canvas/manager.js'
import { mountDesktop } from './desktop/studio.js'

const api = window.enest
const canvasCode = new Set(['canvas', 'board'])
const tabs = [...document.querySelectorAll('[role="tab"][data-tab]')]
const panels = [...document.querySelectorAll('[data-panel]')]
let current = null
const canvasRoot = document.getElementById('canvas')

function show(name) {
  const next = name === 'canvas' ? 'canvas' : 'desktop'
  if (next === current) return
  current = next
  for (const tab of tabs) {
    const active = tab.dataset.tab === next
    tab.setAttribute('aria-selected', String(active))
    tab.tabIndex = active ? 0 : -1
  }
  for (const panel of panels) panel.hidden = panel.dataset.panel !== next
  if (next === 'canvas') startCanvas()
  else mountDesktop()
}

let canvasStarted = false
function startCanvas() {
  if (canvasStarted) return
  canvasStarted = true
  void mountCanvasManager(canvasRoot).catch(error => {
    canvasStarted = false
    const line = document.createElement('p')
    line.className = 'canvas-status'
    line.textContent = error?.message || '画布没有成功读取。'
    canvasRoot.append(line)
  })
}

for (const tab of tabs) {
  tab.tabIndex = tab.dataset.tab === 'desktop' ? 0 : -1
  tab.addEventListener('click', () => show(tab.dataset.tab))
  tab.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const index = tabs.indexOf(tab), step = event.key === 'ArrowRight' ? 1 : -1
    const target = tabs[(index + step + tabs.length) % tabs.length]
    target.focus(); show(target.dataset.tab)
  })
}

// 打开模式镜像到 <html data-mode>，主题按 quick/shell 切样式；市场校验也认这个标记。
if (api) bindModeMirror(api)
const requested = api?.getEnterCode?.() || new URLSearchParams(location.search).get('code') || ''
show(canvasCode.has(requested) ? 'canvas' : 'desktop')

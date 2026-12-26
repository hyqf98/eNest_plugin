/**
 * navigation.js — 导航状态机：updateNavigation / closeNavigation / isSettingsActive
 * 只读写 #app 状态类与导航 DOM 的显隐/aria，不依赖树渲染；被 render.js / resize.js / compact.js 单向依赖。
 * 这样 render ↔ compact 之间不形成静态循环。
 * 状态类含义：.navigation-hidden 连接列收起（竖条仍在）；.navigation-compact 窄窗或 quick 模式，
 * 连接列改为浮在主区之上的抽屉；.navigation-open 抽屉展开。
 */
import store from '@mw/store.js'
import { nav, isCompact } from './state.js'

export function isSettingsActive() { return store.tasks.some(task => task.id === store.activeTask && task.pageId === 'settings') }

export function updateNavigation() {
  const compact = isCompact()
  const settings = isSettingsActive()
  const app = document.getElementById('app')
  if (!compact || app.classList.contains('settings-active') !== settings) {
    nav.drawerOpen = false
    nav.drawerTrigger = null
  }
  const home = !!document.querySelector('.mw-connection-home')
  app.classList.toggle('connection-home', home)
  if (home) nav.drawerOpen = false
  const hidden = home || (compact ? !nav.drawerOpen : !!store.ui.navigationCollapsed)
  app.classList.toggle('settings-active', settings)
  app.classList.toggle('navigation-compact', compact)
  app.classList.toggle('navigation-hidden', hidden)
  app.classList.toggle('navigation-open', compact && !hidden)
  document.getElementById('tree').hidden = settings
  document.getElementById('mw-settings-nav').hidden = !settings
  const panel = document.getElementById('mw-nav-panel')
  panel.inert = hidden
  panel.setAttribute('aria-hidden', String(hidden))
  // 连接列卡的显隐只由 .navigation-hidden 类交给 CSS 做，
  // 这里不写 hidden，否则 display:none 会硬切、过渡失效；紧凑抽屉态下它还要当浮层用。
  // 把手贴着连接列右缘，收起时不可聚焦、不可拖。
  const resizer = document.getElementById('resizer-tree')
  if (resizer) {
    resizer.inert = hidden
    resizer.tabIndex = hidden ? -1 : 0
  }
  for (const [id, current] of [['nav-connections', !settings], ['nav-settings', settings]]) {
    const button = document.getElementById(id)
    button.setAttribute('aria-current', current ? 'page' : 'false')
    button.setAttribute('aria-expanded', String(current && !hidden))
  }
  const toggle = document.getElementById('nav-toggle')
  toggle.hidden = home
  toggle.setAttribute('aria-expanded', String(!hidden))
  toggle.title = hidden ? '展开侧栏' : '收起侧栏'
  toggle.setAttribute('aria-label', toggle.title)
  document.getElementById('nav-scrim').hidden = !compact || hidden
}

export function closeNavigation() {
  if (!nav.drawerOpen || !isCompact()) return false
  nav.drawerOpen = false
  const focus = nav.drawerTrigger
  nav.drawerTrigger = null
  updateNavigation()
  focus?.focus({ preventScroll: true })
  return true
}

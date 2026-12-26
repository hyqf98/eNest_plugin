/**
 * compact.js — 导航壳层事件绑定：工具轨按钮 / 遮罩 / 紧凑抽屉开关 / 悬浮快捷入口 / 设置-连接视图切换
 * initializeNavigation 是 workbench.boot 的唯一入口；disposeNavigation 供 App.jsx 卸载时调用。
 * 状态机在 navigation.js，本文件只负责把 DOM 事件接到状态机与 tabs 上。
 */
import store from '@mw/store.js'
import { kindLabel, kindList, descriptorOf } from '@mw/kinds.js'
import api from '@mw/api.js'
import { activateWithPage, openSettings, showConnections } from '@mw/tabs.js'
import { nav, isCompact } from './state.js'
import { renderTree } from './render.js'
import { isSettingsActive, updateNavigation, closeNavigation } from './navigation.js'

export { isSettingsActive, updateNavigation, closeNavigation }

export function focusConnectionNavigation(search = false) {
  if (isSettingsActive()) return
  const toggle = document.getElementById('nav-toggle')
  if (!toggle.hidden && toggle.getAttribute('aria-expanded') !== 'true') toggle.click()
  const tree = document.getElementById('tree')
  const input = tree.querySelector('#connection-search')
  if (input && (search || !tree.querySelector('[data-connection-group]'))) {
    input.focus()
    input.select()
    return
  }
  const target = tree.querySelector('[aria-current="true"]') || tree.querySelector('[data-connection]') || tree.querySelector('[data-connection-group]') || toggle
  target.focus()
}

export function disposeNavigation() {
  nav.navigationCleanup?.()
  nav.navigationCleanup = null
}

export function initializeNavigation(mode) {
  disposeNavigation()
  nav.navigationMode = mode
  const rail = document.getElementById('mw-nav-rail')
  const connectionsButton = document.getElementById('nav-connections')
  const settingsButton = document.getElementById('nav-settings')
  const categories = document.getElementById('mw-settings-nav')
  const toggle = document.getElementById('nav-toggle')
  const scrim = document.getElementById('nav-scrim')
  const shell = document.getElementById('open-shell')
  // 竖条名称提示走 kit 的 mountIconHint：原生 title 要停一秒才出现，且短窗口里会被裁掉。
  // 收起钮自己带 hoverFlyout 导航浮层，不挂提示避免两层浮层叠在一起。
  const hintDisposers = [connectionsButton, settingsButton].map(button => window.PluginKit.mountIconHint(button, button.getAttribute('aria-label')))
  const flyout = window.PluginKit.hoverFlyout(toggle, () => {
    const connections = store.connections.filter(conn => descriptorOf(conn.kind))
    return [
      ...connections.map(conn => ({
        key: 'connection:' + conn.id,
        label: conn.name || conn.id,
        hint: kindLabel(conn.kind),
        checked: store.activeTab === conn.id,
      })),
      ...(connections.length ? ['sep'] : []),
      { key: 'new', label: '新建连接' }
    ]
  }, {
    enabled: () => !isSettingsActive() && kindList().length > 0 && toggle.getAttribute('aria-expanded') === 'false',
    handleClick: false,
    side: 'right', delay: 120, hideDelay: 300, ariaLabel: '收起连接导航快捷入口',
    onPick: key => {
      if (key.startsWith('connection:')) activateWithPage(key.slice(11))
      if (key === 'new') void import('@mw/connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
    },
  })
  const showDrawer = trigger => {
    nav.drawerOpen = true
    nav.drawerTrigger = trigger
    updateNavigation()
  }
  const selectNavigation = (button, switching, activate) => {
    flyout.hide()
    if (switching) activate()
    if (isCompact()) {
      if (switching || !nav.drawerOpen) showDrawer(button)
      else closeNavigation()
    } else if (store.ui.navigationCollapsed) {
      store.setUi('navigationCollapsed', false)
      updateNavigation()
    }
  }
  const onConnections = () => {
    if (document.querySelector('.mw-connection-home')) {
      const target = document.querySelector('#workspace-empty #connection-search') || document.querySelector('#workspace-empty button')
      target?.focus()
      return
    }
    selectNavigation(connectionsButton, isSettingsActive(), showConnections)
  }
  const onSettings = () => selectNavigation(settingsButton, !isSettingsActive(), openSettings)
  const onToggle = () => {
    flyout.hide()
    if (isCompact()) {
      if (closeNavigation()) return
      showDrawer(toggle)
      document.querySelector('#mw-nav-panel > :not([hidden]) :is([aria-current="page"], [aria-current="true"], [data-connection], .tree-head button)')?.focus()
    } else {
      store.setUi('navigationCollapsed', !store.ui.navigationCollapsed)
      updateNavigation()
    }
  }
  const onRailKey = event => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = [...rail.querySelectorAll('button:not([hidden])')]
    const current = buttons.indexOf(event.target)
    if (current < 0) return
    event.preventDefault()
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1) + buttons.length) % buttons.length
    buttons[index]?.focus()
  }
  const onCategory = event => {
    if (event.target.closest('[data-settings-section]') && closeNavigation()) document.querySelector('.mw-settings-page:not([hidden]) .wb-prefs-title')?.focus({ preventScroll: true })
  }
  const onNavigation = () => {
    if (isSettingsActive()) flyout.hide()
    renderTree(); updateNavigation()
  }
  const onResize = () => {
    flyout.hide()
    updateNavigation()
  }
  const onShell = () => api.openInShell()
  connectionsButton.addEventListener('click', onConnections)
  settingsButton.addEventListener('click', onSettings)
  rail.addEventListener('keydown', onRailKey)
  categories.addEventListener('click', onCategory)
  toggle.addEventListener('click', onToggle)
  scrim.addEventListener('click', closeNavigation)
  document.addEventListener('mw-navigation-changed', onNavigation)
  window.addEventListener('resize', onResize)
  shell.addEventListener('click', onShell)
  nav.navigationCleanup = () => {
    flyout.destroy()
    hintDisposers.forEach(dispose => dispose())
    connectionsButton.removeEventListener('click', onConnections)
    settingsButton.removeEventListener('click', onSettings)
    rail.removeEventListener('keydown', onRailKey)
    categories.removeEventListener('click', onCategory)
    toggle.removeEventListener('click', onToggle)
    scrim.removeEventListener('click', closeNavigation)
    document.removeEventListener('mw-navigation-changed', onNavigation)
    window.removeEventListener('resize', onResize)
    shell.removeEventListener('click', onShell)
  }
  updateNavigation()
}

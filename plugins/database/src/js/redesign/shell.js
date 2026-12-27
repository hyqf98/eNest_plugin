/**
 * shell.js — 左侧主导航、当前工具列、工作标签与主工具栏标题的控制器。
 * 保留现有工作台、编辑器、结果网格和连接树的业务 API，只负责新外壳的呈现与切换。
 */
import { rt } from '@db/runtime.js'
import { state } from '@db/store.js'
import { escapeHtml } from '@enest/plugin-kit/workbench'
import { activeWorkspaceTab, openWorkspaceTab, getWorkspace } from '@db/workspaceState.js'
import { currentConnection, currentSession } from '@db/services/context.js'

let currentNav = 'home'
let root = null
let rail = null
let assistantSessions = null
let toolbarContext = null
let toolbarContextMarkup = ''

const NAV_LABELS = {
  home: '工作入口',
  connections: '连接与对象',
  queries: '工作标签',
  assistant: '助手与历史',
  resources: '资源中心',
  settings: '设置',
}

function syncContext() {
  if (!root) return
  root.dataset.shellNav = currentNav
  const sideMode = ['home', 'connections', 'settings'].includes(currentNav)
  const assistantMode = currentNav === 'assistant'
  if (assistantSessions) assistantSessions.hidden = !assistantMode
  rt.side?.setPage(currentNav === 'settings' ? 'settings' : '__shell__')
  if (!sideMode && rt.side) rt.side.setCollapsed(false)
  if (currentNav === 'settings' && rt.side?.el) {
    rt.side.el.sessionsPanel.hidden = true
    rt.side.el.driversPanel.hidden = true
    rt.side.el.settingsPanel.hidden = false
    rt.side.root.querySelector('.nav-browser').hidden = true
  }
  if (sideMode && currentNav !== 'settings' && rt.side?.tool !== 'connections') rt.side?.switchTool('connections')
}

function renderRail() {
  if (!rail) return
  rail.querySelectorAll('[data-shell-nav]').forEach((button) => {
    // 资源中心那格的高亮跟随右侧浮层的开合，不跟随 currentNav
    const active = button.dataset.shellNav === 'resources'
      ? !!state.ui.rightOpen && rt.rightMode === 'resources'
      : button.dataset.shellNav === currentNav
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  })
}

function toolbarMeta() {
  const tab = activeWorkspaceTab()
  const page = rt.workbench?.page || 'empty'
  if (currentNav === 'settings' || page === 'settings') return { title: '设置' }
  if (page === 'home' || page === 'empty' || (!tab && currentNav === 'home')) return null
  const conn = currentConnection()
  if (page === 'query' && tab?.kind === 'query') {
    const session = currentSession()
    return {
      title: tab.title || '查询',
      pill: conn?.readOnly || session?.origin === 'quick' ? '只读' : conn ? '已连接' : '未连接',
      tone: conn?.readOnly || session?.origin === 'quick' ? 'warn' : conn ? 'ok' : ''
    }
  }
  if (tab?.kind === 'object') {
    const structure = tab.view === 'structure' || page === 'structure'
    return {
      title: tab.objectName || tab.title || '对象',
      pill: structure ? '结构' : '数据',
    }
  }
  if (page === 'compare' || tab?.kind === 'compare') {
    return { title: '比较', pill: '双来源' }
  }
  if (page === 'connection' || tab?.kind === 'connection') {
    return { title: tab?.title || '连接配置', pill: '草稿' }
  }
  if (page === 'tableDesign' || tab?.kind === 'tableDesign') {
    return { title: tab?.title || '表设计', pill: 'DDL 预览' }
  }
  if (page === 'import' || tab?.kind === 'import') {
    return { title: tab?.title || 'CSV 导入', pill: '主区任务' }
  }
  if (page === 'history' || page === 'documents') {
    return { title: page === 'documents' ? '查询文档' : '查询历史', pill: '' }
  }
  if (page === 'resources' || tab?.kind === 'resources') {
    return { title: '资源中心', pill: '' }
  }
  if (page === 'assistant' || tab?.kind === 'assistant') {
    return { title: '助手会话', pill: conn ? '已绑定连接' : '未绑定连接' }
  }
  if (tab?.kind === 'structure') {
    return { title: '结构与关系', pill: '' }
  }
  if (!tab?.title || tab.kind === 'home') return null
  return { title: tab.title }
}

function renderToolbarContext() {
  if (!toolbarContext) return
  const meta = toolbarMeta()
  const markup = meta ? `
    <strong class="shell-toolbar-title">${escapeHtml(meta.title)}</strong>
    ${meta.pill ? `<span class="shell-toolbar-pill ${meta.tone === 'ok' ? 'ok' : meta.tone === 'warn' ? 'warn' : ''}">${meta.pill === '已连接' ? '<i class="shell-dot ok"></i>' : ''}${meta.pill}</span>` : ''}
  ` : ''
  if (toolbarContextMarkup !== markup) {
    toolbarContext.innerHTML = markup
    toolbarContextMarkup = markup
  }
}

export function updateShell() {
  if (!root) return
  root.dataset.shellNav = currentNav
  renderRail()
  renderToolbarContext()
  syncContext()
}

export function setShellNav(nav, { silent = false } = {}) {
  if (!NAV_LABELS[nav]) return
  // 资源中心是浮层开关，不参与导航：currentNav 保持原值，竖条高亮由面板开合单独标
  if (nav === 'resources') { if (!silent) toggleResourcePanel(); return }
  currentNav = nav
  if (!silent) {
    rt.workbench?.navigation.close(false)
    if (nav === 'home') {
      rt.workbench?.navigate('home')
    } else if (nav === 'settings') {
      rt.workbench?.navigate('settings')
    } else if (nav === 'queries') {
      if (!['query', 'object', 'compare', 'structure', 'connection', 'import', 'tableDesign'].includes(rt.workbench?.page)) {
        const tab = getWorkspace().tabs.findLast((item) => ['connection', 'import', 'tableDesign', 'query', 'object', 'compare', 'structure'].includes(item.kind))
        if (tab) void rt.workbench?.activateTab(tab.id)
        else rt.workbench?.navigate('query')
      }
    } else if (nav === 'connections') {
      rt.side?.switchTool('connections')
      if (!['query', 'object', 'structure', 'compare', 'connection'].includes(rt.workbench?.page)) void rt.workbench?.navigate('connections')
      else rt.workbench?.navigation.open()
    } else if (nav === 'assistant') {
      rt.workbench?.navigate('assistant')
    }
  }
  updateShell()
  if (!rt.workbench?.navigation.isOpen()) rail?.querySelector(`[data-shell-nav="${nav}"]`)?.focus({ preventScroll: true })
}

/** 右侧性能浮层的开关：已开 → 收起；未开 → 从右侧滑出并立刻按当前连接读一次 */
function toggleResourcePanel() {
  if (state.ui.rightOpen && rt.rightMode === 'resources') { rt.ui.closeRightTool?.(); return }
  rt.ui.openRightTool?.('resources')
}

export function onRightToolOpened(id) {
  if (id === 'ai' && currentNav !== 'assistant') {
    currentNav = 'assistant'
    updateShell()
  } else updateShell()
}

export function onRightToolClosed() { updateShell() }

export function onShellPageChanged(page) {
  if (!root) return
  if (page === 'assistant') currentNav = 'assistant'
  else if (page === 'settings') currentNav = 'settings'
  else if (page === 'home' || (page === 'empty' && currentNav !== 'connections')) currentNav = 'home'
  else if (['query', 'object', 'structure', 'compare'].includes(page)) currentNav = 'queries'
  updateShell()
}

export function initShellController() {
  root = document.getElementById('app')
  rail = document.getElementById('ide-rail')
  assistantSessions = document.getElementById('assistant-sessions')
  toolbarContext = document.getElementById('shell-toolbar-context')
  toolbarContextMarkup = ''
  if (!root || !rail) return null

  const contextShell = root.querySelector('.context-shell')
  contextShell?.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || !rt.workbench?.navigation.isOpen()) return
    const focusable = [...contextShell.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [href], [tabindex="0"]')]
      .filter((element) => element.getClientRects().length && !element.closest('[hidden], [inert]'))
    if (!focusable.length) return
    const first = focusable[0], last = focusable.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  })
  rail.addEventListener('click', (event) => {
    // 根节点也记录当前导航项。点击底部箭头时只切换抽屉，避免冒泡后又打开当前页面。
    const button = event.target.closest('button[data-shell-nav]')
    if (button) {
      event.preventDefault()
      setShellNav(button.dataset.shellNav)
    }
  })
  rail.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = [...rail.querySelectorAll('button')]
    const current = buttons.indexOf(event.target)
    if (current < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  })
  const initial = activeWorkspaceTab()
  const page = rt.workbench?.page
  if (page === 'settings' || initial?.kind === 'settings') currentNav = 'settings'
  else if (initial?.kind === 'query' || initial?.kind === 'object' || initial?.kind === 'compare') currentNav = 'queries'
  else currentNav = 'home'
  updateShell()
  return { update: updateShell, setNav: setShellNav, current: () => currentNav, toggleContext: () => rt.workbench.navigation.toggleContext(), onRightToolOpened, onRightToolClosed, onPageChanged: onShellPageChanged }
}

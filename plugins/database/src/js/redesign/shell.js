/**
 * shell.js — 左侧主导航、当前工具列、纵向任务标签与主工具栏标题的控制器。
 * 保留现有工作台、编辑器、结果网格和连接树的业务 API，只负责新外壳的呈现与切换。
 */
import { rt } from '@db/runtime.js'
import { state } from '@db/store.js'
import { svgIcon } from '@db/icons.js'
import { activeWorkspaceTab, openWorkspaceTab, getWorkspace } from '@db/workspaceState.js'
import { currentConnection, currentSession } from '@db/services/context.js'

let currentNav = 'home'
let root = null
let rail = null
let side = null
let assistantSessions = null
let scrim = null
let toolbarContext = null
let contextOpen = false
let contextReturnFocus = null

const NAV_LABELS = {
  home: '工作入口',
  connections: '连接与对象',
  queries: '工作标签',
  assistant: '助手与历史',
  resources: '资源中心',
  settings: '设置',
}

function compact() {
  return window.innerWidth < 760 || root?.dataset.surface === 'quick'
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
  if (compact() && side) {
    side.hidden = false
    side.style.transform = ''
    side.style.opacity = ''
    applyMobileContext(contextOpen, { restore: false })
  } else if (!compact()) {
    contextOpen = false
    for (const region of [side, assistantSessions]) if (region) region.inert = false
    const main = root.querySelector('.mid-col')
    if (main) main.inert = false
  }
  if (currentNav === 'connections' || currentNav === 'home') rt.side?.switchTool('connections')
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
  rail.querySelector('[data-nav-collapse]')?.setAttribute('aria-expanded', String(compact() ? contextOpen : !state.ui.sidebarCollapsed))
}

function toolbarMeta() {
  const tab = activeWorkspaceTab()
  const page = rt.workbench?.page || 'empty'
  const conn = currentConnection()
  const session = currentSession()
  if (page === 'home' || page === 'empty' || (!tab && currentNav === 'home')) {
    return { icon: 'home', path: ['数据库插件', '本地工作区'], title: '工作入口', pill: '' }
  }
  if (currentNav === 'settings' || page === 'settings') {
    return { icon: 'settings', path: ['设置', '数据库插件'], title: '设置', pill: '跟随 eNest' }
  }
  if (page === 'query' && tab?.kind === 'query') {
    const title = tab.title || '查询'
    return {
      icon: 'console',
      path: [conn?.name || '未连接', '查询'],
      title,
      pill: conn?.readOnly || session?.origin === 'quick' ? '只读' : conn ? '已连接' : '未连接',
      tone: conn?.readOnly || session?.origin === 'quick' ? 'warn' : conn ? 'ok' : ''
    }
  }
  if (tab?.kind === 'object') {
    const structure = tab.view === 'structure' || page === 'structure'
    return {
      icon: structure ? 'column' : 'table',
      path: [conn?.name || '连接', tab.database || tab.schema || '对象', tab.objectName || tab.title],
      title: tab.objectName || tab.title || '对象',
      pill: structure ? '结构' : '数据',
    }
  }
  if (page === 'compare' || tab?.kind === 'compare') {
    return { icon: 'compare', path: [conn?.name || '数据库', '数据比较'], title: '比较', pill: '双来源' }
  }
  if (page === 'connection' || tab?.kind === 'connection') {
    return { icon: 'edit', path: ['连接', existingName(tab) || '连接配置'], title: tab?.title || '连接配置', pill: '草稿' }
  }
  if (page === 'tableDesign' || tab?.kind === 'tableDesign') {
    return { icon: 'table', path: [conn?.name || '连接', '结构', tab?.tableName || '新表'], title: tab?.title || '表设计', pill: 'DDL 预览' }
  }
  if (page === 'import' || tab?.kind === 'import') {
    return { icon: 'documents', path: [conn?.name || '数据库', '数据导入'], title: tab?.title || 'CSV 导入', pill: '主区任务' }
  }
  if (page === 'history' || page === 'documents') {
    return { icon: 'history', path: ['助手与历史', page === 'documents' ? '查询文档' : '查询历史'], title: page === 'documents' ? '查询文档' : '查询历史', pill: '' }
  }
  if (page === 'resources' || tab?.kind === 'resources') {
    return { icon: 'resources', path: [conn?.name || '资源', '连接池与服务器'], title: '资源中心', pill: '' }
  }
  if (page === 'assistant' || tab?.kind === 'assistant') {
    return { icon: 'sparkles', path: [conn?.name || '数据库', 'AI 助手'], title: '助手会话', pill: conn ? '已绑定连接' : '未绑定连接' }
  }
  if (tab?.kind === 'structure') {
    return { icon: 'column', path: [conn?.name || '连接', '结构'], title: '结构与关系', pill: '' }
  }
  return {
    icon: tab?.kind === 'home' ? 'home' : 'documents',
    path: [conn?.name || '数据库插件', tab?.kind || '工作页'],
    title: tab?.title || '数据库工作台',
    pill: '',
  }
}

function existingName(tab) {
  return tab?.connectionId ? currentConnection()?.name : ''
}

function renderToolbarContext() {
  if (!toolbarContext) return
  const meta = toolbarMeta()
  const iconName = { column: 'table', console: 'console', home: 'home', settings: 'settings', compare: 'compare', documents: 'documents', table: 'table', edit: 'edit', history: 'history', resources: 'resources', sparkles: 'sparkles' }[meta.icon] || 'table'
  toolbarContext.innerHTML = `
    <span class="shell-toolbar-icon">${svgIcon(iconName, { size: 17 })}</span>
    <span class="shell-toolbar-copy">
      <span class="shell-toolbar-path">${meta.path.map((item) => `<span>${String(item).replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch]))}</span>`).join('<span class="shell-toolbar-sep">›</span>')}</span>
      <strong class="shell-toolbar-title">${String(meta.title).replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch]))}</strong>
    </span>
    ${meta.pill ? `<span class="shell-toolbar-pill ${meta.tone === 'ok' ? 'ok' : meta.tone === 'warn' ? 'warn' : ''}">${meta.pill === '已连接' ? '<i class="shell-dot ok"></i>' : ''}${meta.pill}</span>` : ''}
  `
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
  if (compact()) applyMobileContext(false, { restore: false })
  if (!silent) {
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
      if (!['query', 'object', 'structure', 'compare', 'connection'].includes(rt.workbench?.page)) rt.workbench?.navigate('query')
    } else if (nav === 'assistant') {
      rt.workbench?.navigate('assistant')
    }
  }
  updateShell()
  requestAnimationFrame(() => rail?.querySelector(`[data-shell-nav="${nav}"]`)?.focus({ preventScroll: true }))
}

/** 右侧性能浮层的开关：已开 → 收起；未开 → 从右侧滑出并立刻按当前连接读一次 */
function toggleResourcePanel() {
  if (state.ui.rightOpen && rt.rightMode === 'resources') { rt.ui.closeRightTool?.(); return }
  rt.ui.openRightTool?.('resources')
}

function toggleContext() {
  if (compact()) {
    if (contextOpen) {
      applyMobileContext(false)
      return
    }
    contextReturnFocus = document.activeElement
    applyMobileContext(true)
    const visible = currentNav === 'assistant' ? assistantSessions : side
    requestAnimationFrame(() => (visible?.querySelector('button:not(:disabled), input:not(:disabled), [tabindex="0"]') || visible)?.focus({ preventScroll: true }))
    return
  }
  const next = !state.ui.sidebarCollapsed
  rt.ui.applySidebarCollapsed?.(next)
  rt.workbench?.navigation?.update?.()
  updateShell()
}

function applyMobileContext(open, { restore = true } = {}) {
  if (!root || !scrim) return
  const active = !!open && compact()
  contextOpen = active
  root.classList.toggle('context-mobile-open', active)
  scrim.hidden = !active
  root.querySelector('#shell-context-toggle')?.setAttribute('aria-expanded', String(active))
  renderRail()
  const main = root.querySelector('.mid-col')
  if (main) main.inert = active
  const visibleRegion = currentNav === 'assistant' ? assistantSessions : side
  for (const region of [side, assistantSessions]) if (region) region.inert = compact() ? !active || region !== visibleRegion : false
  if (!active && restore && contextReturnFocus?.isConnected) {
    const target = contextReturnFocus
    contextReturnFocus = null
    requestAnimationFrame(() => target.focus?.({ preventScroll: true }))
  }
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
  else if (page === 'home' || page === 'empty') currentNav = 'home'
  else if (['query', 'object', 'structure', 'compare'].includes(page)) currentNav = 'queries'
  updateShell()
}

export function initShellController() {
  root = document.getElementById('app')
  rail = document.getElementById('ide-rail')
  side = document.getElementById('side')
  assistantSessions = document.getElementById('assistant-sessions')
  toolbarContext = document.getElementById('shell-toolbar-context')
  if (!root || !rail || !side) return null

  scrim = document.createElement('button')
  scrim.type = 'button'
  scrim.className = 'shell-context-scrim'
  scrim.hidden = true
  scrim.setAttribute('aria-label', '关闭当前工具列')
  root.querySelector('.workspace')?.append(scrim)
  scrim.addEventListener('click', () => {
    applyMobileContext(false)
  })
  const contextShell = root.querySelector('.context-shell')
  contextShell?.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || !contextOpen) return
    const focusable = [...contextShell.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), [href], [tabindex="0"]')]
      .filter((element) => element.getClientRects().length && !element.closest('[hidden], [inert]'))
    if (!focusable.length) return
    const first = focusable[0], last = focusable.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !contextOpen) return
    if (document.querySelector('dialog[open], .db-side-sheet, .db-column-popover, .ctx-menu')) return
    event.preventDefault(); event.stopPropagation(); applyMobileContext(false)
  }, true)

  rail.addEventListener('click', (event) => {
    const button = event.target.closest('[data-shell-nav]')
    if (button) {
      event.preventDefault()
      setShellNav(button.dataset.shellNav)
      if (compact()) applyMobileContext(false, { restore: false })
    }
  })
  rail.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const buttons = [...rail.querySelectorAll('button')]
    const current = buttons.indexOf(event.target)
    if (current < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  })
  const collapse = rail.querySelector('[data-nav-collapse]')
  if (collapse) collapse.onclick = toggleContext
  document.getElementById('shell-context-toggle')?.addEventListener('click', toggleContext)
  window.addEventListener('resize', () => {
    if (!compact()) {
      applyMobileContext(false, { restore: false })
    }
    updateShell()
  })

  const initial = activeWorkspaceTab()
  const page = rt.workbench?.page
  if (page === 'settings' || initial?.kind === 'settings') currentNav = 'settings'
  else if (initial?.kind === 'query' || initial?.kind === 'object' || initial?.kind === 'compare') currentNav = 'queries'
  else currentNav = 'home'
  updateShell()
  return { update: updateShell, setNav: setShellNav, current: () => currentNav, toggleContext, onRightToolOpened, onPageChanged: onShellPageChanged }
}

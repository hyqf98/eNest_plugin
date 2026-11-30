/**
 * tree.js — 左侧连接树
 * 按 KIND_META 顺序分组（kafka/rabbitmq/mqtt/rocketmq）；连接项 = 名称 + env chip + 只读🔒 + EMQX 适配◐
 * 点击 = 打开/激活 Tab；右键菜单 = 打开/编辑/复制配置/切换只读/删除（confirmDanger 两段式）
 * 树头 ⊕ 新建连接；#resizer-tree 拖宽持久化 store.ui.treeWidth
 */
import { kindLabel, kindList, pathValue, presentationOf, connectionFieldsOf, descriptorOf, driverCatalogIssue } from './kinds.js'
import { emptyState, envChip, showContextMenu, confirmDanger, escapeHtml } from './components.js'
import api from './api.js'
import store from './store.js'
import { renderAll, activateWithPage, closeConnTab, forgetSessionCaps, openSettings, showConnections } from './tabs.js'

let resizeBound = false
let searchText = ''
let navigationMode = 'shell'
let drawerOpen = false
let drawerTrigger = null
let navigationCleanup = null
const MIN_TREE_WIDTH = 204
const MAX_TREE_WIDTH = 398
const DEFAULT_TREE_WIDTH = 240
const clampTreeWidth = width => Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, Math.round(width)))

export function renderTree() {
  const root = document.getElementById('tree')
  if (!root) return
  const focused = document.activeElement?.id === 'connection-search'
  const selection = focused ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null
  const installed = kindList()
  const showSearch = !isCompact() && store.connections.some(connection => installed.some(driver => driver.kind === connection.kind))
  const query = showSearch ? searchText.trim().toLowerCase() : ''
  root.innerHTML = ''

  const head = document.createElement('div')
  head.className = 'tree-head'
  const headLabel = document.createElement('span')
  headLabel.textContent = '连接'
  head.append(headLabel)
  if (installed.length) {
    const headAdd = document.createElement('button')
    headAdd.type = 'button'
    headAdd.title = '新建连接'
    headAdd.setAttribute('aria-label', '新建连接')
    headAdd.textContent = '＋'
    headAdd.addEventListener('click', () => {
      import('./connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
    })
    head.append(headAdd)
  }
  root.appendChild(head)
  const search = document.createElement('input')
  search.id = 'connection-search'
  search.type = 'search'
  search.className = 'connection-search'
  search.placeholder = '搜索连接、环境或类型'
  search.setAttribute('aria-label', '搜索连接')
  search.value = searchText
  const updateSearch = event => {
    if (event.isComposing || searchText === search.value) return
    searchText = search.value
    renderTree()
  }
  search.addEventListener('input', updateSearch)
  search.addEventListener('compositionend', updateSearch)
  if (showSearch) root.append(search)

  const scroll = document.createElement('div')
  scroll.className = 'tree-scroll'

  const groups = new Map(installed.map((d) => [d.kind, []]))
  for (const conn of store.connections) {
    groups.get(conn.kind)?.push(conn)
  }

  for (const kind of groups.keys()) {
    const conns = (groups.get(kind) || []).filter(conn => `${conn.name} ${conn.env || ''} ${conn.note || ''} ${kind}`.toLowerCase().includes(query))
    if (!conns.length) continue
    const collapsed = store.ui.collapsedGroups?.includes(kind)
    const group = document.createElement('div')
    group.className = 'tree-group'

    const label = document.createElement('button')
    label.type = 'button'
    label.setAttribute('aria-expanded', String(!collapsed))
    label.className = 'g-label'
    label.dataset.connectionGroup = kind
    label.title = collapsed ? '展开分组' : '折叠分组'
    label.innerHTML = `<span class="group-caret" aria-hidden="true"></span><span>${escapeHtml(kindLabel(kind))}</span><span class="cnt">${conns.length}</span>`
    label.addEventListener('click', () => {
      const list = store.ui.collapsedGroups ?? []
      store.setUi('collapsedGroups', list.includes(kind) ? list.filter((k) => k !== kind) : [...list, kind])
      renderTree()
      root.querySelector(`[data-connection-group="${CSS.escape(kind)}"]`)?.focus()
    })
    group.appendChild(label)

    if (!collapsed) {
      for (const conn of conns) {
        group.appendChild(renderTreeItem(conn))
      }
    }
    scroll.appendChild(group)
  }

  if (!scroll.childElementCount) {
    const issue = driverCatalogIssue()
    const title = issue?.title ?? (query ? '没有匹配的连接' : installed.length ? '暂无连接' : '暂无可用驱动')
    scroll.append(emptyState(title))
  }
  root.appendChild(scroll)

  bindTreeResize()
  if (focused && showSearch) { search.focus(); search.setSelectionRange(...selection) }
}

function renderTreeItem(conn) {
  const item = document.createElement('div')
  item.className = 'tree-item' + (store.activeTab === conn.id ? ' on' : '')
  item.tabIndex = 0
  item.dataset.rowActions = ''
  item.setAttribute('role', 'group')
  item.setAttribute('aria-label', conn.name || conn.id)
  item.dataset.connection = conn.id
  item.setAttribute('aria-current', store.activeTab === conn.id ? 'true' : 'false')
  item.title = conn.note ? `${conn.name || conn.id} · ${conn.note}` : (conn.name || conn.id)

  const name = document.createElement('span')
  name.className = 'tname'
  name.textContent = conn.name || conn.id
  item.appendChild(name)
  item.insertAdjacentHTML('beforeend', envChip(conn.env))

  if (conn.readOnly) {
    const lock = document.createElement('span')
    lock.className = 'lock'
    lock.innerHTML = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/></svg>'
    lock.title = '只读'
    lock.setAttribute('role', 'img')
    lock.setAttribute('aria-label', '只读')
    item.appendChild(lock)
  }
  const badge = presentationOf(conn.kind).integrationBadge
  if (badge && !pathValue(conn, badge.field)) {
    const half = document.createElement('span')
    half.className = 'lock'
    half.textContent = '◐'
    half.title = badge.missingLabel
    item.appendChild(half)
  }

  const open = () => {
    activateWithPage(conn.id)
    if (isCompact()) closeNavigation()
  }
  item.addEventListener('click', open)
  item.addEventListener('keydown', event => {
    if (event.target !== item || event.isComposing || !['Enter', ' '].includes(event.key)) return
    event.preventDefault(); open()
  })
  item.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    showConnectionMenu(conn, e.clientX, e.clientY)
  })
  const actions = document.createElement('span')
  actions.className = 'pk-row-actions'
  const more = document.createElement('button')
  more.type = 'button'
  more.className = 'pk-btn pk-btn-ghost pk-btn-sm'
  more.textContent = '⋯'
  more.setAttribute('aria-label', `${conn.name || conn.id} 的更多操作`)
  more.setAttribute('aria-haspopup', 'menu')
  more.addEventListener('click', event => {
    event.stopPropagation()
    const rect = more.getBoundingClientRect()
    showConnectionMenu(conn, rect.right, rect.bottom)
  })
  actions.append(more)
  item.append(actions)
  return item
}

export function showConnectionMenu(conn, x, y) {
  showContextMenu(x, y, [
    { label: '打开', icon: '↗', onClick: () => activateWithPage(conn.id) },
    { label: '编辑…', icon: '✎', onClick: () => import('./connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer(conn)) },
    { label: '复制配置', icon: '⧉', onClick: () => duplicateConnection(conn) },
    { label: conn.readOnly ? '取消只读' : '切换只读', icon: '🔒', onClick: () => toggleReadOnly(conn) },
    'hr',
    { label: '删除…', icon: '🗑', danger: true, onClick: () => removeConnectionFlow(conn) }
  ])
}

async function duplicateConnection(conn) {
  try {
    const copy = {
      ...structuredClone(conn),
      id: store.uid('mwc'),
      name: `${conn.name || '连接'}-副本`,
      createdAt: undefined,
      updatedAt: undefined
    }
    copy.secretRef = undefined // 凭据不复制，需重新输入密码
    delete copy.secretRef
    store.upsertConnection(copy)
    renderAll()
    void api.toast('已复制连接配置（凭据需重新填写）', 'success')
  } catch (e) {
    void api.toast(e?.message || '复制失败', 'error')
  }
}

async function toggleReadOnly(conn) {
  const fresh = store.getConnection(conn.id)
  if (!fresh) return
  try {
    forgetSessionCaps(conn.id)
    store.upsertConnection({ ...fresh, readOnly: !fresh.readOnly })
    renderAll()
    void api.toast(fresh.readOnly ? '已取消只读' : '已设为只读', 'success')
  } catch (e) {
    void api.toast(e?.message || '操作失败', 'error')
  }
}

async function removeConnectionFlow(conn) {
  const name = conn.name || conn.id
  const ok = await confirmDanger({
    title: '删除连接',
    message: `将删除连接「${name}」的配置与已存凭据（vault），不会影响中间件实例数据。`,
    requireText: name,
    confirmLabel: '删除连接'
  })
  if (!ok) return
  // 关会话（若开着）
  try {
    await api.closeConnection(api.sessionKeyOf(conn.id))
  } catch { /* 会话可能不存在 */ }
  // 删凭据
  if (conn.secretRef) {
    try {
      await api.vault.remove(conn.secretRef)
    } catch { /* host lag 不阻断本地删除 */ }
  }
  const refs = new Set(connectionFieldsOf(conn.kind).filter(field => field.secretRefPath).map(field => pathValue(conn, field.secretRefPath)))
  refs.delete(conn.secretRef)
  await Promise.allSettled([...refs].filter(Boolean).map(ref => api.vault.remove(ref)))
  if (store.tabs.includes(conn.id)) closeConnTab(conn.id)
  await api.forgetConnection(conn.id).catch(() => {})
  store.removeConnection(conn.id)
  renderAll()
  void api.toast(`已删除连接「${name}」`, 'success')
}

/** Pointer capture keeps the splitter under the pointer; Escape restores its start width. */
function bindTreeResize() {
  if (resizeBound) return
  const handle = document.getElementById('resizer-tree')
  const side = document.getElementById('mw-side')
  if (!handle || !side) return
  resizeBound = true
  let drag = null
  const apply = width => {
    const value = clampTreeWidth(width)
    side.style.setProperty('--mw-side-width', `${value}px`)
    handle.setAttribute('aria-valuenow', String(value))
    return value
  }
  handle.setAttribute('aria-valuemin', String(MIN_TREE_WIDTH))
  handle.setAttribute('aria-valuemax', String(MAX_TREE_WIDTH))
  handle.addEventListener('pointerdown', event => {
    if (isCompact() || event.button !== 0) return
    drag = { x: event.clientX, width: side.getBoundingClientRect().width, id: event.pointerId }
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('active')
    event.preventDefault()
  })
  handle.addEventListener('pointermove', event => { if (drag) apply(drag.width + event.clientX - drag.x) })
  const end = cancelled => {
    if (!drag) return
    const current = drag
    drag = null
    if (cancelled || isCompact() || side.closest('.navigation-hidden')) apply(current.width)
    else store.setUi('treeWidth', side.getBoundingClientRect().width)
    handle.classList.remove('active')
    if (handle.hasPointerCapture(current.id)) handle.releasePointerCapture(current.id)
  }
  handle.addEventListener('pointerup', () => end(false))
  handle.addEventListener('pointercancel', () => end(true))
  handle.addEventListener('lostpointercapture', () => end(true))
  document.addEventListener('keydown', event => { if (drag && event.key === 'Escape') { event.preventDefault(); end(true) } })
  handle.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const width = event.key === 'Home' ? MIN_TREE_WIDTH : event.key === 'End' ? MAX_TREE_WIDTH : side.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 10 : -10)
    store.setUi('treeWidth', apply(width))
  })
}
function isCompact() { return navigationMode === 'quick' || window.innerWidth < 720 }
function isSettingsActive() { return store.tasks.some(task => task.id === store.activeTask && task.pageId === 'settings') }
function updateNavigation() {
  const compact = isCompact()
  const settings = isSettingsActive()
  const app = document.getElementById('app')
  if (!compact || app.classList.contains('settings-active') !== settings) {
    drawerOpen = false
    drawerTrigger = null
  }
  const hidden = compact ? !drawerOpen : !!store.ui.navigationCollapsed
  app.classList.toggle('settings-active', settings)
  app.classList.toggle('navigation-compact', compact)
  app.classList.toggle('navigation-hidden', hidden)
  app.classList.toggle('navigation-open', compact && !hidden)
  document.getElementById('tree').hidden = settings
  document.getElementById('mw-settings-nav').hidden = !settings
  const panel = document.getElementById('mw-nav-panel')
  panel.inert = hidden
  panel.setAttribute('aria-hidden', String(hidden))
  for (const [id, current] of [['nav-connections', !settings], ['nav-settings', settings]]) {
    const button = document.getElementById(id)
    button.setAttribute('aria-current', current ? 'page' : 'false')
    button.setAttribute('aria-expanded', String(current && !hidden))
  }
  const toggle = document.getElementById('nav-toggle')
  toggle.setAttribute('aria-expanded', String(!hidden))
  toggle.title = hidden ? '展开侧栏' : '收起侧栏'
  toggle.setAttribute('aria-label', toggle.title)
  document.getElementById('nav-scrim').hidden = !compact || hidden
}
export function closeNavigation() {
  if (!drawerOpen || !isCompact()) return false
  drawerOpen = false
  const focus = drawerTrigger
  drawerTrigger = null
  updateNavigation()
  focus?.focus({ preventScroll: true })
  return true
}
export function focusConnectionNavigation() {
  if (isSettingsActive()) return
  const toggle = document.getElementById('nav-toggle')
  if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click()
  const tree = document.getElementById('tree')
  const target = tree.querySelector('[aria-current="true"]') || tree.querySelector('[data-connection]') || tree.querySelector('[data-connection-group]') || toggle
  target.focus()
}
export function disposeNavigation() {
  navigationCleanup?.()
  navigationCleanup = null
}
export function initializeNavigation(mode) {
  disposeNavigation()
  navigationMode = mode
  const rail = document.getElementById('mw-nav-rail')
  const connectionsButton = document.getElementById('nav-connections')
  const settingsButton = document.getElementById('nav-settings')
  const categories = document.getElementById('mw-settings-nav')
  const toggle = document.getElementById('nav-toggle')
  const scrim = document.getElementById('nav-scrim')
  const shell = document.getElementById('open-shell')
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
    enabled: () => !isSettingsActive() && kindList().length > 0 && (isCompact() ? !drawerOpen : !!store.ui.navigationCollapsed),
    handleClick: false,
    side: 'right', delay: 120, hideDelay: 300, ariaLabel: '收起连接导航快捷入口',
    onPick: key => {
      if (key.startsWith('connection:')) activateWithPage(key.slice(11))
      if (key === 'new') void import('./connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
    },
  })
  const showDrawer = trigger => {
    drawerOpen = true
    drawerTrigger = trigger
    updateNavigation()
  }
  const selectNavigation = (button, switching, activate) => {
    flyout.hide()
    if (switching) activate()
    if (isCompact()) {
      if (switching || !drawerOpen) showDrawer(button)
      else closeNavigation()
    } else if (store.ui.navigationCollapsed) {
      store.setUi('navigationCollapsed', false)
      updateNavigation()
    }
  }
  const onConnections = () => selectNavigation(connectionsButton, isSettingsActive(), showConnections)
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
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const buttons = [...rail.querySelectorAll('button:not([hidden])')]
    const current = buttons.indexOf(event.target)
    if (current < 0) return
    event.preventDefault()
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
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
    const compactChanged = document.getElementById('app').classList.contains('navigation-compact') !== isCompact()
    updateNavigation()
    if (compactChanged) renderTree()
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
  navigationCleanup = () => {
    flyout.destroy()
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
export function applyTreeWidth(mode) {
  navigationMode = mode
  const side = document.getElementById('mw-side')
  if (!side) return
  const width = clampTreeWidth(Number(store.ui.treeWidth) || DEFAULT_TREE_WIDTH)
  side.style.setProperty('--mw-side-width', `${width}px`)
  document.getElementById('resizer-tree')?.setAttribute('aria-valuenow', String(width))
  document.getElementById('open-shell').hidden = mode !== 'quick'
  updateNavigation()
}

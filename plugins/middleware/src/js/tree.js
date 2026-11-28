/**
 * tree.js — 左侧连接树
 * 按 KIND_META 顺序分组（kafka/rabbitmq/mqtt/rocketmq）；连接项 = 名称 + env chip + 只读🔒 + EMQX 适配◐
 * 点击 = 打开/激活 Tab；右键菜单 = 打开/编辑/复制配置/切换只读/删除（confirmDanger 两段式）
 * 底部 ⊕ 新建连接；#resizer-tree 拖宽持久化 store.ui.treeWidth
 */
import { kindLabel, kindDot, kindList, pathValue, presentationOf, connectionFieldsOf } from './kinds.js'
import { emptyState, envChip, showContextMenu, confirmDanger, escapeHtml } from './components.js'
import api from './api.js'
import store from './store.js'
import { renderAll, activateWithPage, closeConnTab, forgetSessionCaps, openSettings } from './tabs.js'
import { forgetStatus } from './status.js'

let resizeBound = false
let searchText = ''
let navigationMode = 'shell'
let drawerOpen = false
let navigationCleanup = null

export function renderTree() {
  const root = document.getElementById('tree')
  if (!root) return
  const focused = document.activeElement?.id === 'connection-search'
  const selection = focused ? document.activeElement.selectionStart : null
  const installed = kindList()
  const showSearch = !isCompact() && store.connections.some(connection => installed.some(driver => driver.kind === connection.kind))
  const query = showSearch ? searchText.trim().toLowerCase() : ''
  root.innerHTML = ''

  const head = document.createElement('div')
  head.className = 'tree-head'
  const headLabel = document.createElement('span')
  headLabel.textContent = '连接'
  const headAdd = document.createElement('button')
  headAdd.type = 'button'
  headAdd.title = '新建连接'
  headAdd.disabled = installed.length === 0
  headAdd.textContent = '＋'
  headAdd.addEventListener('click', () => {
    import('./connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
  })
  head.append(headLabel, headAdd)
  root.appendChild(head)
  const search = document.createElement('input')
  search.id = 'connection-search'
  search.type = 'search'
  search.className = 'connection-search'
  search.placeholder = '搜索连接、环境或类型'
  search.setAttribute('aria-label', '搜索连接')
  search.value = searchText
  search.addEventListener('input', () => { searchText = search.value; renderTree() })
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
    label.style.cursor = 'pointer'
    label.title = collapsed ? '展开分组' : '折叠分组'
      label.innerHTML = `${kindDot(kind)}<span>${escapeHtml(kindLabel(kind))}</span><span class="cnt">${conns.length}</span>`
    label.addEventListener('click', () => {
      const list = store.ui.collapsedGroups ?? []
      store.setUi('collapsedGroups', list.includes(kind) ? list.filter((k) => k !== kind) : [...list, kind])
      renderTree()
    })
    group.appendChild(label)

    if (!collapsed) {
      for (const conn of conns) {
        group.appendChild(renderTreeItem(conn))
      }
    }
    scroll.appendChild(group)
  }

  if (!scroll.childElementCount) scroll.append(emptyState(query ? '没有匹配的连接' : installed.length ? '暂无连接' : '先从驱动市场安装驱动'))
  root.appendChild(scroll)

  // 新建入口只在树头留一个“＋”：底部再放一条同名按钮会让同一动作出现两处。
  const foot = document.createElement('div')
  foot.className = 'tree-foot'
  const settings = document.createElement('button')
  settings.className = 'tree-foot-btn'; settings.textContent = '设置'; settings.dataset.openSettings = ''
  settings.title = '界面主题、快捷键与输入提示'
  settings.onclick = () => { closeNavigation(); openSettings() }
  const market = document.createElement('button')
  market.type = 'button'; market.className = 'tree-foot-btn'; market.textContent = '驱动市场'
  market.onclick = () => { closeNavigation(); void import('./extensions.js').then(({ showDriverMarket }) => showDriverMarket()).catch(error => api.toast(error.message, 'error')) }
  foot.append(market, settings)
  root.appendChild(foot)

  bindTreeResize()
  if (focused && showSearch) { search.focus(); search.setSelectionRange(selection, selection) }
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
  item.appendChild(elHtml(kindDot(conn.kind)))
  item.appendChild(name)
  item.insertAdjacentHTML('beforeend', envChip(conn.env))

  if (conn.readOnly) {
    const lock = document.createElement('span')
    lock.className = 'lock'
    lock.textContent = '🔒'
    lock.title = '只读'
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

function elHtml(html) {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  return t.content.firstChild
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
    renderTree()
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
    renderTree()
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
  forgetStatus(conn.id)
  store.removeConnection(conn.id)
  renderTree()
  renderAll()
  void api.toast(`已删除连接「${name}」`, 'success')
}

/** Pointer capture keeps the splitter under the pointer; Escape restores its start width. */
function bindTreeResize() {
  if (resizeBound) return
  const handle = document.getElementById('resizer-tree')
  const tree = document.getElementById('tree')
  if (!handle || !tree) return
  resizeBound = true
  let drag = null
  const apply = width => {
    const value = Math.min(398, Math.max(258, Math.round(width)))
    tree.style.width = `${value}px`
    handle.setAttribute('aria-valuenow', String(value))
    return value
  }
  handle.setAttribute('aria-valuemin', '258')
  handle.setAttribute('aria-valuemax', '398')
  handle.addEventListener('pointerdown', event => {
    if (isCompact() || event.button !== 0) return
    drag = { x: event.clientX, width: tree.getBoundingClientRect().width, id: event.pointerId }
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('active')
    event.preventDefault()
  })
  handle.addEventListener('pointermove', event => { if (drag) apply(drag.width + event.clientX - drag.x) })
  const end = cancelled => {
    if (!drag) return
    const current = drag
    drag = null
    if (cancelled) apply(current.width)
    else store.setUi('treeWidth', tree.getBoundingClientRect().width)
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
    const width = event.key === 'Home' ? 258 : event.key === 'End' ? 398 : tree.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 10 : -10)
    store.setUi('treeWidth', apply(width))
  })
}
function isCompact() { return navigationMode === 'quick' || window.innerWidth < 720 }
function updateNavigation() {
  const compact = isCompact()
  const hidden = compact ? !drawerOpen : !!store.ui.navigationCollapsed
  document.getElementById('app').classList.toggle('navigation-compact', compact)
  document.getElementById('app').classList.toggle('navigation-hidden', hidden)
  document.getElementById('app').classList.toggle('navigation-open', compact && !hidden)
  const tree = document.getElementById('tree')
  tree.inert = hidden
  tree.setAttribute('aria-hidden', String(hidden))
  document.getElementById('nav-toggle').setAttribute('aria-expanded', String(!hidden))
  document.getElementById('nav-scrim').hidden = !compact || hidden
}
export function closeNavigation() {
  if (!drawerOpen) return false
  drawerOpen = false
  updateNavigation()
  document.getElementById('nav-toggle').focus()
  return true
}
export function disposeNavigation() {
  navigationCleanup?.()
  navigationCleanup = null
}
export function initializeNavigation(mode) {
  disposeNavigation()
  navigationMode = mode
  const toggle = document.getElementById('nav-toggle')
  const scrim = document.getElementById('nav-scrim')
  const shell = document.getElementById('open-shell')
  const flyout = window.PluginKit.hoverFlyout(toggle, () => [
    ...store.connections.map(conn => ({
      key: 'connection:' + conn.id,
      label: conn.name || conn.id,
      hint: kindLabel(conn.kind),
      checked: store.activeTab === conn.id,
    })),
    ...(store.connections.length ? ['sep'] : []),
    { key: 'new', label: '新建连接' },
    { key: 'settings', label: '设置' },
  ], {
    enabled: () => isCompact() ? !drawerOpen : !!store.ui.navigationCollapsed,
    handleClick: false,
    side: 'right', delay: 120, hideDelay: 300, ariaLabel: '收起连接导航快捷入口',
    onPick: key => {
      if (key.startsWith('connection:')) activateWithPage(key.slice(11))
      if (key === 'new') void import('./connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
      if (key === 'settings') openSettings()
    },
  })
  const onToggle = () => {
    flyout.hide()
    if (isCompact()) drawerOpen = !drawerOpen
    else store.setUi('navigationCollapsed', !store.ui.navigationCollapsed)
    updateNavigation()
    if (drawerOpen && isCompact()) {
      const tree = document.getElementById('tree')
      const target = tree.querySelector('[aria-current="true"]') || tree.querySelector('[data-connection]') || tree.querySelector('.tree-head button')
      target?.focus()
    }
  }
  const onNavigation = () => { renderTree(); updateNavigation() }
  const onResize = () => {
    flyout.hide()
    const compactChanged = document.getElementById('app').classList.contains('navigation-compact') !== isCompact()
    updateNavigation()
    if (compactChanged) renderTree()
  }
  const onShell = () => api.openInShell()
  toggle.addEventListener('click', onToggle)
  scrim.addEventListener('click', closeNavigation)
  document.addEventListener('mw-navigation-changed', onNavigation)
  window.addEventListener('resize', onResize)
  shell.addEventListener('click', onShell)
  navigationCleanup = () => {
    flyout.destroy()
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
  const tree = document.getElementById('tree')
  if (!tree) return
  tree.style.width = `${Math.max(258, Math.min(398, Number(store.ui.treeWidth) || 278))}px`
  document.getElementById('open-shell').hidden = mode !== 'quick'
  updateNavigation()
}

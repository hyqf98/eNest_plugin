/**
 * render.js — 左侧连接导航的展示控制：分组/树遍历、节点登记、焦点与滚动恢复、键盘导航。
 * HTML 由 ./templates.js 生成；所有函数继续接收 SidePanel 实例，模板只接收展示数据。
 */

import { ICON } from '../../icons.js'
import { connectionGroupsMarkup, sessionsMarkup, driversMarkup, searchResultsMarkup, connectionMarkup, treeStateMarkup, treeRowMarkup } from './templates.js'
import { CONNECTION_GROUP_ORDER, OBJECT_TYPES } from '../../constants.js'
import { state, getConnection, getConnectionGroup, setUiPref } from '../../store.js'
import { driverDescriptor } from '../../driverDirectory.js'
import { toast } from '../../api.js'
import { navIconSafe, rootKey, driverMeta } from './treeModel.js'

export function renderTree(panel) {
  if (panel.disposed) return
  panel._syncPreferences()
  panel._renderRail()
  if (panel.tool === 'sessions') return panel._renderSessions()
  if (panel.tool === 'drivers') return panel._renderDrivers()
  const focused = panel.el.list.contains(document.activeElement) ? document.activeElement : null
  const focusedConnection = focused?.closest('[data-connection-id]')?.dataset.connectionId
  const focus = focused?.dataset.focusKey || (focusedConnection ? rootKey(focusedConnection) : null)
  const scrollTop = panel.el.list.scrollTop || (!panel.restoredScroll ? Number(state.ui.treeScroll) || 0 : 0)
  const query = panel.surface === 'quick' ? '' : panel.el.search.value.trim().toLocaleLowerCase()
  // 自定义分组优先，其后是收藏 → 开发 → 预发 → 生产 → 测试 → 其它。
  const groupOrder = CONNECTION_GROUP_ORDER
  const groups = new Map()
  // Number(undefined) 是 NaN 会让比较器整体失效，收藏优先要用 !! 转布尔
  for (const conn of [...state.connections].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || (a.name || '').localeCompare(b.name || ''))) {
    const matches = `${conn.name} ${conn.host || ''} ${conn.database || ''} ${conn.driver} ${conn.fileLabel || ''}`.toLocaleLowerCase().includes(query)
    // 远程搜索已命中对象时，连接本身不再按名称过滤（否则连接列表会整体消失，树只剩结果组）
    if (query && !matches && !panel.search?.items?.length && !panel._subtreeMatches(rootKey(conn.id), query)) continue
    // 只有用户自建的分组才成组；环境标签（开发/预发/生产）不再分组，
    // 默认连接直接平铺在列表里，和自定义分组混排。
    const group = conn.groupId && getConnectionGroup(conn.groupId) ? `custom:${conn.groupId}` : 'default'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push({ conn, matches })
  }
  // 自建的空分组也要出现在列表里（只在无搜索时显示），建完分组立刻能看到标题
  if (!query) for (const g of state.connectionGroups) { const key = `custom:${g.id}`; if (!groups.has(key)) groups.set(key, []) }
  const orderedGroups = [...groups].sort(([a], [b]) => {
    const customA = a.startsWith('custom:'), customB = b.startsWith('custom:')
    if (customA !== customB) return customA ? -1 : 1
    if (customA && customB) {
      const indexA = state.connectionGroups.findIndex((group) => group.id === a.slice(7))
      const indexB = state.connectionGroups.findIndex((group) => group.id === b.slice(7))
      return indexA - indexB
    }
    const ia = groupOrder.indexOf(a), ib = groupOrder.indexOf(b)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b)
  })
  const markup = connectionGroupsMarkup({
    searchHtml: panel._renderSearchResults() || '', searchQuery: panel.search?.query,
    connectionCount: state.connections.length,
    collapsedGroups: new Set(state.ui.collapsedGroups || []),
    groups: orderedGroups.map(([group, conns]) => ({
      group,
      groupId: group.startsWith('custom:') ? group.slice(7) : '',
      groupLabel: group.startsWith('custom:') ? getConnectionGroup(group.slice(7))?.name || '未命名分组' : '',
      groupIcon: group.startsWith('custom:') ? getConnectionGroup(group.slice(7))?.icon || '' : '',
      connectionsHtml: conns.map(({ conn, matches }) => panel._renderConnection(conn, matches ? '' : query)).join('')
    }))
  })
  // 内容没变就复用现有 DOM：避免每次选中/刷新都整棵重建，触发闪烁。
  if (panel._lastListMarkup !== markup) {
    panel.el.list.innerHTML = markup
    panel._lastListMarkup = markup
  }
  if (panel.pendingOpenKey) {
    panel.el.list.querySelector(`[data-children-key="${CSS.escape(panel.pendingOpenKey)}"]`)?.classList.add('is-opening')
    panel.pendingOpenKey = ''
  }
  // 搜索命中节点注册进 nodes，单击 / 右键 / _openObject 才能解析
  for (const { node } of panel.search?.items || []) panel.nodes.set(node.key, node)
  const items = [...panel.el.list.querySelectorAll('[role=treeitem]')]
  const current = items.find((item) => item.dataset.focusKey === focus) || items.find((item) => item.getAttribute('aria-selected') === 'true') || items[0]
  for (const item of items) item.tabIndex = item === current ? 0 : -1
  if (focus) current?.focus({ preventScroll: true })
  panel.restoringScroll = true
  panel.el.list.scrollTop = scrollTop
  panel.restoredScroll = true
  panel.restoringScroll = false
  panel.setCollapsed(panel.collapsed)
  panel._autoloadExpanded()
}

/** 展开状态是持久化的、子节点数据不是：恢复后对「已展开但未加载」的连接根节点自动补一次读取 */
export function autoloadExpanded(panel) {
  if (panel.autoloadScheduled) return
  panel.autoloadScheduled = true
  queueMicrotask(() => {
    panel.autoloadScheduled = false
    if (panel.disposed || panel.tool !== 'connections') return
    for (const conn of state.connections) {
      const key = rootKey(conn.id)
      if (panel.expanded.has(key) && !panel.treeData.has(key) && !panel.requests.has(key) && !panel.errors.has(key) && driverDescriptor(conn.driver)) void panel.loadNode(key)
    }
  })
}

/** 左竖条：高亮当前工具 + 变更计数徽标留给右竖条；这里只管 active 态 */
export function renderRail(panel) {
  if (!panel.rail) return
  panel.rail.querySelectorAll('[data-nav]').forEach((button) => {
    const active = button.dataset.nav === (panel.tool || 'connections')
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  })
  const settings = panel.el.settingsPanel && !panel.el.settingsPanel.hidden
  panel.el.sessionsPanel.hidden = !(panel.tool === 'sessions' && !settings)
  panel.el.driversPanel.hidden = !(panel.tool === 'drivers' && !settings)
  const browser = panel.root.querySelector('.nav-browser')
  browser.hidden = settings || panel.tool !== 'connections'
}

export function renderSessions(panel) {
  const body = panel.el.sessionsPanel
  const tabs = panel.h.workspaceTabs?.() || []
  const activeId = panel.h.activeTabId?.()
  body.innerHTML = sessionsMarkup(tabs.map(tab => ({
    ...tab, description: [getConnection(tab.connectionId)?.name, tab.subtitle].filter(Boolean).join(' · '),
    iconHtml: navIconSafe(tab.icon)
  })), activeId)
  body.querySelectorAll('[data-session-row]').forEach((button) => button.addEventListener('contextmenu', (event) => {
    event.preventDefault()
    panel.h.onTabContext?.(tabs.find((tab) => tab.id === button.dataset.sessionRow), event)
  }))
}

export function renderDrivers(panel) {
  const body = panel.el.driversPanel
  const drivers = panel.h.driverList?.() || []
  body.innerHTML = driversMarkup(drivers)
}

export function subtreeMatches(panel, key, query) {
  return (panel.treeData.get(key) || []).some((node) => `${node.label} ${node.detail}`.toLocaleLowerCase().includes(query) || panel._subtreeMatches(node.key, query))
}

export function renderSearchResults(panel) {
  return searchResultsMarkup(panel.search, panel.selectedKey)
}

export function renderConnection(panel, conn, query) {
  const key = rootKey(conn.id), open = panel.expanded.has(key), meta = driverMeta(conn.driver)
  const active = conn.id === state.selectedConnectionId
  const connected = state.runtime.sessionKeys.has(conn.id)
  const metadata = [...panel.metadataSessions.values()].some((entry) => entry.connectionId === conn.id)
  const address = conn.host || conn.fileLabel || (driverDescriptor(conn.driver)?.transport === 'file' ? '本地文件' : conn.database || '未设置地址')
  const unavailable = !driverDescriptor(conn.driver)
  const status = connected ? '已连接' : metadata ? '对象浏览已连接' : unavailable ? '驱动不可用' : '未连接'
  return connectionMarkup({
    conn, key, open, meta, active, connected, metadata, address, unavailable, status,
    childrenHtml: open ? panel._renderChildren(key, conn, query, 1) : '',
    hasMore: panel.keyScans.get(key)?.hasMore, loading: panel.requests.has(key)
  })
}

export function renderChildren(panel, key, conn, query, depth) {
  const parent = panel.nodes.get(key)
  if (parent?.data.unsupportedReason) return treeStateMarkup('unsupported', { message: parent.data.unsupportedReason })
  if (key === rootKey(conn.id) && !panel.treeData.has(key) && !driverDescriptor(conn.driver)) return treeStateMarkup('driver')
  if (panel.requests.has(key) && !panel.treeData.has(key)) return treeStateMarkup('loading')
  if (panel.errors.has(key)) return treeStateMarkup('error', { message: panel.errors.get(key), key })
  if (!panel.treeData.has(key)) return treeStateMarkup('unloaded', { key })
  const nodes = panel.treeData.get(key).filter((node) => !query || `${node.label} ${node.detail}`.toLocaleLowerCase().includes(query) || panel._subtreeMatches(node.key, query))
  if (!nodes.length) return treeStateMarkup('empty', { query })
  // IDEA 式树行：图标 + 名称 + 右侧灰字类型；操作只在右键菜单和单击，不放行内按钮（展开箭头除外）
  return nodes.map((node) => {
    const open = panel.expanded.has(node.key), selected = panel.selectedKey === node.key
    const icon = ['database', 'schema', 'group'].includes(node.type) ? 'folder' : node.type === 'materialized_view' ? 'view' : ICON[node.type] ? node.type : 'table'
    return treeRowMarkup({
      node, key, depth, open, selected, icon,
      childrenHtml: open && node.expandable ? panel._renderChildren(node.key, conn, query, depth + 1) : ''
    })
  }).join('')
}

export function onKeydown(panel, event) {
  const item = event.target.closest('[role=treeitem]')
  if (!item || event.altKey || event.ctrlKey || event.metaKey) return
  if (item.dataset.selectConnection && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
    event.preventDefault()
    panel._connectionMenu(item.dataset.selectConnection, panel._menuAnchor(item))
    return
  }
  if (item.dataset.nodeKey && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
    const node = panel.nodes.get(item.dataset.nodeKey)
    if (node) {
      event.preventDefault()
      panel.h.onTreeContext?.(node, getConnection(node.connectionId), panel._menuAnchor(item))
      return
    }
  }
  const items = [...panel.el.list.querySelectorAll('[role=treeitem]')], index = items.indexOf(item), key = item.dataset.focusKey
  let next
  if (event.key === 'ArrowDown') next = items[Math.min(index + 1, items.length - 1)]
  else if (event.key === 'ArrowUp') next = items[Math.max(0, index - 1)]
  else if (event.key === 'Home') next = items[0]
  else if (event.key === 'End') next = items.at(-1)
  else if (event.key === 'ArrowRight' && item.hasAttribute('aria-expanded')) {
    if (!panel.expanded.has(key) || !panel.treeData.has(key)) void panel.toggleNode(key, undefined, true)
    else next = items[index + 1]
  } else if (event.key === 'ArrowLeft') {
    if (panel.expanded.has(key)) void panel.toggleNode(key, undefined, false)
    else next = items.find((candidate) => candidate.dataset.focusKey === item.dataset.parentKey)
  } else if (event.key === 'Enter') {
    if (item.dataset.selectConnection) void panel._connect(item.dataset.selectConnection).catch((error) => toast(error.message || String(error), 'error'))
    else if (OBJECT_TYPES.has(panel.nodes.get(key)?.type)) void panel._openObject(key, 'data').catch((error) => toast(error.message || String(error), 'error'))
    else if (item.hasAttribute('aria-expanded')) void panel.toggleNode(key)
  } else return
  event.preventDefault()
  if (next) { for (const candidate of items) candidate.tabIndex = candidate === next ? 0 : -1; next.focus(); next.scrollIntoView({ block: 'nearest' }) }
}

export function selectNode(panel, key) {
  panel.selectedKey = key
  setUiPref('treeSelectedKey', key)
  for (const row of panel.el.list.querySelectorAll('.nav-tree-row')) row.classList.toggle('active', row.dataset.nodeKey === key)
  for (const item of panel.el.list.querySelectorAll('[role=treeitem]')) {
    if (item.dataset.nodeKey) item.setAttribute('aria-selected', String(item.dataset.nodeKey === key))
    item.tabIndex = item.dataset.focusKey === key ? 0 : -1
  }
}

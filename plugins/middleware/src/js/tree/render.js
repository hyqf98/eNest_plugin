/**
 * render.js — 左侧连接树渲染：树头（＋新建）/ 搜索框 / 按 kinds 注册表顺序分组 / 连接项 / 右键与 ⋯ 菜单
 * 分组折叠状态存 store.ui.collapsedGroups；选中态跟随 store.activeTab。
 * 搜索框常驻，搜索仅筛选列表。切换任务时只更新当前连接，保留树的焦点和滚动位置。
 * 只依赖 navigation.js（状态机），不反向依赖 compact.js，避免静态循环。
 */
import { kindLabel, kindList, pathValue, presentationOf, driverCatalogIssue } from '@mw/kinds.js'
import { emptyState, searchField } from '@mw/components.js'
import store from '@mw/store.js'
import { activateWithPage } from '@mw/tabs.js'
import { nav, isCompact } from './state.js'
import { bindTreeResize } from './resize.js'
import { closeNavigation } from './navigation.js'
import { showConnectionMenu } from './menu.js'
import { createTreeGroup, createTreeHeader, createTreeItem } from './templates.js'

// store 更新连接时会替换对象，驱动刷新会替换清单。仅两者变化时重建树节点。
let renderedTree

export function renderTree() {
  const root = document.getElementById('tree')
  if (!root) return
  const installed = kindList()
  if (renderedTree?.root === root && renderedTree.installed === installed &&
      renderedTree.connections.length === store.connections.length &&
      renderedTree.connections.every((conn, index) => conn === store.connections[index])) {
    renderedTree.select()
    return
  }
  const focused = document.activeElement?.id === 'connection-search'
  const groups = new Map(installed.map(driver => [driver.kind, []]))
  for (const conn of store.connections) groups.get(conn.kind)?.push(conn)
  const showSearch = store.connections.some(conn => groups.has(conn.kind))
  if (!showSearch) nav.searchText = ''
  const { head, headAdd, search } = createTreeHeader(installed.length, nav.searchText)
  headAdd?.addEventListener('click', () => {
    import('@mw/connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
  })
  const scroll = document.createElement('div')
  scroll.className = 'tree-scroll'
  root.replaceChildren(head)
  if (showSearch) root.append(searchField(search))
  root.append(scroll)
  const items = new Map()
  for (const [kind, conns] of groups) {
    for (const conn of conns) {
      const text = [conn.name, conn.env, conn.note, kind, kindLabel(kind)].join(' ').toLowerCase()
      items.set(conn, { node: renderTreeItem(conn), text })
    }
  }
  function select() {
    for (const [conn, { node }] of items) {
      const active = conn.id === store.activeTab
      if (node.classList.contains('on') !== active) {
        node.classList.toggle('on', active)
        node.setAttribute('aria-current', String(active))
      }
    }
  }
  // 搜索时展开所有命中的分组，手动收起只在本次搜索生效。
  const foldedMatches = new Set()
  function filter() {
    const query = nav.searchText.trim().toLowerCase()
    const matches = document.createDocumentFragment()
    for (const [kind, conns] of groups) {
      const rows = conns.map(conn => items.get(conn)).filter(item => item.text.includes(query))
      if (!rows.length) continue
      let collapsed = query ? foldedMatches.has(kind) : store.ui.collapsedGroups?.includes(kind)
      const { group, label } = createTreeGroup(kind, kindLabel(kind), rows.length, collapsed)
      group.append(label)
      const nodes = rows.map(row => row.node)
      if (!collapsed) group.append(...nodes)
      label.addEventListener('click', () => {
        collapsed = !collapsed
        if (query) {
          if (collapsed) foldedMatches.add(kind)
          else foldedMatches.delete(kind)
        } else {
          const list = store.ui.collapsedGroups ?? []
          store.setUi('collapsedGroups', collapsed ? [...list, kind] : list.filter(k => k !== kind))
        }
        label.setAttribute('aria-expanded', String(!collapsed))
        label.title = collapsed ? '展开分组' : '折叠分组'
        if (collapsed) nodes.forEach(node => node.remove())
        else group.append(...nodes)
        group.classList.toggle('mw-tree-enter', !collapsed)
      })
      matches.append(group)
    }
    if (!matches.childElementCount) {
      const issue = driverCatalogIssue()
      const title = issue?.title ?? (query ? '没有匹配的连接' : installed.length ? '暂无连接' : '暂无可用驱动')
      matches.append(emptyState(title))
    }
    scroll.replaceChildren(matches)
    scroll.scrollTop = 0
  }
  function updateSearch(event) {
    if (event.isComposing || nav.searchText === search.value) return
    nav.searchText = search.value
    foldedMatches.clear()
    filter()
  }
  search.addEventListener('input', updateSearch)
  search.addEventListener('compositionend', updateSearch)
  search.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      scroll.querySelector('[data-connection]')?.focus()
    } else if (event.key === 'Escape' && search.value) {
      event.preventDefault()
      search.value = ''
      updateSearch(event)
    }
  })
  renderedTree = { root, installed, connections: [...store.connections], select }
  filter()
  bindTreeResize()
  if (focused && showSearch) search.focus()
}

function renderTreeItem(conn) {
  const badge = presentationOf(conn.kind).integrationBadge
  const { item, actions, more } = createTreeItem(conn, store.activeTab === conn.id, badge, badge && !pathValue(conn, badge.field))

  const open = () => {
    activateWithPage(conn.id)
    if (isCompact()) closeNavigation()
  }
  item.addEventListener('click', open)
  item.addEventListener('keydown', event => {
    if (event.target !== item || event.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const rows = [...item.closest('.tree-scroll').querySelectorAll('[data-connection]')]
      const index = rows.indexOf(item) + (event.key === 'ArrowUp' ? -1 : 1)
      if (index < 0) document.getElementById('connection-search')?.focus()
      else rows[index]?.focus()
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  })
  item.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    showConnectionMenu(conn, e.clientX, e.clientY)
  })
  more.addEventListener('click', event => {
    event.stopPropagation()
    const rect = more.getBoundingClientRect()
    showConnectionMenu(conn, rect.right, rect.bottom)
  })
  actions.append(more)
  item.append(actions)
  return item
}

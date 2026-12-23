/**
 * render.js — 左侧连接树渲染：树头（＋新建）/ 搜索框 / 按 kinds 注册表顺序分组 / 连接项 / 右键与 ⋯ 菜单
 * 分组折叠状态存 store.ui.collapsedGroups；选中态跟随 store.activeTab。
 * 搜索框聚焦与选区在重绘后恢复（避免输入时丢焦点）。DOM id / data-* 由测试依赖，勿改。
 * 只依赖 navigation.js（状态机），不反向依赖 compact.js，避免静态循环。
 */
import { kindLabel, kindList, pathValue, presentationOf, driverCatalogIssue } from '@mw/kinds.js'
import { emptyState } from '@mw/components.js'
import store from '@mw/store.js'
import { activateWithPage } from '@mw/tabs.js'
import { nav, isCompact } from './state.js'
import { bindTreeResize } from './resize.js'
import { closeNavigation } from './navigation.js'
import { showConnectionMenu } from './menu.js'
import { createTreeGroup, createTreeHeader, createTreeItem } from './templates.js'

/** 刚被用户展开的分组 kind：下一次重绘给组内的连接行播一次 180ms 淡入上移，画完即清。
 *  放模块级是因为 renderTree() 重绘是一次全新调用，函数内的局部变量带不过去。 */
let expandingGroup = null

export function renderTree() {
  const root = document.getElementById('tree')
  if (!root) return
  const focused = document.activeElement?.id === 'connection-search'
  const selection = focused ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null
  const installed = kindList()
  const showSearch = !isCompact() && store.connections.some(connection => installed.some(driver => driver.kind === connection.kind))
  const query = showSearch ? nav.searchText.trim().toLowerCase() : ''
  root.innerHTML = ''

  const { head, headAdd, search } = createTreeHeader(installed.length, nav.searchText)
  headAdd?.addEventListener('click', () => {
    import('@mw/connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer())
  })
  root.appendChild(head)
  const updateSearch = event => {
    if (event.isComposing || nav.searchText === search.value) return
    nav.searchText = search.value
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
    const { group, label } = createTreeGroup(kind, kindLabel(kind), conns.length, collapsed)
    label.addEventListener('click', () => {
      const list = store.ui.collapsedGroups ?? []
      const willOpen = list.includes(kind)
      store.setUi('collapsedGroups', willOpen ? list.filter((k) => k !== kind) : [...list, kind])
      expandingGroup = willOpen ? kind : null
      renderTree()
      root.querySelector(`[data-connection-group="${CSS.escape(kind)}"]`)?.focus()
    })
    group.appendChild(label)

    if (!collapsed) {
      for (const conn of conns) {
        const item = renderTreeItem(conn)
        if (expandingGroup === kind) {
          item.classList.add('mw-tree-enter')
          // animationend 摘类；兜底一个定时器，减少动态效果下动画时长被压到 0.01ms 时事件不一定派发
          item.addEventListener('animationend', () => item.classList.remove('mw-tree-enter'), { once: true })
          setTimeout(() => item.classList.remove('mw-tree-enter'), 400)
        }
        group.appendChild(item)
      }
    }
    scroll.appendChild(group)
  }
  expandingGroup = null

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
  const badge = presentationOf(conn.kind).integrationBadge
  const { item, actions, more } = createTreeItem(conn, store.activeTab === conn.id, badge, badge && !pathValue(conn, badge.field))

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
  more.addEventListener('click', event => {
    event.stopPropagation()
    const rect = more.getBoundingClientRect()
    showConnectionMenu(conn, rect.right, rect.bottom)
  })
  actions.append(more)
  item.append(actions)
  return item
}

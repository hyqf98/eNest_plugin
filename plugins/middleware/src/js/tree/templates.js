/**
 * templates.js — 连接树头、分组和行节点的结构，搜索、导航和菜单事件由 render.js 绑定。
 */
import { envChip, escapeHtml } from '@mw/components.js'
import { svg } from '@mw/icons.js'

export function createTreeHeader(hasDrivers, searchText) {
  const head = document.createElement('div')
  head.className = 'tree-head'
  const headLabel = document.createElement('span')
  headLabel.textContent = '连接'
  head.append(headLabel)
  let headAdd = null
  if (hasDrivers) {
    headAdd = document.createElement('button')
    headAdd.type = 'button'
    headAdd.title = '新建连接'
    headAdd.setAttribute('aria-label', '新建连接')
    headAdd.textContent = '＋'
    head.append(headAdd)
  }
  const search = document.createElement('input')
  search.id = 'connection-search'
  search.type = 'search'
  search.className = 'connection-search'
  search.placeholder = '搜索连接、环境或类型'
  search.setAttribute('aria-label', '搜索连接')
  search.value = searchText
  return { head, headAdd, search }
}

export function createTreeGroup(kind, kindName, count, collapsed) {
  const group = document.createElement('div')
  group.className = 'tree-group'

  const label = document.createElement('button')
  label.type = 'button'
  label.setAttribute('aria-expanded', String(!collapsed))
  label.className = 'g-label'
  label.dataset.connectionGroup = kind
  label.title = collapsed ? '展开分组' : '折叠分组'
  label.innerHTML = `<span class="group-caret" aria-hidden="true"></span><span>${escapeHtml(kindName)}</span><span class="cnt">${count}</span>`
  return { group, label }
}

export function createTreeItem(conn, active, badge, missingIntegration) {
  const item = document.createElement('div')
  item.className = 'tree-item' + (active ? ' on' : '')
  item.tabIndex = 0
  item.dataset.rowActions = ''
  item.setAttribute('role', 'group')
  item.setAttribute('aria-label', conn.name || conn.id)
  item.dataset.connection = conn.id
  item.setAttribute('aria-current', active ? 'true' : 'false')
  item.title = conn.note ? `${conn.name || conn.id} · ${conn.note}` : (conn.name || conn.id)

  const name = document.createElement('span')
  name.className = 'tname'
  name.textContent = conn.name || conn.id
  item.appendChild(name)
  item.insertAdjacentHTML('beforeend', envChip(conn.env))

  if (conn.readOnly) {
    const lock = document.createElement('span')
    lock.className = 'lock'
    lock.innerHTML = svg('lock')
    lock.title = '只读'
    lock.setAttribute('role', 'img')
    lock.setAttribute('aria-label', '只读')
    item.appendChild(lock)
  }
  if (badge && missingIntegration) {
    const half = document.createElement('span')
    half.className = 'lock'
    half.textContent = '◐'
    half.title = badge.missingLabel
    item.appendChild(half)
  }

  const actions = document.createElement('span')
  actions.className = 'pk-row-actions'
  const more = document.createElement('button')
  more.type = 'button'
  more.className = 'pk-btn pk-btn-ghost pk-btn-sm'
  more.textContent = '⋯'
  more.setAttribute('aria-label', `${conn.name || conn.id} 的更多操作`)
  more.setAttribute('aria-haspopup', 'menu')
  return { item, actions, more }
}

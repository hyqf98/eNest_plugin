/**
 * render-tree.js — 连接树与分组渲染，连接和菜单构建由组合根注入
 */
import { $, store, sessions, bindCtx, sidebarSearch, matchesSidebarFilters } from './core.js'
import { renderSelBar, renderTopStatus, updateFab } from './render.js'
import { groupHeadingHtml, profileCardMarkup } from '../templates/tree.js'

/** @type {{ connectProfile: Function, profileMenuItems: Function, groupMenuItems: Function }} */
let treeActions

/** 启动时由 composition.js 在任何渲染或事件绑定之前安装。 */
export function bindTreeActions(actions) {
  treeActions = actions
}

/* ========== left tree ========== */
export function renderLeft() {
  const tree = $('tree')
  if (!tree) return
  const ui = store.state.ui

  const searchInput = $('search-input')
  if (searchInput && document.activeElement !== searchInput) searchInput.value = ui.search || ''

  renderSelBar()

  const visible = store.state.profiles.filter(matchesSidebarFilters)
  if (!visible.length) {
    const label = !store.state.profiles.length ? '暂无连接' : sidebarSearch() ? '没有匹配的连接' : '暂无最近连接'
    tree.innerHTML = `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${label}</strong></div>`
  } else {
    const ungrouped = visible.filter((p) => !(p.groupId && store.findGroup(p.groupId)))
    const html = []
    html.push(renderGroupNode('', '未分组', ungrouped, 0, null))
    const roots = store.childrenOf('')
    for (const g of roots) html.push(renderGroupNode(g.id, g.name, null, 0, g))
    tree.innerHTML = html.join('')
  }

  let firstClick = null
  tree.onclick = event => {
    const id = event.target.closest('[data-profile]')?.dataset.profile
    if (event.detail === 1) firstClick = id
    if (event.detail < 2 || id === firstClick) return onTreeClick(event)
  }
  tree.ondblclick = event => {
    const id = event.target.closest('[data-profile]')?.dataset.profile
    if (id && id === firstClick) void treeActions.connectProfile(store.findProfile(id))
    firstClick = null
  }
  tree.onkeydown = event => {
    const card = event.target.closest('[data-profile]'); if (!card) return
    if (event.key === 'Enter') { event.preventDefault(); void treeActions.connectProfile(store.findProfile(card.dataset.profile)); return }
    const cards = [...tree.querySelectorAll('[data-profile]')], index = cards.indexOf(card)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? cards.length - 1 : event.key === 'ArrowDown' ? Math.min(cards.length - 1, index + 1) : event.key === 'ArrowUp' ? Math.max(0, index - 1) : -1
    if (next >= 0) { event.preventDefault(); cards[next].focus(); cards[next].scrollIntoView({ block: 'nearest' }) }
  }

  bindCtx(tree, (ev) => {
    const profileEl = ev.target.closest('[data-profile]')
    if (profileEl) return treeActions.profileMenuItems(profileEl.dataset.profile)
    const groupEl = ev.target.closest('[data-group]')
    if (groupEl) return treeActions.groupMenuItems(groupEl.dataset.group)
    return treeActions.groupMenuItems('')
  })
}

export function renderGroupNode(id, name, directProfiles, depth, group) {
  const ui = store.state.ui
  const collapsed = !!(ui.collapsedGroups || {})[id || '_root']
  const selected = ui.selectedGroupId === id
  const color = group?.color || ''
  const childGroups = group ? store.childrenOf(group.id) : store.childrenOf('')
  // 与 store.matchesFilters 保持一致：只剩搜索词与「最近连接」会过滤列表
  const searching = !!(sidebarSearch() || ui.filterRecent)
  const isOpen = searching || !collapsed
  const profiles =
    directProfiles ||
    store.profilesInGroup(id).filter(matchesSidebarFilters)
  const childCount = group
    ? childGroups.length + profiles.length
    : profiles.length

  let html =
    groupHeadingHtml(id, name, depth, selected, color, childCount, isOpen)

  if (isOpen) {
    for (const profile of profiles.slice().sort(store.sortProfiles)) {
      html += profileCardHtml(profile, depth + 1)
    }
    if (group) {
      for (const cg of childGroups) {
        html += renderGroupNode(cg.id, cg.name, null, depth + 1, cg)
      }
    }
  }
  html += '</div>'
  return html
}

export function profileCardHtml(p, depth) {
  const s = Array.from(sessions.values()).find((x) => x.profileId === p.id)
  const selected = store.state.ui.selectedProfileId === p.id
  return profileCardMarkup(p, depth, s, selected)
}

export async function onTreeClick(ev) {
  const t = ev.target
  const actEl = t.closest('[data-act]')
  const card = t.closest('[data-profile]')
  const act = actEl?.dataset?.act
  const id = actEl?.dataset?.id

  if (act === 'toggle-group') {
    ev.stopPropagation()
    const collapsed = { ...(store.state.ui.collapsedGroups || {}) }
    const key = id || '_root'
    collapsed[key] = !collapsed[key]
    store.setUi({ collapsedGroups: collapsed })
    renderLeft()
    return
  }
  if (act === 'select-group') {
    store.setUi({ selectedGroupId: id || '', selectedProfileId: '' })
    renderLeft()
    renderTopStatus()
    updateFab()
    return
  }

  if (card) {
    store.setUi({ selectedProfileId: card.dataset.profile })
    document.querySelectorAll('#tree [data-profile]').forEach(row => row.classList.toggle('selected', row.dataset.profile === card.dataset.profile))
    renderSelBar()
    renderTopStatus()
    updateFab()
  }
}


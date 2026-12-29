/**
 * render-tree.js — 连接树与分组渲染，连接和菜单构建由组合根注入
 */
import { $, store, sessions, bindCtx, showContextMenu, closeContextMenu, sidebarSearch, matchesSidebarFilters } from './core.js'
import { renderTopStatus, updateFab } from './render.js'
import { groupHeadingHtml, profileCardMarkup } from '../templates/tree.js'

/** @type {{ connectProfile: Function, profileMenuItems: Function, groupMenuItems: Function }} */
let treeActions

/** 启动时由 composition.js 在任何渲染或事件绑定之前安装。 */
export function bindTreeActions(actions) {
  treeActions = actions
}

/* ========== left tree ========== */
export function renderLeft() {
  window.SshWorkbenchBridge?.refreshOverview?.()
  const tree = $('tree')
  if (!tree) return
  const ui = store.state.ui

  const searchInput = $('search-input')
  if (searchInput && document.activeElement !== searchInput) searchInput.value = ui.search || ''

  // 只有用户建立的分组显示标题。无分组或已失去分组的旧连接平铺，空分组也能接收新连接。
  const groups = new Map(store.state.groups.map(group => [group.id, []]))
  const loose = []
  for (const profile of store.state.profiles.filter(matchesSidebarFilters).sort(store.sortProfiles)) {
    const target = groups.get(profile.groupId) || loose
    target.push(profile)
  }
  const filtering = !!(sidebarSearch() || ui.filterRecent)
  const live = new Map()
  for (const session of sessions.values()) {
    if (session.status === 'connected') live.set(session.profileId, session)
  }
  const renderProfile = (profile, depth) => profileCardMarkup(profile, depth, live.get(profile.id), ui.selectedProfileId === profile.id)
  const renderGroup = (group, depth) => {
    const profiles = groups.get(group.id)
    const children = store.childrenOf(group.id)
    const expanded = filtering || !ui.collapsedGroups?.[group.id]
    const nested = expanded ? children.map(child => renderGroup(child, depth + 1)).filter(Boolean) : []
    const count = profiles.length + (filtering ? nested.length : children.length)
    if (filtering && !count) return ''
    const selected = ui.selectedGroupId === group.id && !ui.selectedProfileId
    const heading = groupHeadingHtml(group.id, group.name, depth, selected, group.color, count, expanded)
    const rows = expanded ? profiles.map(profile => renderProfile(profile, depth + 1)).join('') : ''
    return heading + rows + nested.join('') + '</div>'
  }
  const grouped = store.childrenOf('').map(group => renderGroup(group, 0)).join('')
  const markup = grouped + loose.map(profile => renderProfile(profile, 0)).join('')
  $('quick-address').hidden = Boolean(store.state.profiles.length)
  const label = !store.state.profiles.length ? '暂无连接' : sidebarSearch() ? '没有匹配的连接' : '暂无最近连接'
  tree.innerHTML = markup || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${label}</strong></div>`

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
    if (event.isComposing) return
    const group = event.target.closest('[data-act="select-group"]')
    if (group && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      group.click()
      return
    }
    const card = event.target.closest('[data-profile]'); if (!card) return
    if (event.key === 'Enter') { event.preventDefault(); void treeActions.connectProfile(store.findProfile(card.dataset.profile)); return }
    const cards = [...tree.querySelectorAll('[data-profile]')], index = cards.indexOf(card)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? cards.length - 1 : event.key === 'ArrowDown' ? Math.min(cards.length - 1, index + 1) : event.key === 'ArrowUp' ? Math.max(0, index - 1) : -1
    if (next >= 0) { event.preventDefault(); cards[next].focus(); cards[next].scrollIntoView({ block: 'nearest' }) }
  }

  bindCtx(tree, (ev) => {
    const profileEl = ev.target.closest('.profile-row')?.querySelector('[data-profile]')
    if (profileEl) return treeActions.profileMenuItems(profileEl.dataset.profile)
    const groupEl = ev.target.closest('[data-group]')
    if (groupEl) return treeActions.groupMenuItems(groupEl.dataset.group)
    return treeActions.groupMenuItems('')
  })
}

export async function onTreeClick(ev) {
  const t = ev.target
  const more = t.closest('[data-profile-more]')
  if (more) {
    if (more.getAttribute('aria-expanded') === 'true') return closeContextMenu(true)
    const rect = more.getBoundingClientRect()
    return showContextMenu(rect.left, rect.bottom + 4, treeActions.profileMenuItems(more.dataset.profileMore), more)
  }
  const actEl = t.closest('[data-act]')
  const card = t.closest('[data-profile]')
  const act = actEl?.dataset?.act
  const id = actEl?.dataset?.id

  if (act === 'select-group') {
    const collapsedGroups = { ...store.state.ui.collapsedGroups }
    if (!sidebarSearch() && !store.state.ui.filterRecent) collapsedGroups[id] = !collapsedGroups[id]
    store.setUi({ selectedGroupId: id, selectedProfileId: '', collapsedGroups })
    renderLeft()
    $('tree').querySelector(`[data-group="${CSS.escape(id)}"] > .group-row`)?.focus({ preventScroll: true })
    renderTopStatus()
    updateFab()
    return
  }

  if (card) {
    store.setUi({ selectedProfileId: card.dataset.profile, selectedGroupId: card.closest('[data-group]')?.dataset.group || '' })
    $('tree').querySelector('.group-row.selected')?.classList.remove('selected')
    const previous = $('tree').querySelector('.profile-card.selected')
    previous?.classList.remove('selected')
    previous?.setAttribute('aria-pressed', 'false')
    card.classList.add('selected')
    card.setAttribute('aria-pressed', 'true')
    renderTopStatus()
    updateFab()
  }
}


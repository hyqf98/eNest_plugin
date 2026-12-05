/**
 * app/drawers.js — 侧栏折叠、右侧历史/常用抽屉、主操作 FAB 的开合与动作
 *
 * 抽屉盖在终端区之上（z-index:40 > term-search 所在层），打开时收起终端搜索浮层。
 */
import { $, store, isQuickSurface } from './core.js'
import { renderRight, renderCenterTabs } from './render.js'
import { connectProfile } from './connections.js'
import { openProfileForm } from './profile-form.js'
import { termSearch, closeTermSearch } from './term-search.js'

export function setSidebarCollapsed(collapsed, persist) {
  const app = $('app')
  const side = $('sidebar')
  const isCollapsed = !!collapsed
  if (app) app.classList.toggle('side-collapsed', isCollapsed)
  if (side) side.dataset.collapsed = isCollapsed ? '1' : '0'
  const toggleBtn = $('btn-toggle-side')
  if (toggleBtn) {
    toggleBtn.textContent = isCollapsed ? '☰' : '»'
    const label = isCollapsed ? '展开侧栏' : '收起侧栏'
    toggleBtn.title = label
    toggleBtn.setAttribute('aria-label', label)
    toggleBtn.dataset.tip = label
  }
  if (persist !== false) store.setUi({ sidebarCollapsed: isCollapsed })
}

export function toggleSidebar() {
  const side = $('sidebar')
  const collapsed = side ? side.dataset.collapsed === '1' : false
  setSidebarCollapsed(!collapsed)
}

export function setDrawerOpen(open, persist) {
  const drawer = $('drawer')
  const scrim = $('drawer-scrim')
  const isOpen = !!open
  const changed = !!drawer && drawer.classList.contains('open') !== isOpen
  const returnToRail = changed && !isOpen && (drawer.contains(document.activeElement) || document.activeElement === scrim)
  if (drawer) {
    drawer.classList.toggle('open', isOpen)
    drawer.setAttribute('aria-hidden', isOpen ? 'false' : 'true')
    drawer.inert = !isOpen
  }
  if (scrim) scrim.hidden = !isOpen
  // 抽屉盖在终端区之上（z-index:40 > term-search 所在层）；
  // 打开时收起终端搜索浮层，关闭时恢复，避免搜索 UI 半截被埋在抽屉下
  if (isOpen && termSearch.visible) closeTermSearch()
  $('rail-drawer')?.classList.toggle('active', isOpen)
  if (changed) drawer.dispatchEvent(new Event('toggle'))
  if (returnToRail) document.querySelector('[data-navigation="history"],#rail-drawer')?.focus({preventScroll:true})
  if (persist !== false) store.setUi({ drawerOpen: isOpen })
}

export function openCollection(tab = store.state.ui.rightTab || 'history') {
  const open = $('drawer').classList.contains('open') && store.state.ui.rightTab === tab
  if (open) return setDrawerOpen(false)
  store.setUi({ rightTab: tab }); renderRight(); setDrawerOpen(true)
  const target = isQuickSurface() ? document.querySelector('.drawer-tabs .active') : $('right-search')
  target?.focus({preventScroll:true})
}

export function toggleDrawer() {
  const drawer = $('drawer')
  const open = drawer ? !drawer.classList.contains('open') : true
  setDrawerOpen(open)
}

export async function fabAction() {
  const fab = $('fab')
  const mode = fab && fab.dataset.mode === 'term' ? 'term' : 'new'
  if (mode === 'new') {
    openProfileForm(null)
    return
  }
  const id = store.state.ui.selectedProfileId
  const p = id ? store.findProfile(id) : store.state.profiles[0]
  if (!p) {
    openProfileForm(null)
    return
  }
  store.setUi({ selectedProfileId: p.id, centerTab: 'term' })
  renderCenterTabs()
  await connectProfile(p)
}

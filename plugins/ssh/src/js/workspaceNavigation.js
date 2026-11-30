/** Navigation owns only presentation. Collapsing a pane never changes a live SSH session. */
export const sidebarWidth = value => Math.max(220, Math.min(360, Number(value) || 240))

const paths = {
  connections: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6"/>',
  terminal: '<path d="m5 6 6 6-6 6m9 0h5"/>',
  files: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  resources: '<path d="M4 19V9m8 10V4m8 15v-7"/>',
  history: '<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v5l3 2"/>',
  snippets: '<path d="m8 5-5 7 5 7m8-14 5 7-5 7m-3-16-2 20"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
}
const icon = key => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[key]}</svg>`

export function createWorkspaceNavigation({ app, bridge, changeView, closeToolView, openSettings, onLayout }) {
  const store = bridge.store, sidebar = app.querySelector('#sidebar'), rail = app.querySelector('#side-rail')
  const narrowQuery = matchMedia('(max-width: 719px)')
  let mode = 'shell', opened = false, roomLimited=false, returnFocus = null, drag = null, currentView = 'terminal', lastCompact, disposed = false
  let flyouts = []
  const sideBody = app.querySelector('#side-body')
  let overlayPosition = -1, overlayVelocity = 0, overlayTarget = -1, overlayFrame = 0, overlayTime = 0
  let width = sidebarWidth(store.state.ui.sidebarWidth)
  rail.setAttribute('role', 'navigation'); rail.setAttribute('aria-label', 'SSH 工作区导航')
  const railButton = ([id,label]) => `<button type="button" class="rail-btn" data-navigation="${id}" aria-label="${label}" data-tip="${label}">${icon(id === 'library' ? 'snippets' : id)}</button>`
  rail.innerHTML = [['connections','连接'],['terminal','终端'],['files','文件'],['resources','资源'],['library','命令库']].map(railButton).join('') + '<div class="rail-spacer"></div>' + [['history','历史与常用'],['settings','设置']].map(railButton).join('') + '<button type="button" class="rail-btn" id="rail-more" data-more aria-label="更多操作" data-tip="更多操作" aria-haspopup="menu" aria-controls="ctx-menu" aria-expanded="false">⋯</button>'
  rail.querySelector('[data-more]').onclick = event => { hideFlyouts(); bridge.showMoreMenu(event.currentTarget) }
  const navButtons = [...rail.querySelectorAll('[data-navigation]')], drawer = app.querySelector('#drawer'), historyButton = rail.querySelector('[data-navigation="history"]')
  historyButton.setAttribute('aria-controls', 'drawer')
  const connectionButton = rail.querySelector('[data-navigation="connections"]')
  connectionButton.setAttribute('aria-controls', 'side-body')
  const resize = document.createElement('div'); resize.className = 'wb-sidebar-resize'; resize.tabIndex = 0; resize.setAttribute('role', 'separator'); resize.setAttribute('aria-label', '连接面板宽度'); resize.setAttribute('aria-orientation', 'vertical'); resize.setAttribute('aria-valuemin', '220'); resize.setAttribute('aria-valuemax', '360'); sidebar.append(resize)
  const scrim = document.createElement('button'); scrim.className = 'wb-navigation-scrim'; scrim.setAttribute('aria-label', '关闭连接面板'); scrim.hidden = true; app.append(scrim)
  const compact = () => mode === 'quick' || roomLimited || narrowQuery.matches
  const collectionOpen = () => drawer.classList.contains('open')
  function unavailable(target) {
    const session = bridge.activeSession(), live = session?.status === 'connected' && session.sessionId
    if (target === 'terminal' && !session) return '请先打开终端'
    if (target === 'files' && !live) return '请先打开本机终端或连接 SSH 服务器'
    if (target === 'resources' && (!live || session.kind === 'local')) return '资源监控仅适用于已连接的 SSH 服务器'
    return ''
  }
  function frontView() {
    if (collectionOpen()) return 'history'
    if (compact() && opened || currentView === 'terminal' && !bridge.activeSession() && app.dataset.sidebarOpen === 'true') return 'connections'
    return currentView
  }
  function syncRail() {
    const current = frontView()
    for (const button of navButtons) {
      const target = button.dataset.navigation, reason = unavailable(target), selected = target === current && !reason
      button.classList.toggle('active', selected); button.setAttribute('aria-current', selected ? 'true' : 'false')
      if (reason) { button.setAttribute('aria-disabled', 'true'); button.setAttribute('aria-description', reason) }
      else { button.removeAttribute('aria-disabled'); button.removeAttribute('aria-description') }
      const label = button.getAttribute('aria-label'); button.dataset.tip = reason ? `${label} · ${reason}` : label
    }
    historyButton.setAttribute('aria-expanded', String(collectionOpen()))
  }
  function paintOverlay() {
    sideBody.style.transform = `translateX(${overlayPosition * 100}%)`
    sideBody.style.visibility = overlayTarget === -1 && overlayPosition <= -.999 ? 'hidden' : 'visible'
  }
  function moveOverlay(show) {
    overlayTarget = show ? 0 : -1
    sideBody.style.opacity = '1'
    const level = document.documentElement.dataset.anim || 'medium'
    if (level === 'low' || matchMedia('(prefers-reduced-motion: reduce)').matches) { cancelAnimationFrame(overlayFrame); overlayFrame = 0; overlayPosition = overlayTarget; overlayVelocity = 0; paintOverlay(); return }
    if (overlayFrame) return
    if (Math.abs(overlayPosition - overlayTarget) < .001) { overlayPosition = overlayTarget; paintOverlay(); return }
    overlayTime = performance.now()
    const step = now => {
      const dt = Math.min(.032, (now - overlayTime) / 1000); overlayTime = now
      const stiffness = level === 'high' ? 400 : 580, damping = 2 * Math.sqrt(stiffness)
      overlayVelocity += ((overlayTarget - overlayPosition) * stiffness - overlayVelocity * damping) * dt
      overlayPosition += overlayVelocity * dt
      if (Math.abs(overlayPosition - overlayTarget) < .001 && Math.abs(overlayVelocity) < .01) { overlayPosition = overlayTarget; overlayVelocity = 0; overlayFrame = 0; paintOverlay(); return }
      paintOverlay(); overlayFrame = requestAnimationFrame(step)
    }
    paintOverlay(); overlayFrame = requestAnimationFrame(step)
  }
  function hideFlyouts() { flyouts.forEach(flyout => flyout.hide()) }
  function layout() {
    const collapsed = compact() ? !opened : !!store.state.ui.sidebarCollapsed
    if (lastCompact !== compact() || !collapsed) hideFlyouts()
    lastCompact = compact()
    app.dataset.compactNavigation = String(compact()); app.dataset.sidebarOpen = String(!collapsed)
    sidebar.dataset.collapsed = collapsed ? '1' : '0'; app.classList.toggle('side-collapsed', collapsed)
    app.style.setProperty('--ssh-sidebar-width', `${width}px`)
    connectionButton.setAttribute('aria-expanded', String(!collapsed)); syncRail()
    sideBody.inert = collapsed
    resize.setAttribute('aria-valuenow', String(width)); resize.tabIndex = collapsed || compact() ? -1 : 0
    scrim.hidden = !compact() || !opened
    if (compact()) moveOverlay(!collapsed)
    else { cancelAnimationFrame(overlayFrame); overlayFrame = 0; sideBody.style.removeProperty('transform'); sideBody.style.removeProperty('visibility'); sideBody.style.removeProperty('opacity') }
    onLayout?.()
  }
  function closeConnections(restoreFocus = true) {
    if (compact()) opened = false
    else store.setUi({ sidebarCollapsed: true })
    layout(); if (restoreFocus) (returnFocus?.isConnected && returnFocus !== document.body && !returnFocus.closest('[inert]') && returnFocus.checkVisibility() ? returnFocus : connectionButton).focus({ preventScroll: true })
  }
  function revealConnections() {
    hideFlyouts()
    if (collectionOpen()) bridge.setDrawerOpen(false)
    returnFocus = document.activeElement
    if (compact()) opened = true
    else store.setUi({ sidebarCollapsed: false })
    layout()
    const focusTarget = mode === 'quick' ? app.querySelector('.tree [data-profile]') || app.querySelector('#btn-new-connection') : app.querySelector('#search-input')
    focusTarget?.focus({ preventScroll: true })
  }
  function dismissOverlays() {
    hideFlyouts()
    if (collectionOpen()) bridge.setDrawerOpen(false)
    if (compact() && opened) closeConnections(false)
  }
  function onCollectionChange() {
    if (collectionOpen()) { hideFlyouts(); if (compact() && opened) closeConnections(false) }
    syncRail()
  }
  drawer.addEventListener('toggle', onCollectionChange)
  function navigate(target, toggle = false) {
    const reason = unavailable(target); if (reason) return bridge.api.toast(reason, 'info')
    const current = frontView()
    hideFlyouts()
    if (target === 'history') return bridge.openCollection()
    if (target === 'connections') {
      if (toggle && !collectionOpen() && app.dataset.sidebarOpen === 'true') return closeConnections()
      return revealConnections()
    }
    dismissOverlays()
    if (toggle && current === target && (target === 'files' || target === 'resources')) return closeToolView(target)
    if (target === 'settings') return openSettings()
    if (target === 'library') return openSettings('library')
    return changeView(target)
  }
  for (const button of navButtons) button.onclick = () => navigate(button.dataset.navigation, true)
  function flyoutItems() {
    const drawerOpen = app.querySelector('#drawer')?.classList.contains('open')
    const items = [
      { key: 'connections', label: mode === 'quick' ? '连接' : '连接与搜索', hint: `${store.state.profiles.length} 个连接` },
      { key: 'terminal', label: '终端', checked: currentView === 'terminal', disabled: !!unavailable('terminal') },
      { key: 'files', label: '文件', checked: currentView === 'files', disabled: !!unavailable('files') },
      { key: 'resources', label: '资源', checked: currentView === 'resources', disabled: !!unavailable('resources') },
      'sep',
      { key: 'library', label: '命令库', checked: currentView === 'library' },
      { key: 'history', label: '历史与常用', checked: drawerOpen },
      { key: 'settings', label: '设置', checked: currentView === 'settings' },
      'sep',
      { key: 'new', label: '新建连接' }
    ]
    const profiles = [...store.state.profiles].sort((a, b) => Number(b.id === store.state.ui.selectedProfileId) - Number(a.id === store.state.ui.selectedProfileId) || Number(b.favorite) - Number(a.favorite))
    if (profiles.length) items.push('sep', ...profiles.slice(0, 6).map(profile => ({
      key: `connect:${profile.id}`, label: `打开 ${profile.name || profile.host || profile.id}`,
      checked: profile.id === bridge.activeSession()?.profileId, hint: profile.host || undefined,
      disabled: [...bridge.sessions.values()].some(session => session.profileId === profile.id && session.status === 'connecting')
    })))
    return items
  }
  function pickFlyout(key) {
    if (disposed) return
    const item = flyoutItems().find(entry => entry.key === key)
    if (!item || item.disabled) return
    return Promise.resolve().then(async () => {
      if (disposed) return
      if (key === 'new') return bridge.openProfileForm(null)
      if (!key.startsWith('connect:')) return navigate(key)
      const profile = store.findProfile(key.slice('connect:'.length))
      if (!profile) return
      store.setUi({ selectedProfileId: profile.id }); bridge.renderLeft()
      const session = [...bridge.sessions.values()].find(entry => entry.profileId === profile.id && entry.status === 'connected')
      if (session) bridge.setActiveTab(session.tabId)
      else await bridge.connectProfile(profile)
      navigate('terminal')
    }).catch(error => bridge.api.toast(error.message || String(error), 'error'))
  }
  if (window.PluginKit?.hoverFlyout) {
    const options = { enabled: () => !disposed && store.state.profiles.length > 0 && app.dataset.sidebarOpen === 'false' && !collectionOpen() && !document.querySelector('#ctx-menu.show,.modal-root.show,dialog[open]'), handleClick: false, onPick: pickFlyout, onOpenChange: show => { if (show) window.EnestTips?.hide() }, side: 'right', delay: 260, hideDelay: 300, ariaLabel: 'SSH 工作区导航与连接' }
    flyouts = [window.PluginKit.hoverFlyout(connectionButton, flyoutItems, options)]
    connectionButton.setAttribute('aria-controls', `side-body ${connectionButton.getAttribute('aria-controls')}`)
  }
  scrim.onclick = () => closeConnections()
  function setWidth(value, persist = true) { width = sidebarWidth(value); layout(); if (persist) store.setUi({ sidebarWidth: width }) }
  resize.onpointerdown = event => { if (event.button !== 0) return; event.preventDefault(); drag = { pointerId: event.pointerId, x: event.clientX, width }; resize.setPointerCapture(event.pointerId); app.classList.add('resizing-sidebar') }
  resize.onpointermove = event => { if (drag?.pointerId === event.pointerId) setWidth(drag.width + event.clientX - drag.x, false) }
  function stopResize(cancel = false) { if (!drag) return; const before = drag; drag = null; if (cancel) setWidth(before.width, false); else store.setUi({ sidebarWidth: width }); if (resize.hasPointerCapture(before.pointerId)) resize.releasePointerCapture(before.pointerId); app.classList.remove('resizing-sidebar') }
  resize.onpointerup = () => stopResize(); resize.onpointercancel = () => stopResize(true); resize.onlostpointercapture = () => stopResize()
  resize.onkeydown = event => { const value = { ArrowLeft: width - 10, ArrowRight: width + 10, Home: 220, End: 360 }[event.key]; if (value !== undefined) { event.preventDefault(); setWidth(value) } }
  function onKey(event) {
    if (event.target.closest?.('.ssh-inline-draft,.xterm') && (bridge.completionVisible?.() || bridge.activeSession()?.draft?.active)) return
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('#ctx-menu.show,.pk-flyout:not([hidden]),.modal-root.show,dialog[open]') || event.target.closest?.('[role="menu"],[role="listbox"],[aria-expanded="true"][aria-haspopup="listbox"]')) return
    if (drag) { event.preventDefault(); stopResize(true); resize.focus(); return }
    if (collectionOpen()) { event.preventDefault(); event.stopPropagation(); bridge.setDrawerOpen(false); historyButton.focus(); return }
    if (compact() && opened) { event.preventDefault(); event.stopPropagation(); closeConnections() }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    drawer.removeEventListener('toggle', onCollectionChange)
    flyouts.forEach(flyout => flyout.destroy()); flyouts = []
    document.removeEventListener('keydown', onKey, true); narrowQuery.removeEventListener('change', layout); window.removeEventListener('pagehide', dispose); stopResize(true); cancelAnimationFrame(overlayFrame)
  }
  document.addEventListener('keydown', onKey, true)
  narrowQuery.addEventListener('change', layout)
  window.addEventListener('pagehide', dispose)
  layout()
  return {
    width:()=>width, navigate, dismissOverlays, syncRail, closeOverlay(){if(compact()&&opened)closeConnections(false)},setRoom(compactRoom){if(roomLimited===compactRoom)return;roomLimited=compactRoom;opened=false;layout()},
    setMode(next) { hideFlyouts(); mode = next; opened = false; layout() }, revealConnections, closeConnections,
    setView(view) { currentView = view; syncRail() },
    dispose,
  }
}

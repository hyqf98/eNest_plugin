/** 左侧连接、设置和助手共用一个抽屉。窄窗开合由样式表过渡，拖动调宽直接跟随指针。 */
import { state, setUiPref } from './store.js'

export class NavigationMotion {
  constructor(root, { items, onPick, onCollapse } = {}) {
    this.root = root; this.side = root.querySelector('#side'); this.handle = root.querySelector('#resizer-left')
    this.toggle = root.querySelector('#ide-rail [data-nav-collapse]')
    this.headerToggle = root.querySelector('#shell-context-toggle')
    this.context = root.querySelector('#context-shell')
    this.main = root.querySelector('.mid-col')
    this.onCollapse = onCollapse
    this.temporarySidebarOpen = false
    this.opened = false
    this.scrim = document.createElement('button')
    this.scrim.type = 'button'
    this.scrim.tabIndex = -1
    this.scrim.className = 'shell-context-scrim'
    this.scrim.setAttribute('aria-label', '关闭当前工具列')
    root.querySelector('.workspace').append(this.scrim)
    this.scrim.onclick = () => this.close()
    this.toggle.onclick = this.headerToggle.onclick = () => this.toggleContext()
    this.handle.tabIndex = 0; this.handle.setAttribute('role', 'separator'); this.handle.setAttribute('aria-label', '调整连接面板宽度'); this.handle.setAttribute('aria-orientation', 'vertical'); this.handle.setAttribute('aria-valuemin', '196'); this.handle.setAttribute('aria-valuemax', '360')
    this.handle.addEventListener('pointerdown', (event) => {
      if (this.isCompact()) return
      event.preventDefault(); this.handle.setPointerCapture(event.pointerId); this.drag = { x: event.clientX, width: this.context.getBoundingClientRect().width }; this.root.classList.add('is-resizing')
    })
    this.handle.addEventListener('pointermove', (event) => { if (this.drag) this.setWidth(this.drag.width + event.clientX - this.drag.x, false) })
    const release = () => { if (!this.drag) return; this.drag = null; this.root.classList.remove('is-resizing'); setUiPref('leftWidth', this.width) }
    this.handle.addEventListener('pointerup', release); this.handle.addEventListener('pointercancel', release); this.handle.addEventListener('lostpointercapture', release)
    this.handle.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const step = Math.max(10, Math.round(window.innerWidth * 0.03))
      this.setWidth(event.key === 'Home' ? 196 : event.key === 'End' ? 360 : this.width + (event.key === 'ArrowRight' ? step : -step))
    })
    this.handle.addEventListener('dblclick', () => this.setWidth(236))
    this.flyouts = []
    if (items && window.PluginKit?.hoverFlyout) {
      const bindFlyout = (anchor, enabled) => window.PluginKit.hoverFlyout(anchor, items, {
        enabled, handleClick: false, onPick, side: 'right', delay: 120, hideDelay: 300, ariaLabel: '数据库工作区导航'
      })
      this.flyouts.push(bindFlyout(this.side, () => !this.isCompact() && !!state.ui.sidebarCollapsed))
      this.flyouts.push(bindFlyout(this.toggle, () => this.isCompact() ? !this.opened : !this.expanded))
    }
    this.onResize = () => this.update(); window.addEventListener('resize', this.onResize); this.update()
  }
  isCompact() { return this.root.dataset.surface === 'quick' || window.innerWidth < 760 }
  isOpen() { return this.isCompact() && this.opened }
  setWidth(value, persist = true) {
    this.width = Math.round(Math.max(196, Math.min(360, value || 236)))
    this.root.style.setProperty('--side-w', this.width + 'px')
    this.handle.setAttribute('aria-valuenow', this.width)
    if (persist) setUiPref('leftWidth', this.width)
  }
  collapse(value) {
    setUiPref('sidebarCollapsed', value)
    this.onCollapse?.(value)
    this.update()
  }
  usesTemporarySidebar() {
    const page = this.root.dataset.page
    return page === 'empty' || page === 'home' || (!state.connections.length && (page === 'query' || page === 'connection'))
  }
  toggleContext() {
    if (!this.isCompact() && this.usesTemporarySidebar()) {
      this.temporarySidebarOpen = !this.expanded
      this.update()
    } else if (!this.isCompact()) this.collapse(!state.ui.sidebarCollapsed)
    else if (this.opened) this.close()
    else this.open()
  }
  update() {
    if (!this.drag) this.setWidth(state.ui.leftWidth, false)
    const compact = this.isCompact()
    if (!compact || this.root.dataset.surface === 'quick') this.opened = false
    // 入口页、首个连接草稿和离线查询按需展开对象树，不覆盖有连接时的折叠偏好。
    const temporary = this.usesTemporarySidebar()
    if (!temporary) this.temporarySidebarOpen = false
    const desktopOpen = temporary ? this.temporarySidebarOpen : !state.ui.sidebarCollapsed
    const expanded = compact ? this.opened : desktopOpen
    if (compact === this.compact && expanded === this.expanded) return
    this.hideFlyouts()
    this.compact = compact
    this.expanded = expanded
    this.root.dataset.navCompact = String(compact)
    this.root.dataset.navCollapsed = String(!compact && !expanded)
    this.root.classList.toggle('sidebar-collapsed', !compact && !expanded)
    this.root.classList.toggle('context-mobile-open', this.opened)
    this.context.inert = !expanded
    this.main.inert = this.opened
    this.scrim.hidden = !this.opened
    for (const button of [this.toggle, this.headerToggle]) {
      const target = button === this.toggle ? '侧栏' : '当前工具列'
      const label = (expanded ? '收起' : '展开') + target
      button.setAttribute('aria-controls', this.context.id)
      button.setAttribute('aria-expanded', String(expanded))
      button.setAttribute('aria-label', label)
      button.title = label
      button.dataset.tip = label
    }
  }
  hideFlyouts() { this.flyouts.forEach((flyout) => flyout.hide()) }
  open({ focus } = {}) {
    this.hideFlyouts()
    if (this.root.dataset.surface === 'quick') return
    if (!this.isCompact()) {
      if (this.usesTemporarySidebar()) {
        this.temporarySidebarOpen = true
        this.update()
      } else if (state.ui.sidebarCollapsed) this.collapse(false)
    } else if (!this.opened) {
      this.returnFocus = document.activeElement
      this.opened = true
      this.update()
    }
    if (this.root.dataset.shellNav === 'assistant') {
      this.context.querySelector('#assistant-sessions :is(button, input):not(:disabled)')?.focus({ preventScroll: true })
      return
    }
    const browser = this.side.querySelector('.nav-browser:not([hidden])')
    if (!browser) {
      const section = this.side.querySelector('.nav-settings-list [aria-current]') || this.side.querySelector('.nav-settings-list button')
      section?.focus({ preventScroll: true })
      return
    }
    const connection = focus === 'connections' && (browser.querySelector('[data-select-connection][aria-selected=true]') || browser.querySelector('[data-select-connection]'))
    const target = connection || browser.querySelector('.nav-search') || browser.querySelector('[data-new]')
    if (connection) {
      browser.querySelector('[role=treeitem][tabindex="0"]')?.setAttribute('tabindex', '-1')
      target.tabIndex = 0
      target.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
    }
    target?.focus({ preventScroll: true })
  }
  close(restore = true) {
    if (!this.opened) return
    this.opened = false
    this.update()
    const target = this.returnFocus
    this.returnFocus = null
    if (restore) (target?.isConnected && target !== document.body && !target.closest('[hidden], [inert]') ? target : this.toggle)?.focus({ preventScroll: true })
  }
  destroy() {
    this.flyouts.forEach(flyout => flyout.destroy())
    this.scrim.remove()
    window.removeEventListener('resize', this.onResize)
  }
}

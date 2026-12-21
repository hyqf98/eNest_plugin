/**
 * index.js — 左侧连接导航面板（SidePanel）：连接树窗口 + 左竖条（连接 / 会话 / 驱动）+ 设置目录。
 * 本文件只保留实例状态、DOM 构建、事件绑定与对外的数据加载入口；
 * 渲染函数在 ./render.js，数据加载在 ./loaders.js，纯数据函数在 ./treeModel.js（原 schemaTree.js 按职责拆出）。
 * 元数据读取永远走只读浏览会话，不借用控制台事务。
 */
import { toast } from '../../api.js'
import { state, getConnection, getConnectionGroup, setUiPref, saveConnection, createConnectionGroup, renameConnectionGroup, removeConnectionGroup, setConnectionGroup } from '../../store.js'
import { railMarkup, sidePanelMarkup } from './templates.js'
import { DATABASE_SETTINGS_SECTIONS } from '../../constants.js'
import { openCtxMenu } from '../../ctxMenu.js'
import { driverDescriptor } from '../../driverDirectory.js'
import { hasDriverSettings } from '@enest/workbench-market'
import { bindRailTips } from '../../railTips.js'
import { rootKey, driverMeta, driverLabel } from './treeModel.js'
import * as render from './render.js'
import * as loaders from './loaders.js'

export { DATABASE_SETTINGS_SECTIONS as databaseSettingsSections }
export { driverMeta, driverLabel }

export class SidePanel {
  constructor(root, handlers = {}) {
    this.root = root
    this.h = handlers
    this.tool = ['connections', 'sessions', 'drivers'].includes(state.ui.railTool) ? state.ui.railTool : 'connections'
    this.collapsed = !!state.ui.sidebarCollapsed
    this.expanded = new Set()
    this.treeData = new Map()
    this.nodes = new Map()
    this.errors = new Map()
    this.requests = new Map()
    this.generations = new Map()
    this.metadataSessions = new Map()
    this.openingSessions = new Map()
    this.keyScans = new Map()
    this.connecting = new Set()
    this.initializedGroups = new Set()
    this.instanceId = Math.random().toString(36).slice(2, 10)
    this.disposed = false
    this._build()
    this._bind()
    this.render()
  }

  get surface() { return this.root.closest('[data-surface]')?.dataset.surface === 'quick' ? 'quick' : 'shell' }
  generation(id) { return this.generations.get(id) || 0 }

  _build() {
    // 左竖条：连接 / 会话 / 驱动 三个工具窗口入口 + 底部收起；渲染到独立的 #ide-rail（与树窗口分离）
    const rail = document.getElementById('ide-rail')
    if (rail) {
      rail.innerHTML = railMarkup()
      this.rail = rail
    }
    this.root.innerHTML = sidePanelMarkup()
    this.el = { list: this.root.querySelector('[data-el=list]'), search: this.root.querySelector('[data-el=search]'), settingsPanel: this.root.querySelector('[data-el=settingsPanel]'), sessionsPanel: this.root.querySelector('[data-el=sessionsPanel]'), driversPanel: this.root.querySelector('[data-el=driversPanel]') }
  }
  /** 设置页时连接面板换为设置目录（CSS 由 .app[data-page] 驱动，这里同步 aria） */
  setPage(page) {
    const settings = page === 'settings'
    this.el.settingsPanel.hidden = !settings
    this.root.querySelector('.nav-browser').hidden = settings
    if (this.lastSurface !== this.surface) this.render()
  }

  _bind() {
    const rail = this.rail || this.root.querySelector('.nav-toolrail')
    // 名称提示交给 railTips：收起态下竖条是唯一入口，提示必须照常显示；
    // 底部收起钮自己带 hoverFlyout 导航面板，排除掉避免两层浮层叠在一起。
    this.unbindRailTips = bindRailTips(rail, { side: 'right', skip: (button) => button.hasAttribute('data-nav-collapse') })
    rail.addEventListener('click', (event) => {
      // 收起/展开钮由 NavigationMotion 接管（toggle.onclick），这里只处理工具窗口切换
      const button = event.target.closest('[data-nav]')
      if (!button) return
      return this.switchTool(button.dataset.nav)
    })
    rail.addEventListener('keydown', (event) => { if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const buttons = [...rail.querySelectorAll('button')], current = buttons.indexOf(event.target); buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus() })
    this.el.search.addEventListener('input', () => this._scheduleSearch())
    this.el.list.addEventListener('scroll', () => { if (!this.restoringScroll) setUiPref('treeScroll', this.el.list.scrollTop) }, { passive: true })
    this.root.addEventListener('click', (event) => { void this._onClick(event).catch((error) => toast(error.message || String(error), 'error')) })
    this.el.list.addEventListener('dblclick', (event) => {
      const objectButton = event.target.closest('[data-object]')
      if (objectButton) { void this._openObject(objectButton.dataset.nodeKey, 'data').catch((error) => toast(error.message || String(error), 'error')); return }
      // 连接行双击：未连接 → 连接并展开；已连接 → 展开/收起
      const connectionButton = event.target.closest('[data-select-connection]')
      if (connectionButton) {
        const id = connectionButton.dataset.selectConnection, conn = getConnection(id)
        const connected = state.runtime.sessionKeys.has(id)
        if (connected || [...this.metadataSessions.values()].some((entry) => entry.connectionId === id)) { this.selectedKey = rootKey(id); void this.toggleNode(rootKey(id), conn) }
        // IDEA 行为：未连接的连接双击 = 连接成功后自动展开对象树（展开走只读浏览会话，不依赖控制台连接态）
        else void this._connect(id).then(() => { this.selectedKey = rootKey(id); return this.toggleNode(rootKey(id), conn) }).catch((error) => toast(error.message || String(error), 'error'))
        return
      }
      const row = event.target.closest('[data-node-key]')
      if (row) { const node = this.nodes.get(row.dataset.nodeKey); if (node?.expandable) void this.toggleNode(node.key) }
    })
    this.el.list.addEventListener('contextmenu', (event) => {
      const groupLabel = event.target.closest('[data-group-label]')
      if (groupLabel) {
        event.preventDefault()
        const groupElement = groupLabel.closest('[data-connection-group]')
        if (groupElement) this._groupMenu(groupElement.dataset.connectionGroup, event)
        return
      }
      const row = event.target.closest('[data-node-key], [data-connection-id]')
      if (!row) return
      event.preventDefault()
      if (row.dataset.nodeKey) { const node = this.nodes.get(row.dataset.nodeKey); if (node) this.h.onTreeContext?.(node, getConnection(node.connectionId), event) }
      else this._connectionMenu(row.dataset.connectionId, event)
    })
    this.el.list.addEventListener('keydown', (event) => this._onKeydown(event))
    this.el.list.addEventListener('click', (event) => {
      const groupHeader = event.target.closest('[data-group-label]')
      if (!groupHeader || event.detail !== 0) return
      // 键盘触发等价于右键；鼠标点击由 _onClick 处理折叠。
      this._groupMenu(groupHeader.closest('[data-connection-group]')?.dataset.connectionGroup, this._menuAnchor(groupHeader))
    })
  }

  _groupMenu(id, event) {
    const group = getConnectionGroup(id)
    if (!group) return
    openCtxMenu(event, [
      ['add-connection', '把连接移入分组'],
      ['rename', '重命名分组'],
      'sep',
      ['delete', '删除分组', { danger: true }]
    ], (action) => {
      if (action === 'add-connection') {
        const candidates = state.connections.filter((connection) => connection.groupId !== group.id)
        if (!candidates.length) return toast('没有可移入的连接', 'info')
        openCtxMenu(this._menuAnchor(this.el.list.querySelector(`[data-connection-group="${CSS.escape(group.id)}"] .nav-group-label`) || this.el.list),
          candidates.map((connection) => [`move:${connection.id}`, connection.name || connection.id]),
          (key) => {
            if (!key.startsWith('move:')) return
            void setConnectionGroup(key.slice(5), group.id).then(() => this.render()).catch((error) => toast(error.message, 'error'))
          })
      } else if (action === 'rename') {
        this.h.onRequestDialog?.({ title: '重命名分组', value: group.name, confirm: '保存' })
          .then((name) => name != null && renameConnectionGroup(group.id, name))
          .then((saved) => { if (saved) this.render() })
          .catch((error) => toast(error.message, 'error'))
      } else if (action === 'delete') {
        this.h.onRequestDialog?.({ title: `删除分组「${group.name}」？`, message: '分组里的连接会保留，只是移出分组。', confirm: '删除分组' })
          .then((confirmed) => confirmed && removeConnectionGroup(group.id))
          .then((removed) => { if (removed) this.render() })
          .catch((error) => toast(error.message, 'error'))
      }
    })
  }

  /** 切换左工具条当前窗口：connections（树）/ sessions / drivers */
  switchTool(tool) {
    this.tool = ['connections', 'sessions', 'drivers'].includes(tool) ? tool : 'connections'
    setUiPref('railTool', this.tool)
    if (this.collapsed && this.h.onExpandRequest) this.h.onExpandRequest()
    this.render()
  }

  async _onClick(event) {
    // 分组标题本身是 div，点击先于按钮分支处理，避免被“不是按钮”提前返回。
    const groupHeader = event.target.closest('[data-group-label]')
    if (groupHeader) {
      const groupId = groupHeader.closest('[data-connection-group]')?.dataset.connectionGroup
      if (!groupId) return
      const collapsed = new Set(state.ui.collapsedGroups || [])
      if (collapsed.has(groupId)) collapsed.delete(groupId)
      else collapsed.add(groupId)
      state.ui.collapsedGroups = [...collapsed]
      setUiPref('collapsedGroups', state.ui.collapsedGroups)
      this.render()
      return
    }
    const button = event.target.closest('button')
    if (!button || button.disabled) return
    const data = button.dataset
    if ('new' in data) return this.h.onNewConnection?.()
    if ('newGroup' in data) {
      this.h.onRequestDialog?.({ title: '新建连接分组', message: '分组只用于整理连接，例如“开发环境”“客户数据”。', value: '', confirm: '创建分组' })
        .then((name) => name != null && createConnectionGroup(name))
        .then((group) => { if (group) this.render() })
        .catch((error) => toast(error.message, 'error'))
      return
    }
    if ('driverMarket' in data) return this.h.onOpenDriverMarket?.()
    if (data.settingsJump) return this.h.onSettingsJump?.(data.settingsJump, event.detail === 0)
    if (data.sessionRow) return this.h.onActivateTab?.(data.sessionRow)
    if (data.driverSettings) return this.h.onOpenDriverRow?.(data.driverSettings)
    if (data.expandConnection) return this.toggleNode(rootKey(data.expandConnection), getConnection(data.expandConnection))
    if (data.selectConnection) {
      this.selectedKey = rootKey(data.selectConnection)
      this.h.onSelectConnection?.(data.selectConnection)
      this.render()
      return
    }
    if (data.toggle) return this.toggleNode(data.toggle)
    if (data.loadNode) return this.loadNode(data.loadNode)
    if (data.scanMore) return this.loadNode(rootKey(data.scanMore), { more: true })
    if (data.openObject) return this._openObject(data.openObject, data.view || 'data')
    if (data.object !== undefined) {
      this._selectNode(data.nodeKey)
    }
  }

  async _connect(id) {
    if (this.connecting.has(id)) return
    this.connecting.add(id); this.render()
    try { await this.h.onConnectionAction?.(id, 'connect') } finally { this.connecting.delete(id); this.render() }
  }

  navigate(page) {
    const navigation = this.h.onNavigate?.(page)
    if (this.collapsed && !['console', 'connections'].includes(page)) this.h.onExpandRequest?.()
    return navigation
  }

  setTab(tab) {
    // 旧契约：左栏 Tab 切换。新结构里「会话」「历史」不再是左栏页签而是独立工具窗口/右栏窗口，这里只保证回到连接树。
    if (tab === 'sessions') return this.switchTool('sessions')
    if (tab === 'history') return this.navigate('history')
    return this.switchTool('connections')
  }

  setCollapsed(value) {
    this.collapsed = !!value
    this.root.classList.toggle('is-collapsed', this.collapsed)
    this.root.classList.toggle('nav-collapsed', this.collapsed)
  }

  _connectionMenu(id, event) {
    const conn = getConnection(id)
    if (!conn) return
    const driver = driverDescriptor(conn.driver)
    const connected = state.runtime.sessionKeys.has(id) || [...this.metadataSessions.values()].some((entry) => entry.connectionId === id)
    openCtxMenu(event, [
      ['connect', '打开查询'], ['structure', '查看结构与对象'], ['new-table', '设计新表'], ...(!conn.readOnly ? [['import', '导入数据']] : []), ['compare', '比较数据'], 'sep',
      ...(connected ? [['disconnect', '断开连接']] : []), ['edit', '编辑连接'], ['test', '测试连接'],
      ['favorite', conn.favorite ? '取消收藏' : '收藏连接'],
      ...(state.connectionGroups.length ? [['move-to-group', conn.groupId ? '更换分组' : '移入分组']] : []),
      ...(hasDriverSettings(driver) ? [['driver-settings', `${driver.label} 驱动设置`]] : driver ? [] : [['driver-market', '打开驱动市场']]),
      ['readonly', conn.readOnly ? '取消只读' : '设为只读'], ['refresh', '刷新对象'], ['dup', '复制连接'], ['export', '导出配置'],
      'sep', ['del', '删除连接', { danger: true }]
    ], (action) => {
      if (action === 'favorite') void saveConnection({ ...conn, favorite: !conn.favorite }).then(() => this.render()).catch(() => {})
      else if (action === 'refresh') void this.refreshTree(conn)
      else if (action === 'move-to-group') {
        openCtxMenu(this._menuAnchor(this.el.list.querySelector(`[data-connection-id="${CSS.escape(conn.id)}"]`) || this.el.list),
          [...state.connectionGroups.map((group) => [`group:${group.id}`, group.name]), ['sep'], ['group:none', '移出分组']],
          (key) => {
            void setConnectionGroup(conn.id, key === 'group:none' ? '' : key.slice(6))
              .then(() => this.render())
              .catch((error) => toast(error.message, 'error'))
          })
      }
      else if (action === 'driver-settings') this.h.onOpenDriverSettings?.(conn.driver)
      else if (action === 'driver-market') this.h.onOpenDriverMarket?.()
      else void this.h.onConnectionAction?.(id, action)
    })
  }

  /** 状态栏连接段的入口：以给定元素为锚点弹出同一个连接菜单 */
  connectionMenuAt(id, anchor) {
    if (!anchor) return
    this._connectionMenu(id, this._menuAnchor(anchor))
  }

  /** 给外部（右窗口 DDL）复用导航的只读浏览会话 */
  async metadataSessionFor(connection, node = {}) {
    return this._metadataSession(connection, node, this.generation(connection.id), this.surface)
  }

  _menuAnchor(target) {
    const { left, bottom } = target.getBoundingClientRect()
    return { target, clientX: left, clientY: bottom + 4 }
  }

  _syncPreferences() {
    // 展开状态按内容比较：_persistExpanded 每次产生新数组，持久化层还可能 clone，
    // 引用不等会让并发中的 toggleNode 把刚加入的节点重置掉。内容相同就不动 expanded。
    const persisted = state.ui.treeExpanded
    if (persisted !== undefined && persisted !== null && !this._sameKeys(persisted, this.savedExpanded)) {
      this.savedExpanded = persisted
      if (Array.isArray(persisted)) this.expanded = new Set(persisted.filter((key) => typeof key === 'string'))
    }
    if (!this.selectedKey && typeof state.ui.treeSelectedKey === 'string') this.selectedKey = state.ui.treeSelectedKey
    if (this.lastSurface && this.lastSurface !== this.surface) {
      this.treeData.clear(); this.nodes.clear(); this.errors.clear(); this.keyScans.clear(); this.requests.clear()
    }
    this.lastSurface = this.surface
  }

  _sameKeys(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    const set = new Set(b)
    return a.every((key) => set.has(key))
  }

  _persistExpanded() {
    const value = [...this.expanded]
    this.savedExpanded = value
    setUiPref('treeExpanded', value)
  }

  /* ── 渲染：实现见 ./render.js ── */
  render() { return render.renderTree(this) }
  _autoloadExpanded() { return render.autoloadExpanded(this) }
  _renderRail() { return render.renderRail(this) }
  _renderSessions() { return render.renderSessions(this) }
  _renderDrivers() { return render.renderDrivers(this) }
  _subtreeMatches(key, query) { return render.subtreeMatches(this, key, query) }
  _renderSearchResults() { return render.renderSearchResults(this) }
  _renderConnection(conn, query) { return render.renderConnection(this, conn, query) }
  _renderChildren(key, conn, query, depth) { return render.renderChildren(this, key, conn, query, depth) }
  _onKeydown(event) { return render.onKeydown(this, event) }
  _selectNode(key) { return render.selectNode(this, key) }

  /* ── 数据加载：实现见 ./loaders.js ── */
  _scheduleSearch() { return loaders.scheduleSearch(this) }
  _runSearch(query) { return loaders.runSearch(this, query) }
  _openObject(key, view) { return loaders.openObject(this, key, view) }
  _nodeFor(key) { return loaders.nodeFor(this, key) }
  toggleNode(key, conn, force) { return loaders.toggleNode(this, key, conn, force) }
  _scope(conn, node) { return loaders.scope(this, conn, node) }
  _metadataSession(conn, node, generation, surface) { return loaders.metadataSession(this, conn, node, generation, surface) }
  loadNode(key, options) { return loaders.loadNode(this, key, options) }
  _storeNodes(key, nodes) { return loaders.storeNodes(this, key, nodes) }
  describeForResult(connection, tableRef, surface) { return loaders.describeForResult(this, connection, tableRef, surface) }
  async loadTreeRoot(conn) { if (conn) return this.loadNode(rootKey(conn.id)) }
  async loadTreeChildren(conn, node) { if (node) return this.loadNode(node.key) }
  refreshTree(conn) { return loaders.refreshTree(this, conn) }
  invalidateConnection(id) { return loaders.invalidateConnection(this, id) }
  dispose() { return loaders.dispose(this) }
}

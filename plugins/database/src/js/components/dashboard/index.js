/** 桌面首页的连接入口和采样生命周期由工作台共同持有，快捷窗口沿用原有的只读入口。 */
import { bindDashboard } from '@enest/plugin-kit/dashboard'
import { api } from '@db/api.js'
import { state, createSession, deleteSession, getConnection } from '@db/store.js'
import { getWorkspace, ensureQueryTab } from '@db/workspaceState.js'
import { driverDescriptor } from '@db/driverDirectory.js'
import { completionScopeFor } from '@db/services/context.js'
import { rt } from '@db/runtime.js'
import { detailInterval, observation, sample, sampleInterval } from './metrics.js'
import { dashboardSections } from './markup.js'

function queryTab(session) {
  const editor = session.editors.find(item => item.id === session.activeEditorId) || session.editors[0]
  return ensureQueryTab(session, editor, { activate: false })
}

function findSession(id, preferredTab) {
  const candidates = state.sessions.filter(s => s.connectionId === id && s.origin !== 'quick' && completionScopeFor(s).connected)
  const preferred = getWorkspace().tabs.find(tab => tab.id === preferredTab)
  return candidates.find(s => s.id === preferred?.consoleId) || candidates.find(s => !s.objectContext) || candidates[0]
}

function actionFor(root, id, selector = '[data-dash-action]') {
  const card = [...root.querySelectorAll('[data-db-id]')].find(element => element.dataset.dbId === id)
  return card?.querySelector(selector)
}

export class DatabaseDashboard {
  constructor(workbench) {
    this.wb = workbench
    this.records = new Map()
    this.pending = new Set()
    this.failures = new Map()
    this.visited = new Map()
    this.inFlight = new Set()
    this.epoch = 0
    this.scroll = 0
    // 宿主移走插件视图时浏览器可能仍报告可见，两种信号均允许时才恢复轮询。
    this.foreground = true
    const listeners = new AbortController()
    const pause = () => { this.foreground = false; this.pause() }
    const leaveHost = api?.onOut?.(pause)
    const suspendHost = api?.onBeforeSuspend?.(pause)
    const enterHost = api?.onEnter?.(() => { this.foreground = true; this.sync() })
    document.addEventListener('database-task-changed', () => this.sync(), { signal: listeners.signal })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause()
      else this.sync()
    }, { signal: listeners.signal })
    window.addEventListener('pagehide', () => {
      listeners.abort()
      leaveHost?.()
      suspendHost?.()
      enterHost?.()
      this.leave()
    }, { once: true })
  }

  show(page) {
    if (this.page === page) { this.sync(); return }
    this.leave()
    this.page = page
    this.root = document.createElement('div')
    this.root.className = 'dash dash-db'
    page.replaceChildren(this.root)
    this.unbind = bindDashboard(this.root)
    this.root.addEventListener('click', event => {
      const target = event.target.closest('button')
      if (!target) return
      void this.click(target).catch(error => this.wb.ctx.message(error.message, 'error'))
    })
    this.sync()
    page.scrollTop = this.scroll
    const id = this.returnTo
    this.returnTo = null
    if (id) requestAnimationFrame(() => {
      if (this.page === page && !document.querySelector('dialog[open]')) actionFor(page, id)?.focus({ preventScroll: true })
    })
  }

  leave(tab) {
    if (tab?.connectionId && tab.origin !== 'quick' && ['query', 'object'].includes(tab.kind)) {
      this.visited.set(tab.connectionId, tab.id)
      this.recent = tab.connectionId
    }
    if (!this.page) return
    this.pause()
    this.scroll = this.page.scrollTop
    this.unbind()
    this.root.remove()
    this.page = null
    this.root = null
  }

  pause() {
    clearTimeout(this.timer)
    this.epoch++
  }

  async click(target) {
    const action = target.dataset.dashAction
    if (action === 'retry' && state.runtime.driverError) {
      if (this.wb.retryingDriverDirectory) return
      this.wb.retryingDriverDirectory = true
      this.sync()
      try { await this.wb.ctx.refreshDriverDirectory() }
      finally { this.wb.retryingDriverDirectory = false; this.sync() }
      return
    }
    if (action === 'market') return this.wb.ctx.openDriverMarket()
    if (action === 'add') return this.wb.newConnection()
    const id = target.closest('[data-db-id]')?.dataset.dbId
    const conn = getConnection(id)
    if (!conn || this.pending.has(id)) return
    const session = findSession(id, this.visited.get(id))
    if (session && target.hasAttribute('data-db-select')) {
      this.manual = id
      this.sync()
    } else if (session && action === 'open') {
      const tabs = getWorkspace().tabs.filter(tab => tab.consoleId === session.id && ['query', 'object'].includes(tab.kind))
      const tab = tabs.find(item => item.id === this.visited.get(id)) || tabs.find(item => item.editorId === session.activeEditorId) || tabs.at(-1) || queryTab(session)
      if (tab) { this.returnTo = id; await this.wb.activateTab(tab.id) }
    } else if (!session && ['connect', 'retry'].includes(action)) {
      if (!driverDescriptor(conn.driver)) return this.wb.ctx.openDriverMarket()
      await this.connect(conn)
    }
  }

  async connect(connection) {
    const id = connection.id
    // 保留原控制台和草稿，但新目标首次连接时必须使用新配置的默认库。
    const existing = state.sessions.find(s => s.connectionId === id && !s.objectContext && s.origin !== 'quick' &&
      (!connection.targetChangedAt || s.createdAt >= connection.targetChangedAt))
    const session = existing || createSession({ connectionId: id, activate: false })
    if (!session) return
    const generation = rt.consoleGenerations.get(session.id) || 0
    this.pending.add(id)
    this.failures.delete(id)
    this.sync()
    try {
      const key = await this.wb.ctx.ensureConnected({ connection, session })
      if (key !== state.runtime.consoleSessionKeys.get(session.id)) return
      this.recent = id
      queryTab(session)
      this.wb.renderTabs()
    } catch (error) {
      // 文件授权取消、用户关闭或修改连接时，丢弃未发布的空草稿。
      if (!existing && !session.editors.some(editor => editor.dirty) && !getWorkspace().tabs.some(tab => tab.consoleId === session.id)) deleteSession(session.id)
      if (getConnection(id) && generation === (rt.consoleGenerations.get(session.id) || 0) && !/取消|cancel/i.test(error.message)) {
        this.failures.set(id, /denied|authentication|认证/i.test(error.message) ? '认证失败' : '连接失败')
        this.wb.ctx.message(error.message || '连接失败，请检查连接配置', 'error')
      }
    } finally {
      this.pending.delete(id)
      this.sync()
    }
  }

  sync() {
    if (!this.page || !this.foreground || document.hidden) return
    const records = new Map()
    for (const connection of state.connections) {
      const id = connection.id
      const session = findSession(id, this.visited.get(id))
      if (!session) continue
      const next = observation(connection, session)
      const old = this.records.get(id)
      const record = old?.scope === next.scope && old.sessionKey === next.sessionKey ? old : next
      record.connection = connection
      records.set(id, record)
      this.failures.delete(id)
    }
    this.records = records
    if (!records.has(this.manual)) this.manual = null
    const recent = [...records.values()].sort((a, b) => (b.connection.lastConnectedAt || 0) - (a.connection.lastConnectedAt || 0))[0]
    this.selected = records.get(this.manual) || records.get(this.recent) || recent
    this.paint()
    this.schedule()
  }

  // 每次只替换数据改变的区域，保留连接卡位置和图表的键盘焦点。
  paint() {
    const active = document.activeElement || document.body
    const card = active.closest?.('[data-db-id]')
    const before = card && active.getBoundingClientRect()
    const bounds = card && this.page.getBoundingClientRect()
    const key = active.closest?.('[data-dash-key]')?.dataset.dashKey
    const top = this.page.scrollTop
    const sections = dashboardSections(this)
    for (const [name, html] of Object.entries(sections)) {
      let section = this.root.querySelector(`[data-db-area="${name}"]`)
      if (!section) {
        section = document.createElement('div')
        section.dataset.dbArea = name
        this.root.append(section)
      }
      if (section.source !== html) { section.source = html; section.innerHTML = html }
      section.hidden = !html
    }
    this.page.scrollTop = top
    if (card && before.bottom >= bounds.top && before.top <= bounds.bottom) {
      const anchor = actionFor(this.root, card.dataset.dbId)
      const rect = anchor?.getBoundingClientRect()
      if (rect && (rect.top < bounds.top || rect.bottom > bounds.bottom)) anchor.scrollIntoView({ block: 'nearest' })
    }
    if (active.isConnected) return
    if (card) {
      const selector = active.hasAttribute('data-db-select') ? '[data-db-select]' : '[data-dash-action]'
      const button = actionFor(this.root, card.dataset.dbId, selector) || actionFor(this.root, card.dataset.dbId)
      if (button?.disabled) button.closest('[data-db-id]').focus({ preventScroll: true })
      else button?.focus({ preventScroll: true })
    } else if (key) {
      const target = [...this.root.querySelectorAll('[data-dash-key]')].find(node => node.dataset.dashKey === key)
      const control = target?.querySelector(active.matches('button') ? 'button' : '[role="slider"]')
      control?.focus({ preventScroll: true })
    }
  }

  // 当前服务约 5 秒取一次样，其他服务只取低频摘要。同时最多两个会话观察请求。
  schedule() {
    clearTimeout(this.timer)
    if (!this.selected) return
    const now = Date.now()
    const due = []
    let delay = sampleInterval
    for (const record of this.records.values()) {
      if (this.inFlight.has(record.sessionKey) || record.state === 'unsupported') continue
      // 累计计数要两个时间点才能换算速率，首对读数后恢复正常周期。
      const first = record.points.length === 1 && Number.isFinite(record.points[0].counter)
      const interval = record === this.selected ? (first ? 1000 : sampleInterval) : detailInterval
      const remaining = Math.max(record.sampled, record.points.at(-1)?.time || 0) + interval - now
      if (remaining <= 0) due.push(record)
      else delay = Math.min(delay, remaining)
    }
    this.timer = setTimeout(() => this.sync(), delay)
    due.sort((a, b) => Number(b === this.selected) - Number(a === this.selected) || a.sampled - b.sampled)
    for (const record of due.slice(0, 2 - this.inFlight.size)) {
      const epoch = this.epoch
      const current = () => this.foreground && !document.hidden && epoch === this.epoch && this.records.get(record.connection.id) === record
      this.inFlight.add(record.sessionKey)
      record.sampled = now
      void sample(record, current, () => {
        if (this.selected === record) this.paint()
      }).catch(() => {
        if (current()) record.state = 'error'
      }).finally(() => {
        this.inFlight.delete(record.sessionKey)
        this.sync()
      })
    }
  }
}

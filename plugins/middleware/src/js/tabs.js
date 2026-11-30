/** Unified connection-bound work tabs. Hidden panels retain drafts, selection and results. */
import { PAGES } from '@mw/pages/index.js'
import { kindLabel, kindList, descriptorOf, driverCatalogIssue } from './kinds.js'
import { el, emptyState, escapeHtml } from './components.js'
import api from './api.js'
import { extensionViews, hasDriverSettings } from '@enest/workbench-market'
import { showSessionView, showDriverMarket, showDriverSettings, refreshDrivers } from './extensions.js'
import store from './store.js'
import { bindTaskApi, visiblePages } from './workspace.js'
import { SessionCoordinator } from './sessionCoordinator.js'
import { connectionLatency, forgetLatency, setLatency } from './connectionLatency.js'

let appMode = 'shell'
const modules = new Map()
const surfacePanels = { shell: new Map(), quick: new Map() }
const sharedPanels = new Map()
const allPanels = () => [...Object.values(surfacePanels), sharedPanels]
const settingsDrivers = {
  list: kindList, find: descriptorOf, issue: driverCatalogIssue, refresh: refreshDrivers, openMarket: showDriverMarket,
  openSettings: (driver, viewId) => showDriverSettings(driver, () => applyDriverSettings(driver.kind), viewId)
}
let panels = surfacePanels.shell
let passiveConnectionTask = null
const activatedConnections = new Set()
const sessions = new SessionCoordinator({
  open: (key, configuration) => api.openConnection(configuration.connection, { sessionKey: key, readOnly: configuration.readOnly }),
  close: key => api.closeConnection(key)
})
export const sessionKeyFor = connectionId => appMode === 'quick' ? `mw:quick:${connectionId}` : api.sessionKeyOf(connectionId)

export function setMode(mode) {
  const next = mode === 'quick' ? 'quick' : 'shell'
  if (appMode !== next) { for (const record of panels.values()) record.node.hidden = true }
  appMode = next
  panels = surfacePanels[next]
}
export function forgetSessionCaps(connectionId) {
  for (const key of [api.sessionKeyOf(connectionId), `mw:quick:${connectionId}`]) {
    forgetLatency(key)
    void sessions.invalidate(key)
  }
  for (const collection of Object.values(surfacePanels)) for (const [id, record] of collection) if (record.connectionId === connectionId) disposePanel(id, collection)
}
export function applyDriverSettings(kind) {
  for (const item of store.connections) if (item.kind === kind) forgetSessionCaps(item.id)
  renderAll()
}
function disposePanel(id, collection = panels) {
  const record = collection.get(id)
  if (!record) return
  record.alive = false
  try { record.instance?.destroy?.() } catch { /* Closing one page must not block others. */ }
  record.node.remove()
  collection.delete(id)
}
export function disposePanels() { for (const collection of allPanels()) for (const id of collection.keys()) disposePanel(id, collection) }

export async function ensureSession(connectionId) {
  const connection = store.getConnection(connectionId ?? store.activeTab)
  if (!connection) return null
  const info = await sessions.ensure(sessionKeyFor(connection.id), { connection, readOnly: appMode === 'quick' || !!connection.readOnly })
  return { caps: info?.capabilities || {}, queryModes: info?.messageQueryModes || null }
}

const taskAvailable = task => task.pageId === 'settings' || visiblePages(store.getConnection(task.connectionId)?.kind).some(page => page.id === task.pageId)
function notifyNavigation() { document.dispatchEvent(new CustomEvent('mw-navigation-changed')) }

function renderTabs(tasks) {
  const root = document.getElementById('conn-tabs')
  root.replaceChildren()
  const focusable = tasks.find(task => task.id === store.activeTask) ?? tasks[0]
  for (const task of tasks) {
    const connection = store.getConnection(task.connectionId)
    const page = task.pageId === 'settings' ? { title: '设置' } : PAGES.find(page => page.id === task.pageId)
    if ((!connection && task.pageId !== 'settings') || !page) continue
    const title = connection ? `${page.title} · ${connection.name}` : '插件设置'
    const tab = el('div', { class: `conn-tab${store.activeTask === task.id ? ' on' : ''}`, role: 'tab', tabindex: task === focusable ? '0' : '-1', 'aria-selected': String(store.activeTask === task.id), 'aria-controls': `panel-${task.pageId === 'settings' ? 'shared' : appMode}-${task.id}`, 'data-task': task.id, title }, [
      el('span', { class: 'label' }, page.title),
      connection ? el('span', { class: 'tab-connection' }, connection.name) : null,
      el('button', { class: 'x', 'aria-label': `关闭 ${title}`, title: '关闭标签', onclick: event => { event.stopPropagation(); closeTaskTab(task.id) } }, '×')
    ])
    tab.addEventListener('click', () => {
      const focused = tab === document.activeElement
      if (task.connectionId) passiveConnectionTask = null
      store.activateTask(task.id)
      renderAll()
      if (focused) root.querySelector('[aria-selected="true"]')?.focus()
    })
    tab.addEventListener('keydown', event => {
      if (event.target !== tab || event.isComposing) return
      if (event.key === 'Delete') { event.preventDefault(); closeTaskTab(task.id); return }
      const tabs = [...root.querySelectorAll('[role=tab]')]
      let index = tabs.indexOf(tab)
      if (event.key === 'ArrowRight') index = (index + 1) % tabs.length
      else if (event.key === 'ArrowLeft') index = (index - 1 + tabs.length) % tabs.length
      else if (event.key === 'Home') index = 0
      else if (event.key === 'End') index = tabs.length - 1
      else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); tab.click(); return }
      else return
      event.preventDefault(); tabs[index].focus(); tabs[index].click()
      root.querySelector(`[data-task="${CSS.escape(store.activeTask)}"]`)?.focus()
    })
    root.append(tab)
  }
  if (!root.childElementCount) root.append(el('span', { class: 'tabs-placeholder' }, '工作区'))
}

export function closeTaskTab(id = store.activeTask) {
  const task = store.tasks.find(task => task.id === id)
  if (!task) return
  if (allPanels().some(collection => collection.get(id)?.instance?.beforeClose?.() === false)) return
  const closingSettings = task.pageId === 'settings' && store.activeTask === id
  const focused = document.activeElement?.closest('#conn-tabs, #mw-settings-nav')
  for (const collection of allPanels()) disposePanel(id, collection)
  store.closeTask(id)
  if (closingSettings) passiveConnectionTask = store.activeTask
  if (task.connectionId && !store.tasks.some(item => item.connectionId === task.connectionId)) closeSession(task.connectionId)
  renderAll()
  if (focused && document.activeElement === document.body) (document.querySelector('#conn-tabs [aria-selected="true"]') ?? document.getElementById('nav-connections'))?.focus()
}
function closeSession(connectionId) {
  forgetSessionCaps(connectionId)
  activatedConnections.delete(connectionId)
  void api.forgetConnection(connectionId)
}
export function closeConnTab(connectionId) {
  for (const task of [...store.tasks]) if (task.connectionId === connectionId) { disposePanel(task.id); store.closeTask(task.id) }
  store.closeTab(connectionId)
  closeSession(connectionId)
  renderAll()
}
export async function openConnTab(connectionId) { activateWithPage(connectionId) }
export function openSettings(section) {
  const id = store.openTask(null, 'settings')
  renderAll()
  const record = sharedPanels.get(id)
  if (!section || !record) return
  if (record.instance) record.instance.selectSection?.(section, true)
  else record.requestedSection = section
}
export function showConnections() {
  if (!store.tasks.some(task => task.id === store.activeTask && task.pageId === 'settings')) return
  const tasks = store.tasks.filter(task => task.connectionId && taskAvailable(task))
  passiveConnectionTask = tasks.find(task => task.id === store.connectionTask)?.id ?? tasks.at(-1)?.id ?? null
  store.activateTask(passiveConnectionTask)
  renderAll()
}
export function activateWithPage(connectionId, pageId) {
  const connection = store.getConnection(connectionId)
  if (!connection) return
  const recorded = pageId || store.ui.lastPage[connectionId] || 'overview'
  const target = !pageId && !visiblePages(connection.kind).some(page => page.id === recorded) ? 'overview' : recorded
  if (!visiblePages(connection.kind).some(page => page.id === target)) return
  passiveConnectionTask = null
  activatedConnections.add(connectionId)
  store.openTask(connectionId, target)
  renderAll()
}

function renderContext(connection, task) {
  const root = document.getElementById('subnav')
  root.replaceChildren()
  root.hidden = !connection
  if (!connection) return
  root.append(el('span', { class: 'context-connection', title: connection.name }, `${connection.name} · ${kindLabel(connection.kind)}`))
  for (const page of visiblePages(connection.kind)) {
    const active = page.id === task.pageId
    root.append(el('button', { class: active ? 'on' : '', 'aria-current': active ? 'page' : undefined, 'data-page': page.id, onclick: () => activateWithPage(connection.id, page.id) }, page.title))
  }
  const descriptor = descriptorOf(connection.kind)
  if (appMode === 'shell' && hasDriverSettings(descriptor)) root.append(el('button', { onclick: () => {
    void showDriverSettings(descriptor, () => applyDriverSettings(descriptor.kind)).catch(error => api.toast(error.message, 'error'))
  } }, '驱动设置'))
  for (const view of extensionViews(descriptor)) root.append(el('button', { onclick: () => {
    const collection = panels
    const visibleMode = appMode
    const selected = task?.id
    const isCurrent = () => collection === panels && store.activeTask === selected && descriptorOf(connection.kind) === descriptor
    void ensureSession(connection.id).then(() => {
      if (!isCurrent()) return
      const scopedApi = bindTaskApi(api, sessionKeyFor(connection.id), { isAlive: isCurrent, mode: visibleMode, readOnly: connection.readOnly, kind: connection.kind })
      return showSessionView(descriptor, view, scopedApi, isCurrent)
    }).catch(error => api.toast(error.message, 'error'))
  } }, view.title))
  root.append(el('div', { class: 'subnav-right' }, [
    appMode === 'quick' || connection.readOnly ? el('span', {}, '只读') : null,
    connectionLatency(sessionKeyFor(connection.id))
  ]))
}

async function mountSettings(task) {
  if (sharedPanels.has(task.id)) return
  const node = el('section', { class: 'page', id: `panel-shared-${task.id}`, role: 'tabpanel', 'data-page-panel': 'settings', 'aria-label': '中间件设置' })
  const record = { node, alive: true, instance: null }
  sharedPanels.set(task.id, record); document.getElementById('page-host').append(node)
  try {
    const module = await import('@mw/pages/settings.js')
    if (!record.alive) return
    record.instance = Object.create(module.default)
    record.instance.render(node, { store, api, drivers: settingsDrivers, nav: document.getElementById('mw-settings-nav') })
    if (record.requestedSection) {
      record.instance.selectSection(record.requestedSection, !node.hidden && document.activeElement === document.body)
      delete record.requestedSection
    }
  } catch (error) { if (record.alive) node.textContent = `无法打开设置：${error.message}` }
}

async function mountTask(task, connection) {
  const key = `${appMode}:${JSON.stringify(connection)}`
  const existing = panels.get(task.id)
  const mayConnect = passiveConnectionTask !== task.id && activatedConnections.has(connection.id)
  if (existing?.key === key && (!existing.placeholder || !mayConnect)) return
  if (existing) disposePanel(task.id)
  const node = el('section', { class: 'page', id: `panel-${appMode}-${task.id}`, role: 'tabpanel', 'data-page-panel': task.pageId, 'aria-label': `${connection.name} · ${task.pageId}` })
  const record = { node, key, connectionId: connection.id, alive: true, instance: null }
  panels.set(task.id, record)
  document.getElementById('page-host').append(node)
  if (!mayConnect) {
    record.placeholder = true
    node.append(emptyState('尚未连接', {
      action: el('button', { class: 'btn primary', 'data-resume-task': task.id, onclick: () => { passiveConnectionTask = null; activatedConnections.add(connection.id); disposePanel(task.id); renderAll() } }, '连接并读取')
    }))
    return
  }
  node.innerHTML = '<div class="empty-cap" role="status">正在连接并读取工作区…</div>'
  const mode = appMode
  const sessionKey = sessionKeyFor(connection.id)
  try {
    const capabilities = await ensureSession(connection.id)
    if (!record.alive) return
    if (!modules.has(task.pageId)) modules.set(task.pageId, PAGES.find(page => page.id === task.pageId).page())
    const mod = await modules.get(task.pageId)
    if (!record.alive) return
    const instance = Object.create(mod.default || mod)
    record.instance = instance
    node.replaceChildren()
    const scopedApi = bindTaskApi(api, sessionKey, { isAlive: () => record.alive, mode, readOnly: connection.readOnly, kind: connection.kind })
    await instance.render(node, {
      api: scopedApi, store, conn: { ...connection }, sessionKey, ...capabilities, mode,
      isActive: () => record.alive && store.activeTask === task.id && appMode === mode,
      switchPage: pageId => activateWithPage(connection.id, pageId),
      reportLatency: latency => { if (record.alive) setLatency(sessionKey, latency) }
    })
  } catch (error) {
    if (!record.alive) return
    node.innerHTML = `<div class="empty-cap" role="alert"><p>${escapeHtml(error?.message || '工作区读取失败')}</p></div>`
    node.firstElementChild.append(el('button', { class: 'btn', onclick: () => { passiveConnectionTask = null; disposePanel(task.id); renderAll() } }, '重试连接'))
  }
}

export function renderAll() {
  const availableTasks = store.tasks.filter(taskAvailable)
  const retained = driverCatalogIssue() ? store.tasks : availableTasks
  for (const collection of allPanels()) for (const [id] of collection) if (!retained.some(task => task.id === id)) disposePanel(id, collection)
  const task = availableTasks.find(task => task.id === store.activeTask)
  const settings = task?.pageId === 'settings'
  const leavingNavigation = document.activeElement?.closest(settings ? '#tree, #nav-toggle' : '#mw-settings-nav')
  renderTabs(availableTasks)
  const connection = store.getConnection(task?.connectionId)
  renderContext(connection, task)
  // 没有工作标签时，标签条与子导航只有空壳：收起它们，把整块画布留给空态。
  document.querySelector('.content')?.classList.toggle('is-idle', !availableTasks.length)
  for (const collection of allPanels()) for (const [id, panel] of collection) panel.node.hidden = id !== task?.id || collection !== panels && collection !== sharedPanels
  document.getElementById('workspace-empty')?.remove()
  if (task?.pageId === 'settings') {
    void mountSettings(task)
  } else if (task && connection) {
    void mountTask(task, connection)
  } else {
    const issue = driverCatalogIssue()
    const hasDrivers = !issue && kindList().length > 0
    const hasConnections = hasDrivers && store.connections.some(item => descriptorOf(item.kind))
    const action = issue ? el('button', { class: 'btn primary', onclick: async event => {
      const button = event.currentTarget
      button.disabled = true
      button.textContent = '正在读取…'
      await refreshDrivers().catch(() => {})
      if (document.activeElement === document.body) document.querySelector('#workspace-empty button')?.focus()
    } }, '重试读取') : el('button', { class: 'btn primary', onclick: () => {
      if (!hasDrivers) { openSettings('drivers'); return }
      const open = hasConnections ? import('./tree.js').then(module => module.focusConnectionNavigation()) : import('./connections.js').then(module => module.openConnectionDrawer())
      void open.catch(error => api.toast(error.message, 'error'))
    } }, hasConnections ? '选择连接' : hasDrivers ? '新建连接' : '前往驱动设置')
    const empty = emptyState(issue?.title ?? (hasConnections ? '未打开连接' : hasDrivers ? '暂无连接' : '暂无可用驱动'), {
      id: 'workspace-empty',
      hint: issue?.hint ?? (!hasDrivers ? '在「设置 → 驱动」中打开市场，安装并启用驱动后即可创建连接。' : undefined),
      action
    })
    document.getElementById('page-host').append(empty)
  }
  notifyNavigation()
  if (leavingNavigation && document.activeElement === document.body) document.getElementById(settings ? 'nav-settings' : 'nav-connections')?.focus()
}

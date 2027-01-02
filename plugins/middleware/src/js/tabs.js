/** Unified connection-bound work tabs. Hidden panels retain drafts, selection and results. */
import { PAGES } from '@mw/pages/index.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { kindList, descriptorOf, driverCatalogIssue } from './kinds.js'
import { el, emptyState, escapeHtml, closeContextMenu } from './components.js'
import { svgFilled } from './icons.js'
import api from './api.js'
import { showDriverMarket, showDriverSettings, refreshDrivers, installedDrivers, importDriverPackage } from './extensions.js'
import store from './store.js'
import { bindTaskApi, visiblePages } from './workspace.js'
import { SessionCoordinator } from './sessionCoordinator.js'
import { forgetLatency, setLatency } from './connectionLatency.js'
import { renderContext } from './subnav.js'
import { renderStatusbar } from './statusbar.js'
import { createTaskPanes } from './taskPanes.js'
import { createHome } from '@mw/home/controller.js'
import { failure } from '@mw/home/metrics.js'

let appMode = 'shell'
const modules = new Map()
const surfacePanels = { shell: new Map(), quick: new Map() }
const sharedPanels = new Map()
const allPanels = () => [...Object.values(surfacePanels), sharedPanels]
const settingsDrivers = {
  list: kindList, installed: installedDrivers, importLocal: importDriverPackage, find: descriptorOf, issue: driverCatalogIssue, refresh: refreshDrivers, openMarket: showDriverMarket,
  openSettings: (driver, viewId) => showDriverSettings(driver, () => applyDriverSettings(driver.kind), viewId)
}
let panels = surfacePanels.shell
let passiveConnectionTask = null
// 每个表面只允许自动复用自己已经显式连接的会话。
const activatedConnections = { shell: new Set(), quick: new Set() }
let taskPanes
const sessions = new SessionCoordinator({
  open: (key, configuration) => api.openConnection(configuration.connection, { sessionKey: key, readOnly: configuration.readOnly }),
  close: key => api.closeConnection(key),
  observe: (key, status, config, result) => home?.observe(key, status, config?.connection, result)
})
export const sessionKeyFor = connectionId => appMode === 'quick' ? `mw:quick:${connectionId}` : api.sessionKeyOf(connectionId)
/** 当前模式：主窗口 'shell' 或 Quick 小窗 'quick'。AI 助手在 tabs.js 之外，要靠它决定会话键和只读判定 */
export const currentMode = () => appMode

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
export function disposePanels() {
  home?.destroy()
  home = null
  taskPanes?.destroy()
  taskPanes = null
  for (const collection of allPanels()) for (const id of collection.keys()) disposePanel(id, collection)
}

export async function ensureSession(connectionId) {
  const connection = store.getConnection(connectionId ?? store.activeTab)
  if (!connection) return null
  const mode = appMode
  const info = await sessions.ensure(sessionKeyFor(connection.id), { connection, readOnly: mode === 'quick' || !!connection.readOnly })
  if (store.getConnection(connection.id) !== connection) throw new Error('连接配置已变化，请重新连接')
  for (const record of surfacePanels[mode].values()) {
    if (record.connectionId !== connection.id || !record.suspended) continue
    record.node.replaceChildren(...record.suspended.childNodes)
    record.suspended = null
  }
  return { caps: info?.capabilities || {}, queryModes: info?.messageQueryModes || null }
}

const taskAvailable = task => task.pageId === 'settings' || visiblePages(store.getConnection(task.connectionId)?.kind).some(page => page.id === task.pageId)
function notifyNavigation() { document.dispatchEvent(new CustomEvent('mw-navigation-changed')) }

/* 标签条右侧的分段控件容器：子导航（页面和驱动操作）渲染进来，和标签共用同一张卡。
   容器是标签条的常驻末位子节点，renderTabs 每次只重画前面的 .conn-tabs-scroll，不动它。 */
function contextHost(root) {
  let host = root.querySelector(':scope > #subnav')
  if (!host) {
    host = el('div', { class: 'conn-tabs-context', id: 'subnav' })
    root.append(host)
  }
  return host
}

/** 标签图标块里的小图：工作页用折线，设置页用齿轮 */
function tabIcon(page) {
  const name = page.id === 'settings' ? 'settings' : 'overview'
  return el('span', { class: 'conn-tab-icon', 'aria-hidden': 'true', html: svgFilled(name) })
}

/* 标签条 #conn-tabs 有两个常驻子节点：
   .conn-tabs-scroll 是可以横向滚动的标签容器（空间不够时先缩到 132，再不够就滚动）；
   #subnav 是分段控件那一组，空间不足时单独换行。
   容器类名 .is-overflow 只在真的溢出时打上，控制两侧 14px 的渐变遮罩。 */
function tabsScroll(root) {
  let box = root.querySelector(':scope > .conn-tabs-scroll')
  if (!box) {
    box = el('div', { class: 'conn-tabs-scroll', role: 'tablist', 'aria-label': '工作标签' })
    box.append(el('button', {
      class: 'mw-home-tab', type: 'button', role: 'tab', 'aria-label': '首页', title: '首页',
      'aria-controls': 'mw-home', html: svgFilled('home'),
      onclick: () => { store.activateTask(null); renderAll() }
    }))
    box.addEventListener('keydown', event => {
      if (!event.target.matches('[role=tab]') || event.isComposing || event.defaultPrevented) return
      const tabs = [...box.querySelectorAll(':scope > [role=tab]')]
      const index = tabs.indexOf(event.target)
      const target = {
        ArrowRight: tabs[(index + 1) % tabs.length], ArrowLeft: tabs.at(index - 1),
        Home: tabs[0], End: tabs.at(-1)
      }[event.key]
      if (target) {
        event.preventDefault()
        target.focus()
        target.click()
      }
    })
    root.insertBefore(box, root.firstChild)
  }
  return box
}

/** 标签容器真溢出时打 .is-overflow（渐变遮罩只在此时显示）；窗口大小变了也要重算 */
function syncTabsOverflow(root) {
  const box = root?.querySelector(':scope > .conn-tabs-scroll')
  if (!box) return
  const overflow = box.scrollWidth > box.clientWidth + 1
  box.classList.toggle('is-overflow', overflow)
  // 激活标签被滚出视野时直接定位，保留渐变遮罩的宽度。
  const active = box.querySelector(':scope > [aria-selected="true"]')
  if (overflow && active) {
    const b = box.getBoundingClientRect(), a = active.getBoundingClientRect()
    let left = null
    const start = b.left + 14 + box.firstElementChild.offsetWidth + 4
    if (active === box.firstElementChild) left = 0
    else if (a.left < start) left = box.scrollLeft - (start - a.left)
    else if (a.right > b.right - 14) left = box.scrollLeft + (a.right - b.right) + 14
    if (left !== null) box.scrollTo({ left, behavior: 'instant' })
  }
}

function renderTabs(tasks) {
  const root = document.getElementById('conn-tabs')
  contextHost(root)
  const box = tabsScroll(root)
  // 标签沿用原节点，保留键盘焦点和切换时的局部过渡。
  const previous = new Map([...box.querySelectorAll('[data-task]')].map(tab => [tab.dataset.task, tab]))
  const focusable = tasks.find(task => task.id === store.activeTask)
  box.firstElementChild.setAttribute('aria-selected', String(!focusable))
  box.firstElementChild.tabIndex = focusable ? -1 : 0
  let count = 1
  for (const task of tasks) {
    const connection = store.getConnection(task.connectionId)
    const page = task.pageId === 'settings' ? { id: 'settings', title: '设置' } : PAGES.find(page => page.id === task.pageId)
    if ((!connection && task.pageId !== 'settings') || !page) continue
    const title = connection ? `${page.title} · ${connection.name}` : '插件设置'
    const existing = previous.get(task.id)
    const panelId = `panel-${task.pageId === 'settings' ? 'shared' : appMode}-${task.id}`
    if (existing && existing.title === title && existing.getAttribute('aria-controls') === panelId) {
      const active = store.activeTask === task.id
      existing.classList.toggle('on', active)
      existing.setAttribute('aria-selected', String(active))
      existing.tabIndex = task === focusable ? 0 : -1
      previous.delete(task.id)
      count += 1
      continue
    }
    const tab = el('div', { class: `conn-tab${store.activeTask === task.id ? ' on' : ''}`, role: 'tab', tabindex: task === focusable ? '0' : '-1', 'aria-selected': String(store.activeTask === task.id), 'aria-controls': panelId, 'data-task': task.id, title }, [
      tabIcon(page),
      el('span', { class: 'conn-tab-text' }, [
        el('span', { class: 'label' }, page.title),
        connection ? el('span', { class: 'tab-connection' }, connection.name) : null
      ]),
      el('button', { class: 'x', 'aria-label': `关闭 ${title}`, title: '关闭标签', onclick: event => { event.stopPropagation(); closeTaskTab(task.id) } }, '×')
    ])
    tab.addEventListener('click', () => {
      // 关闭钮自己 stopPropagation，这里只处理标签本身的切换
      const focused = tab === document.activeElement
      if (task.connectionId) passiveConnectionTask = null
      store.activateTask(task.id)
      renderAll()
      if (focused) root.querySelector('.conn-tabs-scroll > [aria-selected="true"]')?.focus()
    })
    tab.addEventListener('keydown', event => {
      if (event.target !== tab || event.isComposing) return
      if (event.key === 'Delete') { event.preventDefault(); closeTaskTab(task.id); return }
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); tab.click() }
    })
    if (existing) existing.replaceWith(tab)
    else box.insertBefore(tab, box.children[count] || null)
    count += 1
  }
  for (const tab of previous.values()) tab.remove()
  // 等这一轮布局结束再判断是否溢出（标签刚插进去时 clientWidth 还是 0）。
  // 用 setTimeout 而不是 requestAnimationFrame：页面没焦点时 rAF 几乎不触发。
  setTimeout(() => {
    syncTabsOverflow(root)
    root.querySelector('#subnav [aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, 0)
}

let overflowBound = false
/** 标签容器和窗口的大小一变就重算溢出状态；由 workbench.boot 调一次。
 *  ResizeObserver 盯标签条和它的两个常驻子节点：分段组变宽都会让标签容器变窄，这些不是 window resize。 */
export function watchTabsOverflow() {
  if (overflowBound) return
  overflowBound = true
  const root = document.getElementById('conn-tabs')
  if (!root) return
  const sync = () => syncTabsOverflow(root)
  window.addEventListener('resize', sync)
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(sync)
  observer.observe(root)
  // 两个常驻子节点是首次渲染时才建出来的，等它们出现再盯
  const observeChildren = () => {
    for (const node of root.querySelectorAll(':scope > .conn-tabs-scroll, :scope > #subnav')) observer.observe(node)
  }
  observeChildren()
  setTimeout(observeChildren, 0)
  window.addEventListener('pagehide', () => { observer.disconnect(); window.removeEventListener('resize', sync) }, { once: true })
}

export function closeTaskTab(id = store.activeTask) {
  const task = store.tasks.find(task => task.id === id)
  if (!task) return
  if (allPanels().some(collection => collection.get(id)?.instance?.beforeClose?.() === false)) return
  const neighbor = store.activeTask === id ? taskPanes?.neighbor(id) : null
  const closingSettings = task.pageId === 'settings' && store.activeTask === id
  const focused = document.activeElement?.closest('#conn-tabs, #mw-settings-nav')
  for (const collection of allPanels()) disposePanel(id, collection)
  store.closeTask(id)
  if (neighbor) store.activateTask(neighbor)
  if (closingSettings) passiveConnectionTask = store.activeTask
  if (task.connectionId && !store.tasks.some(item => item.connectionId === task.connectionId)) closeSession(task.connectionId)
  renderAll()
  if (focused && document.activeElement === document.body) (document.querySelector('#conn-tabs .conn-tabs-scroll > [aria-selected="true"]') ?? document.getElementById('nav-connections'))?.focus()
}
function closeSession(connectionId) {
  forgetSessionCaps(connectionId)
  for (const connections of Object.values(activatedConnections)) connections.delete(connectionId)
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
  activatedConnections[appMode].add(connectionId)
  store.openTask(connectionId, target)
  renderAll()
}

/* 页面面板节点：新建时带 .mw-page-enter 播一次淡入，animationend 后摘掉类。
   面板留在 DOM 里反复显示 / 隐藏，靠类名而不是 :not([hidden]) 触发，切回旧标签时不会重播。 */
function pageNode(attrs) {
  const node = el('section', { class: 'page mw-page-enter', ...attrs })
  const done = () => node.classList.remove('mw-page-enter')
  node.addEventListener('animationend', event => { if (event.target === node) done() })
  setTimeout(done, 400)
  return node
}

async function mountSettings(task) {
  if (sharedPanels.has(task.id)) return
  const node = pageNode({ id: `panel-shared-${task.id}`, role: 'tabpanel', 'data-page-panel': 'settings', 'aria-label': '中间件设置' })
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
  } catch (error) {
    if (record.alive) node.textContent = pluginErrorMessage(error, '无法打开设置，请重新打开设置页。')
  }
}

async function mountTask(task, connection) {
  const key = `${appMode}:${JSON.stringify(connection)}`
  const existing = panels.get(task.id)
  const mayConnect = passiveConnectionTask !== task.id && activatedConnections[appMode].has(connection.id)
  if (existing?.key === key && existing.suspended) {
    if (mayConnect) existing.node.querySelector('[data-resume-task]')?.click()
    return
  }
  if (existing?.key === key && (!existing.placeholder || !mayConnect)) return
  if (existing) disposePanel(task.id)
  const node = pageNode({ id: `panel-${appMode}-${task.id}`, role: 'tabpanel', 'data-page-panel': task.pageId, 'aria-label': `${connection.name} · ${task.pageId}` })
  const pageTitle = PAGES.find(page => page.id === task.pageId)?.title
  node.dataset.paneTitle = [connection.name, pageTitle, connection.readOnly ? '只读' : ''].filter(Boolean).join(' · ')
  node.setAttribute('aria-label', node.dataset.paneTitle)
  const record = { node, key, connectionId: connection.id, alive: true, instance: null }
  const focusPane = () => {
    if (record.alive && !node.hidden && panels.get(task.id) === record && store.activeTask !== task.id) activatePane(task.id)
  }
  node.addEventListener('pointerdown', focusPane, true)
  node.addEventListener('focusin', focusPane)
  panels.set(task.id, record)
  document.getElementById('page-host').append(node)
  if (!mayConnect) {
    record.placeholder = true
    node.append(emptyState('尚未连接', {
      action: el('button', { class: 'btn primary', 'data-resume-task': task.id, onclick: () => { passiveConnectionTask = null; activatedConnections[appMode].add(connection.id); disposePanel(task.id); renderAll() } }, '连接并读取')
    }))
    return
  }
  node.innerHTML = '<div class="pk-loading-state" role="status">正在连接并读取工作区…</div>'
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
    const scopedApi = bindTaskApi(api, sessionKey, { isAlive: () => record.alive && !record.suspended, mode, readOnly: connection.readOnly, kind: connection.kind })
    await instance.render(node, {
      api: scopedApi, store, conn: { ...connection }, sessionKey, ...capabilities, mode,
      isActive: () => record.alive && !record.suspended && store.activeTask === task.id && appMode === mode,
      isVisible: () => record.alive && !record.suspended && !node.hidden && appMode === mode && home?.isForeground(),
      switchPage: pageId => activateWithPage(connection.id, pageId),
      readOverview: async () => record.alive && !node.hidden ? home.read(sessionKey, mode) : null,
      reportLatency: latency => { if (record.alive) setLatency(sessionKey, latency) }
    })
  } catch (error) {
    if (!record.alive) return
    record.failed = true
    if (mode === appMode) arrangePanels(store.tasks.filter(taskAvailable), store.tasks.find(item => item.id === store.activeTask))
    const message = pluginErrorMessage(error, '工作区读取失败，请检查连接配置后重试。')
    node.innerHTML = `<div class="empty-cap" role="alert"><p>${escapeHtml(message)}</p></div>`
    node.firstElementChild.append(el('button', { class: 'btn', onclick: () => { passiveConnectionTask = null; disposePanel(task.id); renderAll() } }, '重试连接'))
  }
}

const subnavDeps = {
  appMode: () => appMode,
  panels: () => panels,
  ensureSession,
  applyDriverSettings,
  sessionKeyFor,
  activateWithPage
}

function activatePane(id) {
  if (!panels.has(id) || !store.activateTask(id)) return
  passiveConnectionTask = null
  renderAll()
}

function arrangePanels(tasks, active) {
  taskPanes ??= createTaskPanes({ activate: activatePane, close: closeTaskTab })
  const nodes = new Map()
  if (appMode === 'shell') {
    for (const task of tasks) {
      const record = panels.get(task.id)
      if (record?.alive && !record.placeholder && !record.failed) nodes.set(task.id, record.node)
    }
  }
  const current = nodes.get(active?.id)
  const reveal = current && !current.classList.contains('mw-active-pane')
  const shown = taskPanes.render(nodes, active?.id)
  for (const collection of allPanels()) {
    for (const [id, panel] of collection) {
      const selected = id === active?.id && (collection === panels || collection === sharedPanels)
      panel.node.hidden = !selected && shown.get(id) !== panel.node
      panel.node.classList.toggle('mw-active-pane', selected)
      if (!panel.node.hidden) panel.instance?.resume?.()
    }
  }
  if (reveal && shown.size > 1) current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return shown
}

// 已开的工作页优先，其次恢复记住的有效页面。
function homePage(connection) {
  const opened = store.tasks.filter(task => task.connectionId === connection.id && taskAvailable(task))
  const saved = store.ui.lastPage[connection.id]
  if (opened.length) return opened.find(task => task.pageId === saved)?.pageId || opened.at(-1).pageId
  return visiblePages(connection.kind).some(page => page.id === saved) ? saved : 'overview'
}

function connectFromHome(connection) {
  const mode = appMode
  activatedConnections[mode].add(connection.id)
  const id = store.openTask(connection.id, homePage(connection), { activate: false })
  if (panels.get(id)?.failed) disposePanel(id)
  renderTabs(store.tasks.filter(taskAvailable))
  // 成功和失败由会话协调器通知首页。用户等待期间可能已切换到其他服务。
  void ensureSession(connection.id).catch(() => {})
}

// 非主动断线时发布和查询界面只暂时隐藏，主题、正文、消息头和筛选条件始终留在原控件中。
function expireSession(id, key, mode) {
  activatedConnections[mode].delete(id)
  void sessions.invalidate(key)
  const collection = surfacePanels[mode]
  for (const [taskId, record] of collection) {
    if (record.connectionId !== id) continue
    if (!record.instance || ['monitor', 'overview'].includes(record.node.dataset.pagePanel)) {
      disposePanel(taskId, collection)
      continue
    }
    record.instance.onDisconnect?.()
    record.suspended = el('div', { hidden: true, inert: true })
    record.suspended.append(...record.node.childNodes)
    const retry = el('button', { class: 'btn primary', 'data-resume-task': taskId }, '重新连接')
    retry.addEventListener('click', async () => {
      if (!record.alive || mode !== appMode || retry.disabled) return
      retry.disabled = true
      passiveConnectionTask = null
      activatedConnections[mode].add(id)
      try { await ensureSession(id) }
      catch (error) {
        if (!record.alive) return
        activatedConnections[mode].delete(id)
        retry.disabled = false
        void api.toast(failure(error), 'error')
      }
    })
    record.node.append(record.suspended, emptyState('会话已断开', { action: retry }))
  }
}

let home
export async function initializeHome() {
  home = createHome({
    sessionKeyFor, currentMode, connect: connectFromHome,
    resumeVisible: () => {
      for (const panel of panels.values()) if (!panel.node.hidden) panel.instance?.resume?.()
    },
    open: connection => activateWithPage(connection.id, homePage(connection)),
    expire: expireSession,
    create: () => import('./connections.js').then(module => module.openConnectionDrawer()),
    market: showDriverMarket, importLocal: importDriverPackage, settings: openSettings, refresh: refreshDrivers
  })
  await home.load()
}
export const flushHome = () => home?.pause()

export function renderAll() {
  closeContextMenu(false)
  const availableTasks = store.tasks.filter(taskAvailable)
  const retained = driverCatalogIssue() ? store.tasks : availableTasks
  for (const collection of allPanels()) for (const [id] of collection) if (!retained.some(task => task.id === id)) disposePanel(id, collection)
  const task = availableTasks.find(task => task.id === store.activeTask)
  const settings = task?.pageId === 'settings'
  const leavingNavigation = document.activeElement?.closest(settings ? '#tree, #nav-toggle' : '#mw-settings-nav')
  renderTabs(availableTasks)
  const connection = store.getConnection(task?.connectionId)
  renderContext(connection, task, subnavDeps)
  home?.render(!task, connection)
  if (task?.pageId === 'settings') {
    void mountSettings(task)
  } else if (task && connection) {
    void mountTask(task, connection)
  }
  const shown = arrangePanels(availableTasks, task)
  notifyNavigation()
  if (leavingNavigation && document.activeElement === document.body) document.getElementById(settings ? 'nav-settings' : 'nav-connections')?.focus()
  const activeConnection = task?.pageId === 'settings' ? null : connection
  renderStatusbar({ connection: activeConnection, task, settings, shown, quick: appMode === 'quick', sessionKey: activeConnection ? sessionKeyFor(activeConnection.id) : null })
}

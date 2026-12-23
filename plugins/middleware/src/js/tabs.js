/** Unified connection-bound work tabs. Hidden panels retain drafts, selection and results. */
import { PAGES } from '@mw/pages/index.js'
import { kindList, descriptorOf, driverCatalogIssue } from './kinds.js'
import { el, emptyState, escapeHtml } from './components.js'
import { svgFilled } from './icons.js'
import api from './api.js'
import { showDriverMarket, showDriverSettings, refreshDrivers } from './extensions.js'
import store from './store.js'
import { bindTaskApi, visiblePages } from './workspace.js'
import { SessionCoordinator } from './sessionCoordinator.js'
import { forgetLatency, setLatency } from './connectionLatency.js'
import { renderContext } from './subnav.js'
import { renderStatusbar } from './statusbar.js'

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
export function disposePanels() { for (const collection of allPanels()) for (const id of collection.keys()) disposePanel(id, collection) }

export async function ensureSession(connectionId) {
  const connection = store.getConnection(connectionId ?? store.activeTab)
  if (!connection) return null
  const info = await sessions.ensure(sessionKeyFor(connection.id), { connection, readOnly: appMode === 'quick' || !!connection.readOnly })
  return { caps: info?.capabilities || {}, queryModes: info?.messageQueryModes || null }
}

const taskAvailable = task => task.pageId === 'settings' || visiblePages(store.getConnection(task.connectionId)?.kind).some(page => page.id === task.pageId)
function notifyNavigation() { document.dispatchEvent(new CustomEvent('mw-navigation-changed')) }

/* 标签条右侧的分段控件容器：子导航（连接名 + 分段控件 + 延迟）渲染进来，和标签共用同一张卡。
   容器是标签条的常驻末位子节点，renderTabs 每次只重画前面的 .conn-tabs-scroll，不动它。 */
function contextHost(root) {
  let host = root.querySelector(':scope > #subnav')
  if (!host) {
    host = el('div', { class: 'conn-tabs-context', id: 'subnav' })
    root.append(host)
  }
  return host
}

/** 标签图标块里的小图：工作页一律用实心折线，设置页用实心齿轮；尺寸 12（20 视图框的 0.6 倍，够清楚） */
function tabIcon(page) {
  const name = page.id === 'settings' ? 'settings' : 'overview'
  return el('span', { class: 'conn-tab-icon', 'aria-hidden': 'true', html: svgFilled(name) })
}

/* 标签条 #conn-tabs 有两个常驻子节点：
   .conn-tabs-scroll 是可以横向滚动的标签容器（空间不够时先缩到 132，再不够就滚动）；
   #subnav 是分段控件那一组，永远完整不缩，靠右。两者之间固定留 6px。
   容器类名 .is-overflow 只在真的溢出时打上，控制两侧 14px 的渐变遮罩。 */
function tabsScroll(root) {
  let box = root.querySelector(':scope > .conn-tabs-scroll')
  if (!box) {
    box = el('div', { class: 'conn-tabs-scroll' })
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
  // 激活标签被滚出视野时滚回来。用 instant：容器 CSS 上是 smooth，那是给用户拖滚轮用的，
  // 程序定位要一步到位，否则页面没焦点时平滑滚动不推进，标签一直留在视野外。
  const active = box.querySelector(':scope > [aria-selected="true"]')
  if (overflow && active) {
    const b = box.getBoundingClientRect(), a = active.getBoundingClientRect()
    let left = null
    if (a.left < b.left) left = box.scrollLeft - (b.left - a.left) - 14
    else if (a.right > b.right) left = box.scrollLeft + (a.right - b.right) + 14
    if (left !== null) box.scrollTo({ left, behavior: 'instant' })
  }
}

function renderTabs(tasks) {
  const root = document.getElementById('conn-tabs')
  const host = contextHost(root)
  const box = tabsScroll(root)
  box.replaceChildren()
  const focusable = tasks.find(task => task.id === store.activeTask) ?? tasks[0]
  let count = 0
  for (const task of tasks) {
    const connection = store.getConnection(task.connectionId)
    const page = task.pageId === 'settings' ? { title: '设置' } : PAGES.find(page => page.id === task.pageId)
    if ((!connection && task.pageId !== 'settings') || !page) continue
    const title = connection ? `${page.title} · ${connection.name}` : '插件设置'
    const tab = el('div', { class: `conn-tab${store.activeTask === task.id ? ' on' : ''}`, role: 'tab', tabindex: task === focusable ? '0' : '-1', 'aria-selected': String(store.activeTask === task.id), 'aria-controls': `panel-${task.pageId === 'settings' ? 'shared' : appMode}-${task.id}`, 'data-task': task.id, title }, [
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
      // 只在标签容器直接子级的工作标签之间轮转，不把子导航里的分段按钮算进来
      const tabs = [...box.querySelectorAll(':scope > [role=tab]')]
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
    box.append(tab)
    count += 1
  }
  if (!count) box.append(el('span', { class: 'tabs-placeholder' }, '工作区'))
  // 等这一轮布局结束再判断是否溢出（标签刚插进去时 clientWidth 还是 0）。
  // 用 setTimeout 而不是 requestAnimationFrame：页面没焦点时 rAF 几乎不触发。
  setTimeout(() => syncTabsOverflow(root), 0)
}

let overflowBound = false
/** 标签容器和窗口的大小一变就重算溢出状态；由 workbench.boot 调一次。
 *  ResizeObserver 盯标签条和它的两个常驻子节点：延迟数字回来、分段组变宽都会让标签容器变窄，这些不是 window resize。 */
export function watchTabsOverflow() {
  if (overflowBound) return
  overflowBound = true
  const root = document.getElementById('conn-tabs')
  if (!root) return
  const sync = () => syncTabsOverflow(root)
  window.addEventListener('resize', sync)
  // 延迟数字从无到有会让分段组变宽、标签容器变窄，溢出状态可能翻转
  document.addEventListener('mw-latency-shown', sync)
  if (typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(sync)
  observer.observe(root)
  // 两个常驻子节点是首次渲染时才建出来的，等它们出现再盯
  const observeChildren = () => {
    for (const node of root.querySelectorAll(':scope > .conn-tabs-scroll, :scope > #subnav')) observer.observe(node)
  }
  observeChildren()
  setTimeout(observeChildren, 0)
  window.addEventListener('pagehide', () => { observer.disconnect(); document.removeEventListener('mw-latency-shown', sync) }, { once: true })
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
  if (focused && document.activeElement === document.body) (document.querySelector('#conn-tabs .conn-tabs-scroll > [aria-selected="true"]') ?? document.getElementById('nav-connections'))?.focus()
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

/* 页面面板节点：新建时带 .mw-page-enter 播一次 180ms 进场（淡入 + 轻微缩放），animationend 后摘掉类。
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
  } catch (error) { if (record.alive) node.textContent = `无法打开设置：${error.message}` }
}

async function mountTask(task, connection) {
  const key = `${appMode}:${JSON.stringify(connection)}`
  const existing = panels.get(task.id)
  const mayConnect = passiveConnectionTask !== task.id && activatedConnections.has(connection.id)
  if (existing?.key === key && (!existing.placeholder || !mayConnect)) return
  if (existing) disposePanel(task.id)
  const node = pageNode({ id: `panel-${appMode}-${task.id}`, role: 'tabpanel', 'data-page-panel': task.pageId, 'aria-label': `${connection.name} · ${task.pageId}` })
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

const subnavDeps = {
  appMode: () => appMode,
  panels: () => panels,
  ensureSession,
  applyDriverSettings,
  sessionKeyFor,
  activateWithPage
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
  renderContext(connection, task, subnavDeps)
  // 没有工作标签时，标签条只有空壳：收起它，把整块画布留给空态。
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
      icon: 'connections',
      hint: issue?.hint ?? (!hasDrivers ? '在「设置 → 驱动」中打开市场，安装并启用驱动后即可创建连接。' : undefined),
      action
    })
    document.getElementById('page-host').append(empty)
  }
  notifyNavigation()
  if (leavingNavigation && document.activeElement === document.body) document.getElementById(settings ? 'nav-settings' : 'nav-connections')?.focus()
  const activeConnection = task?.pageId === 'settings' ? null : connection
  renderStatusbar({ connection: activeConnection, task, settings, sessionKey: activeConnection ? sessionKeyFor(activeConnection.id) : null })
}

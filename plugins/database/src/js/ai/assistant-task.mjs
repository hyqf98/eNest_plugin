/**
 * assistant-task.mjs — 完整窗口里的助手主区与共享会话列。
 * 面板仍是 launcher 持有的单例；主区和右侧工具窗只切换挂载位置，会话、A2UI host 与确认状态不重建。
 */
import { showLoading } from '../loading.js'
import { rt } from '../runtime.js'
import { svgIcon } from '../icons.js'
import { activeWorkspaceTab, openWorkspaceTab } from '../workspaceState.js'
import { initAiLauncher } from './launcher.mjs'
import { relativeTime } from '@enest/ai-assistant'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import '../../css/assistant-task.css'

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function button(className, label, html) {
  const node = el('button', className)
  node.type = 'button'
  node.setAttribute('aria-label', label)
  node.title = label
  if (html) node.innerHTML = html
  return node
}

function emptySnapshot() {
  return { activeId: null, busy: false, sessions: [], connection: null }
}

function iconButton(className, label, icon) {
  return button(className, label, svgIcon(icon, { size: 14 }))
}

/**
 * 把会话列表挂到任意容器。列表通过面板订阅保持同步；不直接读写会话缓存。
 * 返回的 ready 在面板就绪后解析为同一个单例面板。
 */
export function mountSessionList(container, { panel = null, onSelect } = {}) {
  if (!container) throw new Error('缺少会话列表容器')
  const root = el('aside', 'db-assistant-sessions')
  root.setAttribute('aria-label', '助手会话')

  const header = el('header', 'db-assistant-sessions-head')
  const titleWrap = el('div', 'db-assistant-sessions-title')
  const eyebrow = el('span', 'db-assistant-sessions-eyebrow', 'AI 助手')
  const title = el('h2', '', '会话')
  titleWrap.append(eyebrow, title)
  const newBtn = button('db-assistant-session-new', '新建会话', `${svgIcon('plus', { size: 14 })}<span>新会话</span>`)
  header.append(titleWrap, newBtn)

  const searchWrap = el('label', 'db-assistant-session-search')
  searchWrap.innerHTML = svgIcon('search', { size: 14 })
  const searchInput = el('input')
  searchInput.type = 'search'
  searchInput.placeholder = '搜索会话'
  searchInput.setAttribute('aria-label', '搜索会话')
  searchWrap.append(searchInput)

  const status = el('p', 'db-assistant-sessions-status')
  status.setAttribute('role', 'status')
  const notice = el('p', 'db-assistant-sessions-notice')
  notice.setAttribute('role', 'alert')
  notice.hidden = true
  const list = el('div', 'db-assistant-session-list')
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', '会话列表')
  const foot = el('footer', 'db-assistant-sessions-foot')
  const historyBtn = button('db-assistant-session-history', '查询历史', '查询历史')
  const footCount = el('span', '', '')
  foot.append(historyBtn, footCount)
  root.append(header, searchWrap, status, notice, list, foot)
  container.replaceChildren(root)

  let instance = null
  let unsubscribe = null
  let snapshot = panel?.getSessions?.() || emptySnapshot()
  let query = ''
  let confirmingId = null
  let disposed = false
  let noticeTimer = null
  let lastActiveId = null

  function showNotice(message, fallback) {
    clearTimeout(noticeTimer)
    notice.textContent = pluginErrorMessage(message, fallback)
    notice.hidden = !notice.textContent
    if (notice.textContent) noticeTimer = setTimeout(() => { notice.hidden = true }, 5000)
  }

  function updateSummary() {
    const count = snapshot.sessions.length
    if (snapshot.busy) showLoading(status, `正在回答 · ${count} 个会话`)
    else status.textContent = `${count} 个会话`
    footCount.textContent = count ? `${count} 个` : ''
    newBtn.disabled = !instance || !!snapshot.busy
    list.setAttribute('aria-busy', String(!!snapshot.busy))
  }

  function renderRow(item) {
    const row = el('div', `db-assistant-session-row${item.active ? ' active' : ''}`)
    row.dataset.sessionId = item.id
    const pick = el('button', 'db-assistant-session-pick')
    pick.type = 'button'
    pick.dataset.sessionPick = item.id
    pick.setAttribute('role', 'option')
    pick.setAttribute('aria-selected', String(!!item.active))
    pick.tabIndex = item.active ? 0 : -1
    pick.disabled = !!snapshot.busy && !item.active
    const mark = el('span', 'db-assistant-session-mark')
    mark.innerHTML = item.active ? svgIcon('sparkles', { size: 14 }) : svgIcon('documents', { size: 14 })
    const copy = el('span', 'db-assistant-session-copy')
    const name = el('strong', '', item.title || '新会话')
    const meta = el('small', '', [
      item.updatedAt ? relativeTime(item.updatedAt) : '刚刚',
      item.active ? '当前' : '',
      item.connectionName || ''
    ].filter(Boolean).join(' · '))
    copy.append(name, meta)
    pick.append(mark, copy)
    row.append(pick)

    if (confirmingId === item.id) {
      const confirm = el('div', 'db-assistant-session-confirm')
      confirm.append(el('span', '', '删除这个会话？'))
      const cancel = button('db-assistant-session-cancel', '取消删除', '取消')
      cancel.dataset.deleteCancel = item.id
      const remove = button('db-assistant-session-remove-confirm', '确认删除会话', '删除')
      remove.dataset.deleteConfirm = item.id
      confirm.append(cancel, remove)
      row.append(confirm)
    } else {
      const actions = el('div', 'db-assistant-session-actions')
      const rename = iconButton('db-assistant-session-action', `重命名会话：${item.title}`, 'edit')
      rename.dataset.renameSession = item.id
      const remove = iconButton('db-assistant-session-action danger', `删除会话：${item.title}`, 'trash')
      remove.dataset.deleteSession = item.id
      remove.disabled = !!snapshot.busy
      actions.append(rename, remove)
      row.append(actions)
    }
    return row
  }

  function renderRows() {
    updateSummary()
    const needle = query.trim().toLowerCase()
    const sessions = snapshot.sessions
      .filter((item) => !needle || `${item.title || ''} ${item.connectionName || ''}`.toLowerCase().includes(needle))
      .slice()
      .sort((left, right) => Number(right.active) - Number(left.active) || Number(right.updatedAt || 0) - Number(left.updatedAt || 0))
    if (!sessions.length) {
      const empty = el('div', 'db-assistant-session-empty pk-empty-state is-compact')
      empty.innerHTML = `${svgIcon('sparkles', { size: 20 })}<strong>${needle ? '没有匹配的会话' : '还没有会话'}</strong><span>${needle ? '换个关键词试试。' : '新建会话后，问题和上下文会保留在这里。'}</span>`
      list.replaceChildren(empty)
    } else {
      list.replaceChildren(...sessions.map(renderRow))
      if (!list.querySelector('[role="option"][tabindex="0"]')) {
        const fallback = list.querySelector('[data-session-pick]:not(:disabled)')
        if (fallback) fallback.tabIndex = 0
      }
    }
    const active = list.querySelector('.db-assistant-session-row.active [data-session-pick]')
    if (active && snapshot.activeId !== lastActiveId) {
      lastActiveId = snapshot.activeId
      requestAnimationFrame(() => active.scrollIntoView({ block: 'nearest' }))
    }
  }

  function bindPanel(panelInstance) {
    if (!panelInstance || disposed) return
    unsubscribe?.()
    instance = panelInstance
    snapshot = instance.getSessions()
    unsubscribe = instance.subscribeSessions((next) => {
      if (disposed) return
      snapshot = next
      if (confirmingId && !snapshot.sessions.some((item) => item.id === confirmingId)) confirmingId = null
      renderRows()
    })
    root.dataset.ready = 'true'
  }

  async function selectSession(id) {
    if (!instance) return
    if (snapshot.busy && id !== snapshot.activeId) {
      showNotice('助手正在回答，请等待当前回答结束或先停止生成')
      return
    }
    if (id === snapshot.activeId) {
      onSelect?.({ id, active: true })
      return
    }
    const result = await instance.selectSession(id)
    if (!result?.ok) showNotice(result?.reason, '无法切换会话，请重试。')
    else {
      confirmingId = null
      onSelect?.({ id, active: true })
    }
  }

  newBtn.onclick = async () => {
    if (!instance) return
    const result = await instance.createSession()
    if (!result?.ok) showNotice(result?.reason, '无法新建会话，请重试。')
    else {
      confirmingId = null
      onSelect?.({ id: result.session?.id || null, active: true })
    }
  }

  searchInput.addEventListener('input', () => {
    query = searchInput.value
    renderRows()
  })
  historyBtn.onclick = () => {
    if (rt.workbench?.navigate) rt.workbench.navigate('history')
  }

  list.addEventListener('click', async (event) => {
    const pick = event.target.closest('[data-session-pick]')
    if (pick) {
      await selectSession(pick.dataset.sessionPick)
      return
    }
    const rename = event.target.closest('[data-rename-session]')
    if (rename) {
      if (!instance) return
      const result = await instance.promptRenameSession(rename.dataset.renameSession)
      if (!result?.ok && !result?.cancelled) showNotice(result?.reason, '无法重命名会话，请重试。')
      return
    }
    const remove = event.target.closest('[data-delete-session]')
    if (remove) {
      if (!instance || snapshot.busy) return
      confirmingId = remove.dataset.deleteSession
      renderRows()
      list.querySelector(`[data-delete-cancel="${CSS.escape(confirmingId)}"]`)?.focus({ preventScroll: true })
      return
    }
    const cancel = event.target.closest('[data-delete-cancel]')
    if (cancel) {
      const id = cancel.dataset.deleteCancel
      confirmingId = null
      renderRows()
      list.querySelector(`[data-delete-session="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
      return
    }
    const confirm = event.target.closest('[data-delete-confirm]')
    if (confirm) {
      const id = confirm.dataset.deleteConfirm
      const result = await instance?.removeSession(id)
      confirmingId = null
      if (!result?.ok) showNotice(result?.reason, '无法删除会话，请重试。')
      else onSelect?.({ id: result.activeId || null, active: true })
      renderRows()
    }
  })

  list.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const picks = [...list.querySelectorAll('[data-session-pick]:not(:disabled)')]
    const current = picks.indexOf(document.activeElement)
    if (current < 0 || !picks.length) return
    event.preventDefault()
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? picks.length - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + picks.length) % picks.length
    picks[next]?.focus()
  })

  const ready = (panel
    ? Promise.resolve(panel)
    : initAiLauncher().ensurePanel().catch((error) => {
        if (!disposed) showNotice(error, '无法加载会话列表，请重试。')
        return null
      })
  ).then((panelInstance) => {
    if (panelInstance && !disposed) bindPanel(panelInstance)
    return panelInstance || null
  })

  renderRows()
  return {
    root,
    ready,
    refresh: renderRows,
    dispose() {
      disposed = true
      clearTimeout(noticeTimer)
      unsubscribe?.()
      unsubscribe = null
      root.remove()
    }
  }
}

export const mountAssistantSessionList = mountSessionList

/**
 * 在主区挂载完整助手。页面切换只隐藏页面，面板和运行任务继续保留；页面关闭时由 dispose 解绑。
 */
export function mountAssistantTask(page, { wb = null, tab = null, sessionHost: externalSessionHost = null } = {}) {
  if (!page) throw new Error('缺少助手任务容器')
  if (page.__assistantController) return page.__assistantController

  const launcher = initAiLauncher()
  const root = el('div', 'db-assistant-task')
  const hasExternalSessions = !!externalSessionHost
  const sessionsHost = externalSessionHost || el('div', 'db-assistant-sessions-host')
  if (hasExternalSessions) root.classList.add('external-sessions')
  const main = el('main', 'db-assistant-main')
  const drawerToggle = button('db-assistant-drawer-toggle', '打开会话列表', `${svgIcon('documents', { size: 16 })}<span>会话</span>`)
  drawerToggle.setAttribute('aria-expanded', 'false')
  const panelHost = el('div', 'db-assistant-panel-host')
  const loading = el('div', 'pk-loading-state', '正在打开助手…')
  loading.setAttribute('role', 'status')
  panelHost.append(loading)
  const scrim = button('db-assistant-drawer-scrim', '关闭会话列表', '')
  scrim.hidden = true
  if (hasExternalSessions) main.append(panelHost)
  else main.append(drawerToggle, panelHost, scrim)
  if (hasExternalSessions) root.append(main)
  else root.append(sessionsHost, main)
  page.replaceChildren(root)

  let disposed = false
  let mountedPanel = null
  let startPromise = null

  function closeDrawer() {
    root.classList.remove('sessions-open')
    drawerToggle.setAttribute('aria-expanded', 'false')
    scrim.hidden = true
  }
  function openDrawer() {
    root.classList.add('sessions-open')
    drawerToggle.setAttribute('aria-expanded', 'true')
    scrim.hidden = false
    requestAnimationFrame(() => sessionsHost.querySelector('[data-session-pick]')?.focus({ preventScroll: true }))
  }
  drawerToggle.onclick = () => root.classList.contains('sessions-open') ? closeDrawer() : openDrawer()
  scrim.onclick = closeDrawer
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && root.classList.contains('sessions-open')) {
      event.preventDefault()
      closeDrawer()
      drawerToggle.focus({ preventScroll: true })
    }
  })

  const sessionList = mountSessionList(sessionsHost, {
    onSelect: async () => {
      closeDrawer()
      if (hasExternalSessions) await activate()
    }
  })

  async function activate() {
    if (disposed) return null
    const targetWorkbench = wb || rt.workbench
    if (targetWorkbench?.activateTab && tab?.id && activeWorkspaceTab()?.id !== tab.id) {
      await targetWorkbench.activateTab(tab.id)
    }
    if (disposed) return null
    if (!mountedPanel || mountedPanel.getMountMode?.() !== 'main' || mountedPanel.panel?.parentElement !== panelHost) {
      panelHost.replaceChildren()
      mountedPanel = await launcher.mountMain(panelHost)
    }
    mountedPanel.refreshView?.()
    return mountedPanel
  }

  async function start() {
    if (startPromise) return startPromise
    startPromise = launcher.ensurePanel()
      .then(async (panel) => {
        if (!panel || disposed) return null
        panelHost.replaceChildren()
        mountedPanel = await launcher.mountMain(panelHost)
        if (disposed) return null
        launcher.setTaskOpener(activate)
        root.dataset.ready = 'true'
        page.classList.add('db-task-mounted')
        return mountedPanel
      })
      .catch((error) => {
        if (disposed) return null
        const failure = el('div', 'db-assistant-load-error')
        failure.setAttribute('role', 'alert')
        failure.append(el('strong', '', '无法打开 AI 助手'))
        failure.append(el('span', '', pluginErrorMessage(error, '助手面板没有加载完成，请重试。')))
        const retry = button('db-assistant-retry', '重新加载助手', '重试')
        retry.onclick = () => {
          failure.remove()
          panelHost.append(loading)
          void start()
        }
        failure.append(retry)
        panelHost.replaceChildren(failure)
        return null
      })
      .finally(() => { startPromise = null })
    return startPromise
  }

  const ready = start()
  let visibilityObserver = null
  if (typeof IntersectionObserver === 'function') {
    visibilityObserver = new IntersectionObserver((entries) => {
      if (!disposed && mountedPanel?.panel?.parentElement === panelHost && entries.some((entry) => entry.isIntersecting)) {
        mountedPanel.refreshView?.()
      }
    }, { threshold: 0.01 })
    visibilityObserver.observe(root)
  }
  function invalidate() {
    if (disposed) return
    disposed = true
    closeDrawer()
    visibilityObserver?.disconnect()
    sessionList.dispose()
    launcher.setTaskOpener(null)
    launcher.invalidateTask()
    mountedPanel = null
    delete page.__assistantController
    delete page.__dbDispose
    page.classList.remove('db-task-mounted')
    root.remove()
  }

  const controller = {
    root,
    ready,
    sessionsReady: sessionList.ready,
    sessionList,
    activate,
    closeDrawer,
    invalidate,
    dispose: invalidate
  }
  page.__assistantController = controller
  page.__dbDispose = controller.dispose
  return controller
}

export function renderAssistantTask(wb, tab, page = wb?.pageRoot, options = {}) {
  return mountAssistantTask(page, { wb, tab, ...options })
}

/** 从导航、命令面板或上下文入口打开完整助手主区。 */
export async function openAssistantTask(wb = rt.workbench, options = {}) {
  const target = wb || rt.workbench
  if (!target) throw new Error('工作台尚未就绪，无法打开 AI 助手')
  if (rt.rightMode === 'ai' && rt.dom.rightPanel && !rt.dom.rightPanel.hidden) rt.ui.toggleRightPanel?.()
  if (target.mode === 'quick' && typeof target.openShellAnd === 'function') {
    await target.openShellAnd('assistant')
    const active = activeWorkspaceTab()
    const controller = target.pageRoot?.__assistantController || (target.pageRoot ? mountAssistantTask(target.pageRoot, { wb: target, tab: active, ...options }) : null)
    await controller?.ready
    return active
  }
  const connection = target.ctx?.connection?.()
  const tab = openWorkspaceTab({
    id: 'assistant',
    kind: 'assistant',
    title: 'AI 助手',
    ...(connection?.id ? { connectionId: connection.id } : {})
  }, { activate: true })
  target.page = 'assistant'
  target.render()
  const controller = target.pageRoot?.__assistantController || (target.pageRoot ? mountAssistantTask(target.pageRoot, { wb: target, tab, ...options }) : null)
  await controller?.ready
  return tab
}

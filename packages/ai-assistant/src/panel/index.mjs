/**
 * panel/index.mjs — AI 助手控制器（命令式壳，dbai- 前缀）：停靠在右侧工具窗口，头部标题/最近会话，输入区连接/模型/发送，
 * 消息区由 React 层 PanelBody 渲染（A2UI + markdown + 工具轮次）；agent ui 契约为 live 状态推送；ResizeObserver 守护贴底。
 */

import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { el, buildPanelDom } from './dom.mjs'
import { sessionRowMarkup } from './markup.mjs'
import { createAgentUi } from './agent-ui.mjs'
import { getOptions } from '../assistant.mjs'
import { mountPanelBody } from '../a2ui/PanelBody.jsx'
import { askChoice, askText } from '../a2ui/PromptDialog.jsx'
import { createA2uiHost } from '../a2ui/session.mjs'
import { refreshCharts, watchThemeChanges } from '../a2ui/charts.mjs'

import { POPOVER_EDGE as EDGE } from './constants.mjs'
const clamp = (value, min, max) => Math.max(min, Math.min(value, max))
import {
  loadSessions, sessionIndex, getSession, createSession, deleteSession,
  renameSession, persistSession, relativeTime, flushSessions
} from '../sessions.mjs'
import { mountModelMenu } from '../modelMenu.mjs'
import {
  legacySessionDetail,
  legacySessionConnection,
  resolveTargetScope as resolveBindingScope,
  scopeKey,
  scopeLabel as formatScopeLabel,
  scopeOfContext,
  scopesDiffer
} from './binding.mjs'
import {
  contextDetailRows,
  contextKindLabel,
  contextSummary,
  defaultContextPrompt,
  normalizeAiContext
} from '../context.mjs'

/* 依赖全部来自 createAiAssistant(options)：连接 = context.scopeOf(id)；agent 循环与绑定状态由业务插件提供 */
const getConnection = (id) => getOptions().context.scopeOf(id) || null
const createAgent = (ui) => getOptions().agent.create(ui)
const setBoundConnection = (id, scope) => getOptions().agent.setBound(id, scope)
const getBoundConnection = () => getOptions().agent.getBound()
const getBoundScope = () => getOptions().agent.getBoundScope()

export async function initAiPanel({ mountEl, onHide } = {}) {
  await loadSessions()
  const panelInstance = createAiPanel({ mountEl, onHide })
  panelInstance.mount()
  return panelInstance
}
/* ── 面板主体 ── */

function createAiPanel({ mountEl, onHide } = {}) {
  const initialRoot = mountEl || null
  let attachedContainer = null
  let mountMode = 'dock'
  let hideHandler = onHide || null

  let session = null
  let agent = null
  let modelMenu = null
  let submitting = false
  let switchingSession = false
  let composing = false
  let followBottom = true
  let renderFrame = null
  let noticeTimer = null
  let pendingContexts = []
  let contextSequence = 0
  let expandedContextId = null
  let activeRunScope = null
  let connectionChoicePromise = null
  let unboundScopeKey = null
  let knownWorkbenchKey = null
  let lifecycleRevision = 0
  const sessionListeners = new Set()

  /* A2UI host（线报真源）+ React 视图 + live 状态 */
  const host = createA2uiHost({
    onAction: (action) => {
      if (!session || !agent || live.busy || submitting || switchingSession) return false
      const label = action?.userMessage || `用户点击了「${action?.name}」`
      run(`[界面交互] ${label}（${safeJson(action?.context || {})}）`, { questionReceipt: action?.questionReceipt })
      return true
    }
  })
  const live = { phase: 'idle', busy: false, text: '', reasoning: '', turnEntries: null, surfaces: [], revision: 0 }
  let bodyView = null

  function bump() { live.revision += 1 }

  function getBusy() {
    return !!(live.busy || submitting || switchingSession || host.hasPendingApprovals?.())
  }

  function sessionSnapshot() {
    return {
      activeId: session?.id || null,
      busy: getBusy(),
      sessions: sessionIndex().map((item) => ({
        id: item.id,
        title: item.title || '新会话',
        updatedAt: item.updatedAt || 0,
        connectionId: item.connectionId || null,
        connectionName: item.connectionId
          ? [
              getConnection(item.connectionId)?.name || '连接已删除',
              item.database,
              item.schema
            ].filter(Boolean).join(' · ')
          : '未绑定连接',
        active: item.id === session?.id
      })),
      connection: connSnapshot()
    }
  }

  function notifySessions(reason = 'update') {
    if (!sessionListeners.size) return
    const snapshot = { reason, ...sessionSnapshot() }
    for (const listener of [...sessionListeners]) {
      try { listener(snapshot) } catch { /* 会话列表订阅者失败不能影响主面板 */ }
    }
  }

  function subscribeSessions(listener) {
    if (typeof listener !== 'function') return () => {}
    sessionListeners.add(listener)
    try { listener({ reason: 'initial', ...sessionSnapshot() }) } catch { /* 初始渲染由调用方兜底 */ }
    return () => sessionListeners.delete(listener)
  }

  function safeJson(value) {
    try { return JSON.stringify(value) } catch { return '{}' }
  }

  function syncBody() {
    if (!bodyView || panel.hidden || !panel.isConnected || renderFrame !== null) return
    renderFrame = requestAnimationFrame(() => {
      renderFrame = null
      if (panel.hidden || !panel.isConnected) return
      bodyView.update({
        host, session,
        live: { ...live, surfaces: [...live.surfaces], turnEntries: live.turnEntries ? [...live.turnEntries] : null },
        connection: connSnapshot(),
        resolveConnection: (id) => (id ? getConnection(id) || null : null),
        revision: live.revision,
        messagesRevision: live.revision + (session?.messages?.length || 0)
      })
    })
  }

  function connSnapshot() {
    const conn = getBoundConnection()
    const scope = getBoundScope()
    return conn ? {
      ...conn,
      ...(scope?.database ? { database: scope.database } : {}),
      ...(scope?.schema ? { schema: scope.schema } : {})
    } : null
  }

  const {
    panel, titleBtn, sessionsBtn, connectionChip, connectionLabel, body, composer, input,
    contextRow, contextList, contextDetails, modelSeat, stopBtn, sendBtn
  } = buildPanelDom()
  /* 下拉浮层（最近会话） */
  let dropdown = null
  function closeDropdown(restoreFocus = false) {
    if (!dropdown) return
    dropdown.remove()
    dropdown = null
    sessionsBtn.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', onOutsideDropdown, true)
    if (restoreFocus) sessionsBtn.focus()
  }
  function onOutsideDropdown(event) {
    if (!dropdown?.contains(event.target) && !sessionsBtn.contains(event.target)) closeDropdown()
  }
  function openDropdown(anchor, contentEl) {
    closeDropdown()
    dropdown = el('div', 'dbai-dropdown')
    dropdown.append(contentEl)
    document.body.append(dropdown)
    const rect = anchor.getBoundingClientRect()
    const width = Math.max(240, rect.width)
    dropdown.style.width = `${width}px`
    const left = clamp(rect.left, EDGE, window.innerWidth - width - EDGE)
    const top = rect.bottom + 6 + dropdown.offsetHeight <= window.innerHeight - EDGE ? rect.bottom + 6 : rect.top - dropdown.offsetHeight - 6
    dropdown.style.left = `${left}px`
    dropdown.style.top = `${clamp(top, EDGE, window.innerHeight - dropdown.offsetHeight - EDGE)}px`
    sessionsBtn.setAttribute('aria-expanded', 'true')
    dropdown.addEventListener('keydown', onDropdownKey)
    document.addEventListener('pointerdown', onOutsideDropdown, true)
    dropdown.querySelector('button')?.focus({ preventScroll: true })
  }
  function onDropdownKey(event) {
    if (event.key === 'Escape' && dropdown) {
      event.preventDefault()
      closeDropdown(true)
    }
  }

  /* ── 渲染头部 ── */

  function renderHeader() {
    titleBtn.textContent = session?.title || '新会话'
    syncConnection()
    notifySessions('header')
  }

  function syncConnection() {
    const conn = getBoundConnection()
    const bound = getBoundScope()
    const workbench = workbenchScope()
    const drift = !!(conn && workbench.connectionId && scopeKey(bound) !== scopeKey(workbench))
    connectionLabel.textContent = conn
      ? [conn.name || conn.driver || conn.label, bound?.database].filter(Boolean).join(' · ')
      : '未绑定连接'
    connectionChip.title = conn
      ? drift && workbench
        ? `当前会话绑定「${scopeLabel(bound)}」，工作台当前为「${scopeLabel(workbench)}」。点击选择切换会话或新建会话。`
        : `当前绑定连接：${connectionLabel.textContent}`
      : '未绑定工作台连接'
    connectionChip.classList.toggle('dbai-unset', !conn)
    connectionChip.classList.toggle('dbai-connection-drift', drift)
    connectionChip.dataset.connectionId = conn?.id || ''
    connectionChip.dataset.workbenchConnectionId = workbench.connectionId || ''
  }

  /** 工作台当前正在看的作用域。对话循环给了 currentScope 就以它为准（中间件 / SSH 用，返回正在看的那个）；
   *  没给才取作用域列表的第一个（数据库：scopes() 本身就只返回当前连接）。 */
  function workbenchScope() {
    const live = getOptions().agent?.currentScope?.() || null
    const current = live?.id ? { connectionId: live.id, database: live.database, schema: live.schema } : (getOptions().context.scopes()[0] || null)
    const conn = current ? getConnection(current.connectionId) : null
    return {
      connectionId: conn?.id || current?.connectionId || null,
      database: String(current?.database || conn?.database || ''),
      schema: String(current?.schema || conn?.schema || '')
    }
  }

  function workbenchConnectionId() {
    return workbenchScope().connectionId
  }

  function scopeLabel(scope) {
    return formatScopeLabel(scope, getConnection)
  }

  function resolveTargetScope(scope, connectionId, currentScope) {
    return resolveBindingScope(scope, connectionId, currentScope, getConnection(connectionId))
  }

  function scopeDiffers(current, target) {
    return scopesDiffer(current, target)
  }

  function adoptSessionConnection(data = session) {
    if (!data) return null
    const resolved = legacySessionConnection(data, getConnection)
    if (!resolved) return null
    const connection = getConnection(resolved)
    let changed = false
    if (data.connectionId !== resolved) {
      data.connectionId = resolved
      changed = true
    }
    for (const field of ['database', 'schema']) {
      if (typeof data[field] === 'undefined') {
        data[field] = legacySessionDetail(data, field) || connection?.[field] || ''
        changed = true
      }
    }
    if (changed) persistSession(data.id)
    return resolved
  }

  function sessionScope(data = session) {
    const connectionId = adoptSessionConnection(data)
    if (!connectionId) return null
    return {
      connectionId,
      database: typeof data.database === 'string' ? data.database : '',
      schema: typeof data.schema === 'string' ? data.schema : ''
    }
  }

  function requireFreeForSwitch() {
    if (getBusy() || host.hasPendingApprovals?.()) {
      agentUi.notice('助手正在回答或等待写操作确认，请先完成或取消当前任务，再切换连接。')
      return false
    }
    return true
  }

  function canOfferWorkbenchChange() {
    if (panel.hidden || !panel.isConnected) return false
    return mountMode !== 'main' || getOptions().isVisible()
  }

  async function observeWorkbenchConnection({ offer = true } = {}) {
    const workbench = workbenchScope()
    const nextKey = scopeKey(workbench)
    const previousKey = knownWorkbenchKey
    if (previousKey === null) {
      knownWorkbenchKey = nextKey
      return
    }
    if (nextKey === previousKey) return
    knownWorkbenchKey = nextKey
    if (!offer || !workbench.connectionId || !canOfferWorkbenchChange() || getBusy() || connectionChoicePromise) return
    const bound = sessionScope()
    if (bound && scopeDiffers(bound, workbench)) {
      await ensureConnectionForTarget(workbench.connectionId, { reason: 'workbench', scope: workbench })
    }
  }

  function setSessionBinding(scope) {
    if (!session) return false
    session.connectionId = scope.connectionId
    session.database = scope.database || ''
    session.schema = scope.schema || ''
    persistSession(session.id)
    return true
  }

  function applyConnectionSwitch(targetScope) {
    if (!session) return false
    setSessionBinding(targetScope)
    if (pendingContexts.length) {
      pendingContexts = []
      expandedContextId = null
    }
    activeRunScope = null
    unboundScopeKey = scopeKey(targetScope)
    setBoundConnection(targetScope.connectionId, targetScope)
    renderPendingContext()
    renderHeader()
    syncBody()
    notifySessions('connection-switch')
    return true
  }

  async function ensureConnectionForTarget(targetId, { reason = 'context', scope = null } = {}) {
    const target = getConnection(targetId)
    if (!target) throw new Error('目标连接已删除，请重新选择来源')
    if (connectionChoicePromise) {
      await connectionChoicePromise
      return ensureConnectionForTarget(targetId, { reason, scope })
    }
    const currentScope = sessionScope()
    const desired = resolveTargetScope(scope, targetId, currentScope)
    if (!session) {
      const pendingConnectionId = pendingContexts[0]?.context.connectionId
      if (pendingContexts.length && pendingConnectionId !== targetId) {
        pendingContexts = []
        expandedContextId = null
        renderPendingContext()
      }
      unboundScopeKey = scopeKey(desired)
      setBoundConnection(targetId, desired)
      syncConnection()
      syncBody()
      return { ok: true, action: 'bind' }
    }
    if (!currentScope) {
      setSessionBinding(desired)
      unboundScopeKey = scopeKey(desired)
      setBoundConnection(targetId, desired)
      renderHeader()
      syncBody()
      notifySessions('connection-bind')
      return { ok: true, action: 'bind' }
    }
    if (!scopeDiffers(currentScope, desired)) {
      const merged = {
        connectionId: currentScope.connectionId,
        database: currentScope.database || desired.database || '',
        schema: currentScope.schema || desired.schema || ''
      }
      if (scopeKey(merged) !== scopeKey(currentScope)) {
        setSessionBinding(merged)
        unboundScopeKey = scopeKey(merged)
        setBoundConnection(merged.connectionId, merged)
        renderHeader()
        syncBody()
        notifySessions('connection-bind')
        return { ok: true, action: 'bind' }
      }
      return { ok: true, action: 'same' }
    }
    if (!requireFreeForSwitch()) return { ok: false, cancelled: false, busy: true }

    const currentLabel = scopeLabel(currentScope)
    const targetLabel = scopeLabel(desired)
    const reasonText = reason === 'workbench'
      ? `工作台已切换到「${targetLabel}」，但当前会话仍绑定「${currentLabel}」。`
      : `要发送的内容来自「${targetLabel}」，但当前会话绑定「${currentLabel}」。`
    connectionChoicePromise = askChoice({
      title: '切换助手连接',
      message: `${reasonText}切换当前会话会沿用现有对话并改用「${targetLabel}」；新建会话会保留当前对话，在空白会话中使用「${targetLabel}」。尚未发送的其他连接上下文会被移除。`,
      cancelLabel: '保持当前会话',
      options: [
        {
          id: 'switch',
          label: '切换当前会话',
          description: `沿用当前对话，后续查询与工具调用只使用「${targetLabel}」。`
        },
        {
          id: 'new',
          label: '新建会话',
          description: `保留当前对话，新建空白会话并绑定「${targetLabel}」。`
        }
      ]
    }).finally(() => { connectionChoicePromise = null })
    const choice = await connectionChoicePromise
    if (!choice) return { ok: false, cancelled: true }
    if (!requireFreeForSwitch()) return { ok: false, cancelled: false, busy: true }
    if (choice === 'new') {
      await switchSession(null, {
        connectionId: desired.connectionId,
        database: desired.database,
        schema: desired.schema
      })
      return { ok: true, action: 'new' }
    }
    applyConnectionSwitch(desired)
    return { ok: true, action: 'switch' }
  }

  /** 会话绑定优先于工作台跟随；只有未绑定会话或显式切换时才会改绑。 */
  function bindWorkbenchConnection() {
    const validContexts = pendingContexts.filter((entry) => getConnection(entry.context.connectionId))
    if (validContexts.length !== pendingContexts.length) {
      pendingContexts = validContexts
      if (!pendingContexts.some((entry) => entry.id === expandedContextId)) expandedContextId = null
      renderPendingContext()
      notifySessions('draft-changed')
    }
    if (activeRunScope && !getConnection(activeRunScope.connectionId)) activeRunScope = null
    const boundSession = sessionScope()
    const pending = pendingContexts[0]?.context || null
    const pendingScope = pending
      ? resolveTargetScope(scopeOfContext(pending), pending.connectionId, boundSession)
      : null
    const targetScope = activeRunScope || pendingScope || boundSession || workbenchScope()
    const nextId = targetScope.connectionId || null
    const nextKey = scopeKey(targetScope)
    if (getBoundConnection()?.id !== nextId || nextKey !== unboundScopeKey) {
      unboundScopeKey = nextKey
      setBoundConnection(nextId, targetScope)
      syncConnection()
      syncBody()
    } else syncConnection()
  }

  /* ── 会话列表 ── */

  function renderSessionsDropdown() {
    const box = el('div', 'dbai-sessions-list')
    const items = sessionIndex().slice(0, 12)
    if (!items.length) box.append(el('p', 'dbai-dropdown-empty pk-empty-state is-compact', '还没有会话'))
    for (const item of items) {
      const group = el('div', 'dbai-session-entry')
      const row = el('button', 'dbai-session-item' + (session?.id === item.id ? ' active' : ''))
      row.type = 'button'
      const connectionLabel = item.connectionId
        ? [getConnection(item.connectionId)?.name || '连接已删除', item.database, item.schema].filter(Boolean).join(' / ')
        : '未绑定连接'
      row.innerHTML = sessionRowMarkup(item.title, `${relativeTime(item.updatedAt)} · ${connectionLabel}`)
      row.onclick = () => { closeDropdown(true); void switchSession(item.id) }
      const remove = el('button', 'dbai-session-del', '×')
      remove.type = 'button'
      remove.title = `删除会话：${item.title}`
      remove.setAttribute('aria-label', remove.title)
      remove.onclick = async () => {
        await removeSession(item.id)
        if (dropdown?.contains(box)) {
          dropdown.replaceChildren(renderSessionsDropdown())
          dropdown.querySelector('button')?.focus({ preventScroll: true })
        }
      }
      group.append(row, remove)
      box.append(group)
    }
    const create = el('button', 'dbai-session-new', '＋ 新建会话')
    create.type = 'button'
    create.onclick = () => {
      closeDropdown(true)
      const target = workbenchScope()
      void switchSession(null, target)
    }
    box.append(create)
    return box
  }

  /* ── 消息区（React 渲染层）── */

  /** 收集会话全部 A2UI 线报（按消息顺序），供 host.replay 恢复界面 */
  function collectSessionA2ui(data) {
    const out = []
    for (const message of data?.messages || []) {
      if (Array.isArray(message.a2ui)) out.push(...message.a2ui)
    }
    return out
  }

  async function switchSession(id, { connectionId = null, database = '', schema = '' } = {}) {
    if (live.busy || submitting || switchingSession) return
    const revision = lifecycleRevision
    switchingSession = true
    syncSend()
    notifySessions('switching')
    try {
      const next = (id ? await getSession(id) : null)
        || await createSession('新会话', {
          connectionId: connectionId || workbenchConnectionId() || null,
          database,
          schema
        })
      if (revision !== lifecycleRevision) return
      host.replay(collectSessionA2ui(next))
      session = next
      adoptSessionConnection(session)
      pendingContexts = []
      expandedContextId = null
      renderPendingContext()
      activeRunScope = null
      knownWorkbenchKey = scopeKey(workbenchScope())
      bindWorkbenchConnection()
      followBottom = true
      body.scrollTop = body.scrollHeight
      clearNotice()
      live.phase = 'idle'
      live.text = ''
      live.reasoning = ''
      live.turnEntries = null
      live.surfaces = []
      bump()
      syncBody()
      renderHeader()
      persistSession(session.id)
      notifySessions('switch')
    } catch (error) {
      agentUi.notice(pluginErrorMessage(error, '无法切换会话，请稍后重试。'))
    } finally {
      switchingSession = false
      syncSend()
      notifySessions('switch')
    }
  }

  /* ── agent ui 契约（live 状态推送）── */

  function openInEditor(sql) {
    document.dispatchEvent(new CustomEvent('database-ai-open-sql', { detail: { sql: String(sql || '') } }))
    collapse({ keepApproval: true })
  }

  const agentUi = createAgentUi({
    live, host, panel, renderHeader, syncBody, bump, clearNotice, setRunning, openInEditor,
    getAgent: () => agent,
    setNoticeTimer: timer => { noticeTimer = timer }
  })

  function clearNotice() {
    clearTimeout(noticeTimer)
    noticeTimer = null
    live.notice = ''
  }

  function buildContextDetailRows(context) {
    const connection = getConnection(context.connectionId)
    return contextDetailRows(context, { connection })
  }

  function fillDetailList(container, rows) {
    container.replaceChildren()
    for (const row of rows) {
      const line = el('div', 'dbai-context-detail-row')
      line.append(el('dt', '', row.label), el('dd', '', row.value))
      container.append(line)
    }
  }

  function renderPendingContext() {
    contextRow.hidden = !pendingContexts.length
    contextList.replaceChildren()
    if (!pendingContexts.length) {
      contextDetails.hidden = true
      contextDetails.replaceChildren()
      expandedContextId = null
      return
    }
    if (!pendingContexts.some((entry) => entry.id === expandedContextId)) expandedContextId = null
    for (const entry of pendingContexts) {
      const context = entry.context
      const item = el('div', 'dbai-context-item')
      const toggle = el('button', 'dbai-conn-chip dbai-context-toggle')
      toggle.type = 'button'
      toggle.dataset.contextId = String(entry.id)
      toggle.setAttribute('aria-expanded', String(expandedContextId === entry.id))
      toggle.title = '查看将发送的上下文内容与截断说明'
      const label = el('span', 'dbai-conn-label', `上下文 · ${contextKindLabel(context)} · ${contextSummary(context)}`)
      toggle.append(label)
      toggle.onclick = () => {
        expandedContextId = expandedContextId === entry.id ? null : entry.id
        renderPendingContext()
        contextList.querySelector(`[data-context-id="${entry.id}"]`)?.focus({ preventScroll: true })
      }
      const remove = el('button', 'dbai-iconbtn', '×')
      remove.type = 'button'
      remove.title = `移除${contextKindLabel(context)}上下文`
      remove.setAttribute('aria-label', remove.title)
      remove.onclick = () => removePendingContext(entry.id)
      item.append(toggle, remove)
      contextList.append(item)
    }
    const expanded = pendingContexts.find((entry) => entry.id === expandedContextId)
    contextDetails.hidden = !expanded
    if (expanded) {
      const title = el('div', 'dbai-context-detail-title', '将发送的上下文')
      const list = el('dl', 'dbai-context-detail-list')
      fillDetailList(list, buildContextDetailRows(expanded.context))
      contextDetails.replaceChildren(title, list)
    } else {
      contextDetails.replaceChildren()
    }
  }

  function removePendingContext(id) {
    pendingContexts = pendingContexts.filter((entry) => entry.id !== id)
    if (expandedContextId === id) expandedContextId = null
    renderPendingContext()
    bindWorkbenchConnection()
    notifySessions('draft-changed')
    syncSend()
    input.focus({ preventScroll: true })
  }

  function setRunning(running) {
    live.busy = running
    panel.classList.toggle('running', running)
    if ((running ? sendBtn : stopBtn) === document.activeElement) input.focus({ preventScroll: true })
    sendBtn.hidden = running
    stopBtn.hidden = !running
    sessionsBtn.disabled = running
    if (running) closeDropdown()
    if (!running) {
      activeRunScope = null
      bindWorkbenchConnection()
    }
    syncSend()
    syncBody()
    notifySessions('running')
  }

  function syncSend() {
    sendBtn.disabled = !input.value.trim() || live.busy || submitting || switchingSession
  }

  function run(value, options = {}) {
    clearNotice()
    const primaryContext = options.contexts?.[0] || options.context || null
    activeRunScope = primaryContext
      ? resolveTargetScope(scopeOfContext(primaryContext), primaryContext.connectionId, sessionScope())
      : sessionScope() || workbenchScope()
    bindWorkbenchConnection()
    setRunning(true)
    void agent.run(session, value, options)
      .then((started) => {
        if (started === false) {
          agentUi.notice('上一轮任务正在停止，请稍后再试')
          agentUi.done()
        }
      })
      .catch((error) => {
        agentUi.notice(pluginErrorMessage(error, '无法开始生成，请检查模型设置后重试。'))
        agentUi.done()
      })
  }

  async function submit(text, options = {}) {
    const draft = input.value
    const value = String(text ?? draft).trim()
    const explicitContexts = Array.isArray(options.contexts)
      ? options.contexts
      : options.context ? [options.context] : null
    const contexts = explicitContexts || pendingContexts.map((entry) => entry.context)
    const context = contexts[0] || null
    const revision = lifecycleRevision
    if (!value || !agent || live.busy || submitting || switchingSession) return false
    if (!contexts.length) {
      await observeWorkbenchConnection()
      if (revision !== lifecycleRevision) return false
    }
    if (contexts.some((entry) => !getConnection(entry.connectionId))) {
      agentUi.notice('上下文来源连接已删除，请移除引用后再发送')
      return false
    }
    if (new Set(contexts.map((entry) => entry.connectionId)).size > 1) {
      agentUi.notice('一次只能发送同一连接的上下文，请分别处理不同连接')
      return false
    }
    const currentScope = sessionScope()
    const targetScope = context
      ? resolveTargetScope(scopeOfContext(context), context.connectionId, currentScope)
      : currentScope || workbenchScope()
    const contextScopes = contexts.map((entry) => resolveTargetScope(
      scopeOfContext(entry),
      entry.connectionId,
      currentScope || targetScope
    ))
    if (contextScopes.slice(1).some((scope) => scopeDiffers(contextScopes[0], scope))) {
      agentUi.notice('一次只能发送同一连接与数据库的上下文，请分别处理不同来源')
      return false
    }
    if (context && currentScope && scopeDiffers(currentScope, targetScope)) {
      agentUi.notice('会话连接或数据库已变化，请重新确认绑定后再发送')
      return false
    }
    submitting = true
    syncSend()
    notifySessions('submitting')
    try {
      if (!session) {
        session = await createSession('新会话', {
          connectionId: targetScope.connectionId || null,
          database: targetScope.database || '',
          schema: targetScope.schema || ''
        })
        if (revision !== lifecycleRevision) return false
        notifySessions('create')
      }
      if (revision !== lifecycleRevision) return false
      if (!session.connectionId) {
        setSessionBinding(targetScope)
      } else {
        const adopted = sessionScope()
        if (adopted && !scopeDiffers(adopted, targetScope)) {
          const merged = {
            connectionId: adopted.connectionId,
            database: adopted.database || targetScope.database || '',
            schema: adopted.schema || targetScope.schema || ''
          }
          if (scopeKey(merged) !== scopeKey(adopted)) setSessionBinding(merged)
        }
      }
      if (text === undefined && input.value === draft) input.value = ''
      if (!explicitContexts && pendingContexts.length) {
        pendingContexts = []
        expandedContextId = null
        renderPendingContext()
      }
      autoSize()
      followBottom = true
      body.scrollTop = body.scrollHeight
      if (!panel.hidden) input.focus({ preventScroll: true })
      renderHeader()
      run(value, { ...options, ...(context ? { context, contexts } : { context: null, contexts: [] }) })
      return true
    } catch (error) {
      agentUi.notice(pluginErrorMessage(error, '无法创建会话，请稍后重试。'))
      return false
    } finally {
      submitting = false
      syncSend()
      notifySessions('submit')
    }
  }

  /**
   * 从工作台接收结构化上下文。compose 只插入草稿与引用标签；send 在空闲时立即发送，
   * 忙碌或切换会话时自动降级为草稿，不打断当前回答，也不自动排队执行。
   */
  async function openWithContext(rawContext, { mode = 'compose' } = {}) {
    if (!['compose', 'send'].includes(mode)) throw new Error(`不支持的上下文打开方式：${mode}`)
    const context = normalizeAiContext(rawContext)
    if (!getConnection(context.connectionId)) throw new Error('上下文来源连接已删除，请重新打开来源后再发送')
    if (switchingSession) {
      agentUi.notice('正在切换助手会话，请稍后再发送上下文')
      return { sessionId: session?.id || null, inserted: false, sent: false, deferred: true }
    }

    const busy = live.busy || submitting
    const revision = lifecycleRevision
    const contextScope = scopeOfContext(context)
    if (session) {
      const resolved = await ensureConnectionForTarget(context.connectionId, {
        reason: 'context',
        scope: contextScope
      })
      if (revision !== lifecycleRevision) {
        return { sessionId: session?.id || null, inserted: false, sent: false, deferred: true }
      }
      if (!resolved.ok) {
        return {
          sessionId: session?.id || null,
          inserted: false,
          sent: false,
          deferred: !!resolved.busy,
          cancelled: !!resolved.cancelled,
          conflict: true
        }
      }
    } else {
      const targetScope = resolveTargetScope(contextScope, context.connectionId, null)
      const pending = pendingContexts[0]?.context
      if (pending) {
        const pendingScope = resolveTargetScope(scopeOfContext(pending), pending.connectionId, null)
        if (scopeDiffers(pendingScope, targetScope)) {
          agentUi.notice('输入框已有另一连接或数据库的上下文，请先发送或移除后再添加新来源。')
          return {
            sessionId: null,
            inserted: false,
            sent: false,
            deferred: false,
            conflict: true
          }
        }
      }
      unboundScopeKey = scopeKey(targetScope)
      setBoundConnection(context.connectionId, targetScope)
      syncConnection()
    }
    const signature = safeJson(context)
    if (!pendingContexts.some((entry) => entry.signature === signature)) {
      pendingContexts.push({ id: ++contextSequence, context, signature })
    }
    renderPendingContext()
    bindWorkbenchConnection()
    notifySessions('draft-changed')

    const prompt = context.prompt || (mode === 'send' ? defaultContextPrompt(context) : '')
    if (mode === 'send' && !busy) {
      input.value = prompt
    } else if (prompt) {
      const existing = input.value.trim()
      if (!existing) input.value = prompt
      else if (!existing.includes(prompt)) input.value = `${existing}\n\n${prompt}`
    }
    autoSize()
    syncSend()
    renderHeader()
    syncBody()

    if (mode === 'send' && !busy) {
      const contextCount = pendingContexts.length
      const sent = await submit()
      return { sessionId: session?.id || null, inserted: true, sent, deferred: false, contexts: contextCount }
    }
    if (!panel.hidden) input.focus({ preventScroll: true })
    if (mode === 'send' && busy) agentUi.notice('助手正在回答，上下文已放入输入框，可稍后发送。')
    return {
      sessionId: session?.id || null,
      inserted: true,
      sent: false,
      deferred: mode === 'send' || busy,
      contexts: pendingContexts.length
    }
  }

  async function selectSession(id) {
    if (!id) return { ok: false, reason: '缺少会话标识' }
    if (id === session?.id) return { ok: true, session }
    if (getBusy()) return { ok: false, reason: '助手正在回答或切换会话，暂时不能切换' }
    await switchSession(id)
    return session?.id === id ? { ok: true, session } : { ok: false, reason: '会话不存在或无法读取' }
  }

  async function createSessionFromList() {
    if (getBusy()) return { ok: false, reason: '助手正在回答，暂时不能新建会话' }
    await switchSession(null, workbenchScope())
    return session ? { ok: true, session } : { ok: false, reason: '无法创建会话' }
  }

  async function removeSession(id) {
    if (!id) return { ok: false, reason: '缺少会话标识' }
    if (getBusy()) return { ok: false, reason: '助手正在回答，暂时不能删除会话' }
    if (!sessionIndex().some((item) => item.id === id)) return { ok: false, reason: '会话不存在或已删除' }
    switchingSession = true
    syncSend()
    notifySessions('delete-start')
    try {
      await deleteSession(id)
      if (session?.id === id) {
        switchingSession = false
        await switchSession(null, workbenchScope())
      }
      notifySessions('delete')
      return { ok: true, activeId: session?.id || null }
    } catch (error) {
      agentUi.notice(pluginErrorMessage(error, '无法删除会话，请稍后重试。'))
      return { ok: false, reason: error?.message || '无法删除会话' }
    } finally {
      switchingSession = false
      syncSend()
      notifySessions('delete')
    }
  }

  async function renameSessionById(id, title) {
    const next = String(title ?? '').trim().slice(0, 60)
    if (!id || !next) return { ok: false, reason: '会话名称不能为空' }
    if (!sessionIndex().some((item) => item.id === id)) return { ok: false, reason: '会话不存在或已删除' }
    try {
      await renameSession(id, next)
      if (session?.id === id) renderHeader()
      notifySessions('rename')
      return { ok: true, title: next }
    } catch (error) {
      agentUi.notice(pluginErrorMessage(error, '无法重命名会话，请稍后重试。'))
      return { ok: false, reason: error?.message || '无法重命名会话' }
    }
  }

  async function promptRenameSession(id = session?.id) {
    const item = sessionIndex().find((entry) => entry.id === id)
    if (!item) return { ok: false, reason: '会话不存在或已删除' }
    const next = await askText({ title: '重命名会话', defaultValue: item.title })
    if (next === null) return { ok: false, cancelled: true }
    return renameSessionById(id, next)
  }

  function autoSize() {
    input.style.height = 'auto'
    input.style.height = `${clamp(input.scrollHeight, 36, 144)}px`
    syncSend()
  }

  /* ── 展开 / 隐藏 ── */

  let collapsed = true
  function refreshView() {
    collapsed = false
    panel.hidden = false
    autoSize()
    modelMenu?.refresh()
    bindWorkbenchConnection()
    void observeWorkbenchConnection()
    syncBody()
    void refreshCharts()
  }
  function expand() {
    refreshView()
    input.focus()
  }

  /** 将同一个面板实例移动到新的宿主；右侧工具窗与完整任务主区共用会话和 A2UI 状态。 */
  function attach(container, options = {}) {
    if (!container || !bodyView || !agent) throw new Error('AI 助手面板尚未初始化')
    const nextMode = options.mode === 'main' ? 'main' : 'dock'
    closeDropdown()
    modelMenu?.close()
    if (attachedContainer !== container) {
      container.append(panel)
      attachedContainer = container
    }
    mountMode = nextMode
    if (Object.prototype.hasOwnProperty.call(options, 'onHide')) hideHandler = options.onHide || null
    panel.dataset.mountMode = mountMode
    panel.classList.toggle('dbai-main-panel', mountMode === 'main')
    panel.classList.toggle('dbai-docked', mountMode !== 'main')
    expand()
    notifySessions('attach')
    return panel
  }

  function detach({ hide = true } = {}) {
    closeDropdown()
    modelMenu?.close()
    panel.remove()
    attachedContainer = null
    if (hide) {
      collapsed = true
      panel.hidden = true
    }
  }

  /**
   * 关闭助手任务标签时调用：待确认写入和运行中的一轮立即失效，晚到的 agent 回调不得写入新任务。
   * 仅迁移挂载容器时走 attach/detach，不触发这里，因此确认卡与运行状态继续保留。
   */
  function invalidateTask() {
    lifecycleRevision += 1
    closeDropdown()
    modelMenu?.close()
    const wasRunning = agent?.isRunning?.() === true
    host.stopPendingApprovals()
    host.reset()
    if (session) host.replay(collectSessionA2ui(session))
    agent?.stop({ invalidate: true })
    clearNotice()
    pendingContexts = []
    expandedContextId = null
    activeRunScope = null
    submitting = false
    switchingSession = false
    input.value = ''
    renderPendingContext()
    autoSize()
    live.phase = 'idle'
    live.text = ''
    live.reasoning = ''
    live.turnEntries = null
    live.surfaces = []
    if (!wasRunning) {
      live.busy = false
      panel.classList.remove('running')
      sendBtn.hidden = false
      stopBtn.hidden = true
    }
    bindWorkbenchConnection()
    bump()
    notifySessions('invalidated')
    detach({ hide: true })
  }

  /** 停靠态：隐藏 = 关掉整个右工具窗口，焦点回到右竖条的 AI 按钮 */
  function collapse({ keepApproval = false } = {}) {
    if (mountMode === 'main') return
    const focused = document.activeElement
    const focusedInside = panel.contains(focused) || dropdown?.contains(focused) || focused?.closest('.dbai-model-menu')
    collapsed = true
    closeDropdown()
    modelMenu?.close()
    if (!keepApproval && host.stopPendingApprovals()) agent?.stop()
    hideHandler?.()
    if (focusedInside) document.querySelector('#ide-rail-right [data-rt="ai"]')?.focus({ preventScroll: true })
  }

  /* ── 事件 ── */

  function bindEvents() {
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || composing || event.defaultPrevented) return
      event.preventDefault()
      collapse()
    })
    sessionsBtn.onclick = () => dropdown ? closeDropdown(true) : openDropdown(sessionsBtn, renderSessionsDropdown())
    sessionsBtn.addEventListener('keydown', onDropdownKey)
    titleBtn.onclick = async () => {
      const current = session
      if (!current) return
      await promptRenameSession(current.id)
    }
    composer.onsubmit = (event) => {
      event.preventDefault()
      void submit()
    }
    connectionChip.onclick = async () => {
      const target = workbenchScope()
      if (!target.connectionId) {
        input.focus({ preventScroll: true })
        return
      }
      const bound = sessionScope()
      if (!session || (bound && !scopeDiffers(bound, target)) || (!bound && getBoundConnection()?.id === target.connectionId)) {
        input.focus({ preventScroll: true })
        return
      }
      const resolved = await ensureConnectionForTarget(target.connectionId, {
        reason: 'workbench',
        scope: target
      })
      if (resolved.cancelled) input.focus({ preventScroll: true })
    }
    stopBtn.onclick = () => agent?.stop()
    input.addEventListener('input', autoSize)
    input.addEventListener('compositionstart', () => { composing = true })
    input.addEventListener('compositionend', () => { composing = false; autoSize() })
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
          && !event.isComposing && !composing && event.keyCode !== 229 && !live.busy) {
        event.preventDefault()
        void submit()
      }
    })
  }

  /* ── ResizeObserver + 主题监听 ── */

  function bindObservers() {
    body.addEventListener('scroll', () => {
      if (!panel.hidden) followBottom = body.scrollHeight - body.scrollTop - body.clientHeight <= 32
    }, { passive: true })
    const scrollObserver = new ResizeObserver(() => {
      if (!panel.hidden && followBottom) body.scrollTop = body.scrollHeight
    })
    scrollObserver.observe(body)
    let observedContent = null
    new MutationObserver(() => {
      if (observedContent === body.firstElementChild) return
      if (observedContent) scrollObserver.unobserve(observedContent)
      observedContent = body.firstElementChild
      if (observedContent) scrollObserver.observe(observedContent)
    }).observe(body, { childList: true })

    // 根元素 resize：布局重算去抖；图表 resize 只处理尺寸真实变化的容器
    // （裸循环在 echarts init/resize 自写布局时会形成 ResizeObserver 风暴，headless 下卡死主线程）
    let layoutTimer = null
    const resizeObserver = new ResizeObserver(() => {
      if (layoutTimer) return
      layoutTimer = setTimeout(() => { layoutTimer = null }, 120)
      // echarts resize 由组件内 ResizeObserver 负责（去抖），停靠态面板没有自己的布局要重算
    })
    resizeObserver.observe(document.documentElement)
    let themeTimer = null
    watchThemeChanges(() => {
      if (panel.hidden || !panel.isConnected || themeTimer) return
      themeTimer = setTimeout(() => { themeTimer = null; void refreshCharts(panel); bump(); syncBody() }, 180)
    })
    window.addEventListener('pagehide', () => {
      agent?.stop()
      host.stopPendingApprovals()
      void flushSessions().catch(() => {})
    })
    // 工作台连接切换随动：低频轮询（页面隐藏时暂停，仅面板可见时工作）
    setInterval(() => {
      if (document.hidden || panel.hidden || !panel.isConnected) return
      void observeWorkbenchConnection()
      bindWorkbenchConnection()
    }, 2000)
  }

  return {
    panel,
    mount() {
      if (bodyView) return
      if (initialRoot) {
        initialRoot.append(panel)
        attachedContainer = initialRoot
      }
      panel.dataset.mountMode = mountMode
      bodyView = mountPanelBody(body, () => ({
        host, session,
        live: { ...live, surfaces: [...live.surfaces], turnEntries: live.turnEntries ? [...live.turnEntries] : null },
        connection: connSnapshot(),
        resolveConnection: (id) => (id ? getConnection(id) || null : null),
        onSuggest: (text) => void submit(text),
        onOpenInEditor: openInEditor
      }))
      modelMenu = mountModelMenu(modelSeat)
      agent = createAgent(agentUi)
      bindEvents()
      bindObservers()
      // 预览注入（浏览器直开测试）：shim 标记的会话直接切入，验证历史线报回放
      if (window.__DBAI_PREVIEW_SESSION__) void switchSession(window.__DBAI_PREVIEW_SESSION__)
      renderHeader()
      if (knownWorkbenchKey === null) knownWorkbenchKey = scopeKey(workbenchScope())
    },
    expand,
    refreshView,
    collapse,
    attach,
    detach,
    invalidateTask,
    bindWorkbenchConnection,
    getSession: () => session,
    getSessions: () => sessionSnapshot(),
    subscribeSessions,
    selectSession,
    createSession: createSessionFromList,
    removeSession,
    renameSession: renameSessionById,
    promptRenameSession,
    getMountMode: () => mountMode,
    isCollapsed: () => collapsed,
    openWithContext,
    getBusy,
    cancelCurrent: () => agent?.stop()
  }
}

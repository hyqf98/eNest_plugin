/**
 * panel.mjs — AI 助手悬浮框控制器（命令式壳，dbai- 前缀）
 * 悬浮球：右下 40px（避开状态栏 12px），DSH 蓝配色 + sparkle icon，运行中呼吸灯；
 *   点击展开/收起，拖动 >6px 阈值区分点击；位置记入 prefs。
 * 面板：默认右侧悬浮；整个头部为拖动抓手（grip），
 *   拖动 position:fixed 跟随 + 视口 8px clamp；双击 grip 复位默认位置。
 * 头部：标题编辑 / 最近会话 / 收起；输入区：绑定连接 / 模型及思考程度 / 发送或停止。
 * 消息区（dbai-body）：React 渲染层 PanelBody（A2UI surfaces + markdown + 工具轮次），
 *   经 mountPanelBody 挂载；A2UI 线报真源是 host.ledger（a2ui/session.mjs）。
 * agent ui 契约改为 live 状态推送：beginTurn/pushText/endStream/beginTurnEntries/
 *   syncTurnEntry/finishTurn/applyA2ui/confirm/notice/openInEditor/done。
 * 响应式：宽 min(400px, calc(100vw-24px))；<480px 窄窗全宽贴顶；ResizeObserver 守护。
 * Pointer Events + setPointerCapture，流式打字不因拖动中断（拖动只改 transform/left/top）。
 */

import { state, setUiPref, getConnection } from '../store.js'
import { createAgent, setBoundConnection, getBoundConnection } from './agent.mjs'
import { mountPanelBody } from './a2ui/PanelBody.jsx'
import { askText } from './a2ui/PromptDialog.jsx'
import { createA2uiHost } from './a2ui/session.mjs'
import { refreshCharts, watchThemeChanges } from './a2ui/charts.mjs'
import { bindDrag, clamp, EDGE } from './drag.mjs'
import {
  loadSessions, sessionIndex, getSession, createSession, deleteSession,
  renameSession, persistSession, relativeTime, flushSessions
} from './sessions.mjs'
import { mountModelMenu } from './modelMenu.mjs'

const DEFAULT_PANEL = { right: 12, top: 76 }

export async function initAiPanel(fab) {
  await loadSessions()
  const panelInstance = createAiPanel(fab)
  panelInstance.mount()
  return panelInstance
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function esc(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/* ── 面板主体 ── */

function createAiPanel(fab) {
  const root = document.body
  const narrow = () => window.innerWidth < 480

  let session = null
  let agent = null
  let modelMenu = null
  let submitting = false
  let switchingSession = false
  let composing = false
  let followBottom = true
  let renderFrame = null
  let noticeTimer = null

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

  function safeJson(value) {
    try { return JSON.stringify(value) } catch { return '{}' }
  }

  function syncBody() {
    if (!bodyView || panel.hidden || renderFrame !== null) return
    renderFrame = requestAnimationFrame(() => {
      renderFrame = null
      if (panel.hidden) return
      bodyView.update({
        host, session,
        live: { ...live, surfaces: [...live.surfaces], turnEntries: live.turnEntries ? [...live.turnEntries] : null },
        connection: connSnapshot(),
        revision: live.revision,
        messagesRevision: live.revision + (session?.messages?.length || 0)
      })
    })
  }

  function connSnapshot() {
    const conn = getBoundConnection()
    return conn ? { ...conn } : null
  }

  /* 面板 */
  const panel = el('aside', 'dbai-panel')
  panel.id = 'database-ai-panel'
  panel.hidden = true
  panel.setAttribute('role', 'complementary')
  panel.setAttribute('aria-label', 'AI 数据库助手')

  const header = el('header', 'dbai-header')
  const grip = el('div', 'dbai-grip')
  grip.title = '拖动移动 · 双击复位'
  const headRow = el('div', 'dbai-head-row')

  const titleBtn = el('button', 'dbai-title')
  titleBtn.type = 'button'
  titleBtn.title = '点击重命名会话'

  const sessionsBtn = el('button', 'dbai-sessions-btn')
  sessionsBtn.type = 'button'
  sessionsBtn.title = '最近会话'
  sessionsBtn.setAttribute('aria-label', sessionsBtn.title)
  sessionsBtn.setAttribute('aria-expanded', 'false')
  sessionsBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 4h10.5m-10.5 4h10.5m-10.5 4h7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'

  const connectionChip = el('div', 'dbai-conn-chip')
  const connectionLabel = el('span', 'dbai-conn-label')
  connectionChip.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><ellipse cx="8" cy="4" rx="4.5" ry="2"/><path d="M3.5 4v8c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V4m-9 4c0 1.1 2 2 4.5 2s4.5-.9 4.5-2"/></svg>'
  connectionChip.append(connectionLabel)

  const collapseBtn = el('button', 'dbai-collapse')
  collapseBtn.type = 'button'
  collapseBtn.title = '收起'
  collapseBtn.setAttribute('aria-label', collapseBtn.title)
  collapseBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7m0-7-7 7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'

  headRow.append(titleBtn, sessionsBtn, collapseBtn)
  grip.append(headRow)
  header.append(grip)

  const body = el('div', 'dbai-body')

  const composer = el('form', 'dbai-composer')
  const composerCard = el('div', 'dbai-composer-card')
  const input = el('textarea', 'dbai-input')
  input.rows = 1
  input.placeholder = '问点什么，例如：这个库有哪些表？'
  input.setAttribute('aria-label', 'AI 助手输入')

  const toolRow = el('div', 'dbai-composer-tools')
  const toolsRight = el('div', 'dbai-tools-right')
  const modelSeat = el('div', 'dbai-model-seat')

  const stopBtn = el('button', 'dbai-stop')
  stopBtn.type = 'button'
  stopBtn.title = '停止生成'
  stopBtn.setAttribute('aria-label', stopBtn.title)
  stopBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor"/></svg>'
  stopBtn.hidden = true
  const sendBtn = el('button', 'dbai-send')
  sendBtn.type = 'submit'
  sendBtn.disabled = true
  sendBtn.title = '发送'
  sendBtn.setAttribute('aria-label', '发送')
  sendBtn.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3.2v9.6M8 3.2L4.4 6.8M8 3.2l3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`

  toolsRight.append(modelSeat, stopBtn, sendBtn)
  toolRow.append(connectionChip, toolsRight)
  composerCard.append(input, toolRow)
  composer.append(composerCard)

  panel.append(header, body, composer)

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
  }

  let unboundConnection = null
  function syncConnection() {
    const conn = getBoundConnection()
    connectionLabel.textContent = conn ? conn.name || conn.driver : '未绑定连接'
    connectionChip.title = conn ? `当前绑定连接：${connectionLabel.textContent}` : '未绑定工作台连接'
    connectionChip.classList.toggle('dbai-unset', !conn)
  }
  /** 把工作台活动连接绑定为 AI 上下文。 */
  function bindWorkbenchConnection() {
    const active = state.sessions.find((item) => item.id === state.activeSessionId) || null
    const conn = active ? getConnection(active.connectionId) : getConnection(state.selectedConnectionId)
    const nextId = conn?.id || null
    if (nextId !== unboundConnection) {
      unboundConnection = nextId
      setBoundConnection(nextId)
      syncConnection()
      syncBody() // 空态引导随连接变化
    }
  }

  /* ── 会话列表 ── */

  function renderSessionsDropdown() {
    const box = el('div', 'dbai-sessions-list')
    const items = sessionIndex().slice(0, 12)
    if (!items.length) box.append(el('p', 'dbai-dropdown-empty', '还没有会话'))
    for (const item of items) {
      const group = el('div', 'dbai-session-entry')
      const row = el('button', 'dbai-session-item' + (session?.id === item.id ? ' active' : ''))
      row.type = 'button'
      row.innerHTML = `<strong>${esc(item.title)}</strong><small>${esc(relativeTime(item.updatedAt))}</small>`
      row.onclick = () => { closeDropdown(true); void switchSession(item.id) }
      const remove = el('button', 'dbai-session-del', '×')
      remove.type = 'button'
      remove.title = `删除会话：${item.title}`
      remove.setAttribute('aria-label', remove.title)
      remove.onclick = async () => {
        if (live.busy || submitting || switchingSession) return
        switchingSession = true
        syncSend()
        try { await deleteSession(item.id) } finally { switchingSession = false; syncSend() }
        if (session?.id === item.id) void switchSession(null)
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
    create.onclick = () => { closeDropdown(true); void switchSession(null) }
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

  async function switchSession(id) {
    if (live.busy || submitting || switchingSession) return
    switchingSession = true
    syncSend()
    try {
      const next = (id ? await getSession(id) : null) || await createSession()
      host.replay(collectSessionA2ui(next))
      session = next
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
    } catch (error) {
      agentUi.notice(error?.message || '无法切换会话')
    } finally {
      switchingSession = false
      syncSend()
    }
  }

  /* ── agent ui 契约（live 状态推送）── */

  function openInEditor(sql) {
    document.dispatchEvent(new CustomEvent('database-ai-open-sql', { detail: { sql: String(sql || '') } }))
    collapse({ keepApproval: true })
  }

  const agentUi = {
    beginTurn() {
      renderHeader()
      live.phase = 'streaming'
      live.text = ''
      live.reasoning = ''
      live.turnEntries = null
      live.surfaces = []
      bump()
      syncBody()
    },
    pushText(delta) {
      live.text += delta
      syncBody()
    },
    /** 思维链增量：与正文分开累积，PanelBody 用独立的「思考」行呈现。 */
    pushReasoning(delta) {
      live.reasoning += delta
      syncBody()
    },
    endStream() {
      live.phase = 'idle'
      bump()
      syncBody()
    },
    beginTurnEntries(entries) {
      live.turnEntries = entries
      bump()
      syncBody()
    },
    syncTurnEntry() {
      bump()
      syncBody()
    },
    finishTurn() {
      live.turnEntries = null
      live.surfaces = []
      bump()
      syncBody()
    },
    /** A2UI 线报落地（agent 解析产出 / 确认卡结算）；返回本轮新建 surfaceId 列表 */
    applyA2ui(messages) {
      if (!Array.isArray(messages) || !messages.length) return []
      const before = new Set(host.processor.getSurfaces().keys())
      host.apply(messages)
      const created = [...host.processor.getSurfaces().keys()].filter((sid) => !before.has(sid))
      live.surfaces.push(...created)
      bump()
      syncBody()
      return created
    },
    /** agent 侧 A2UI 请求处理器（绑定本 host 的渲染器能力；每 run 新建保持会话级状态） */
    a2uiProcessor() {
      try { return host.createRequestState() } catch { return null }
    },
    /** 工具结果注入本轮全部 live surfaces 的 dataModel /toolResults/<i> */
    injectToolResult(toolIndex, structured) {
      const targets = [...new Set(live.surfaces)]
      for (const surfaceId of targets) host.injectToolResult(surfaceId, toolIndex, structured)
    },
    /** 取走累积线报（持久化进 message.a2ui 后清账） */
    takeA2ui() {
      const out = host.ledger.splice(0, host.ledger.length)
      return out
    },
    confirm({ callId, name, args, target, signal, onOpenInEditor: openSql }) {
      if (panel.hidden) {
        agent?.stop()
        return Promise.resolve(false)
      }
      const card = host.createConfirmSurface({ callId, name, args, target, signal, onOpenInEditor: openSql || openInEditor })
      live.surfaces.push(card.surfaceId)
      bump()
      syncBody()
      return card.promise
    },
    notice: (message) => {
      clearNotice()
      live.notice = String(message || '')
      bump()
      syncBody()
      noticeTimer = setTimeout(() => { clearNotice(); syncBody() }, 6000)
    },
    openInEditor,
    done: () => {
      setRunning(false)
      renderHeader()
      bump()
      syncBody()
    }
  }

  function clearNotice() {
    clearTimeout(noticeTimer)
    noticeTimer = null
    live.notice = ''
  }

  function setRunning(running) {
    live.busy = running
    fab.classList.toggle('running', running)
    if ((running ? sendBtn : stopBtn) === document.activeElement) input.focus({ preventScroll: true })
    sendBtn.hidden = running
    stopBtn.hidden = !running
    sessionsBtn.disabled = running
    if (running) closeDropdown()
    syncSend()
    syncBody()
  }

  function syncSend() {
    sendBtn.disabled = !input.value.trim() || live.busy || submitting || switchingSession
  }

  function run(value, options) {
    clearNotice()
    bindWorkbenchConnection()
    setRunning(true)
    void agent.run(session, value, options).catch((error) => {
      agentUi.notice(error?.message || '无法开始生成')
      agentUi.done()
    })
  }

  async function submit(text) {
    const draft = input.value
    const value = String(text ?? draft).trim()
    if (!value || !agent || live.busy || submitting || switchingSession) return
    submitting = true
    syncSend()
    try {
      if (!session) session = await createSession()
      if (text === undefined && input.value === draft) input.value = ''
      autoSize()
      followBottom = true
      body.scrollTop = body.scrollHeight
      if (!panel.hidden) input.focus({ preventScroll: true })
      run(value)
    } catch (error) {
      agentUi.notice(error?.message || '无法创建会话')
    } finally {
      submitting = false
      syncSend()
    }
  }

  function autoSize() {
    input.style.height = 'auto'
    input.style.height = `${clamp(input.scrollHeight, 36, 144)}px`
    syncSend()
  }

  /* ── 展开 / 收起 ── */

  let collapsed = true
  function expand() {
    collapsed = false
    panel.hidden = false
    fab.setAttribute('aria-expanded', 'true')
    setUiPref('aiPanelCollapsed', false)
    applyPanelLayout()
    autoSize()
    modelMenu?.refresh()
    bindWorkbenchConnection()
    syncBody()
    void refreshCharts()
    input.focus()
  }
  function collapse({ keepApproval = false } = {}) {
    const focused = document.activeElement
    const focusedInside = panel.contains(focused) || dropdown?.contains(focused) || focused?.closest('.dbai-model-menu')
    collapsed = true
    closeDropdown()
    modelMenu?.close()
    panel.hidden = true
    if (!keepApproval && host.stopPendingApprovals()) agent?.stop()
    fab.setAttribute('aria-expanded', 'false')
    setUiPref('aiPanelCollapsed', true)
    if (focusedInside) fab.focus()
  }

  /* ── 面板布局 ── */

  function applyPanelLayout() {
    panel.classList.toggle('narrow', narrow())
    if (narrow()) {
      // 窄窗全宽贴顶（位置记忆不适用）
      panel.style.left = '0px'
      panel.style.top = '0px'
      panel.style.width = '100vw'
      panel.style.height = '100vh'
      return
    }
    const pos = state.ui.aiPanelPos || DEFAULT_PANEL
    const width = Math.min(400, window.innerWidth - 24)
    panel.style.width = `${width}px`
    // 拖动保存的是 { x, y }，默认位保存的是 { right, top }：两者都要先归一成 top，
    // 否则 pos.top 为 undefined 时 height 变成无效值，面板高度不再跟随窗口。
    const top = clamp(pos.y ?? pos.top ?? DEFAULT_PANEL.top, EDGE, Math.max(EDGE, window.innerHeight - 160))
    const left = pos.x !== undefined
      ? clamp(pos.x, EDGE, window.innerWidth - width - EDGE)
      : clamp(window.innerWidth - pos.right - width, EDGE, window.innerWidth - width - EDGE)
    panel.style.left = `${left}px`
    panel.style.top = `${top}px`
    panel.style.height = `${Math.max(160, window.innerHeight - top - EDGE)}px`
  }

  /* ── 拖动绑定 ── */

  function bindPanelDrag() {
    let base = null
    bindDrag(grip, {
      onDragStart() {
        panel.classList.add('dragging')
        if (narrow()) return
        const rect = panel.getBoundingClientRect()
        base = { left: rect.left, top: rect.top, width: rect.width }
        panel.style.left = `${rect.left}px`
        panel.style.top = `${rect.top}px`
        panel.style.right = 'auto'
      },
      onMove({ dx, dy }) {
        if (narrow() || !base) return
        const left = clamp(base.left + dx, EDGE, window.innerWidth - base.width - EDGE)
        const top = clamp(base.top + dy, EDGE, window.innerHeight - 120)
        panel.style.left = `${left}px`
        panel.style.top = `${top}px`
        // 高度随实际 top 收缩，否则拖到下方后面板底边溢出视口
        panel.style.height = `${Math.max(160, window.innerHeight - top - EDGE)}px`
      },
      onDragEnd(moved) {
        panel.classList.remove('dragging')
        base = null
        if (moved && !narrow()) {
          const rect = panel.getBoundingClientRect()
          setUiPref('aiPanelPos', { x: rect.left, y: rect.top })
        }
      },
      onDoubleClick() { resetPositions() }
    })
  }

  function resetPositions() {
    setUiPref('aiPanelPos', undefined)
    applyPanelLayout()
  }

  /* ── 事件 ── */

  function bindEvents() {
    collapseBtn.onclick = collapse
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
      const next = await askText({ title: '重命名会话', defaultValue: current.title })
      if (next !== null) await renameSession(current.id, next)
      if (session === current) renderHeader()
    }
    composer.onsubmit = (event) => {
      event.preventDefault()
      void submit()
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
      layoutTimer = setTimeout(() => {
        layoutTimer = null
        if (!panel.hidden) applyPanelLayout()
        // echarts resize 由组件内 ResizeObserver 负责（去抖），根观察者只管布局
      }, 120)
    })
    resizeObserver.observe(document.documentElement)
    let themeTimer = null
    watchThemeChanges(() => {
      if (panel.hidden || themeTimer) return
      themeTimer = setTimeout(() => { themeTimer = null; void refreshCharts(panel); bump(); syncBody() }, 180)
    })
    window.addEventListener('pagehide', () => {
      agent?.stop()
      host.stopPendingApprovals()
      void flushSessions().catch(() => {})
    })
    // 工作台连接切换随动：低频轮询（页面隐藏时暂停，仅面板可见或球在屏时工作）
    setInterval(() => {
      if (document.hidden || panel.hidden) return
      bindWorkbenchConnection()
    }, 2000)
  }

  return {
    fab,
    panel,
    mount() {
      root.append(panel)
      bodyView = mountPanelBody(body, () => ({
        host, session,
        live: { ...live, surfaces: [...live.surfaces], turnEntries: live.turnEntries ? [...live.turnEntries] : null },
        connection: connSnapshot(),
        onSuggest: (text) => void submit(text),
        onOpenInEditor: openInEditor
      }))
      modelMenu = mountModelMenu(modelSeat)
      agent = createAgent(agentUi)
      bindPanelDrag()
      bindEvents()
      bindObservers()
      // 预览注入（浏览器直开测试）：shim 标记的会话直接切入，验证历史线报回放
      if (window.__DBAI_PREVIEW_SESSION__) void switchSession(window.__DBAI_PREVIEW_SESSION__)
      renderHeader()
    },
    expand,
    collapse,
    resetPositions,
    bindWorkbenchConnection,
    getSession: () => session,
    isCollapsed: () => collapsed
  }
}

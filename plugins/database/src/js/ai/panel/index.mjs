/**
 * panel/index.mjs — AI 助手控制器（命令式壳，dbai- 前缀）：停靠在右侧工具窗口，头部标题/最近会话，输入区连接/模型/发送，
 * 消息区由 React 层 PanelBody 渲染（A2UI + markdown + 工具轮次）；agent ui 契约为 live 状态推送；ResizeObserver 守护贴底。
 */

import { el, buildPanelDom } from './dom.mjs'
import { sessionRowMarkup } from './markup.mjs'
import { createAgentUi } from './agent-ui.mjs'
import { state, setUiPref, getConnection } from '../../store.js'
import { createAgent, setBoundConnection, getBoundConnection } from '../agent.mjs'
import { mountPanelBody } from '../a2ui/PanelBody.jsx'
import { askText } from '../a2ui/PromptDialog.jsx'
import { createA2uiHost } from '../a2ui/session.mjs'
import { refreshCharts, watchThemeChanges } from '../a2ui/charts.mjs'

import { POPOVER_EDGE as EDGE } from './constants.mjs'
const clamp = (value, min, max) => Math.max(min, Math.min(value, max))
import {
  loadSessions, sessionIndex, getSession, createSession, deleteSession,
  renameSession, persistSession, relativeTime, flushSessions
} from '../sessions.mjs'
import { mountModelMenu } from '../modelMenu.mjs'

export async function initAiPanel({ mountEl, onHide } = {}) {
  await loadSessions()
  const panelInstance = createAiPanel({ mountEl, onHide })
  panelInstance.mount()
  return panelInstance
}
/* ── 面板主体 ── */

function createAiPanel({ mountEl, onHide } = {}) {
  const root = mountEl || document.body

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

  const { panel, titleBtn, sessionsBtn, connectionChip, connectionLabel, body, composer, input, modelSeat, stopBtn, sendBtn } = buildPanelDom()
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
      row.innerHTML = sessionRowMarkup(item.title, relativeTime(item.updatedAt))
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

  function setRunning(running) {
    live.busy = running
    panel.classList.toggle('running', running)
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

  /* ── 展开 / 隐藏 ── */

  let collapsed = true
  function expand() {
    collapsed = false
    panel.hidden = false
    autoSize()
    modelMenu?.refresh()
    bindWorkbenchConnection()
    syncBody()
    void refreshCharts()
    input.focus()
  }
  /** 停靠态：隐藏 = 关掉整个右工具窗口，焦点回到右竖条的 AI 按钮 */
  function collapse({ keepApproval = false } = {}) {
    const focused = document.activeElement
    const focusedInside = panel.contains(focused) || dropdown?.contains(focused) || focused?.closest('.dbai-model-menu')
    collapsed = true
    closeDropdown()
    modelMenu?.close()
    if (!keepApproval && host.stopPendingApprovals()) agent?.stop()
    onHide?.()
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
      layoutTimer = setTimeout(() => { layoutTimer = null }, 120)
      // echarts resize 由组件内 ResizeObserver 负责（去抖），停靠态面板没有自己的布局要重算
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
    // 工作台连接切换随动：低频轮询（页面隐藏时暂停，仅面板可见时工作）
    setInterval(() => {
      if (document.hidden || panel.hidden) return
      bindWorkbenchConnection()
    }, 2000)
  }

  return {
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
      bindEvents()
      bindObservers()
      // 预览注入（浏览器直开测试）：shim 标记的会话直接切入，验证历史线报回放
      if (window.__DBAI_PREVIEW_SESSION__) void switchSession(window.__DBAI_PREVIEW_SESSION__)
      renderHeader()
    },
    expand,
    collapse,
    bindWorkbenchConnection,
    getSession: () => session,
    isCollapsed: () => collapsed
  }
}

/**
 * sessions.js — 会话表、终端挂载与工作区恢复，横幅重连动作由组合根注入
 */
import { $, api, store, dict, Term, sessions, state, toast, library, foreground, canOpenLocal, localCall, terminalWrite, terminalResize, terminalClose, activeSession, isQuickSurface } from './core.js'
import { createPaneLayout, normalizePanes, paneIds, replacePane, splitPane } from '@enest/plugin-kit/split-panes'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { sessionTitle } from '../services/display.js'
import { createInlineDraft } from '../inlineDraft.js'
import { reorderSessionTabs, renderSessionTabs, renderHintMeta, renderTopStatus, updateFab } from './render.js'
import { renderMetrics } from './render-metrics.js'
import { renderSftp } from './render-sftp.js'

import { getCompletion, allowCommand, recordCommand } from './completion.js'

/** @type {{ connectActive: Function }} */
let sessionActions

/** 启动时由 composition.js 在任何渲染或事件绑定之前安装。 */
export function bindSessionActions(actions) {
  sessionActions = actions
}

export function orderPinnedTabs() {
  const ordered = [...sessions.values()].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
  sessions.clear()
  for (const session of ordered) sessions.set(session.tabId, session)
}

export function persistWorkspace() {
  const workspace = store.normalizeWorkspace({
    tabs: [...sessions.values()],
    activeTabId: state.paneFocusId || state.activeSessionId,
    tree: state.terminalTree,
  }, store.state.profiles)
  // Explicitly whitelist metadata: no credentials, live session IDs, output or buffers.
  store.setUi({ workspace, openProfileIds: workspace.tabs.map(tab => tab.profileId) }, true)
}

export function restoreWorkspace() {
  const workspace = store.state.ui.workspace
  if (!workspace?.tabs?.length) return
  for (const tab of workspace.tabs) sessions.set(tab.tabId, { ...createSession(tab.profileId, tab.tabId), title: tab.title, pinned: tab.pinned, status: 'disconnected', restored: true })
  state.activeSessionId = workspace.activeTabId
  state.paneFocusId = workspace.activeTabId
  state.terminalTree = workspace.tree
}

export function createSession(profileId, tabId = store.uid('sess')) {
  // 同一主机分出多个会话时，序号跟随会话，拖动标签或关闭相邻分屏不会改名。
  const used = new Set()
  for (const session of sessions.values()) if (session.profileId === profileId) used.add(session.ordinal)
  let ordinal = 1
  while (used.has(ordinal)) ordinal++
  return { tabId, profileId, ordinal, sessionId: null, status: 'idle', error: '', buffer: '', metrics: [], metricsOn: false, metricsTimer: null, term: null, sftp: { path: '.', entries: [], error: '', selected: '' }, lastCommand: '', commandStart: 0, title: '', pinned: false }
}

export async function openLocal(existing, placement) {
  if (!canOpenLocal() || !foreground()) return null
  const session = existing || { ...createSession(null), kind:'local', title:`本机 Mac${++state.localSequence > 1 ? ' · ' + state.localSequence : ''}` }
  if (session.sessionId) return session
  const sid = 'local:' + crypto.randomUUID(); session.promptToken = crypto.randomUUID().replaceAll('-','')
  session.sessionId = sid; session.status = 'connecting'; session.error = ''
  sessions.set(session.tabId, session)
  setActiveTab(session.tabId, placement)
  const owns = () => sessions.get(session.tabId) === session && session.sessionId === sid
  let opened = false
  try {
    const size = session.term.getSize(), result = await localCall('open',sid,session.promptToken,size.cols,size.rows)
    opened = true
    if (!owns()) { await terminalClose(sid); return null }
    session.target = result.target; session.status = 'connected'; library.prime(session.target)
    const fitted = session.term.getSize(); await terminalResize(sid,fitted.cols,fitted.rows)
    if (!owns()) return null
    if (foreground() && activeSession() === session) window.dispatchEvent(new Event('ssh-activate-terminal'))
  } catch (error) {
    if (!owns()) return null
    if (opened) await terminalClose(sid).catch(() => {})
    if (!owns()) return null
    session.sessionId = null
    session.status = 'disconnected'
    session.error = pluginErrorMessage(error, '本机终端启动失败，请重新打开终端。')
    toast(api.errMessage(error), 'error')
  }
  renderSessionTabs(); mountActiveTerminal(); window.dispatchEvent(new Event('ssh-workspace-change')); if (foreground() && activeSession() === session) termFocus(); return session
}

export function ensureSession(profileId, forceNew, placement, background = false) {
  // 同一 profile 已有非 exited 会话时复用，避免重复 Tab
  for (const s of sessions.values()) {
    if (!forceNew && s.profileId === profileId && s.status !== 'exited') {
      if (!background) setActiveTab(s.tabId)
      return s
    }
  }
  const s = createSession(profileId)
  sessions.set(s.tabId, s)
  // 从首页连接时仅登记标签。用户打开会话后再挂载终端、回放缓冲区。
  if (background) persistWorkspace()
  else setActiveTab(s.tabId, placement)
  return s
}

function placeTab(tabId, placement) {
  const visible = paneIds(state.terminalTree)
  if (placement && visible.includes(placement.targetId) && placement.targetId !== tabId) {
    state.terminalTree = splitPane(state.terminalTree, placement.targetId, tabId, placement.edge)
  } else if (!visible.includes(tabId)) {
    const current = visible.includes(state.paneFocusId) ? state.paneFocusId : visible[0]
    state.terminalTree = current ? replacePane(state.terminalTree, current, tabId) : tabId
  }
  state.paneFocusId = tabId
}

export function setActiveTab(tabId, placement) {
  if (!sessions.has(tabId)) return
  sessions.get(tabId).activatedAt = Date.now()
  if (state.activeSessionId !== tabId) {
    activeSession()?.draft?.rememberSelection()
    state.completionController?.hide()
  }
  const profileId = sessions.get(tabId).profileId
  if (profileId && profileId !== store.state.ui.selectedProfileId) {
    const profile = store.findProfile(profileId)
    if (profile) store.setUi({ selectedProfileId: profileId, selectedGroupId: profile.groupId || '' })
  }
  if (!isQuickSurface()) placeTab(tabId, placement)
  state.activeSessionId = tabId
  queueMicrotask(() => window.dispatchEvent(new Event('ssh-workspace-change')))
  persistWorkspace()
  renderSessionTabs()
  mountActiveTerminal()
  renderMetrics()
  renderSftp()
  renderHintMeta()
  renderTopStatus()
  updateFab()
}

/** Keep legacy layers mounted; workbench hints belong to the footer, never over terminal output. */
function ensureCompletionLayer(wrap) {
  let box = document.getElementById('completion-list')
  if (!box) {
    box = document.createElement('div')
    box.id = 'completion-list'
    box.className = 'completion-list'
  }
  if (box.parentElement !== wrap) wrap.appendChild(box)
  let meta = document.getElementById('hint-meta')
  if (!meta) {
    meta = document.createElement('div')
    meta.id = 'hint-meta'
    meta.className = 'hint-meta'
  }
  const statusbar = document.querySelector('.wb-statusbar')
  const parent = statusbar || wrap
  if (meta.parentElement !== parent) parent.insertBefore(meta, statusbar?.querySelector('button') || null)
}

// 命令、拖放、右键共用同一条路径。新会话在认证开始前就占用分区，
// 认证完成只更新该会话，用户切换或关闭后不会重排其他分区。
export function setTerminalLayout(layout, tabIds = []) {
  if (isQuickSurface() || !activeSession()) return
  if (layout === 'single') {
    state.terminalTree = state.activeSessionId
    state.paneFocusId = state.activeSessionId
    persistWorkspace()
    mountActiveTerminal()
  } else {
    const edge = layout === 'horizontal' ? 'right' : layout === 'vertical' ? 'bottom' : layout
    if (!['left', 'right', 'top', 'bottom'].includes(edge)) return
    const targetId = tabIds[0] || state.activeSessionId
    const sourceId = tabIds[1] || [...sessions.keys()].find(id => id !== targetId)
    if (!sourceId || sourceId === targetId || !sessions.has(sourceId) || !paneIds(state.terminalTree).includes(targetId)) return
    setActiveTab(sourceId, { targetId, edge })
  }
  if (foreground()) termFocus()
}

export function canMergeTerminalSplit() {
  return !isQuickSurface() && !!state.terminalTree?.axis
}

// 关闭时只剪掉命中的叶子。收起分区时保留标签、终端和未提交的草稿。
export function removeTerminalPane(tabId) {
  const previous = paneIds(state.terminalTree)
  const remaining = previous.filter(id => id !== tabId && sessions.has(id))
  const next = remaining[Math.min(remaining.length - 1, previous.indexOf(tabId))] || remaining[0] || sessions.keys().next().value || null
  state.terminalTree = normalizePanes(state.terminalTree, remaining) || next
  if (state.paneFocusId === tabId || !state.paneFocusId) state.paneFocusId = next
  if (state.activeSessionId === tabId) {
    activeSession()?.draft?.rememberSelection()
    state.completionController?.hide()
    state.activeSessionId = next
  }
}

export function hideTerminalPane(tabId) {
  if (!canMergeTerminalSplit() || !paneIds(state.terminalTree).includes(tabId)) return
  removeTerminalPane(tabId)
  setActiveTab(state.activeSessionId)
  if (foreground()) termFocus()
}

let paneLayout
let renderedTree
let layoutDisposed = false
export function disposeTerminalLayout() {
  layoutDisposed = true
  paneLayout?.destroy()
  paneLayout = null
  renderedTree = null
}

export function mountActiveTerminal() {
  const panel = $('panel-term'), active = activeSession()
  if (!panel || layoutDisposed) return
  const compact = isQuickSurface()
  if (!compact && active && state.paneFocusId !== active.tabId) {
    // 从小窗回来时，优先恢复原来的多窗布局。小窗选中的标签已在其中则继续聚焦它。
    if (canMergeTerminalSplit() && !paneIds(state.terminalTree).includes(active.tabId) && sessions.has(state.paneFocusId)) {
      setActiveTab(state.paneFocusId)
      return
    }
    placeTab(active.tabId)
    persistWorkspace()
  }
  const tree = active ? (compact ? active.tabId : state.terminalTree) : null
  const layoutTree = compact ? null : tree
  const ids = paneIds(tree)
  const nodes = new Map()
  const tabs = $('session-tabs')
  paneLayout ??= createPaneLayout({
    host: panel, tabBar: tabs, tabSelector: '[data-tab]', getTabId: tab => tab.dataset.tab,
    paneHandle: '.wb-terminal-title',
    onSplitSelf(id, edge) {
      if (isQuickSurface() || !sessions.has(id)) return
      if (state.activeSessionId !== id) setActiveTab(id)
      window.SshWorkbenchBridge?.chooseTerminalSplit?.(edge)
    },
    onReorder: reorderSessionTabs,
    minWidth: 206, minHeight: 116,
    onDrop: (from, target, edge) => setTerminalLayout(edge, [target, from]),
    onResizeEnd(next) {
      if (isQuickSurface()) return
      state.terminalTree = normalizePanes(next, sessions.keys())
      persistWorkspace()
    },
  })
  panel.dataset.layout = tree?.axis || 'single'
  const split = tabs?.querySelector('[data-pane-menu]')
  if (split) split.hidden = compact
  // 原始占位节点承载空态与补全层。终端只隐藏，关闭标签后才移除对应节点。
  const empty = panel.querySelector(':scope > .term-wrap:not([data-term-wrapper])')
  empty.hidden = !!active
  empty.id = active ? '' : 'term-wrap'
  const wrappers = new Map()
  const visible = new Set(ids)
  for (const node of panel.querySelectorAll(':scope > [data-term-wrapper]')) {
    const id = node.dataset.termWrapper
    wrappers.set(id, node)
    node.hidden = !visible.has(id)
    if (id !== state.activeSessionId) {
      node.removeAttribute('id')
      node.classList.remove('active-terminal')
    }
  }
  for (const id of ids) {
    const session = sessions.get(id)
    let wrap = wrappers.get(id)
    if (!wrap) {
      wrap = document.createElement('div'); wrap.className = 'term-wrap'; wrap.dataset.termWrapper = id
      const title = document.createElement('div'); title.className = 'wb-terminal-title'
      const host = document.createElement('div'); host.className = 'term-host'
      const banner = document.createElement('div'); banner.className = 'term-banner'
      wrap.append(title, banner, host)
      panel.append(wrap)
      title.addEventListener('click', () => { if (activeSession() === session) termFocus() })
      wrap.addEventListener('pointerdown', () => { if (state.activeSessionId !== id) setActiveTab(id) }, true)
      wrap.addEventListener('focusin', () => { if (state.activeSessionId !== id) setActiveTab(id) })
      if (!session.term) {
        session.term = Term.createTerminal(host, {
          onData(data) { if (state.activeSessionId === id) void sendInput(data) },
          promptToken: () => session.promptToken,
          onKeyEvent(event) { return getCompletion().keydown(event, session) },
          onCommandState(event) { getCompletion().terminalState(session, event) },
          onResize(cols, rows) { session.draft?.position(); if (session.status === 'connected' && session.sessionId) void terminalResize(session.sessionId, cols, rows).catch(() => {}) },
          onSelection(text) { if (text && store.state.ui.selectCopy) void api.copyText(text).catch(() => {}) },
        })
        if (session.term.kind === 'xterm') session.draft = createInlineDraft(session,{ current:activeSession, foreground, grammar: name => library.grammar(session.target, name)[0], suggest:() => getCompletion().run(), keys:(event,target) => getCompletion().keydown(event,target), hide:() => state.completionController?.hide(), refresh:renderHintMeta, confirm:allowCommand, intercept:(...args)=>window.SshWorkbenchBridge?.fileIntent?.(...args), preferFile:(line,target)=>!state.completionController?.hasSelection()&&window.SshWorkbenchBridge?.matchFile?.(line,target), write:terminalWrite, remember:recordCommand, warn:message => toast(message,'warn') })
        if (session.buffer) session.term.write(session.buffer)
      } else host.replaceWith(session.term.el)
    }
    nodes.set(id, wrap)
    if (id === state.activeSessionId) wrap.id = 'term-wrap'
    wrap.classList.toggle('active-terminal', id === state.activeSessionId)
    const title = wrap.querySelector('.wb-terminal-title')
    title.textContent = sessionTitle(session, store.findProfile(session.profileId))
    const banner = wrap.querySelector('.term-banner')
    const show = !!session.error || (!session.sessionId && session.status !== 'connecting')
    banner.classList.toggle('show', show)
    // 激活另一个分区的 pointerdown 可能来自「连接」，保持该按钮直到 click 完成。
    if (show) {
      if (!banner.firstChild) {
        const text = document.createElement('span')
        const reconnect = document.createElement('button')
        reconnect.className = 'btn sm'
        reconnect.textContent = '连接'
        reconnect.onclick = () => {
          if (sessions.get(id) !== session) return
          setActiveTab(id)
          void sessionActions.connectActive(true)
        }
        banner.append(text, reconnect)
      }
      banner.firstChild.textContent = session.error || (session.restored ? '会话已恢复，尚未连接' : '尚未连接')
    }
  }
  ensureCompletionLayer(nodes.get(state.activeSessionId) || empty)
  for (const [id, node] of wrappers) if (!sessions.has(id)) node.remove()
  // 两种终端都观察容器尺寸。切换焦点和异步连接回执只更新标题，避免打断分隔线拖动。
  if (layoutTree !== renderedTree) {
    paneLayout.render(layoutTree, nodes)
    renderedTree = layoutTree
  }
}

export async function sendInput(data) {
  const s = activeSession()
  if (!s?.sessionId || s.kind === 'local' && !foreground()) return
  if (s.draft?.active) { s.draft.focus(); return }
  if ((store.state.ui.completion?.enabled !== false || store.state.ui.openFileCommands) && s.draft?.begin(data)) return
  const snapshot = s.term?.readCommand?.()
  if (data === '\r' && snapshot?.text && dict.matchDanger(snapshot.text,store.findProfile(s.profileId)?.env)) {
    if (s.confirmingInput) return
    const sid = s.sessionId; s.confirmingInput = true
    try { if (!await allowCommand(snapshot.text,s) || activeSession() !== s || s.sessionId !== sid || s.term.readCommand()?.revision !== snapshot.revision || document.hidden) return }
    finally { s.confirmingInput = false }
  }
  getCompletion().input(data, s)
  s.term?.noteInput?.(data)
  try {
    // 记下按键发出的时刻；下一次收到该会话的输出时在 boot.js 的 ssh.data 里结算，
    // 得到的「按键 → 回显」间隔才是用户感知到的链路延迟，底部状态栏显示它。
    // 只在屏幕已经安静 150ms 以上后才打点：上一条命令还在持续输出（比如 top）时，
    // 下一段输出立刻就到，量出来的会是接近 0 的假值。
    if (!s.lastDataAt || performance.now() - s.lastDataAt > 150) s.pendingEchoAt = performance.now()
    else s.pendingEchoAt = 0
    await terminalWrite(s.sessionId, data)
    if (data === '\r' || data === '\n') {
      if (snapshot?.text.trim()) recordCommand(snapshot.text,s)
      s.lastCommand = ''
    }
  } catch (e) { s.term?.invalidateCommand?.(); toast(api.errMessage(e), 'error') }
}

export function termFocus() {
  const s = activeSession()
  if (canMergeTerminalSplit()) s?.term?.el?.closest('[data-term-wrapper]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  if (s?.draft?.active) s.draft.focus(); else s?.term?.focus()
}

export async function resizePty(cols, rows) {
  const s = activeSession()
  if (!s || !s.sessionId) return
  try {
    await terminalResize(s.sessionId, cols, rows)
  } catch {
    /* silent */
  }
}

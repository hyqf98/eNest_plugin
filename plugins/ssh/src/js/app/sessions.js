/**
 * sessions.js — 会话表、终端挂载与工作区恢复，横幅重连动作由组合根注入
 */
import { $, api, store, dict, Term, sessions, state, toast, library, foreground, canOpenLocal, localCall, terminalWrite, terminalResize, terminalClose, profileTitle, activeSession, isQuickSurface } from './core.js'
import { createInlineDraft } from '../inlineDraft.js'
import { renderSessionTabs, renderHintMeta, renderTopStatus, updateFab } from './render.js'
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
  const workspace = store.normalizeWorkspace({ tabs: [...sessions.values()], activeTabId: state.activeSessionId, layout: state.terminalLayout, splitTabs: state.splitTabs }, store.state.profiles)
  // Explicitly whitelist metadata: no credentials, live session IDs, output or buffers.
  store.setUi({ workspace, openProfileIds: workspace.tabs.map(tab => tab.profileId) }, true)
}

export function restoreWorkspace() {
  const workspace = store.state.ui.workspace
  if (!workspace?.tabs?.length) return
  for (const tab of workspace.tabs) sessions.set(tab.tabId, { ...createSession(tab.profileId, tab.tabId), title: tab.title, pinned: tab.pinned, status: 'disconnected', restored: true })
  state.activeSessionId = workspace.activeTabId
  state.terminalLayout = workspace.layout
  state.splitTabs = workspace.splitTabs
}

export function createSession(profileId, tabId = store.uid('sess')) {
  return { tabId, profileId, sessionId: null, status: 'idle', error: '', buffer: '', metrics: [], metricsOn: false, metricsTimer: null, term: null, sftp: { path: '.', entries: [], error: '', selected: '' }, lastCommand: '', commandStart: 0, title: '', pinned: false }
}

export async function openLocal(existing) {
  if (!canOpenLocal() || !foreground()) return null
  const session = existing || { ...createSession(null), kind:'local', title:`本机 Mac${++state.localSequence > 1 ? ' · ' + state.localSequence : ''}` }
  if (session.sessionId) return session
  const sid = 'local:' + crypto.randomUUID(); session.promptToken = crypto.randomUUID().replaceAll('-','')
  session.sessionId = sid; session.status = 'connecting'; session.error = ''; sessions.set(session.tabId,session); setActiveTab(session.tabId)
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
  } catch (error) { if (!owns()) return null; if (opened) await terminalClose(sid).catch(() => {}); session.sessionId = null; session.status = 'disconnected'; session.error = '本机终端启动失败：' + api.errMessage(error); toast(session.error,'error') }
  renderSessionTabs(); mountActiveTerminal(); window.dispatchEvent(new Event('ssh-workspace-change')); if (foreground() && activeSession() === session) termFocus(); return session
}

export function ensureSession(profileId, forceNew) {
  // 同一 profile 已有非 exited 会话时复用，避免重复 Tab
  for (const s of sessions.values()) {
    if (!forceNew && s.profileId === profileId && s.status !== 'exited') {
      setActiveTab(s.tabId)
      return s
    }
  }
  const s = createSession(profileId)
  sessions.set(s.tabId, s)
  setActiveTab(s.tabId)
  return s
}

export function setActiveTab(tabId) {
  activeSession()?.draft?.rememberSelection()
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

export function setTerminalLayout(layout, tabIds) {
  state.terminalLayout = ['horizontal', 'vertical'].includes(layout) ? layout : 'single'
  state.splitTabs = tabIds || [...new Set([state.activeSessionId, ...sessions.keys()])].filter(Boolean).slice(0, 4)
  persistWorkspace()
  mountActiveTerminal()
}

export function canMergeTerminalSplit() {
  return ['horizontal', 'vertical'].includes($('panel-term')?.dataset.layout)
}

export function mountActiveTerminal() {
  const panel = $('panel-term'), active = activeSession()
  if (!panel) return
  const compact = isQuickSurface()
  let ids = state.terminalLayout !== 'single' && !compact ? state.splitTabs.filter(id => sessions.has(id)) : []
  if (active && !ids.includes(active.tabId)) {
    if (ids.length >= 4) ids[ids.length - 1] = active.tabId
    else ids.push(active.tabId)
  }
  if (!ids.length && active) ids = [active.tabId]
  if (!compact && state.terminalLayout !== 'single' && JSON.stringify(ids) !== JSON.stringify(state.splitTabs)) { state.splitTabs = ids; persistWorkspace() }
  panel.dataset.layout = active && ids.length > 1 ? state.terminalLayout : 'single'
  const tabs = $('session-tabs'), merge = tabs?.querySelector('[data-terminal-command="unsplit"]')
  if (merge) {
    const hide = !canMergeTerminalSplit(), restoreFocus = hide && document.activeElement === merge
    merge.hidden = hide
    if (restoreFocus) tabs.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
  }
  if (!active) {
    panel.innerHTML = '<div class="term-wrap" id="term-wrap"><div class="term-empty pk-empty-state"><strong class="pk-empty-title">暂无终端会话</strong></div></div>'
    ensureCompletionLayer($('term-wrap')); return
  }
  // Keep terminal instances and DOM alive; only move their wrapper when splitting.
  const wrappers = new Map([...panel.querySelectorAll('[data-term-wrapper]')].map(el => [el.dataset.termWrapper, el]))
  for (const id of ids) {
    const session = sessions.get(id)
    let wrap = wrappers.get(id)
    if (!wrap) {
      wrap = document.createElement('div'); wrap.className = 'term-wrap'; wrap.dataset.termWrapper = id
      const title = document.createElement('div'); title.className = 'wb-terminal-title'
      const host = document.createElement('div'); host.className = 'term-host'
      const banner = document.createElement('div'); banner.className = 'term-banner'
      wrap.append(title, banner, host)
      panel.insertBefore(wrap,panel.children[ids.indexOf(id)] || null)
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
          onSelectionState() { if (state.activeSessionId === id) window.dispatchEvent(new Event('ssh-selection-change')) },
        })
        if (session.term.kind === 'xterm') session.draft = createInlineDraft(session,{ current:activeSession, foreground, suggest:() => getCompletion().run(), keys:(event,target) => getCompletion().keydown(event,target), hide:() => state.completionController?.hide(), refresh:renderHintMeta, confirm:allowCommand, intercept:(...args)=>window.SshWorkbenchBridge?.fileIntent?.(...args), preferFile:(line,target)=>!state.completionController?.hasSelection()&&window.SshWorkbenchBridge?.matchFile?.(line,target), write:terminalWrite, remember:recordCommand, warn:message => toast(message,'warn') })
        if (session.buffer) session.term.write(session.buffer)
      } else host.replaceWith(session.term.el)
    }
    wrap.id = id === state.activeSessionId ? 'term-wrap' : ''
    wrap.classList.toggle('active-terminal', id === state.activeSessionId)
    const title = wrap.querySelector('.wb-terminal-title')
    title.textContent = session.title || profileTitle(store.findProfile(session.profileId) || { name: session.profileId })
    const banner = wrap.querySelector('.term-banner')
    banner.classList.toggle('show', !!session.error || !session.sessionId && session.status !== 'connecting')
    banner.replaceChildren()
    if (session.error || !session.sessionId && session.status !== 'connecting') {
      const text = document.createElement('span'); text.textContent = session.error || (session.restored ? '已恢复标签 · 当前未连接，点击连接继续' : '尚未连接')
      const reconnect = document.createElement('button'); reconnect.className = 'btn sm'; reconnect.textContent = '连接'; reconnect.onclick = () => { setActiveTab(id); void sessionActions.connectActive(true) }
      banner.append(text, reconnect)
    }
    if (panel.children[ids.indexOf(id)] !== wrap) panel.insertBefore(wrap,panel.children[ids.indexOf(id)] || null)
  }
  for (const child of [...panel.children]) if (!ids.includes(child.dataset.termWrapper)) child.remove()
  const wrap = [...panel.children].find(x => x.dataset.termWrapper === state.activeSessionId)
  ensureCompletionLayer(wrap)
  requestAnimationFrame(() => { for (const id of ids) sessions.get(id)?.term?.fit?.() })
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

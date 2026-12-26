/**
 * render.js — 顶栏、抽屉、会话标签与提示渲染，仅消费组合根注入的交互动作
 */
import { $, api, store, dict, sessions, state, statusLabel, profileTitle, escapeHtml, activeSession, historyOwner, showMenuFromEl, isQuickSurface, canOpenLocal } from './core.js'

import { sessionTitle } from '../services/display.js'
import { renderMetrics } from './render-metrics.js'
import { renderSftp } from './render-sftp.js'
import { snippetsListHtml, historyListHtml, sessionTabHtml, sessionActionsHtml } from '../templates/chrome.js'

/** @type {{ setActiveTab: Function, persistWorkspace: Function, orderPinnedTabs: Function, canMergeTerminalSplit: Function, openLocal: Function, closeTab: Function, openProfileForm: Function }} */
let chromeActions

/** 启动时由 composition.js 在任何渲染或事件绑定之前安装。 */
export function bindChromeActions(actions) {
  chromeActions = actions
}

let previousTabList = null
/* ========== top status ========== */
export function renderTopStatus() {
  const s = activeSession()
  const nameEl = $('top-name')
  const subEl = $('top-sub')
  const dot = $('top-dot')
  if (!nameEl) return
  if (s) {
    const p = store.findProfile(s.profileId)
    nameEl.textContent = p ? profileTitle(p) : s.profileId
    const bits = []
    const st = statusLabel(s.status)
    if (st) bits.push(st)
    if (p && p.host) bits.push((p.username || '') + '@' + p.host)
    if (subEl) subEl.textContent = bits.join(' · ')
    if (dot) {
      dot.className = 'status-dot ' + (s.status || '')
    }
  } else {
    nameEl.textContent = 'SSH'
    if (subEl) subEl.textContent = store.state.profiles.length ? store.state.profiles.length + ' 连接' : ''
    if (dot) dot.className = 'status-dot'
  }
  updateFab()
}

// 多个分屏可共用同一主机。仅在最后一个会话断开时撤下在线标记，保留侧栏焦点和滚动位置。
function syncProfileRows() {
  const tree = $('tree')
  if (!tree) return
  const online = new Set()
  for (const session of sessions.values()) {
    if (session.status === 'connected') online.add(session.profileId)
  }
  const selected = store.state.ui.selectedProfileId
  for (const card of tree.querySelectorAll('[data-profile]')) {
    const id = card.dataset.profile
    const active = id === selected
    if (card.classList.contains('selected') !== active) {
      card.classList.toggle('selected', active)
      card.setAttribute('aria-pressed', String(active))
      if (active) tree.querySelector('.group-row.selected')?.classList.remove('selected')
    }
    const marker = card.querySelector('.profile-online')
    if (marker && marker.hidden === online.has(id)) {
      marker.hidden = !online.has(id)
      card.setAttribute('aria-description', marker.hidden ? '未连接' : '在线')
    }
  }
}

/* ========== FAB ========== */
export function updateFab() {
  const fab = $('fab')
  if (!fab) return
  const s = activeSession()
  const selected = store.state.ui.selectedProfileId
  const hasProfile = !!(selected && store.findProfile(selected)) || store.state.profiles.length > 0
  const canTerm = !!(
    (s && (s.status === 'connected' || s.status === 'connecting' || s.sessionId)) ||
    (selected && store.findProfile(selected)) ||
    (hasProfile && store.state.profiles.length)
  )
  const tips = window.EnestTips
  if (canTerm) {
    const label = '打开终端'
    if (tips) tips.setTip(fab, label)
    else {
      fab.title = label
      fab.setAttribute('aria-label', label)
    }
    fab.textContent = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'
    fab.dataset.mode = 'term'
  } else {
    const label = '新建连接'
    if (tips) tips.setTip(fab, label)
    else {
      fab.title = label
      fab.setAttribute('aria-label', label)
    }
    fab.textContent = '+'
    fab.dataset.mode = 'new'
  }
  // 左侧 rail 已有常驻「＋ 新建连接」：空闲态不重复呈现同一个入口，主操作位只在可进终端时出现。
  fab.hidden = !canTerm
}

/* ========== drawer body ========== */
export function renderRight() {
  const body = $('right-body')
  if (!body) return
  const tab = store.state.ui.rightTab || 'history'
  document.querySelectorAll('.drawer-tabs button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab)
    b.setAttribute('aria-selected', String(b.dataset.tab === tab))
  })
  const scopeEl = $('right-scope')
  if (scopeEl) {
    // kit upgradeSelects 已接管显示：原生 select 常驻隐藏，显隐切换作用在兄弟 .pk-select 包裹层
    // （kit 把包裹层插在 select 之后：insertAdjacentElement('afterend')，故不能用 closest）
    const next = scopeEl.nextElementSibling
    const scopeWrap = next?.classList?.contains('pk-select') ? next : null
    if (scopeWrap) scopeWrap.style.display = tab === 'history' ? '' : 'none'
    else scopeEl.style.display = tab === 'history' ? '' : 'none'
  }

  if (tab === 'snippets') {
    const query = isQuickSurface() ? '' : ($('right-search')?.value || '').trim().toLowerCase()
    const list = store.state.snippets
      .filter(
        (s) =>
          !query ||
          ((s.title || '') + ' ' + (s.command || '') + ' ' + (s.tags || []).join(''))
            .toLowerCase()
            .includes(query)
      )
      .sort(
        (a, b) =>
          (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.sort || 0) - (b.sort || 0)
      )
    body.innerHTML =
      snippetsListHtml(list, store.state.snippets.length && query)
  } else {
    const scope = store.state.ui.historyScope || 'current'
    const query = isQuickSurface() ? '' : ($('right-search')?.value || store.state.ui.historyQuery || '').trim()
    let list = store.state.history
    const pid = historyOwner(activeSession())
    if (scope === 'current' && pid) list = list.filter((h) => h.profileId === pid)
    const hasHistory = list.length > 0
    if (query) {
      const lower = query.toLowerCase()
      list = list.filter((h) => (h.command || '').toLowerCase().includes(lower))
    }
    body.innerHTML =
      historyListHtml(list, hasHistory, query)
  }
}

/* ========== center views ========== */
export function renderCenterTabs() {
  const tab = store.state.ui.centerTab || 'term'
  const chip = $('view-chip')
  const label = $('view-chip-label')
  $('panel-term').classList.toggle('active', tab === 'term')
  $('panel-metrics').classList.toggle('active', tab === 'metrics')
  $('panel-sftp').classList.toggle('active', tab === 'sftp')
  if (chip) {
    if (tab === 'term') {
      chip.hidden = true
    } else {
      chip.hidden = false
      if (label) label.textContent = tab === 'metrics' ? '监控' : 'SFTP'
    }
  }
  if (tab === 'term') {
    const s = activeSession()
    if (s?.term) s.term.fit && s.term.fit()
  }
  if (tab === 'metrics') renderMetrics()
  if (tab === 'sftp') renderSftp()
  store.setUi({ centerTab: tab })
}

/** 标签栏内拖动只改变顺序，分屏中的终端实例保持原位。 */
export function reorderSessionTabs(from, target) {
  if (from === target || !sessions.has(from) || !sessions.has(target)) return
  const order = [...sessions.keys()].filter(id => id !== from)
  order.splice(order.indexOf(target), 0, from)
  const values = order.map(id => sessions.get(id))
  sessions.clear()
  for (const session of values) sessions.set(session.tabId, session)
  chromeActions.orderPinnedTabs()
  chromeActions.persistWorkspace()
  renderSessionTabs()
}

export function renderSessionTabs() {
  const el = $('session-tabs')
  if (!el) return
  syncProfileRows()
  el.setAttribute('role', 'tablist'); el.setAttribute('aria-label', 'SSH 会话')
  const tabs = Array.from(sessions.values(), session => {
    const profile = store.findProfile(session.profileId)
    const local = session.kind === 'local'
    const title = sessionTitle(session, profile)
    const target = local ? '本机终端' : profile ? profile.username + '@' + profile.host : ''
    const details = [title, target, statusLabel(session.status)].filter(Boolean).join(' · ')
    const subtitle = session.status === 'connecting' ? '正在连接…' : target === title ? statusLabel(session.status) : target
    return { session, title, target: subtitle, details }
  })
  // 只切换会话时保留拖拽目标、键盘焦点和操作组，选中底色可直接过渡。
  const signature = JSON.stringify(tabs.map(({ session, title, target, details }) => [session.tabId, session.pinned, title, target, details]))
  if (previousTabList === signature && el.childElementCount) {
    for (const tab of el.querySelectorAll('[data-tab]')) {
      const active = tab.dataset.tab === state.activeSessionId
      if (active === tab.classList.contains('active')) continue
      tab.classList.toggle('active', active)
      tab.tabIndex = active ? 0 : -1
      tab.setAttribute('aria-selected', String(active))
      if (active) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    return
  }
  previousTabList = signature
  let html = tabs.map(({ session, title, target, details }) =>
    sessionTabHtml(session, title, details, state.activeSessionId, target)
  ).join('')
  // 分屏命令作用于活动会话：没有会话时不渲染，避免空态留下一条只有分屏按钮的空白条。
  if (sessions.size) html += sessionActionsHtml()
  // 无会话且没有总览的小窗保留新增终端入口。
  el.innerHTML = sessions.size
    ? html + '<button type="button" class="wb-add-terminal" data-add-terminal aria-label="新增终端" title="新增终端">＋</button>'
    : '<div class="wb-tabs-empty"><button type="button" class="wb-add-terminal wb-add-terminal-hero" data-add-terminal aria-label="新增终端" title="新增终端"><span class="wb-add-terminal-plus" aria-hidden="true">＋</span><span><strong>新建终端</strong><small>' + (canOpenLocal() ? '本机终端或远程连接' : '新建 SSH 连接') + '</small></span></button></div>'
  el.querySelectorAll('[data-tab]').forEach(tab => {
    tab.onkeydown = event => {
      if (event.target !== tab) return
      const tabs = [...el.querySelectorAll('[data-tab]')], index = tabs.indexOf(tab)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1
      if (next >= 0) {
        event.preventDefault()
        tabs[next].click()
        el.querySelector('[aria-selected="true"]')?.focus()
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        tab.click()
      }
    }
  })
  el.onclick = (ev) => {
    const add = ev.target.closest('[data-add-terminal]'); if (add) { showMenuFromEl(add,[...(canOpenLocal() ? [{ label:'新建本机终端', onAct:() => chromeActions.openLocal() }] : []),{ label:'新建 SSH 连接', onAct:() => chromeActions.openProfileForm(null) }]); return }
    const close = ev.target.closest('[data-close]')
    if (close) {
      void chromeActions.closeTab(close.dataset.close)
      return
    }
    const tab = ev.target.closest('[data-tab]')
    if (tab) {
      chromeActions.setActiveTab(tab.dataset.tab)
      store.setUi({ centerTab: 'term' })
      renderCenterTabs()
      if (document.querySelector('.workspace.has-overview')) window.SshWorkbenchBridge?.navigate('terminal')
      else window.SshWorkbenchBridge?.termFocus()
    }
  }
}

/* ========== completion（跟随终端输入，不单独命令框） ========== */
export function terminalCommand() {
  const s = activeSession()
  return s?.draft?.active ? s.draft.text : s?.term?.readCommand?.()?.text || ''
}

export function renderHintMeta() {
  const meta = $('hint-meta')
  if (!meta) return
  const cmd = terminalCommand()
  const s = activeSession()
  const profile = s ? store.findProfile(s.profileId) : null
  const danger = dict.matchDanger(cmd, profile?.env)
  const bits = []
  if (danger) bits.push('<span class="badge danger">' + escapeHtml(danger.reason) + '</span>')
  if (!state.hostSshReady && api.raw) bits.push('<span>功能未就绪</span>')
  if (s && s.status !== 'connected' && cmd.trim()) bits.push('<span>未连接</span>')
  meta.dataset.state = bits.length ? 'warning' : 'hint'
  if (s?.status === 'connected' && s.draft?.active) {
    if (s.draft.phase === 'slots') bits.push(`<span>${escapeHtml(s.draft.slotLabel)} · Enter 下一项 · Shift+Enter 上一项</span>`)
    if (s.draft.phase === 'review') bits.push('<span>可继续编辑 · Enter 执行</span>')
  }
  meta.innerHTML = bits.join(' ')
  meta.title = meta.textContent.replace(/\s+/g, ' ').trim()
}

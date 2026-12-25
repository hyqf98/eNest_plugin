/**
 * app/core.js — app 层的共享根：宿主句柄、会话表、可变状态、终端 IO 队列、基础工具、
 * 右键菜单、确认/输入对话框、主题偏好
 *
 * 本文件不 import 任何其他 app/* 模块；render / sessions / connections / handlers / boot 都依赖它。
 * 可变标量集中在 state 对象上（activeSessionId 等），sessions 是引用稳定的 Map，各模块直接读写。
 */
import { createLibrary } from '../packs/library.js'
import { sshIndexedView } from '../launch-index.js'

import { contextMenuHtml } from '../templates/context-menu.js'

export { envClass, escapeHtml, fmtRelTime, profileTitle, statusLabel } from '../services/display.js'

export const api = window.SshApi
export const store = window.SshStore
export const dict = window.SshDict
export const Term = window.SshTerm
export const $ = (id) => document.getElementById(id)

/* ========== 可变状态 ========== */
export const sessions = new Map()
export const state = {
  activeSessionId: null,
  terminalTree: null,
  // 小窗临时聚焦其他标签时保留主窗中原本的活动分区。
  paneFocusId: null,
  completionController: null,
  hostSshReady: false,
  followShellTheme: true,
  defaultConsidered: false,
  defaultPending: false,
  localSequence: 0,
  ctxCloseHandler: null,
  ctxReturnFocus: null,
  ctxAnchor: null,
  ctxBookmark: null,
  /** 连接表单当前编辑的档案 id（null = 新建）；profile-form 与 jump-form 共用，排除"把自己当跳板" */
  formProfileId: null,
}

/* ========== utils ========== */
export function toast(msg, type) {
  api.toast(msg, type)
}
export function err(e) {
  return api.errMessage(e)
}
export function isPerm(e) {
  return String(err(e)).includes('permission denied')
}

/* ========== 本机终端与终端 IO 队列 ========== */
export const canOpenLocal = () => /Mac/.test(navigator.platform) && !!api.raw?.backend
export const localCall = (method, ...args) => api.raw.backend.call(`local.${method}`, args)
export const foreground = () => sshIndexedView.isForeground() && !document.hidden
const pendingSizes = new Map()
export const terminalWrite = (id, data) => {
  const write=()=>{if (!id.startsWith('local:')) return api.sshWrite(id,data);if(!foreground())throw Error('本机终端不在前台');return localCall('write',id,data)}
  return (pendingSizes.get(id)?.done||Promise.resolve()).then(write)
}
export const terminalResize = (id,cols,rows) => {
  let sizeState=pendingSizes.get(id);if(sizeState){sizeState.next=[cols,rows];return sizeState.done}
  sizeState={next:[cols,rows]};pendingSizes.set(id,sizeState)
  sizeState.done=(async()=>{try{while(sizeState.next){const size=sizeState.next;sizeState.next=null;if(id.startsWith('local:'))await localCall('resize',id,...size);else await api.sshResize(id,...size)}}finally{pendingSizes.delete(id)}})();return sizeState.done
}
export const terminalClose = id => id.startsWith('local:') ? localCall('close',id) : api.sshDisconnect(id)
export const library = createLibrary({ storage:api.raw?.storage, changed:() => window.dispatchEvent(new Event('ssh-completion-settings-change')) })
export const historyOwner = session => session?.kind === 'local' ? 'local:mac' : session?.profileId
export const remoteSession = () => activeSession()?.kind === 'local' ? null : activeSession()
export const activeSession = () => sessions.get(state.activeSessionId) || null
export const isQuickSurface = () => document.documentElement.dataset.launchMode === 'quick'
export const sidebarSearch = () => isQuickSurface() ? '' : (store.state.ui.search || '').trim()
export const matchesSidebarFilters = profile => store.matchesFilters(profile, { search: sidebarSearch() })

/* ========== context menu ========== */
export function closeContextMenu(restoreFocus = false) {
  const menu = $('ctx-menu')
  state.ctxAnchor?.setAttribute('aria-expanded', 'false'); state.ctxAnchor = null
  if (menu) {
    menu.classList.remove('show')
    menu.hidden = true
    menu.innerHTML = ''
  }
  if (state.ctxCloseHandler) {
    document.removeEventListener('click', state.ctxCloseHandler, true)
    document.removeEventListener('keydown', state.ctxCloseHandler, true)
    document.removeEventListener('contextmenu', state.ctxCloseHandler, true)
    state.ctxCloseHandler = null
  }
  if (restoreFocus && state.ctxReturnFocus?.isConnected) { if(state.ctxBookmark){if(state.ctxBookmark.owner===activeSession())state.ctxBookmark.owner.draft.focus(state.ctxBookmark.selection)} else state.ctxReturnFocus.focus({preventScroll:true}) }
  state.ctxBookmark=null;state.ctxReturnFocus=null
}

export function showContextMenu(x, y, items, anchor = null) {
  const menu = $('ctx-menu')
  if (!menu || !items || !items.length) return
  closeContextMenu()
  state.ctxAnchor = anchor; state.ctxAnchor?.setAttribute('aria-expanded', 'true')
  state.ctxReturnFocus = document.activeElement
  if(state.ctxReturnFocus?.closest('.ssh-inline-draft')&&activeSession()?.draft?.active)state.ctxBookmark={owner:activeSession(),selection:activeSession().draft.rememberSelection()}

  const html = contextMenuHtml(items)
  menu.innerHTML = html
  menu.hidden = false
  menu.classList.add('show')

  const vw = window.innerWidth
  const vh = window.innerHeight
  menu.style.left = '0px'
  menu.style.top = '0px'
  const left = Math.max(8,Math.min(x,vw-menu.offsetWidth-8)), top = Math.max(8,Math.min(y,vh-menu.offsetHeight-8))
  menu.style.left = left + 'px'
  menu.style.top = top + 'px'
  menu.onkeydown = event => {
    const buttons = [...menu.querySelectorAll('[role="menuitem"]:not(:disabled)')], index = buttons.indexOf(document.activeElement)
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeContextMenu(true); return }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? (index + 1) % buttons.length : event.key === 'ArrowUp' ? (index + buttons.length - 1) % buttons.length : -1
    if (next >= 0) { event.preventDefault(); buttons[next]?.focus() }
  }
  menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus()

  menu.onclick = (ev) => {
    const btn = ev.target.closest('.ctx-item')
    if (!btn || btn.disabled) return
    const item = items[Number(btn.dataset.idx)]
    closeContextMenu(true)
    if (item && typeof item.onAct === 'function') Promise.resolve().then(item.onAct).catch(error=>toast(err(error),'error'))
  }

  state.ctxCloseHandler = (ev) => {
    if (menu.contains(ev.target) || ev.type === 'click' && state.ctxAnchor?.contains(ev.target)) return
    closeContextMenu()
  }
  const listener=state.ctxCloseHandler
  setTimeout(() => {
    if(state.ctxCloseHandler!==listener)return
    document.addEventListener('click', state.ctxCloseHandler, true)
    document.addEventListener('keydown', state.ctxCloseHandler, true)
    document.addEventListener('contextmenu', state.ctxCloseHandler, true)
  }, 0)
}

export function showMenuFromEl(el, items) {
  if (!el) return
  const r = el.getBoundingClientRect()
  showContextMenu(r.left, r.bottom + 4, items)
}

export function bindCtx(el, builder) {
  if (!el) return
  el.oncontextmenu = (ev) => {
    const items = typeof builder === 'function' ? builder(ev) : builder
    if (!items || !items.length) return
    ev.preventDefault()
    ev.stopPropagation()
    showContextMenu(ev.clientX, ev.clientY, items)
  }
}

/* ========== dialogs ========== */
export function confirmDialog(message, opts) {
  return new Promise((resolve) => {
    const root = $('confirm-root')
    const title = $('confirm-title')
    const body = $('confirm-body')
    const ok = $('confirm-ok')
    const cancel = $('confirm-cancel')
    title.textContent = (opts && opts.title) || '确认'
    body.textContent = message
    ok.textContent = (opts && opts.okText) || '确定'
    cancel.textContent = (opts && opts.cancelText) || '取消'
    ok.className = 'btn ' + ((opts && opts.danger) ? 'danger' : 'primary')
    const done = (v) => {
      root.classList.remove('show')
      ok.onclick = null
      cancel.onclick = null
      document.removeEventListener('keydown', onKey, true)
      resolve(v)
    }
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        done(false)
      }
    }
    ok.onclick = () => done(true)
    cancel.onclick = () => done(false)
    document.addEventListener('keydown', onKey, true)
    root.classList.add('show')
  })
}

export function promptDialog(title, placeholder, initial, opts) {
  return new Promise((resolve) => {
    const root = $('prompt-root')
    const returnFocus = document.activeElement
    const titleEl = $('prompt-title')
    titleEl.textContent = title
    const input = $('prompt-input')
    input.placeholder = placeholder || ''
    input.value = initial || ''
    // 可访问性：输入框语义跟随弹窗标题；密码场景掩码显示
    input.setAttribute('aria-label', title)
    const secret = !!(opts && opts.secret)
    input.type = secret ? 'password' : 'text'
    if (secret) input.setAttribute('autocomplete', 'off')
    else input.removeAttribute('autocomplete')
    const note = $('prompt-note')
    if (note) note.textContent = (opts && opts.note) || ''
    const done = (v) => {
      root.classList.remove('show')
      $('prompt-ok').onclick = null
      $('prompt-cancel').onclick = null
      root.onkeydown = null
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
      resolve(v)
    }
    $('prompt-ok').onclick = () => done(input.value)
    $('prompt-cancel').onclick = () => done(null)
    root.classList.add('show')
    root.onkeydown = event => {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape') { event.preventDefault(); done(null) }
      if (event.key === 'Enter' && event.target === input) { event.preventDefault(); done(input.value) }
    }
    input.focus()
  })
}

export async function downloadJson(filename, data) {
  try {
    const text = JSON.stringify(data, null, 2)
    if (api.raw?.shell?.saveTextFile) return !!(await api.raw.shell.saveTextFile({ defaultName: filename, content: text }))?.ok
    const blob = new Blob([text], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    return true
  } catch (e) {
    toast('下载失败：' + err(e), 'error')
    return false
  }
}

/* ========== theme ========== */
let onThemeChange = () => {}
export const setThemeListener = fn => { onThemeChange = fn }

export async function registerPluginSettings() {
  // 插件内自存（storage KV），不再注册壳设置页；旧值来自宿主 settings 的单向迁移
  let stored = null
  try { stored = await api.storageGet('ssh.prefs.v1', null) } catch { stored = null }
  if (!stored || typeof stored !== 'object') {
    const legacy = await api.settingsGet('followShellTheme', undefined)
    stored = { followShellTheme: legacy === undefined || legacy === null ? true : (legacy !== false && legacy !== 'false' && legacy !== 0) }
    try { await api.storageSet('ssh.prefs.v1', stored) } catch { /* 下次启动重试 */ }
  }
  state.followShellTheme = stored.followShellTheme !== false
  return state.followShellTheme
}

export async function persistFollowShellTheme(next) {
  state.followShellTheme = next !== false
  let prefs = null
  try { prefs = await api.storageGet('ssh.prefs.v1', null) } catch { prefs = null }
  try { await api.storageSet('ssh.prefs.v1', { ...(prefs && typeof prefs === 'object' ? prefs : {}), followShellTheme: state.followShellTheme }) } catch { /* ignore */ }
  await api.initTheme(onThemeChange, { followShellTheme: state.followShellTheme })
  onThemeChange()
}

export async function initPluginTheme() {
  const follow = await registerPluginSettings()
  await api.initTheme(onThemeChange, { followShellTheme: follow })
}

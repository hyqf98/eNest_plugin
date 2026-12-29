/**
 * dom.js — DOM 助手：表单行 / 折叠说明 / 搜索框 / 空态 / 概览备注 / 能力门禁 / 右键菜单
 * 只依赖 document 与 el()，不碰 enest。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'
import { el } from './el.js'
import { svgFilled } from '../icons.js'

export { escapeHtml, el }

/** 刷新期间复用同一条进度轨道，待数据返回后由页面移除或隐藏。 */
export function loadingBar(label) {
  return el('div', { class: 'enest-progress', role: 'progressbar', 'aria-label': label, 'data-indeterminate': 'true' })
}

export function runner() {
  return el('span', { class: 'enest-runner', 'aria-hidden': 'true' })
}

let fieldSequence = 0
export function fieldRow(label, control) {
  const id = control.id || `mw-form-field-${++fieldSequence}`
  control.id = id
  const labelable = control.matches('button, input, select, textarea')
  const caption = labelable ? el('label', { for: id }, label) : el('span', { id: `${id}-label`, class: 'form-label' }, label)
  if (!labelable) {
    control.setAttribute('role', 'group')
    control.setAttribute('aria-labelledby', caption.id)
  }
  return el('div', { class: 'form-row' }, [caption, control])
}

export function helpDisclosure(label, content) {
  return el('details', { class: 'mw-disclosure' }, [el('summary', {}, label), el('div', { class: 'mw-disclosure-body' }, content)])
}

export function searchField(input) {
  return el('div', { class: 'search' }, [
    el('span', { class: 'mw-search-icon', 'aria-hidden': 'true' }), input
  ])
}

export function overviewNotes(overview) {
  const notes = Array.isArray(overview?.notes) ? overview.notes.filter(Boolean).map(String) : []
  if (!notes.length) return null
  const isProbeError = note => note.startsWith('EMQX 探测失败：')
  const errors = notes.filter(isProbeError)
  const coverage = notes.filter(note => !isProbeError(note))
  return el('div', { class: 'mw-view-notes' }, [
    ...errors.map(note => el('p', { class: 'request-status', 'data-state': 'error', role: 'status' }, note)),
    coverage.length ? helpDisclosure('采集范围', el('ul', {}, coverage.map(note => el('li', {}, note)))) : null
  ])
}

/** 有业务图标时替代默认空态图标，标题、提示和操作沿中线排列。 */
export function emptyState(title, { hint, action, icon, ...attrs } = {}) {
  return el('div', { class: 'pk-empty-state', role: action ? undefined : 'status', ...attrs }, [
    icon ? el('div', { class: 'mw-empty-icon pk-empty-icon', 'aria-hidden': 'true', html: svgFilled(icon) }) : null,
    el('p', { class: 'pk-empty-title' }, title),
    hint ? el('p', { class: 'pk-empty-hint' }, hint) : null,
    action
  ])
}

/* —— 能力门禁：caps[key] = { state, reason } —— */
export function gate(caps, key) {
  const cap = caps?.[key]
  if (!cap || cap.state === 'available') return { enabled: true }
  return { enabled: false, reason: cap.reason || '当前中间件/实例不支持此能力' }
}
export function capTitle(caps, key, fallback) {
  const g = gate(caps, key)
  return g.enabled ? (fallback ?? '') : g.reason
}

/* —— 右键菜单 ——
 * items: [{ label, icon?, danger?, disabled?, onClick }] 或 'hr'
 * 挂载点固定为 #ctx-root（index.html 提供）。
 */
let closeCurrentMenu = null
export function closeContextMenu(restoreFocus = true) { closeCurrentMenu?.(undefined, restoreFocus) }
export function showContextMenu(x, y, items) {
  closeCurrentMenu?.()
  const previousFocus = document.activeElement
  const root = document.getElementById('ctx-root')
  root.innerHTML = ''
  const menu = el('div', { class: 'ctxmenu', role: 'menu', 'aria-label': '便捷操作' })
  for (const item of items) {
    if (item === 'hr') { menu.appendChild(el('hr')); continue }
    menu.appendChild(el('button', {
      class: `mi ${item.danger ? 'danger' : ''}`, role: 'menuitem',
      disabled: item.disabled ? '' : undefined,
      title: item.disabled ? item.reason ?? '不可用' : undefined,
      onclick: () => { hide(); if (!item.disabled) item.onClick?.() }
    }, `${item.icon ? item.icon + ' ' : ''}${item.label}`))
  }
  root.appendChild(menu)
  const rect = menu.getBoundingClientRect()
  menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 8)}px`
  menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 8)}px`
  const onKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hide(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')]
    let index = buttons.indexOf(document.activeElement)
    index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    event.preventDefault(); buttons[index]?.focus()
  }
  menu.addEventListener('keydown', onKey)
  function hide(e, restoreFocus = true) {
    if (e && menu.contains(e.target)) return
    root.innerHTML = ''
    document.removeEventListener('mousedown', hide)
    window.removeEventListener('blur', hide)
    menu.removeEventListener('keydown', onKey)
    closeCurrentMenu = null
    if (restoreFocus && !e && previousFocus?.isConnected) previousFocus.focus()
  }
  closeCurrentMenu = hide
  menu.querySelector('button:not(:disabled)')?.focus()
  setTimeout(() => { if (menu.isConnected) document.addEventListener('mousedown', hide) }, 0)
  window.addEventListener('blur', hide)
}

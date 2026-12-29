/** 工作台首页卡片。业务状态由插件维护，放大视图只跟随原卡的可见结果。 */
import { pkIcon } from './icons.js'
import { createDialog, escapeHtml as esc } from './workbench.js'
import { bindReadings } from './dashboard-charts.js'
export { gauge, heatmap, trendChart } from './dashboard-charts.js'

const actions = { connecting: 'spinner', retry: 'refresh', expand: 'fullscreen', add: 'plus', market: 'grid' }
const plug = '<path d="M8 3v5m8-5v5M4 8h16M6 8v4a6 6 0 0 0 12 0V8m-6 10v3"/>'
const arrow = '<path d="M4 12h16m-7-7 7 7-7 7"/>'

export function dashButton(action, label) {
  const icon = actions[action] ? pkIcon(actions[action]) :
    `<svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.85" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${action === 'open' ? arrow : plug}</svg>`
  const state = action === 'connecting' ? 'disabled aria-busy="true"' : action === 'expand' ? 'aria-haspopup="dialog"' : ''
  return `<button type="button" class="dash-action" data-dash-action="${esc(action)}" aria-label="${esc(label)}" title="${esc(label)}" ${state}>${icon}</button>`
}

// 首次使用时用静态设备轮廓提示连接类型，空数据不画曲线和读数。
function illustration(kind) {
  const shapes = {
    db: '<ellipse cx="120" cy="48" rx="41" ry="15"/><path d="M79 48v66a41 15 0 0 0 82 0V48M79 70a41 15 0 0 0 82 0M79 92a41 15 0 0 0 82 0"/><path class="dash-rim" d="M92 72h3m-3 22h3m-3 21h3"/>',
    ssh: '<rect x="69" y="40" width="102" height="80" rx="12"/><path d="M69 60h102M80 50h2m6 0h2m6 0h2"/><path class="dash-rim" d="m90 77 12 11-12 11m25 0h20"/>',
    mw: '<path d="M120 31 166 57 120 83 74 57ZM74 80l46 26 46-26M74 103l46 26 46-26"/><path class="dash-rim" d="M105 57h30m-8-7 8 7-8 7"/>'
  }
  return `<svg class="dash-illustration" aria-hidden="true" viewBox="0 0 240 160" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
    <g opacity=".35"><path d="M0 66h28l16 16h20m110-14h30l17-17h19M24 115h15l14-14h10m113-6h16l14 14h28"/><circle cx="28" cy="66" r="3"/><circle cx="205" cy="109" r="3"/></g>
    <g stroke-width="2">${shapes[kind]}</g></svg>`
}

export function dashEmpty(kind, title, detail, action = 'add', label = '新建连接') {
  return `<section class="dash-card dash-hero dash-empty">${illustration(kind)}
    <div><h2>${esc(title)}</h2><p>${esc(detail)}</p></div>${dashButton(action, label)}</section>`
}

function cardFor(root, key, scope) {
  return [...root.querySelectorAll('[data-dash-key]')].find(node =>
    node.dataset.dashKey === key && node.dataset.dashScope === scope)
}

// 弹框标题栏已经给出图名和数据来源，正文只保留读数与图形。
function copyChart(card) {
  const copy = card.cloneNode(true)
  copy.querySelector(':scope > .dash-title')?.remove()
  copy.querySelectorAll('button, [data-dash-action]').forEach(node => node.remove())
  copy.querySelectorAll('.dash-readout, .dash-cursor').forEach(node => { node.hidden = true })
  copy.querySelectorAll('.is-reading').forEach(node => node.classList.remove('is-reading'))
  copy.removeAttribute('id')
  copy.removeAttribute('tabindex')
  return copy
}

function motion(dialog, source, reverse) {
  if (!source || !dialog.animate || document.documentElement.dataset.anim === 'low' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const box = dialog.getBoundingClientRect(), origin = source.getBoundingClientRect()
  if (!box.width || !box.height || !origin.width) return
  const x = origin.left - box.left + (origin.width - box.width) / 2
  const y = origin.top - box.top + (origin.height - box.height) / 2
  const scale = Math.min(1, Math.max(.3, origin.width / box.width, origin.height / box.height))
  const frames = [
    { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 0 },
    { transform: 'none', opacity: 1 }
  ]
  return dialog.animate(reverse ? frames.reverse() : frames, { duration: reverse ? 140 : 180, easing: 'cubic-bezier(.24,.76,.26,1)' })
}

function expand(root, card, onDismiss) {
  const { dashKey: key, dashScope: scope, dashTitle: title } = card.dataset
  const source = () => cardFor(root, key, scope)
  const theme = [...card.closest('.dash').classList].filter(name => ['dash-db', 'dash-ssh', 'dash-mw'].includes(name))
  const controls = new AbortController()
  let leaving = false, observer
  const { dialog, body, close } = createDialog({
    title, className: 'dash-dialog',
    onClose() {
      observer?.disconnect()
      controls.abort()
      onDismiss()
      if (!root.isConnected || root.closest('[hidden], [inert]') || document.querySelector('dialog:modal')) return
      const button = source()?.querySelector('[data-dash-action="expand"]')
      if (button) button.focus({ preventScroll: true })
      else root.querySelector('button:not(:disabled), [tabindex="0"]')?.focus({ preventScroll: true })
    }
  })
  body.classList.add('dash', ...theme)
  const closeButton = dialog.querySelector('[data-dialog-close]')
  closeButton.innerHTML = pkIcon('close')
  closeButton.title = '关闭'
  closeButton.focus()
  bindReadings(body, controls.signal)
  const paint = next => {
    const current = document.activeElement
    const old = [...body.querySelectorAll('[role="slider"]')].indexOf(current)
    const offset = body.scrollTop
    body.replaceChildren(copyChart(next))
    body.scrollTop = offset
    if (old >= 0) {
      const updated = body.querySelectorAll('[role="slider"]')[old]
      if (updated) updated.setAttribute('aria-valuenow', Math.min(Number(current.getAttribute('aria-valuenow')), Number(updated.getAttribute('aria-valuemax'))))
      ;(updated || closeButton).focus({ preventScroll: true })
    }
  }
  paint(card)
  const opening = motion(dialog, card, false)
  const dismiss = () => {
    if (leaving) return
    leaving = true
    observer.disconnect()
    opening?.cancel()
    const animation = motion(dialog, source(), true)
    if (animation) void animation.finished.then(close, close)
    else close()
  }
  closeButton.addEventListener('click', event => {
    event.stopImmediatePropagation()
    dismiss()
  }, { capture: true })
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss() })
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss()
  })
  // 观察原数据图而非另起轮询。切换到其他会话后，旧弹框只保留最后一次有效读数。
  observer = new MutationObserver(changes => {
    const next = source()
    if (!next || !next.querySelector('[data-dash-action="expand"]')) {
      observer.disconnect()
      body.classList.add('dash-paused')
      const note = document.createElement('p')
      note.className = 'dash-meta'
      note.textContent = '更新已停止 · ' + (card.dataset.dashTime || '保留上次读数')
      body.prepend(note)
    } else if (next !== card || changes.some(change => next.contains(change.target))) {
      if (next !== card && next.isEqualNode(card)) { card = next; return }
      paint(next)
      card = next
    }
  })
  observer.observe(root, { childList: true, subtree: true, characterData: true })
  return close
}

export function bindDashboard(root) {
  const controller = new AbortController()
  let closeDetail
  root.classList.remove('dash-paused')
  bindReadings(root, controller.signal)
  root.addEventListener('click', event => {
    const button = event.target.closest?.('[data-dash-action]')
    if (!button) return
    if (event.detail > 1) {
      event.stopImmediatePropagation()
      return
    }
    if (button.dataset.dashAction !== 'expand' || closeDetail) return
    const card = button.closest('[data-dash-key]')
    if (!card) return
    event.stopPropagation()
    closeDetail = expand(root, card, () => { closeDetail = null })
  }, { capture: true, signal: controller.signal })
  return () => {
    controller.abort()
    root.classList.add('dash-paused')
    closeDetail?.()
  }
}

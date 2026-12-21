/**
 * 非阻断侧滑面板：完整工作台里贴近触发位置显示预览、筛选和字段详情，
 * Quick 小窗继续使用原生模态对话框，保持现有紧凑交互。
 */
import { createDialog } from '@enest/plugin-kit/workbench'

const openPanels = []

function prefersReducedMotion() {
  return document.documentElement.dataset.anim === 'low'
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function isQuickSurface() {
  return document.querySelector('#app')?.dataset.surface === 'quick'
}

function escapeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character])
}

function focusTarget(panel) {
  const body = panel.querySelector('.wb-dialog-body') || panel
  const target = body.querySelector('[data-autofocus], select, input, textarea, button, [tabindex="0"]')
    || panel.querySelector('[data-dialog-close]')
  ;(target || panel).focus({ preventScroll: true })
}

export function createSideSheet({ title, content = '', className = '', onClose, returnFocus } = {}) {
  const previousFocus = returnFocus instanceof HTMLElement ? returnFocus : document.activeElement
  const panel = document.createElement('aside')
  panel.className = `db-side-sheet ${className}`.trim()
  panel.tabIndex = -1
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'false')
  panel.setAttribute('aria-label', title || '详情')
  panel.innerHTML = `<header class="wb-dialog-head"><strong>${escapeText(title || '详情')}</strong><button type="button" data-dialog-close aria-label="关闭">×</button></header><div class="wb-dialog-body"></div>`
  const body = panel.querySelector('.wb-dialog-body')
  body.innerHTML = content
  document.body.append(panel)
  openPanels.push(panel)

  let closed = false
  let finishTimer = 0
  const finish = () => {
    if (!panel.isConnected) return
    const index = openPanels.indexOf(panel)
    if (index >= 0) openPanels.splice(index, 1)
    panel.remove()
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected && !previousFocus.closest('[hidden], [inert]')) {
      previousFocus.focus({ preventScroll: true })
    }
    onClose?.()
  }
  const close = () => {
    if (closed) return
    closed = true
    document.removeEventListener('keydown', onKeydown, true)
    if (prefersReducedMotion()) { finish(); return }
    panel.classList.add('is-leaving')
    finishTimer = window.setTimeout(finish, 220)
  }
  const onKeydown = (event) => {
    if (event.key !== 'Escape' || openPanels.at(-1) !== panel) return
    if (document.querySelector('dialog[open], .ctx-menu, .db-column-popover')) return
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }
  panel.querySelector('[data-dialog-close]')?.addEventListener('click', close)
  panel.addEventListener('animationend', (event) => {
    if (closed && event.target === panel && event.animationName === 'dbSideSheetOut') {
      window.clearTimeout(finishTimer)
      finish()
    }
  })
  document.addEventListener('keydown', onKeydown, true)
  queueMicrotask(() => { if (!closed) focusTarget(panel) })
  return { panel, dialog: panel, body, close, isModal: false }
}

/**
 * 桌面壳使用非阻断侧滑面；Quick 仍用原生 dialog 获得紧凑布局和系统焦点约束。
 * 两种实现的返回结构一致，调用方只操作 body / close / dialog。
 */
export function openAdaptivePanel({ title, content = '', className = '', quickClassName, onClose, returnFocus } = {}) {
  if (isQuickSurface()) {
    const modal = createDialog({ title, content, className: quickClassName ?? className, onClose })
    return { panel: modal.dialog, dialog: modal.dialog, body: modal.body, close: modal.close, isModal: true }
  }
  const sheet = createSideSheet({ title, content, className: `wb-side-sheet ${className}`.trim(), onClose, returnFocus })
  return sheet
}

export function closeSideSheets() {
  for (const panel of [...openPanels].reverse()) {
    panel.querySelector('[data-dialog-close]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }
}

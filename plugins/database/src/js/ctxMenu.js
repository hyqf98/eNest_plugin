/**
 * ctxMenu.js — 自定义右键菜单：图标、二级子菜单、键盘导航、Esc / 点击外部关闭。
 *
 * 菜单项写法：
 *   'sep'                                  分隔线
 *   [key, label, { icon, danger }]         普通项
 *   { label, icon, children: [...] }       子菜单，悬停或右方向键展开
 */
import { rt } from './runtime.js'
import { svg } from './icons.js'

let activeMenu = null
let activeCleanup = null
let returnFocus = null

export function closeCtxMenu({ restoreFocus = true } = {}) {
  const menu = activeMenu, target = returnFocus
  const ownedFocus = menu?.contains(document.activeElement) || document.activeElement === document.body
  activeMenu = null
  returnFocus = null
  const cleanup = activeCleanup
  activeCleanup = null
  cleanup?.()
  menu?.remove()
  if (restoreFocus && ownedFocus && target?.isConnected) target.focus({ preventScroll: true })
}

export function openCtxMenu(ev, items, onPick) {
  closeCtxMenu()
  const trigger = ev.target?.closest?.('button, [href], input, select, textarea, [tabindex]')
  returnFocus = trigger || document.activeElement
  const menu = document.createElement('div')
  menu.className = 'ctx-menu'
  menu.setAttribute('role', 'menu')
  menu.tabIndex = -1
  menu.innerHTML = (items || []).map(normalizeItem).map(renderItem).join('')

  document.body.appendChild(menu)
  const rect = menu.getBoundingClientRect()
  const x = Math.min(ev.clientX || 0, window.innerWidth - rect.width - 8)
  const y = Math.min(ev.clientY || 0, window.innerHeight - rect.height - 8)
  menu.style.left = `${Math.max(4, x)}px`
  menu.style.top = `${Math.max(4, y)}px`
  activeMenu = menu

  bindSubmenus(menu)
  const buttons = [...menu.querySelectorAll('button[role=menuitem]')]
  const choices = scope => [...scope.querySelectorAll(':scope > button, :scope > .ctx-branch > button')].filter(button => !button.disabled)
  const focusItem = (index) => {
    const target = choices(menu)[index] || menu
    buttons.forEach((button) => { button.tabIndex = button === target ? 0 : -1 })
    target.focus({ preventScroll: true })
  }

  const onDocPointer = (event) => {
    if (!menu.contains(event.target)) closeCtxMenu({ restoreFocus: false })
  }
  const onKey = (event) => {
    if (activeMenu !== menu) return
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); closeCtxMenu(); return
    }
    if (!menu.contains(event.target)) return
    if (event.key === 'Tab') { closeCtxMenu(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    // 子菜单内的上下键只在自己面板里循环，不跳回主菜单
    const scope = event.target.closest('.ctx-submenu') || menu
    const scoped = choices(scope)
    if (!scoped.length) return
    const at = scoped.indexOf(document.activeElement)
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? scoped.length - 1
      : event.key === 'ArrowDown' ? (at + 1) % scoped.length
      : (at - 1 + scoped.length) % scoped.length
    scoped[next].focus()
  }
  const pointerTimer = setTimeout(() => {
    if (activeMenu === menu) document.addEventListener('pointerdown', onDocPointer, true)
  }, 0)
  document.addEventListener('keydown', onKey, true)
  activeCleanup = () => {
    clearTimeout(pointerTimer)
    document.removeEventListener('pointerdown', onDocPointer, true)
    document.removeEventListener('keydown', onKey, true)
  }

  for (const button of buttons) {
    button.addEventListener('focus', () => {
      buttons.forEach((item) => { item.tabIndex = item === button ? 0 : -1 })
    })
    if (!button.hasAttribute('data-k')) continue
    button.addEventListener('click', () => {
      const key = button.dataset.k
      closeCtxMenu()
      Promise.resolve().then(() => onPick?.(key)).catch((error) => {
        const message = error?.message || String(error)
        if (typeof rt.ui.showLocalToast === 'function') rt.ui.showLocalToast(error, 'error', '操作失败，请重试。')
        else document.dispatchEvent(new CustomEvent('database-action-error', { detail: { message, error } }))
      })
    })
  }
  focusItem(0)
  queueMicrotask(() => {
    if (activeMenu === menu && (document.activeElement === document.body || document.activeElement === menu
      || buttons.includes(document.activeElement) && document.activeElement.disabled)) focusItem(0)
  })
  return menu
}

function normalizeItem(item) {
  if (item === 'sep' || item?.sep) return { sep: true }
  if (Array.isArray(item)) {
    const options = item[2] && typeof item[2] === 'object' ? item[2] : {}
    return { key: item[0], label: item[1], icon: options.icon || '', danger: !!options.danger }
  }
  return {
    key: item.key, label: item.label, icon: item.icon || '', danger: !!item.danger,
    children: Array.isArray(item.children) ? item.children.map(normalizeItem) : null
  }
}

function renderItem(item) {
  if (item.sep) return '<div class="menu-sep" role="separator"></div>'
  const icon = item.icon ? `<span class="ctx-menu-icon">${svg(item.icon)}</span>` : '<span class="ctx-menu-icon ctx-menu-icon--empty"></span>'
  if (item.children) {
    return `<div class="ctx-branch" data-submenu><button type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false" tabindex="-1">${icon}<span class="ctx-menu-label">${escapeHtml(item.label)}</span><span class="ctx-menu-arrow">${svg('chevron')}</span></button><div class="ctx-submenu" role="menu">${item.children.map(renderItem).join('')}</div></div>`
  }
  return `<button type="button" role="menuitem" tabindex="-1" data-k="${escapeHtml(item.key)}" class="${item.danger ? 'danger' : ''}" title="${escapeHtml(item.label)}">${icon}<span class="ctx-menu-label">${escapeHtml(item.label)}</span></button>`
}

/** 子菜单：悬停展开、移开收起；右侧放不下就翻到左边。 */
function bindSubmenus(menu) {
  for (const branch of menu.querySelectorAll('.ctx-branch')) {
    const trigger = branch.querySelector(':scope > button')
    const panel = branch.querySelector(':scope > .ctx-submenu')
    if (!trigger || !panel) continue
    let timer = 0
    const open = () => {
      clearTimeout(timer)
      for (const other of menu.querySelectorAll('.ctx-branch.open')) {
        if (other === branch || other.contains(branch)) continue
        other.classList.remove('open')
        other.querySelector(':scope > button')?.setAttribute('aria-expanded', 'false')
      }
      branch.classList.add('open')
      trigger.setAttribute('aria-expanded', 'true')
      branch.classList.remove('flip')
      panel.style.removeProperty('top')
      const rect = panel.getBoundingClientRect()
      branch.classList.toggle('flip', rect.right > window.innerWidth - 8)
      if (rect.bottom > window.innerHeight - 6) {
        panel.style.top = (window.innerHeight - 6 - rect.height - branch.getBoundingClientRect().top) + 'px'
      }
    }
    const close = () => {
      clearTimeout(timer)
      branch.classList.remove('open')
      trigger.setAttribute('aria-expanded', 'false')
    }
    branch.addEventListener('pointerenter', open)
    branch.addEventListener('pointerleave', () => { timer = setTimeout(() => { if (!panel.contains(document.activeElement)) close() }, 200) })
    branch.addEventListener('focusout', event => { if (!branch.contains(event.relatedTarget)) close() })
    trigger.addEventListener('click', (event) => {
      event.stopPropagation()
      // 悬停已经展开了，点击只需保持展开；toggle 会让单击看起来像没反应
      open()
    })
    trigger.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight') return
      event.preventDefault(); event.stopPropagation()
      open()
      panel.querySelector('button:not(:disabled)')?.focus()
    })
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft') return
      event.preventDefault(); event.stopPropagation()
      close()
      trigger.focus()
    })
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

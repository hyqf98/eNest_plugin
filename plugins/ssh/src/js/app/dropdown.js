/**
 * app/dropdown.js — 挂在 body 的自绘下拉（分组 / 跳板 / 颜色等复杂选择）与 kit 原生 select 升级的标签同步
 *
 * 原生 select 由 plugin-kit upgradeSelects 统一升级；kit 隐藏原生控件并生成 .pk-select 触发器，
 * .value 写入与 change 事件契约不变。动态写 value 后调 syncSelectLabels() 同步选中标签。
 */
import { $, store, toast, promptDialog } from './core.js'
import { renderLeft } from './render-tree.js'
import { dropdownOptionsHtml } from '../templates/dropdown.js'

export const GROUP_NEW_SENTINEL = '__new_group__'
export const JUMP_MANUAL_SENTINEL = '__manual_jump__'

let activeDropdown = null

export function closeDropdown() {
  if (!activeDropdown) return
  try {
    activeDropdown.el.remove()
  } catch {
    /* ignore */
  }
  activeDropdown.trigger?.classList.remove('open')
  activeDropdown.trigger?.setAttribute('aria-expanded', 'false')
  activeDropdown = null
}

export function openDropdown(trigger, items, onSelect, currentValue) {
  if (!trigger) return
  if (activeDropdown && activeDropdown.trigger === trigger) {
    closeDropdown()
    return
  }
  closeDropdown()
  const el = document.createElement('div')
  el.className = 'cs-dropdown'
  el.setAttribute('role', 'listbox')
  if (!items.length) {
    el.innerHTML = '<div class="cs-option cs-empty">暂无选项</div>'
  } else {
    el.innerHTML = dropdownOptionsHtml(items, currentValue)
  }
  document.body.appendChild(el)
  const rect = trigger.getBoundingClientRect()
  const panelW = Math.max(rect.width, 160)
  const maxW = Math.min(Math.max(panelW, 200), Math.max(180, window.innerWidth - 16))
  el.style.minWidth = Math.min(panelW, maxW) + 'px'
  el.style.maxWidth = maxW + 'px'
  const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - maxW - 8))
  el.style.left = left + 'px'
  const estH = Math.min(280, items.length * 34 + 8)
  const spaceBelow = window.innerHeight - rect.bottom - 8
  const spaceAbove = rect.top - 8
  if (spaceBelow >= Math.min(estH, 160) || spaceBelow >= spaceAbove) {
    el.style.top = Math.min(rect.bottom + 4, window.innerHeight - 40) + 'px'
    el.style.maxHeight = Math.max(96, spaceBelow) + 'px'
  } else {
    el.style.bottom = Math.max(8, window.innerHeight - rect.top + 4) + 'px'
    el.style.maxHeight = Math.max(96, spaceAbove) + 'px'
  }
  trigger.classList.add('open')
  trigger.setAttribute('aria-expanded', 'true')
  activeDropdown = { el, trigger }

  el.addEventListener('click', (ev) => {
    const opt = ev.target.closest('.cs-option')
    if (!opt || opt.classList.contains('cs-empty')) return
    const id = opt.dataset.id || ''
    const action = opt.dataset.action || ''
    closeDropdown()
    if (typeof onSelect === 'function') onSelect(id, action)
  })
}

/** 点外部 / 失焦 / Esc 收起 */
export function bindDropdownDismiss() {
  document.addEventListener('pointerdown', (ev) => {
    if (!activeDropdown) return
    if (activeDropdown.el.contains(ev.target)) return
    if (activeDropdown.trigger?.contains(ev.target)) return
    closeDropdown()
  })
  window.addEventListener('blur', () => closeDropdown())
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeDropdown()
  })
}

/** 让 kit 升级后的 .pk-select 触发器标签与原生 .value 同步 */
export function syncSelectLabels() {
  try {
    window.PluginKit?.upgradeSelects?.()
  } catch {
    /* kit 未就绪时静默：label 由下次 DOM 变化的 MutationObserver 兜底 */
  }
}

export function groupLabelFor(id) {
  if (!id) return '未分组'
  if (id === GROUP_NEW_SENTINEL) return '＋ 新建分组…'
  const g = store.findGroup(id)
  return g ? g.name : '未分组'
}

export function setGroupSelectValue(id) {
  const btn = $('f-group')
  if (!btn) return
  const val = id || ''
  btn.dataset.value = val
  btn.dataset.former = val
  const lab = btn.querySelector('.cs-label')
  if (lab) lab.textContent = groupLabelFor(val)
}

export function groupSelectItems() {
  const flat = [{ id: '', label: '未分组', hint: '' }]
  const walk = (parentId, depth) => {
    for (const g of store.childrenOf(parentId)) {
      flat.push({
        id: g.id,
        label: '　'.repeat(depth) + g.name,
        hint: '',
        color: g.color || '',
      })
      walk(g.id, depth + 1)
    }
  }
  walk('', 0)
  flat.push({ id: GROUP_NEW_SENTINEL, label: '＋ 新建分组…', hint: '', action: 'new-group' })
  return flat
}

/** 分组下拉选中后的处理：哨兵值走新建分组（查重），否则直接回填 */
export async function handleGroupSelect(id) {
  if (id === GROUP_NEW_SENTINEL) {
    const former = $('f-group')?.dataset.former || ''
    const name = await promptDialog('新建分组', '名称', '')
    if (!name || !name.trim()) {
      setGroupSelectValue(former)
      return
    }
    const trimmed = name.trim()
    const dup = store.state.groups.find((g) => g.name === trimmed)
    if (dup) {
      toast('分组已存在，已选中', 'warn')
      setGroupSelectValue(dup.id)
      return
    }
    const group = {
      id: store.uid('grp'),
      name: trimmed,
      parentId: '',
      color: '',
      sort: store.state.groups.length,
      collapsed: false,
    }
    store.upsertGroup(group)
    renderLeft()
    setGroupSelectValue(group.id)
    toast('已新建分组「' + trimmed + '」', 'success')
    return
  }
  setGroupSelectValue(id)
}

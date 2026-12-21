/**
 * 结果列设置：显示/隐藏、固定与重置。列索引始终指向原始结果，
 * 隐藏只改变布局轨道，不改变数据、行状态、导出或编辑字段映射。
 */
import { svgIcon } from '../../icons.js'

export function visibleColumnIndices(grid) {
  return grid.columns.flatMap((_, index) => grid.hiddenColumns.has(index) ? [] : [index])
}

function commitColumnChange(grid) {
  grid._layoutCache = null
  const visible = visibleColumnIndices(grid)
  const activeColumn = Number(grid.cellSel?.col)
  if (grid.cellSel && !visible.includes(activeColumn)) {
    grid.cellSel = visible.length ? { row: grid.cellSel.row, col: String(visible[0]) } : null
  }
  grid._renderHead()
  if (grid.viewId === 'table') grid._renderRows()
}

export function setColumnHidden(grid, index, hidden) {
  if (grid.viewId !== 'table' || !Number.isInteger(index) || index < 0 || index >= grid.columns.length) return false
  const current = grid.hiddenColumns.has(index)
  if (current === !!hidden) return true
  if (hidden && visibleColumnIndices(grid).length <= 1) return false
  grid._commitEdit()
  const hiddenColumns = new Set(grid.hiddenColumns)
  if (hidden) hiddenColumns.add(index)
  else hiddenColumns.delete(index)
  grid.hiddenColumns = hiddenColumns
  if (hidden && grid.pinnedColumns.has(index)) {
    const pinnedColumns = new Set(grid.pinnedColumns)
    pinnedColumns.delete(index)
    grid.pinnedColumns = pinnedColumns
  }
  commitColumnChange(grid)
  return true
}

export function toggleColumnPinned(grid, index) {
  if (grid.viewId !== 'table' || !Number.isInteger(index) || grid.hiddenColumns.has(index) || !grid.columns[index]) return false
  grid._commitEdit()
  const pinnedColumns = new Set(grid.pinnedColumns)
  if (pinnedColumns.has(index)) pinnedColumns.delete(index)
  else pinnedColumns.add(index)
  grid.pinnedColumns = pinnedColumns
  commitColumnChange(grid)
  return true
}

export function resetColumnSettings(grid) {
  if (grid.viewId !== 'table') return false
  grid._commitEdit()
  grid.hiddenColumns = new Set()
  grid.pinnedColumns = new Set()
  grid.columnWidths = {}
  commitColumnChange(grid)
  return true
}

export function closeColumnSettings(grid) {
  grid?._columnPopover?.close?.({ restoreFocus: false })
}

function columnLabel(grid, index) {
  const column = grid.columns[index]
  return column?.name || column?.label || String(column || `列 ${index + 1}`)
}

/** A compact anchored popover rather than a modal: the table remains readable while adjusting columns. */
export function openColumnSettings(grid, event, options = {}) {
  closeColumnSettings(grid)
  document.querySelector('.db-column-popover')?.remove()
  const trigger = options.returnFocus || event?.currentTarget || event?.target || grid.el.columnSettings
  const anchor = options.anchor || (trigger instanceof Element ? trigger : event?.target)
  const popover = document.createElement('section')
  popover.className = 'db-column-popover'
  popover.setAttribute('role', 'dialog')
  popover.setAttribute('aria-modal', 'false')
  popover.setAttribute('aria-label', '列设置')
  popover.innerHTML = `<header class="db-column-popover-head"><div><strong>列设置</strong><span data-column-summary></span></div><button type="button" class="btn sm icon" data-column-close aria-label="关闭列设置">${svgIcon('close')}</button></header><div class="db-column-list" role="group" aria-label="显示与固定列"></div><footer class="db-column-popover-foot"><span>列顺序和导出内容保持不变</span><button type="button" class="btn sm" data-column-reset>恢复默认</button></footer>`
  document.body.append(popover)
  const list = popover.querySelector('.db-column-list')
  const summary = popover.querySelector('[data-column-summary]')
  let closed = false

  const render = () => {
    const visible = visibleColumnIndices(grid)
    summary.textContent = `${visible.length} / ${grid.columns.length} 列显示${grid.pinnedColumns.size ? ` · ${grid.pinnedColumns.size} 列固定` : ''}`
    list.replaceChildren(...grid.columns.map((column, index) => {
      const hidden = grid.hiddenColumns.has(index)
      const pinned = grid.pinnedColumns.has(index)
      const row = document.createElement('div')
      row.className = `db-column-row${hidden ? ' is-hidden' : ''}${pinned ? ' is-pinned' : ''}`
      const toggle = document.createElement('label')
      toggle.className = 'db-column-toggle'
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = !hidden
      checkbox.disabled = !hidden && visible.length <= 1
      checkbox.setAttribute('aria-label', `显示列 ${columnLabel(grid, index)}`)
      checkbox.addEventListener('change', () => {
        if (!setColumnHidden(grid, index, !checkbox.checked)) checkbox.checked = true
        render()
      })
      const copy = document.createElement('span')
      copy.className = 'db-column-copy'
      const name = document.createElement('strong')
      name.textContent = columnLabel(grid, index)
      const meta = document.createElement('span')
      meta.textContent = column?.dataType || column?.type || '列'
      copy.append(name, meta)
      toggle.append(checkbox, copy)
      const pin = document.createElement('button')
      pin.type = 'button'
      pin.className = `btn sm${pinned ? ' is-active' : ''}`
      pin.disabled = hidden
      pin.setAttribute('aria-pressed', String(pinned))
      pin.title = pinned ? '取消固定' : '固定在左侧'
      pin.textContent = pinned ? '已固定' : '固定'
      pin.addEventListener('click', () => { toggleColumnPinned(grid, index); render() })
      row.append(toggle, pin)
      return row
    }))
  }
  const close = ({ restoreFocus = true } = {}) => {
    if (closed) return
    closed = true
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', keydown, true)
    window.removeEventListener('resize', close)
    popover.remove()
    if (grid._columnPopover === handle) grid._columnPopover = null
    if (restoreFocus && trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
  }
  const outside = (event) => { if (!popover.contains(event.target)) close() }
  const keydown = (event) => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open], .ctx-menu')) return
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }
  popover.querySelector('[data-column-close]').addEventListener('click', close)
  popover.querySelector('[data-column-reset]').addEventListener('click', () => { resetColumnSettings(grid); render() })
  render()

  popover.style.left = '0px'
  popover.style.top = '0px'
  popover.style.visibility = 'hidden'
  const bounds = popover.getBoundingClientRect()
  const rect = anchor?.getBoundingClientRect?.() || { left: 12, right: window.innerWidth - 12, bottom: 52 }
  const left = Math.max(10, Math.min(window.innerWidth - bounds.width - 10, rect.right - bounds.width))
  const top = Math.max(10, Math.min(window.innerHeight - bounds.height - 10, rect.bottom + 6))
  popover.style.left = `${left}px`
  popover.style.top = `${top}px`
  popover.style.visibility = 'visible'
  window.setTimeout(() => {
    if (closed) return
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', keydown, true)
    window.addEventListener('resize', close)
  }, 0)
  list.querySelector('input:not(:disabled), button:not(:disabled)')?.focus({ preventScroll: true })
  const handle = { popover, close }
  grid._columnPopover = handle
  return handle
}

/**
 * layout.js — 结果网格列布局：像素级列宽计算（按内容估算 + 手动覆盖）、grid-template、表头/画布宽度同步、列宽拖拽与自适应、单元格编辑器定位与列滚动可见。
 * 所有函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

import { createGridLayout, estimateColumnWidth } from '../../gridLayout.js'
import { ROW_H } from './model.js'

export function columnLayout(grid) {
  const viewportWidth = grid.el.viewport?.clientWidth || 0, scale = grid.rowHeight / ROW_H
  const cache = grid._layoutCache
  if (cache && cache.columns === grid.columns && cache.rows === grid.rows && cache.overrides === grid.columnWidths
    && cache.hidden === grid.hiddenColumns && cache.pinned === grid.pinnedColumns
    && cache.viewportWidth === viewportWidth && cache.scale === scale) return cache.layout
  const layout = createGridLayout(grid.columns, grid.rows, {
    viewportWidth,
    scale,
    widths: grid.columnWidths,
    hidden: grid.hiddenColumns,
    pinned: grid.pinnedColumns
  })
  grid._layoutCache = {
    columns: grid.columns, rows: grid.rows, overrides: grid.columnWidths,
    hidden: grid.hiddenColumns, pinned: grid.pinnedColumns,
    viewportWidth, scale, layout
  }
  return layout
}

export function gridTemplate(grid) { return grid._columnLayout().template }

export function rowWidth(grid) { return `${grid._columnLayout().totalWidth}px` }

export function syncHorizontalScroll(grid) {
  const viewport = grid.el.viewport, head = grid.el.head
  if (!head || !viewport) return
  head.scrollLeft = viewport.scrollLeft
  if (grid.el.body) {
    grid.el.body.dataset.scrollLeft = String(viewport.scrollLeft > 1)
    grid.el.body.dataset.scrollRight = String(viewport.scrollLeft < viewport.scrollWidth - viewport.clientWidth - 1)
  }
}

export function applyColumnLayout(grid) {
  if (!grid.el.canvas || !grid.el.head) return
  const layout = grid._columnLayout(), viewport = grid.el.viewport
  grid.el.head.style.width = `${viewport.clientWidth}px`
  grid.el.canvas.style.width = `${layout.totalWidth}px`
  grid.root.style.setProperty('--rg-selection-width', `${layout.selectionWidth}px`)
  grid.root.style.setProperty('--rg-leading-width', `${layout.leadingWidth}px`)
  grid.root.style.setProperty('--rg-status-width', `${layout.statusWidth}px`)
  for (const row of grid.root.querySelectorAll('.grid-head > .tr, .grid-canvas > .tr')) {
    row.style.gridTemplateColumns = layout.template
    row.style.width = `${layout.totalWidth}px`
    row.style.minWidth = `${layout.totalWidth}px`
  }
  for (const cell of grid.root.querySelectorAll('.grid-head [data-c], .grid-head [data-fc], .grid-canvas [data-c]')) {
    const column = Number(cell.dataset.c ?? cell.dataset.fc)
    const pinnedLeft = layout.pinnedLeft.get(column)
    cell.classList.toggle('is-pinned', pinnedLeft != null)
    if (pinnedLeft != null) cell.style.setProperty('--pin-left', `${pinnedLeft}px`)
    else cell.style.removeProperty('--pin-left')
  }
  grid.el.head.querySelectorAll('[data-resize-column]').forEach(handle => handle.setAttribute('aria-valuenow', Math.round(layout.widths[Number(handle.dataset.resizeColumn)])))
  grid._positionCellEditor()
  grid._syncHorizontalScroll()
}

export function setColumnWidth(grid, column, width) {
  const layout = grid._columnLayout(), scale = grid.rowHeight / ROW_H
  if (!layout.visible[column]) return
  // Freeze the other displayed widths at drag start so the pointer maps 1:1 to grid boundary.
  grid.columnWidths = { ...Object.fromEntries(layout.widths.map((value, index) => [index, value])), [column]: Math.max(Math.round(96 * scale), Math.min(Math.round(960 * scale), Math.round(width))) }
  grid._applyColumnLayout()
}

export function fitColumn(grid, column) {
  grid._setColumnWidth(column, estimateColumnWidth(grid.columns[column], grid.rows.slice(0, 50).map(row => row[column]), grid.rowHeight / ROW_H))
}

export function startColumnResize(grid, event) {
  const handle = event.target.closest('[data-resize-column]')
  if (!handle || event.button !== 0) return
  event.preventDefault(); event.stopPropagation()
  const column = Number(handle.dataset.resizeColumn), start = event.clientX, width = grid._columnLayout().widths[column]
  handle.setPointerCapture(event.pointerId)
  handle.classList.add('resizing')
  const move = next => { if (next.pointerId === event.pointerId) grid._setColumnWidth(column, width + next.clientX - start) }
  const finish = next => {
    if (next.pointerId !== event.pointerId) return
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', finish); handle.removeEventListener('lostpointercapture', finish)
    handle.classList.remove('resizing')
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', finish); handle.addEventListener('lostpointercapture', finish)
}

export function positionCellEditor(grid) {
  const editor = grid.el.cellEditor
  if (!editor || editor.hidden) return
  const cell = grid.el.viewport.querySelector(`[data-r="${editor.dataset.r}"][data-c="${editor.dataset.c}"]`)
  if (!cell) return
  editor.style.left = `${cell.offsetLeft}px`; editor.style.top = `${cell.offsetTop}px`
  editor.style.width = `${cell.offsetWidth}px`; editor.style.height = `${cell.offsetHeight}px`
}

export function revealColumn(grid, column) {
  const layout = grid._columnLayout(), viewport = grid.el.viewport
  if (!layout.visible[column] || layout.pinnedLeft.has(column)) return
  const start = layout.leadingWidth + layout.widths.slice(0, column).reduce((sum, width) => sum + width, 0)
  const end = start + layout.widths[column]
  const visible = viewport.clientWidth - layout.leadingWidth - layout.statusWidth
  if (start < viewport.scrollLeft + layout.leadingWidth || layout.widths[column] > visible) viewport.scrollLeft = Math.max(0, start - layout.leadingWidth)
  else if (end > viewport.scrollLeft + viewport.clientWidth - layout.statusWidth) viewport.scrollLeft = end - viewport.clientWidth + layout.statusWidth
  grid._syncHorizontalScroll()
}

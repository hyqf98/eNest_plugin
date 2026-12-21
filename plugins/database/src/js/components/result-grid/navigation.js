/**
 * navigation.js — 结果网格的选区与键盘导航：目标行集合、范围选择、单元格光标移动（含 Tab 换行）、网格级快捷键、全选当前页。
 * 所有函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

export function targetRows(grid) {
  if (grid.selectedRows.size) return [...grid.selectedRows].filter(index => grid._getRow(index))
  return grid.cellSel && grid._getRow(grid.cellSel.row) ? [grid.cellSel.row] : []
}

export function selectRow(grid, index, range = false, selected = true) {
  const anchor = grid.viewIdxs.indexOf(grid.selectionAnchor), end = grid.viewIdxs.indexOf(index)
  const indices = range && anchor >= 0 && end >= 0 ? grid.viewIdxs.slice(Math.min(anchor, end), Math.max(anchor, end) + 1) : [index]
  indices.forEach(item => selected ? grid.selectedRows.add(item) : grid.selectedRows.delete(item))
  if (!range || anchor < 0) grid.selectionAnchor = index
}

export function moveCell(grid, rows, columns, range = false, wrap = false) {
  const visibleColumns = grid._visibleColumnIndices()
  if (!grid.viewIdxs.length || !visibleColumns.length) return
  const currentPosition = Math.max(0, grid.viewIdxs.indexOf(grid.cellSel?.row))
  const currentColumn = visibleColumns.indexOf(Number(grid.cellSel?.col))
  let position = currentPosition
  let columnPosition = Math.max(0, currentColumn)
  if (wrap) {
    const direction = Math.sign(columns) || 1
    columnPosition += direction
    if (columnPosition >= visibleColumns.length) { position++; columnPosition = 0 }
    else if (columnPosition < 0) { position--; columnPosition = visibleColumns.length - 1 }
  } else {
    position += rows
    if (Math.abs(columns) > 1) columnPosition = columns < 0 ? 0 : visibleColumns.length - 1
    else if (columns) columnPosition += Math.sign(columns)
  }
  position = Math.min(grid.viewIdxs.length - 1, Math.max(0, position))
  columnPosition = Math.min(visibleColumns.length - 1, Math.max(0, columnPosition))
  const column = visibleColumns[columnPosition]
  const index = grid.viewIdxs[position]
  if (range) grid._selectRow(index, true, true)
  else grid.selectionAnchor = index
  grid.cellSel = { row: index, col: String(column) }
  const top = position * grid.rowHeight, viewport = grid.el.viewport
  if (top < viewport.scrollTop) viewport.scrollTop = top
  else if (top + grid.rowHeight > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = top + grid.rowHeight - viewport.clientHeight
  grid._renderRows()
  grid._revealColumn(column)
  viewport.focus({ preventScroll: true })
  if (range) grid.onSelectionChange(grid.selectedRows)
}

export function gridKey(grid, event) {
  if (event.defaultPrevented) return
  if (!grid.el.viewport.contains(event.target) || event.target.closest('input,textarea,button,select,[contenteditable=true]')) return
  const mod = event.metaKey || event.ctrlKey, key = event.key.toLowerCase()
  let handled = true
  if (mod && key === 'a') grid.selectAllVisible()
  else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    const visibleColumns = grid._visibleColumnIndices()
    if (!grid.cellSel && grid.viewIdxs.length && visibleColumns.length) {
      grid.cellSel = { row: grid.viewIdxs[0], col: String(visibleColumns[0]) }
      grid._renderRows()
    }
    if (grid.cellSel) {
      const cell = grid.el.canvas.querySelector(`[data-r="${grid.cellSel.row}"][data-c="${grid.cellSel.col}"]`)
      const rect = (cell || grid.el.viewport).getBoundingClientRect()
      grid.openCellContextMenu({ target: cell || grid.el.viewport, clientX: rect.left + 24, clientY: rect.top + Math.min(28, rect.height) })
    } else handled = false
  }
  else if (mod && key === 'c') grid.selectedRows.size ? grid.copyRows('tsv') : grid.copyActiveCell()
  else if (mod && key === 'z') grid.undoLocal(event.shiftKey)
  else if (mod && key === 'y') grid.undoLocal(true)
  else if (mod && event.key === 'Enter') grid.onCommit()
  else if (event.key === 'F2' || event.key === 'Enter') { if (grid.cellSel) grid._beginEdit(grid.cellSel.row, grid.cellSel.col) }
  else if (event.key === ' ' && event.shiftKey && grid.cellSel) { grid._selectRow(grid.cellSel.row, false, !grid.selectedRows.has(grid.cellSel.row)); grid._renderRows(); grid.onSelectionChange(grid.selectedRows) }
  else if (event.key === 'Delete' && (grid.selectedRows.size || event.shiftKey)) grid.markDeleteSelected()
  else if (event.key === 'Escape') { grid.selectedRows.clear(); grid._renderRows(); grid.onSelectionChange(grid.selectedRows) }
  else if (event.key === 'ArrowDown') grid._moveCell(1, 0, event.shiftKey)
  else if (event.key === 'ArrowUp') grid._moveCell(-1, 0, event.shiftKey)
  else if (event.key === 'ArrowRight') grid._moveCell(0, 1)
  else if (event.key === 'ArrowLeft') grid._moveCell(0, -1)
  else if (event.key === 'Tab' && grid.cellSel) grid._moveCell(0, event.shiftKey ? -1 : 1, false, true)
  else if (event.key === 'Home') grid._moveCell(mod ? -grid.viewIdxs.length : 0, -grid.columns.length, event.shiftKey)
  else if (event.key === 'End') grid._moveCell(mod ? grid.viewIdxs.length : 0, grid.columns.length, event.shiftKey)
  else handled = false
  if (handled) { event.preventDefault(); event.stopPropagation() }
}

export function selectAllVisible(grid) { grid.selectedRows = new Set(grid.viewIdxs); grid._renderRows(); grid.onSelectionChange(grid.selectedRows) }

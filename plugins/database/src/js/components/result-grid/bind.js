/**
 * bind.js — 结果网格的事件绑定：选择条按钮、视口右键/双击/点击/滚动、行内编辑器键盘、表头排序/列宽拖拽/筛选输入、分页条、粘贴与全局快捷键。
 * 接收 ResultGrid 实例 grid（原 _bind 方法体原样搬出，this → grid）。
 */

import { openValueInspector, structuredValue } from '../../documentInspector.js'

export function bindGridEvents(grid) {
  // Resolve CSS calc/rem once per size change, never on the scrolling hot path.
  grid.rowHeightObserver = new ResizeObserver(([entry]) => grid._setRowHeight(entry.contentRect.height))
  grid.rowHeightObserver.observe(grid.el.rowMetric)
  grid.viewportObserver = new ResizeObserver(() => {
    if (!grid.el.viewport.clientHeight) return
    grid._applyColumnLayout()
    if (grid._renderedHeight !== grid.el.viewport.clientHeight) grid._renderRows({ preserveEditor: true })
  })
  grid.viewportObserver.observe(grid.el.viewport)
  window.addEventListener('pagehide', () => { grid._closeColumnSettings?.(); grid.rowHeightObserver.disconnect(); grid.viewportObserver.disconnect() }, { once: true })
  grid.el.selbar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sel]')
    if (!btn) return
    const k = btn.dataset.sel
    if (k === 'commit') grid.onCommit()
    else if (k === 'revert') grid.revertAll()
    else if (k === 'insert') grid.insertRow()
    else if (k === 'batch') grid.openBatchEditor()
    else if (k === 'delete') grid.markDeleteSelected()
    else if (k === 'undo') grid.undoLocal()
    else if (k === 'ai') {
      Promise.resolve(grid.askAssistant()).catch((error) => document.dispatchEvent(new CustomEvent('database-action-error', { detail: { message: error?.message || String(error), error } })))
    }
    else if (k === 'more') grid.openOverflowMenu(e)
  })

  grid.el.viewport.addEventListener('contextmenu', (e) => {
    const rowEl = e.target.closest('[data-row]')
    const cell = e.target.closest('[data-r][data-c]')
    if (cell) {
      grid.cellSel = { row: Number(cell.dataset.r), col: cell.dataset.c }
      grid._renderRows()
    } else if (rowEl) {
      const idx = Number(rowEl.dataset.row)
      if (!grid.selectedRows.has(idx)) grid.selectedRows = new Set([idx])
      grid.cellSel = { row: idx, col: grid.cellSel?.col || '0' }
      grid._renderRows()
      grid.onSelectionChange(grid.selectedRows)
    }
    e.preventDefault()
    if (grid.onContextMenu) grid.onContextMenu(e, grid.cellSel)
    else grid.openCellContextMenu(e)
  })

  grid.el.viewport.addEventListener('scroll', () => {
    grid._syncHorizontalScroll()
    if (grid._renderedScrollTop !== grid.el.viewport.scrollTop) grid._renderRows()
  })
  // Trackpads and Shift+wheel over the header scroll the same body, without a second scroller.
  grid.el.head.addEventListener('wheel', event => {
    const delta = event.deltaX || (event.shiftKey ? event.deltaY : 0)
    if (!delta || grid.el.viewport.scrollWidth <= grid.el.viewport.clientWidth) return
    event.preventDefault()
    grid.el.viewport.scrollLeft += delta * (event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? grid.el.viewport.clientWidth : 1)
    grid._syncHorizontalScroll()
  }, { passive: false })
  grid.el.viewport.addEventListener('dblclick', (e) => {
    const cell = e.target.closest('[data-r][data-c]')
    if (!cell) return
    const value = grid._sortRow(Number(cell.dataset.r))?.[Number(cell.dataset.c)]
    if (structuredValue(value) || !grid.editable) {
      const column = grid.columns[Number(cell.dataset.c)]?.name || '单元格详情'
      openValueInspector(value, column, {
        connectionId: grid.viewContext?.connectionId,
        taskId: grid.viewContext?.tabId,
        editorId: grid.viewContext?.editorId,
        resultId: grid.viewContext?.resultId,
        column,
        row: grid._sortRow(Number(cell.dataset.r)),
        columns: grid.columns,
        sql: grid.data?.sql || ''
      })
    }
    else grid._beginEdit(cell.dataset.r, cell.dataset.c)
  })
  grid.el.viewport.addEventListener('click', (e) => {
    const rowEl = e.target.closest('[data-row]')
    if (!rowEl) return
    const idx = Number(rowEl.dataset.row)
    if (e.target.classList.contains('row-check')) {
      grid._selectRow(idx, e.shiftKey, e.target.checked)
      grid._renderRows()
      grid.onSelectionChange(grid.selectedRows)
      return
    }
    const cell = e.target.closest('[data-r][data-c]')
    if (!cell && e.target.closest('.td.idx')) {
      grid._selectRow(idx, e.shiftKey, !grid.selectedRows.has(idx))
      grid._renderRows(); grid.onSelectionChange(grid.selectedRows); grid.el.viewport.focus({ preventScroll: true }); return
    }
    grid.cellSel = cell ? { row: Number(rowEl.dataset.row), col: cell.dataset.c } : null
    if (e.shiftKey && cell) { grid._selectRow(idx, true, true); grid._renderRows(); grid.onSelectionChange(grid.selectedRows) }
    else if (cell) grid.selectionAnchor = idx
    // Preserve the target node so the browser can deliver double-click and text selection.
    grid.el.canvas.querySelectorAll('.cell-active').forEach((item) => item.classList.remove('cell-active'))
    cell?.classList.add('cell-active')
    if (cell) grid.el.viewport.focus({ preventScroll: true })
  })
  grid.el.cellEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      grid._commitEdit()
      grid.el.viewport.focus({ preventScroll: true })
    } else if (e.key === 'Tab') {
      e.preventDefault(); e.stopPropagation(); grid._commitEdit(); grid._moveCell(0, e.shiftKey ? -1 : 1, false, true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      grid._cancelEdit()
      grid.el.viewport.focus({ preventScroll: true })
    }
  })
  grid.el.cellEditor.addEventListener('blur', () => { if (!grid._movingEditor) grid._commitEdit() })

  grid.el.head.addEventListener('click', (e) => {
    const th = e.target.closest('.th[data-c]')
    if (!th || e.target.closest('input, [data-resize-column]')) return
    grid._cycleSort(Number(th.dataset.c))
  })
  grid.el.head.addEventListener('pointerdown', event => grid._startColumnResize(event))
  grid.el.head.addEventListener('focusin', event => {
    const header = event.target.closest('.th[data-c], .th[data-fc]')
    if (header) grid._revealColumn(Number(header.dataset.c ?? header.dataset.fc))
  })
  grid.el.head.addEventListener('dblclick', event => {
    const handle = event.target.closest('[data-resize-column]')
    if (!handle) return
    event.preventDefault(); event.stopPropagation()
    grid._fitColumn(Number(handle.dataset.resizeColumn))
  })
  grid.el.head.addEventListener('contextmenu', (event) => {
    const cell = event.target.closest('.th[data-c]'); if (!cell) return
    event.preventDefault(); grid.openColumnContextMenu(event, Number(cell.dataset.c))
  })
  grid.el.head.addEventListener('keydown', (event) => {
    const handle = event.target.closest('[data-resize-column]')
    if (handle) {
      const column = Number(handle.dataset.resizeColumn)
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'Escape'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation()
      if (event.key === 'Home') grid._fitColumn(column)
      else if (event.key === 'Escape') handle.closest('[role=columnheader]')?.focus()
      else grid._setColumnWidth(column, grid._columnLayout().widths[column] + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 32 : 8))
      return
    }
    const cell = event.target.closest('.th[data-c]'); if (!cell) return
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault(); event.stopPropagation()
      const rect = cell.getBoundingClientRect()
      grid.openColumnContextMenu({ target: cell, clientX: rect.left + 24, clientY: rect.bottom }, Number(cell.dataset.c))
      return
    }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); grid._cycleSort(Number(cell.dataset.c)) }
  })
  grid.el.head.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-filter-c]')
    if (!inp) return
    grid.filters[Number(inp.dataset.filterC)] = inp.value
    grid._applyView({ resetScroll: true })
  })

  grid.el.filterToggle.addEventListener('click', () => {
    grid.filterOpen = !grid.filterOpen
    if (!grid.filterOpen) grid.filters = {}
    grid._renderHead()
    grid._applyView({ resetScroll: true })
  })
  grid.el.columnSettings.addEventListener('click', (event) => {
    grid.openColumnSettings(event, { returnFocus: grid.el.columnSettings, anchor: grid.el.columnSettings })
  })

  grid.el.pager.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pager]')
    if (!btn) return
    const k = btn.dataset.pager
    if (k === 'prev') grid.page = Math.max(0, grid.page - 1)
    else if (k === 'next') grid.page = Math.min(grid._pageCount() - 1, grid.page + 1)
    else if (k === 'go') {
      const v = Number(btn.dataset.page)
      if (Number.isFinite(v)) grid.page = Math.min(Math.max(0, v), grid._pageCount() - 1)
    }
    grid._applyView({ resetScroll: true })
  })
  grid.el.pager.addEventListener('change', (e) => {
    if (e.target.dataset?.pagerSelect !== 'size') return
    const v = Number(e.target.value)
    if (!Number.isFinite(v) || v <= 0) return
    grid.pageSize = v
    grid.page = 0
    grid.onPageSizeChange(v)
    grid._applyView({ resetScroll: true })
  })

  grid.root.addEventListener('keydown', (event) => grid._gridKey(event))
  grid.el.viewport.addEventListener('paste', (event) => {
    if (event.target.closest('input,textarea,[contenteditable=true]')) return
    if (!event.clipboardData?.types.includes('text/plain')) return
    event.preventDefault(); event.stopPropagation()
    grid.pasteCells(event.clipboardData?.getData('text/plain') || '')
  })
  grid.root.tabIndex = 0
}

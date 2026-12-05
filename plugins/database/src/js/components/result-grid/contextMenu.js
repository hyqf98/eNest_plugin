/**
 * contextMenu.js — 结果网格右键菜单：单元格菜单（查看/复制/筛选/导出/编辑/提交）、列头菜单（复制列/排序/筛选/批量编辑）、排序切换。
 * 所有函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

import { clipboardWrite } from '../../api.js'
import { openValueInspector } from '../../documentInspector.js'
import { openCtxMenu } from '../../ctxMenu.js'
import { gridTsv } from '../../gridProductivity.js'

export function openOverflowMenu(grid, event) { grid.openCellContextMenu(event) }

export function openCellContextMenu(grid, event) {
  const canWrite = grid.editable && !grid.readOnly && !grid.isMutationLocked(), indices = grid._targetRows(), cell = grid.cellSel
  const items = [
    ['inspect-cell', '查看内容 / JSON 树'], ['copy-cell', '复制单元格'],
    ['copy-rows', `复制 ${indices.length || ''} 行 TSV`], ['copy-row-json', '复制选中行 JSON'],
    ['copy-name', '复制字段名'], ['filter-value', grid.serverPage ? '按此值筛选服务器' : '按此值筛选已加载结果'],
    'sep', ['export-selected', '导出选中行…'], ['export-page', '导出当前页…'], ['export', '导出全部已加载…']
  ]
  if (canWrite) {
    items.push('sep', ['edit', '编辑单元格'], ['batch', '批量编辑选中行…'], ['null', '将选中行此字段设为 NULL'], ['dup', '复制为新行'], ['delete', '标记删除选中行', { danger: true }], ['revert-selected', '撤销选中行修改'])
    if (grid.undoStack.length) items.push(['undo', '撤销上一步本地操作'])
    if (grid.redoStack.length) items.push(['redo', '重做本地操作'])
    if (grid.pendingChanges().length) items.push('sep', ['commit', '提交变更'], ['revert', '放弃全部本地变更'])
    items.push('sep', ['import', '导入 CSV'])
  }
  items.push(['dml', '预览变更 SQL'], ['refresh', '刷新结果'])
  const menu = openCtxMenu(event, items, (action) => {
    if (action === 'inspect-cell' && cell) openValueInspector(grid._sortRow(cell.row)?.[Number(cell.col)], grid._colLabel(grid.columns[Number(cell.col)]))
    else if (action === 'copy-cell') grid.copyActiveCell()
    else if (action === 'copy-rows') grid.copyRows()
    else if (action === 'copy-row-json') grid.copyRows('json')
    else if (action === 'copy-name' && cell) void clipboardWrite(grid._colLabel(grid.columns[Number(cell.col)]))
    else if (action === 'filter-value' && cell) {
      const value = grid._sortRow(cell.row)?.[Number(cell.col)]
      if (grid.serverPage) grid.onServerFilter(grid._colLabel(grid.columns[Number(cell.col)]), value)
      else { grid.filterOpen = true; grid.filterLoaded(Number(cell.col), value == null ? 'NULL' : String(value)) }
    } else if (action === 'export-selected') grid.onExport('selected')
    else if (action === 'export-page') grid.onExport('page')
    else if (action === 'export') grid.onExport('all')
    else if (action === 'refresh') grid.onRefresh()
    else if (action === 'edit' && cell) grid._beginEdit(cell.row, cell.col)
    else if (action === 'batch') grid.openBatchEditor()
    else if (action === 'null') grid.setSelectedNull()
    else if (action === 'dup') grid.duplicateRow()
    else if (action === 'delete') grid.markDeleteSelected()
    else if (action === 'revert-selected') grid.revertSelected()
    else if (action === 'undo') grid.undoLocal()
    else if (action === 'redo') grid.undoLocal(true)
    else if (action === 'commit') grid.onCommit()
    else if (action === 'revert') grid.revertAll()
    else if (action === 'import') grid.onImport()
    else if (action === 'dml') grid.onGenerateSql('preview')
  })
  const disabled = [...(!cell ? ['inspect-cell', 'copy-cell', 'copy-name', 'filter-value', 'edit', 'null'] : []), ...(!indices.length ? ['copy-rows', 'copy-row-json', 'batch', 'dup', 'delete', 'revert-selected'] : []), ...(!grid.selectedRows.size ? ['export-selected'] : [])]
  disabled.forEach(action => { const button = menu.querySelector(`[data-k="${action}"]`); if (button) button.disabled = true })
}

export function sortColumn(grid, column, direction) {
  if (grid.serverPage) { grid.onServerSort(grid._colLabel(grid.columns[column]), direction); return }
  grid.sortCol = direction ? column : null; grid.sortDir = direction || null
  grid._renderHead(); grid._applyView({ resetScroll: true })
}

export function openColumnContextMenu(grid, event, column) {
  const label = grid._colLabel(grid.columns[column]), items = [['copy-name', '复制字段名'], ['copy-column', '复制此列当前页'], ['asc', '升序排列'], ['desc', '降序排列'], ['sort-clear', '取消排序']]
  if (!grid.serverPage) items.push('sep', ['filter', '筛选此列已加载值'], ['filter-clear', '清除此列筛选'])
  if (grid.selectedRows.size && grid.editable && !grid.readOnly) items.push('sep', ['batch', '批量编辑选中行的此字段…'])
  openCtxMenu(event, items, (action) => {
    if (action === 'copy-name') void clipboardWrite(label)
    else if (action === 'copy-column') void clipboardWrite(gridTsv(grid.viewIdxs.map(index => [grid._sortRow(index)?.[column]])))
    else if (action === 'asc' || action === 'desc') grid.sortColumn(column, action)
    else if (action === 'sort-clear') grid.sortColumn(column, null)
    else if (action === 'filter') { grid.filterOpen = true; grid._renderHead(); grid.el.head.querySelector(`[data-filter-c="${column}"]`)?.focus() }
    else if (action === 'filter-clear') { delete grid.filters[column]; grid._renderHead(); grid._applyView({ resetScroll: true }) }
    else if (action === 'batch') grid.openBatchEditor(column)
  })
}

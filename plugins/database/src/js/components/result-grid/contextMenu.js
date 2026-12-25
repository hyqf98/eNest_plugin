/**
 * contextMenu.js — 结果网格右键菜单：单元格菜单（查看/复制/筛选/导出/编辑/提交）、列头菜单（复制列/排序/筛选/批量编辑）、排序切换。
 * 所有函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

import { clipboardWrite } from '../../api.js'
import { openValueInspector } from '../../documentInspector.js'
import { openCtxMenu } from '../../ctxMenu.js'
import { gridTsv } from '../../gridProductivity.js'
import { openAssistantWithContext } from '../../ai/launcher.mjs'

export async function askAssistantForSelection(grid, mode = 'compose') {
  const selected = grid.getSelectionContext('selected')
  const cell = grid.cellSel
  const row = cell ? grid._sortRow(cell.row) : null
  const useCell = !!cell && !grid.selectedRows.size && grid.viewId === 'table'
  const column = cell ? grid._colLabel(grid.columns[Number(cell.col)]) : ''
  const value = cell && row ? row[Number(cell.col)] : null
  const connectionId = selected?.connectionId || grid.viewContext?.connectionId
  if (!connectionId) throw new Error('当前结果没有可用的来源连接')
  const attachment = useCell
    ? {
        kind: 'cell', connectionId, taskId: grid.viewContext?.tabId, editorId: grid.viewContext?.editorId,
        resultId: grid.viewContext?.resultId, prompt: mode === 'send' ? '请解释这个单元格的值，以及它可能代表的数据含义。' : '',
        payload: { column, value, row: row || [], columns: grid.columns.map((item) => ({ ...item })), sql: grid.data?.sql || '' },
      }
    : {
        kind: 'resultSelection', connectionId, taskId: selected?.tabId || grid.viewContext?.tabId,
        editorId: selected?.editorId || grid.viewContext?.editorId, resultId: selected?.resultId || grid.viewContext?.resultId,
        prompt: mode === 'send' ? '请分析当前选中的结果，指出数据特征、异常或下一步查询思路。' : '',
        payload: selected,
      }
  return openAssistantWithContext(attachment, { mode })
}

export function openOverflowMenu(grid, event) {
  const target = event.target.closest('[data-sel=more]')
  if (!target) return grid.openCellContextMenu(event)
  const rect = target.getBoundingClientRect()
  grid.openCellContextMenu({ target, clientX: rect.left, clientY: rect.bottom })
}

export function openCellContextMenu(grid, event) {
  const canWrite = grid.editable && !grid.readOnly && !grid.isMutationLocked(), indices = grid._targetRows(), cell = grid.cellSel
  const items = [
    ['inspect-cell', '查看内容', { icon: 'view' }],
    ['copy-cell', '复制单元格', { icon: 'copy' }],
    { label: '复制为', icon: 'documents', children: [
      ['copy-rows', `复制 ${indices.length || ''} 行 TSV`], ['copy-row-json', '复制选中行 JSON'], ['copy-name', '复制字段名']
    ] },
    ['filter-value', grid.serverPage ? '按此值筛选服务器' : '按此值筛选已加载结果', { icon: 'filter' }]
  ]
  if (canWrite) {
    items.push('sep', ['edit', '编辑单元格', { icon: 'edit' }], { label: '行操作', icon: 'table', children: [
      ['batch', '批量编辑选中行…'], ['dup', '复制为新行'], ['null', '将选中行此字段设为 NULL'],
      ['revert-selected', '撤销选中行修改'], ['delete', '标记删除选中行', { danger: true, icon: 'trash' }]
    ] })
    if (grid.undoStack.length) items.push(['undo', '撤销上一步本地操作', { icon: 'undo' }])
    if (grid.redoStack.length) items.push(['redo', '重做本地操作'])
    if (grid.pendingChanges().length) items.push(['commit', '提交变更'], ['revert', '放弃全部本地变更'])
  }
  items.push('sep',
    { label: '助手', icon: 'sparkles', children: [['ai-compose', '发送到助手草稿'], ['ai-send', '让助手分析选择']] },
    { label: canWrite ? '导入与导出' : '导出', icon: 'swap', children: [
      ['export-selected', '导出选中行…'], ['export-page', '导出当前页…'], ['export', '导出全部已加载…'],
      ...(canWrite ? ['sep', ['import', '导入 CSV']] : [])
    ] },
    ['dml', '预览变更 SQL', { icon: 'console' }], ['refresh', '刷新结果', { icon: 'refresh' }]
  )
  const menu = openCtxMenu(event, items, (action) => {
    if (action === 'inspect-cell' && cell) {
      const column = grid._colLabel(grid.columns[Number(cell.col)])
      openValueInspector(grid._sortRow(cell.row)?.[Number(cell.col)], column, {
        connectionId: grid.viewContext?.connectionId,
        taskId: grid.viewContext?.tabId,
        editorId: grid.viewContext?.editorId,
        resultId: grid.viewContext?.resultId,
        column,
        row: grid._sortRow(cell.row),
        columns: grid.columns,
        sql: grid.data?.sql || ''
      })
    }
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
    else if (action === 'ai-compose' || action === 'ai-send') return askAssistantForSelection(grid, action === 'ai-send' ? 'send' : 'compose')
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
  const label = grid._colLabel(grid.columns[column])
  const pinned = grid.pinnedColumns.has(column)
  const items = [
    ['copy-name', '复制字段名'], ['copy-column', '复制此列当前页'], ['ai', '发送字段到助手'], 'sep',
    ['asc', '升序排列'], ['desc', '降序排列'], ['sort-clear', '取消排序'], 'sep',
    [pinned ? 'unpin-column' : 'pin-column', pinned ? '取消固定列' : '固定此列'], ['hide-column', '隐藏此列'], ['column-settings', '列设置…']
  ]
  if (!grid.serverPage) items.push('sep', ['filter', '筛选此列已加载值'], ['filter-clear', '清除此列筛选'])
  if (grid.selectedRows.size && grid.editable && !grid.readOnly) items.push('sep', ['batch', '批量编辑选中行的此字段…'])
  openCtxMenu(event, items, (action) => {
    if (action === 'copy-name') void clipboardWrite(label)
    else if (action === 'copy-column') void clipboardWrite(gridTsv(grid.viewIdxs.map(index => [grid._sortRow(index)?.[column]])))
    else if (action === 'asc' || action === 'desc') grid.sortColumn(column, action)
    else if (action === 'sort-clear') grid.sortColumn(column, null)
    else if (action === 'pin-column' || action === 'unpin-column') grid._toggleColumnPinned(column)
    else if (action === 'hide-column') grid._setColumnHidden(column, true)
    else if (action === 'column-settings') grid.openColumnSettings(event, { returnFocus: event?.target })
    else if (action === 'filter') { grid.filterOpen = true; grid._renderHead(); grid.el.head.querySelector(`[data-filter-c="${column}"]`)?.focus() }
    else if (action === 'filter-clear') { delete grid.filters[column]; grid._renderHead(); grid._applyView({ resetScroll: true }) }
    else if (action === 'batch') grid.openBatchEditor(column)
    else if (action === 'ai') {
      const connectionId = grid.viewContext?.connectionId
      if (!connectionId) throw new Error('当前结果没有可用的来源连接')
      return openAssistantWithContext({
        kind: 'cell', connectionId, taskId: grid.viewContext?.tabId, editorId: grid.viewContext?.editorId, resultId: grid.viewContext?.resultId,
        prompt: `请分析字段 ${label} 的含义和值分布。`,
        payload: {
          column: label,
          columnInfo: grid.columns[column],
          values: grid.viewIdxs.slice(0, 200).map((index) => grid._sortRow(index)?.[column]),
          totalRows: grid.viewIdxs.length,
          truncated: grid.viewIdxs.length > 200,
          sql: grid.data?.sql || '',
        },
      }, { mode: 'compose' })
    }
  })
}

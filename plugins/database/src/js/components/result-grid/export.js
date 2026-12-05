/**
 * export.js — 结果网格的变更集导出：行变更 → RowChange[]、变更 → SQL 预览、按范围（全部/当前页/选中）取导出数据。
 * 所有函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

import { toast } from '../../api.js'
import { quoteGridIdentifier } from '../../gridProductivity.js'
import { sqlLiteral } from './model.js'

export function toRowChanges(grid) {
  const table = grid._tableRefForChange()
  if (!table) return []
  const cols = grid.columns.map((c) => grid._colLabel(c))
  const changes = []
  for (const [idx, st] of grid.rowState) {
    const kind =
      st.status === 'failed'
        ? st.failType || (st.insert ? 'inserted' : 'dirty')
        : st.status
    if (kind === 'clean') continue
    if (kind === 'dirty') {
      const set = {}
      const original = {}
      cols.forEach((name, i) => {
        original[name] = st.original?.[i]
        if (st.current?.[i] !== st.original?.[i]) set[name] = st.current?.[i]
      })
      if (!Object.keys(set).length) continue
      const key = st.key || grid._keyOf(idx)
      if (!key) {
        toast('无主键，无法提交修改', 'error')
        continue
      }
      changes.push({ type: 'update', table, key, set, original, _idx: idx })
    } else if (kind === 'inserted') {
      const values = {}
      cols.forEach((name, i) => {
        const v = st.current?.[i]
        if (v !== null && v !== undefined) values[name] = v
      })
      changes.push({ type: 'insert', table, values, _idx: idx })
    } else if (kind === 'deleted') {
      const key = st.key || grid._keyOf(idx)
      if (!key) {
        toast('无主键，无法提交删除', 'error')
        continue
      }
      changes.push({ type: 'delete', table, key, _idx: idx })
    }
  }
  grid._lastChangeIdxs = changes.map((c) => c._idx)
  return changes
}

export function tableRefForChange(grid) {
  if (grid.tableRef) return grid.tableRef
  if (grid.data?.tableRef) return grid.data.tableRef
  return null
}

export function sqlPreview(grid, changes) {
  const table = grid._tableRefForChange()
  if (!table) return '-- 缺少表引用'
  const quote = value => quoteGridIdentifier(value, grid.dialect)
  const t = [table.database, table.schema, table.table].filter(Boolean).map(quote).join('.')
  return (changes || grid.toRowChanges())
    .map((c) => {
      if (c.type === 'update') {
        const sets = Object.entries(c.set)
          .map(([k, v]) => `${quote(k)} = ${sqlLiteral(v)}`)
          .join(', ')
        const wh = Object.entries(c.key)
          .map(([k, v]) => `${quote(k)} = ${sqlLiteral(v)}`)
          .join(' AND ')
        return `UPDATE ${t} SET ${sets} WHERE ${wh};`
      }
      if (c.type === 'insert') {
        const keys = Object.keys(c.values)
        return `INSERT INTO ${t} (${keys.map(quote).join(', ')}) VALUES (${keys
          .map((k) => sqlLiteral(c.values[k]))
          .join(', ')});`
      }
      if (c.type === 'delete') {
        const wh = Object.entries(c.key)
          .map(([k, v]) => `${quote(k)} = ${sqlLiteral(v)}`)
          .join(' AND ')
        return `DELETE FROM ${t} WHERE ${wh};`
      }
      return `-- ${c.type}`
    })
    .join('\n')
}

export function getExportData(grid, scope = 'all', { includePending = true } = {}) {
  const cols = grid.columns.map((c) => grid._colLabel(c))
  grid._commitEdit()
  const indices = scope === 'selected' ? [...grid.selectedRows] : scope === 'page' ? grid.viewIdxs : [...grid.viewAllIdxs, ...grid.insertedRows.map(row => row._idx)]
  const rows = indices.filter(index => {
    const state = grid.rowState.get(index)
    return !grid.committedDeletedRows.has(index) && state?.status !== 'deleted' && !(state?.status === 'failed' && state.failType === 'deleted') && (includePending || index < grid.rows.length || state?.committedInsert)
  }).map(index => includePending ? grid._sortRow(index) : grid._getRow(index)).filter(Boolean).map(row => row.slice())
  return { cols, rows }
}

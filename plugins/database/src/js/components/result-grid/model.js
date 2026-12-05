/**
 * model.js — 结果网格的行模型与纯函数：行高常量、缓冲值判定、批量提交结果写回缓冲、单元格格式化、HTML 转义、SQL 字面量，以及行/状态/主键读取。
 * 行模型函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

/** 保留原模块的基准行高导出，供已有调用者使用。 */
export { ROW_H } from './constants.js'
export const hasBufferedValues = state => state && (state.status === 'inserted' || state.status === 'dirty' || state.status === 'failed' && state.failType !== 'deleted')

// Shared by visible and background results. This function never reads the active grid or DOM.
export function applyBatchToBuffer(buffer, batchResult, changes) {
  const results = batchResult?.results || []
  buffer.committedDeletedRows ||= new Set()
  // Missing outcomes keep their original local buffers and must never announce success.
  let anyFail = batchResult?.ok === false || results.length < changes.length
  results.forEach((result, index) => {
    const batchIndex = typeof result?.index === 'number' ? result.index : index
    const source = changes[batchIndex]
    const rowIndex = source?._idx ?? buffer.lastChangeIdxs?.[batchIndex] ?? buffer._lastChangeIdxs?.[batchIndex]
    if (rowIndex == null) return
    const row = buffer.rowState.get(rowIndex)
    if (!row) return
    if (result.ok) {
      if (source?.type === 'delete') {
        buffer.committedDeletedRows.add(rowIndex)
        buffer.rowState.delete(rowIndex)
        buffer.selectedRows?.delete(rowIndex)
        if (buffer.cellSel?.row === rowIndex) buffer.cellSel = null
      } else if (row.insert || row.status === 'inserted') {
        const inserted = buffer.insertedRows.find(item => item._idx === rowIndex)
        if (inserted) inserted.values = row.current.slice()
        row.original = row.current.slice(); row.status = 'clean'; row.insert = false
        row.committedInsert = true; row.error = ''; delete row.failType
      } else {
        row.original = row.current ? row.current.slice() : row.original
        // Result rows are shared as read-only data between snapshots; replace instead of mutating.
        if (source?.type === 'update' && row.current) {
          buffer.rows = buffer.rows.slice()
          buffer.rows[rowIndex] = row.current.slice()
        }
        row.status = 'clean'
        row.error = ''
        row.key = { ...(row.key || source?.key || {}) }
        if (source?.type === 'update' && buffer.rowIdentity?.keyColumns?.length) {
          for (const name of buffer.rowIdentity.keyColumns) if (Object.hasOwn(source.set || {}, name)) row.key[name] = source.set[name]
          const keys = [...(buffer.rowIdentity.keys || [])]
          keys[rowIndex] = buffer.rowIdentity.keyColumns.map(name => row.key[name])
          buffer.rowIdentity = { ...buffer.rowIdentity, keys }
        }
        delete row.failType
      }
    } else {
      row.failType = row.insert ? 'inserted' : row.status === 'deleted' || row.failType === 'deleted' ? 'deleted' : 'dirty'
      row.status = 'failed'
      row.error = result.error || '提交失败'
      anyFail = true
    }
  })
  return { anyFail, results }
}

/** 单元格显示文本：长字符串截断到 200 字、对象 JSON 化 */
export function formatCell(v) {
  if (typeof v === 'string') return v.length > 200 ? v.slice(0, 200) + '…' : v
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** HTML 文本转义（importExport.js 也复用） */
export function escape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** SQL 字面量：NULL / 数字 / 布尔 / 单引号字符串 */
export function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return `'${String(v).replace(/'/g, "''")}'`
}

export function colLabel(grid, col) {
  return col?.name ?? String(col)
}

export function isPrimaryColumn(grid, index) {
  const column = grid.columns[index]
  return !!(column?.primaryKey || column?.pk || grid.rowIdentity?.keyColumns?.includes(grid._colLabel(column)))
}

export function allRowIndices(grid) {
  return [...grid.rows.keys(), ...grid.insertedRows.map((r) => r._idx)].filter(index => !grid.committedDeletedRows.has(index))
}

export function getRow(grid, idx) {
  if (grid.committedDeletedRows.has(idx)) return null
  if (idx < grid.rows.length) return grid.rows[idx]
  return grid.insertedRows.find((r) => r._idx === idx)?.values || null
}

export function ensureState(grid, idx) {
  if (!grid.rowState.has(idx)) {
    const original = grid._getRow(idx)
    grid.rowState.set(idx, {
      status: 'clean',
      original,
      current: original ? original.slice() : null,
      selected: false,
      error: '',
      key: grid._keyOf(idx),
      insert: idx >= grid.rows.length
    })
  }
  return grid.rowState.get(idx)
}

export function keyOf(grid, idx) {
  const ri = grid.rowIdentity
  if (!ri?.keyColumns?.length) return null
  if (idx >= grid.rows.length) return null
  const keyVals = ri.keys?.[idx]
  if (keyVals) {
    if (keyVals.length < ri.keyColumns.length || ri.keyColumns.some((_, index) => keyVals[index] == null)) return null
    const key = {}
    ri.keyColumns.forEach((col, i) => {
      key[col] = keyVals[i]
    })
    return key
  }
  // 无 keys 矩阵时用列 primaryKey 从当前行取值
  const row = grid.rows[idx]
  if (!row) return null
  const key = {}
  for (const name of ri.keyColumns) {
    const ci = grid.columns.findIndex((c) => grid._colLabel(c) === name)
    if (ci < 0 || row[ci] == null) return null
    if (ci < 0) return null
    key[name] = row[ci]
  }
  return key
}

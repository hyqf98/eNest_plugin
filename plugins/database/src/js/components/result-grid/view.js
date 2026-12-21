/**
 * view.js — 结果网格视图层：客户端排序（三态）、列筛选、分页切片与服务器分页选项；只决定展示顺序，模型行索引不变。
 * 所有函数接收 ResultGrid 实例 grid（原类方法体原样搬出，this → grid）。
 */

import { hasBufferedValues } from './model.js'
import { resolveResultView } from '../result-views/registry.js'

/** 排序比较：NULL 最小，数字/日期可比则数值比较，否则字符串本地化比较 */
export function cmpRows(grid, ci) {
  const dir = grid.sortDir === 'desc' ? -1 : 1
  const col = grid.columns[ci]
  const numeric = col?.dataType ? /int|number|decimal|double|float|real|bit/i.test(col.dataType) : false
  return (a, b) => {
    const va = a[ci]
    const vb = b[ci]
    if (va === null || va === undefined) return vb === null || vb === undefined ? 0 : -dir
    if (vb === null || vb === undefined) return dir
    if (numeric || (typeof va === 'number' && typeof vb === 'number')) {
      const na = Number(va)
      const nb = Number(vb)
      if (Number.isFinite(na) && Number.isFinite(nb)) return (na - nb) * dir
    }
    return String(va).localeCompare(String(vb), 'zh-Hans-CN', { numeric: true }) * dir
  }
}

/** 列头三态排序：none → asc → desc → none */
export function cycleSort(grid, ci) {
  if (grid.serverPage) { const column = grid.columns[ci]?.name, current = grid.serverPage.order?.find((item) => item.column === column); grid.onServerSort(column, !current ? 'asc' : current.direction === 'asc' ? 'desc' : null); return }
  if (grid.sortCol !== ci) {
    grid.sortCol = ci
    grid.sortDir = 'asc'
  } else if (grid.sortDir === 'asc') grid.sortDir = 'desc'
  else {
    grid.sortCol = null
    grid.sortDir = null
  }
  grid._renderHead()
  grid._applyView({ resetScroll: true })
}

/** 单元格匹配文本（过滤用，不截断长文本） */
export function cellText(grid, idx, ci) {
  const st = grid.rowState.get(idx)
  const row = grid.rows[idx]
  const raw =
    hasBufferedValues(st) ? st.current?.[ci] : row?.[ci]
  if (raw === null || raw === undefined) return 'NULL'
  if (typeof raw === 'object') return JSON.stringify(raw)
  return String(raw)
}

export function pageCount(grid) {
  return Math.max(1, Math.ceil(grid.viewAllIdxs.length / grid.pageSize))
}

export function filterLoaded(grid, column, text) {
  if (grid.serverPage) return
  grid.filters = text ? { [column]: text } : {}
  grid.page = 0
  grid._renderHead()
  grid._applyView({ resetScroll: true })
}

export function setViewOptions(grid, { readOnly, serverPage, pageSize, viewContext }) {
  if (viewContext && typeof viewContext === 'object') {
    grid.viewContext = { ...(grid.viewContext || {}), ...viewContext }
  }
  grid.readOnly = !!readOnly
  grid.serverPage = serverPage
  grid.pageSize = serverPage ? Math.max(1, grid.rows.length) : Math.max(1, Number(pageSize) || 200)
  if (serverPage) grid.filters = {}
  const resolvedView = resolveResultView({
    result: grid.data,
    columns: grid.columns,
    rows: grid.rows,
    viewContext: grid.viewContext || {}
  })
  grid._setResultView(resolvedView)
  grid._refreshEditable()
  grid._syncResultDomMode()
  grid._renderHead()
  grid._applyView()
}

/** 过滤 + 排序 + 分页 → viewIdxs；sort/filter/page 变化后调用 */
export function applyView(grid, { resetScroll = false } = {}) {
  const hasFilter = Object.values(grid.filters).some((v) => String(v ?? '').trim() !== '')
  let idxs = [...grid.rows.keys()].filter(index => !grid.committedDeletedRows.has(index))
  if (hasFilter) {
    idxs = idxs.filter((i) =>
      Object.entries(grid.filters).every(([ci, kw]) => {
        const q = String(kw ?? '').trim().toLowerCase()
        if (!q) return true
        return grid._cellText(i, Number(ci)).toLowerCase().includes(q)
      })
    )
  }
  if (!grid.serverPage && grid.sortCol != null && grid.sortDir) {
    const cmp = grid._cmpRows(grid.sortCol)
    // 排序时优先用脏值/新增值比较，保证编辑后顺序即时反映
    idxs.sort((a, b) => cmp(grid._sortRow(a), grid._sortRow(b)))
  }
  grid.viewAllIdxs = idxs
  // 页码越界（过滤后行数变少）回退到最后一页
  if (grid.page >= grid._pageCount()) grid.page = grid._pageCount() - 1
  if (grid.page < 0) grid.page = 0
  const start = grid.page * grid.pageSize
  grid.viewIdxs = idxs.slice(start, start + grid.pageSize).concat(grid.insertedRows.map((r) => r._idx))
  if (grid.viewId !== 'table') {
    grid._syncSemanticView()
    return
  }
  if (resetScroll) grid.el.viewport.scrollTop = 0
  grid._renderRows()
}

/** 排序比较用行数据：脏行取 current，干净行取原行 */
export function sortRow(grid, idx) {
  const st = grid.rowState.get(idx)
  if (hasBufferedValues(st) && st.current) return st.current
  return grid._getRow(idx)
}

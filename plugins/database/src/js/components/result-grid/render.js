/**
 * render.js — 结果网格的展示控制：准备只读快照、更新 DOM、同步选择状态与滚动布局。
 * HTML 由 ./templates.js 生成；本模块保留 ResultGrid 实例读取、事件绑定与虚拟行生命周期。
 */

import { selectionBarMarkup, gridHeadMarkup, gridRowMarkup, pagerMarkup } from './templates.js'
import { resultViewLabel } from '../result-views/registry.js'

export function renderSelbar(grid) {
  const bar = grid.el.selbar
  if (!bar) return
  const pending = grid.pendingChanges()
  const dirty = pending.length > 0
  const sel = grid.selectedRows.size
  const canWrite = grid.editable && !grid.readOnly && !grid.isMutationLocked()
  const show = sel > 0 || dirty
  bar.hidden = !show
  if (!show) {
    bar.innerHTML = ''
    return
  }
  bar.innerHTML = selectionBarMarkup({ sel, pending, dirty, canWrite, undoAvailable: !!grid.undoStack.length })
}

export function renderBadge(grid) {
  const b = grid.el.badge
  if (!b) return
  // 徽标默认隐藏：标题行已经显示表名，重复一遍只是占地方
  // 只在只读或专用视图时显示，提醒用户当前不能编辑
  const shouldHide = !grid.readOnly && grid.viewId === 'table'
  if (!grid.data && !grid.insertedRows.length) {
    b.textContent = '—'
    b.title = ''
    b.className = 'badge'
    b.hidden = shouldHide
    return
  }
  if (grid.viewId !== 'table') {
    b.innerHTML = `<svg class="nav-icon" width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="4" y="8" width="12" height="9" rx="2"/><path d="M7 8V6a3 3 0 0 1 6 0v2"/></svg><span>${resultViewLabel(grid.viewId)} · 只读</span>`
    b.title = '此驱动结果使用专用分析视图；写入命令仍在查询编辑器中确认后执行'
    b.className = 'badge'
    b.hidden = false
    return
  }
  if (grid.readOnly) {
    b.innerHTML = '<svg class="nav-icon" width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="4" y="8" width="12" height="9" rx="2"/><path d="M7 8V6a3 3 0 0 1 6 0v2"/></svg><span>只读</span>'
    b.title = '当前连接、控制台或运行中的任务不允许修改此结果'
    b.className = 'badge warn'
    b.hidden = false
    return
  }
  if (!grid.editable) {
    const noKey = grid.driverUpdatable && grid.rows.length && !grid.rowIdentity?.keyColumns?.length
    b.innerHTML = `<svg class="nav-icon" width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="4" y="8" width="12" height="9" rx="2"/><path d="M7 8V6a3 3 0 0 1 6 0v2"/></svg><span>${noKey ? '无主键 · 只读' : '只读'}</span>`
    b.title = noKey ? '结果没有可靠的行主键。请从连接面板打开表数据后编辑；仅指定表名不会获得修改权限。' : '宿主或数据库驱动将此结果标记为只读'
    b.className = 'badge warn'
    return
  }
  b.textContent = '可编辑'
  b.title = '修改先保存在本地，确认提交后才写入数据库'
  b.className = 'badge ok'
  b.hidden = false
}

export function renderHead(grid) {
  const cols = grid.columns
  grid.el.head.innerHTML = gridHeadMarkup({
    cols, tpl: grid._gridTemplate(), rowWidth: grid._rowWidth(),
    primaryColumns: cols.map((_, i) => grid._isPrimaryColumn(i)),
    labels: cols.map(c => grid._colLabel(c)),
    sortCol: grid.sortCol, sortDir: grid.sortDir, serverPage: !!grid.serverPage,
    rowHeight: grid.rowHeight, filterOpen: grid.filterOpen, filters: grid.filters,
    hiddenColumns: grid.hiddenColumns, pinnedColumns: grid.pinnedColumns
  })
  grid._applyColumnLayout()
  grid.el.columnSettings.hidden = !cols.length || grid.viewId !== 'table'
  grid.el.filterToggle.hidden = !cols.length || !!grid.serverPage || grid.viewId !== 'table'
  grid.el.filterToggle.title = '仅筛选已加载结果'
  grid.el.filterToggle.classList.toggle('active', grid.filterOpen)
  grid.el.filterToggle.style.color = grid.filterOpen ? 'var(--accent)' : ''
  grid.el.head.querySelector('[data-act=sel-all]')?.addEventListener('change', (e) => {
    // 全选作用于当前视图（排序/筛选/分页后的可见行）
    if (e.target.checked) grid.viewIdxs.forEach((i) => grid.selectedRows.add(i))
    else grid.viewIdxs.forEach(index => grid.selectedRows.delete(index))
    grid._renderRows()
    grid.onSelectionChange(grid.selectedRows)
  })
}

export function allRowIndices(grid) {
  return [...grid.rows.keys(), ...grid.insertedRows.map((r) => r._idx)].filter(index => !grid.committedDeletedRows.has(index))
}

export function renderRows(grid, { preserveEditor = false, scrollOnly = false } = {}) {
  if (grid.viewId !== 'table') {
    grid._syncSemanticView()
    return
  }
  const editor = grid.el.cellEditor
  const retainEditor = preserveEditor && editor && !editor.hidden
  const editorSelection = retainEditor ? { focused: document.activeElement === editor, start: editor.selectionStart, end: editor.selectionEnd, direction: editor.selectionDirection } : null
  if (editor && !editor.hidden && !retainEditor) grid._commitEdit()
  const viewport = grid.el.viewport
  const canvas = grid.el.canvas
  const view = grid.viewIdxs
  const total = view.length
  const scrollTop = viewport.scrollTop
  grid._renderedScrollTop = scrollTop
  const h = viewport.clientHeight || 300
  grid._renderedHeight = viewport.clientHeight
  const rowHeight = grid.rowHeight
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 5)
  const end = Math.min(total, Math.ceil((scrollTop + h) / rowHeight) + 5)
  // 只滚动时保留重叠行和当前焦点。刷新、筛选、编辑及切页仍完整渲染。
  if (scrollOnly && grid.renderedStart === start && grid.renderedEnd === end) return
  grid.renderedStart = start
  grid.renderedEnd = end
  const layout = grid._columnLayout()
  canvas.style.height = `${total * rowHeight}px`
  canvas.style.paddingTop = `${total ? start * rowHeight : 0}px`
  canvas.style.width = `${layout.totalWidth}px`
  const hasEmptyResult = !!grid.data && !total
  grid.el.empty.hidden = !hasEmptyResult
  if (hasEmptyResult) {
    const filtered = Object.values(grid.filters).some(Boolean) || grid.serverPage?.filters?.length
    const message = filtered ? '没有匹配的数据' : !grid.columns.length && grid.data.affectedRows != null ? '执行完成' : '暂无数据'
    const label = grid.el.empty.firstElementChild
    if (label.textContent !== message) label.textContent = message
  }

  const primaryColumns = grid.columns.map((_, ci) => grid._isPrimaryColumn(ci))
  const frag = document.createDocumentFragment()
  const retained = new Set()
  if (scrollOnly) {
    const visible = new Set(view.slice(start, end))
    for (const tr of canvas.querySelectorAll('.tr[data-row]')) {
      const index = Number(tr.dataset.row)
      if (visible.has(index)) retained.add(index)
      else tr.remove()
    }
  }
  for (let vi = start; vi < end; vi++) {
    const i = view[vi]
    if (retained.has(i)) {
      if (frag.childElementCount) canvas.prepend(frag)
      continue
    }
    const row = grid._getRow(i)
    if (!row) continue
    const st = grid._ensureState(i)
    const tr = document.createElement('div')
    tr.className = `tr row-${st.status}${vi % 2 ? ' row-alt' : ''}${grid.selectedRows.has(i) ? ' selected' : ''}`
    tr.dataset.row = i
    tr.setAttribute('role', 'row')
    tr.setAttribute('aria-selected', String(grid.selectedRows.has(i)))
    tr.style.height = `${rowHeight}px`
    tr.style.gridTemplateColumns = layout.template
    tr.style.width = `${layout.totalWidth}px`
    tr.style.minWidth = `${layout.totalWidth}px`
    tr.innerHTML = gridRowMarkup({
      i, row, st, rowNo: grid.page * grid.pageSize + vi + 1,
      selected: grid.selectedRows.has(i), columns: grid.columns,
      primaryColumns, cellSel: grid.cellSel,
      hiddenColumns: grid.hiddenColumns, pinnedColumns: grid.pinnedColumns
    })
    // 行首两格为复选框和行号，新进视口的行也要应用当前固定列偏移。
    for (const [column, left] of layout.pinnedLeft) {
      tr.children[column + 2].style.setProperty('--pin-left', `${left}px`)
    }
    frag.appendChild(tr)
  }
  if (scrollOnly) {
    canvas.append(frag)
    return
  }
  // A window/pane resize may require more virtual rows; retain the live input,
  // selection and focus while moving its DOM node across the row refresh.
  grid._movingEditor = retainEditor
  if (retainEditor) frag.appendChild(editor)
  canvas.replaceChildren(frag)
  if (retainEditor) {
    grid._positionCellEditor()
    if (editorSelection.focused) editor.focus({ preventScroll: true })
    editor.setSelectionRange(editorSelection.start, editorSelection.end, editorSelection.direction)
  }
  grid._movingEditor = false
  grid._syncHorizontalScroll()
  const selectAll = grid.el.head.querySelector('[data-act=sel-all]')
  if (selectAll) { selectAll.checked = !!view.length && view.every(index => grid.selectedRows.has(index)); selectAll.indeterminate = !selectAll.checked && view.some(index => grid.selectedRows.has(index)) }
  grid._renderPager()
  grid._renderStatus()
  grid._renderBadge()
  grid._renderSelbar()
}

/** 底部分页条：客户端分页（宿主 db.execute 无 offset 能力） */
export function renderPager(grid) {
  if (grid.serverPage) { grid.el.pager.hidden = true; return }
  const pager = grid.el.pager
  if (!pager) return
  const total = grid.viewAllIdxs.length
  if (!grid.columns.length || !grid.rows.length) {
    pager.hidden = true
    pager.dataset.sig = ''
    return
  }
  pager.hidden = false
  const pages = grid._pageCount()
  const page = Math.min(grid.page, pages - 1)
  const sizes = [50, 100, 200, 500]
  if (!sizes.includes(grid.pageSize)) sizes.unshift(grid.pageSize)
  const from = total ? page * grid.pageSize + 1 : 0
  const to = Math.min(total, (page + 1) * grid.pageSize)
  // 滚动也会触发 _renderRows：内容未变时跳过重建，避免 select 交互被打断
  const confirmedInserts = grid.insertedRows.filter(row => grid.rowState.get(row._idx)?.committedInsert).length
  const sig = `${from}-${to}/${total}/${pages}/${grid.pageSize}/${confirmedInserts}`
  if (pager.dataset.sig === sig) return
  pager.dataset.sig = sig
  pager.innerHTML = pagerMarkup({ from, to, total, confirmedInserts, page, pages, sizes, pageSize: grid.pageSize })
}

export function renderStatus(grid) {
  const data = grid.data
  const parts = []
  if (data) {
    const filtered = grid.viewAllIdxs.length
    const total = grid.rows.length - grid.committedDeletedRows.size
    // 行数：过滤/排序生效时展示 过滤后/总数
    parts.push(
      filtered === total ? `${total} 行` : `行 ${filtered}/${total}`
    )
    if (data.affectedRows != null) parts.push(`影响 ${data.affectedRows}`)
    if (data.durationMs != null) parts.push(`${data.durationMs} ms`)
    // 达到 maxRows 截断时提示（宿主 QueryResult.truncated）
    if (data.truncated) parts.push('已达行数上限，结果可能被截断')
    const confirmedInserts = grid.insertedRows.filter(row => grid.rowState.get(row._idx)?.committedInsert).length
    if (confirmedInserts) parts.push(`${confirmedInserts} 行已写入，刷新获取生成值`)
  }
  if (grid.tableRef) {
    parts.push(
      `表 ${[grid.tableRef.database, grid.tableRef.schema, grid.tableRef.table].filter(Boolean).join('.')}`
    )
  }
  grid.el.status.textContent = parts.join(' · ')
}

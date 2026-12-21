/**
 * index.js — 结果网格（ResultGrid）：虚拟滚动表格、行状态 CRUD 与变更集、客户端或服务器分页。
 * 本文件只保留实例状态、DOM 骨架、结果快照与批量结果写回；其余方法按职责拆到同目录各模块，这里保留同名委托以维持原型 API。
 */
import { columnAlignment } from '../../gridLayout.js'
import { ROW_H, applyBatchToBuffer } from './model.js'
import * as model from './model.js'
import * as bind from './bind.js'
import * as layout from './layout.js'
import * as render from './render.js'
import { gridMarkup } from './templates.js'
import * as navigation from './navigation.js'
import * as editing from './editing.js'
import * as contextMenu from './contextMenu.js'
import * as columns from './columns.js'
import * as view from './view.js'
import * as exportData from './export.js'
import { openValueInspector } from '../../documentInspector.js'
import { createResultView, resolveResultView } from '../result-views/registry.js'

export class ResultGrid {
  constructor(root, opts = {}) {
    this.root = root
    this.onSelectionChange = opts.onSelectionChange || (() => {})
    this.onCommit = opts.onCommit || (() => {})
    this.onRevert = opts.onRevert || (() => {})
    this.onExport = opts.onExport || (() => {})
    this.onImport = opts.onImport || (() => {})
    this.onGenerateSql = opts.onGenerateSql || (() => {})
    this.onRefresh = opts.onRefresh || (() => {})
    this.onExportCsv = opts.onExportCsv || null
    this.onContextMenu = opts.onContextMenu || null
    this.onServerSort = opts.onServerSort || (() => {})
    this.onServerFilter = opts.onServerFilter || (() => {})
    this.isMutationLocked = opts.isMutationLocked || (() => false)
    this.onPageChange = opts.onPageChange || (() => {})
    this.onPageSizeChange = opts.onPageSizeChange || (() => {})
    this.data = null
    this.tableRef = null
    this.editable = false
    this.driverUpdatable = false
    this.readOnly = false
    this.rowIdentity = null
    this.columns = []
    this.rows = []
    this.rowState = new Map()
    this.insertedRows = []
    this.committedDeletedRows = new Set()
    this.selectedRows = new Set()
    this.cellSel = null
    this.selectionAnchor = null
    this.undoStack = []
    this.redoStack = []
    this.dialect = opts.dialect || 'mysql'
    this.viewId = 'table'
    this.viewContext = {}
    this.semanticView = null
    this._pendingSemanticState = null
    // —— 视图层（排序 / 筛选 / 分页）：仅决定展示顺序，模型行索引（rows/rowState/selectedRows 键）不变 ——
    this.sortCol = null // 列索引 | null
    this.sortDir = null // 'asc' | 'desc' | null（三态：none → asc → desc → none）
    this.filterOpen = false
    this.filters = {} // 列索引 -> 关键词（contains，客户端过滤）
    this.page = 0
    this.pageSize = Number(opts.pageSize) > 0 ? Number(opts.pageSize) : 200
    this.viewAllIdxs = [] // 筛选+排序后的全部模型行索引（不含新增行）
    this.viewIdxs = [] // 当前页切片 + 新增行，_renderRows 按此渲染
    this.rowHeight = ROW_H
    this.columnWidths = {}
    this.hiddenColumns = new Set()
    this.pinnedColumns = new Set()
    this._columnPopover = null
    this._build()
    this._bind()
  }

  _build() {
    this.root.innerHTML = gridMarkup()
    this.el = {
      badge: this.root.querySelector('[data-el=badge]'),
      selbar: this.root.querySelector('[data-el=selbar]'),
      columnSettings: this.root.querySelector('[data-el=columnSettings]'),
      filterToggle: this.root.querySelector('[data-el=filterToggle]'),
      head: this.root.querySelector('[data-el=head]'),
      viewport: this.root.querySelector('[data-el=viewport]'),
      canvas: this.root.querySelector('[data-el=canvas]'),
      empty: this.root.querySelector('[data-el=empty]'),
      status: this.root.querySelector('[data-el=status]'),
      cellEditor: this.root.querySelector('[data-el=cellEditor]'),
      pager: this.root.querySelector('[data-el=pager]'),
      cellview: this.root.querySelector('[data-el=cellview]'),
      resultView: this.root.querySelector('[data-el=resultView]')
    }
    this.el.rowMetric = this.root.querySelector('[data-el=rowMetric]')
    this.el.body = this.root.querySelector('[data-el=body]')
  }

  _setRowHeight(height) {
    if (this.viewId !== 'table') return
    if (!Number.isFinite(height) || height <= 0 || Math.abs(height - this.rowHeight) < 0.01) return
    this._commitEdit()
    const anchor = this.el.viewport.scrollTop / this.rowHeight
    this.rowHeight = height
    this._applyColumnLayout()
    this._renderRows()
    this.el.viewport.scrollTop = anchor * height
    this._renderRows()
  }

  setDialect(dialect) { this.dialect = dialect || 'mysql' }

  _bufferSnapshot() {
    return structuredClone({ rowState: this.rowState, insertedRows: this.insertedRows, selectedRows: this.selectedRows, cellSel: this.cellSel })
  }

  _recordUndo() {
    this.undoStack.push(this._bufferSnapshot())
    if (this.undoStack.length > 20) this.undoStack.shift()
    this.redoStack = []
  }

  undoLocal(redo = false) {
    if (this.isMutationLocked() || this.readOnly || !this.editable) return false
    this._commitEdit()
    const from = redo ? this.redoStack : this.undoStack, to = redo ? this.undoStack : this.redoStack
    if (!from.length) return false
    to.push(this._bufferSnapshot())
    Object.assign(this, from.pop())
    this._applyView(); this.onSelectionChange(this.selectedRows); this.onRevert()
    return true
  }

  setResult({ result, tableRef, readOnly, driverUpdatable, pageSize, serverPage, viewContext }) {
    this._closeColumnSettings()
    this._disposeSemanticView()
    this._cancelEdit()
    this._pendingSemanticState = null
    this.serverPage = serverPage || null
    this.data = result || null
    this.columns = result?.columns || []
    this.columnWidths = {}
    this.hiddenColumns = new Set()
    this.pinnedColumns = new Set()
    this._layoutCache = null
    this.rows = Array.isArray(result?.rows) ? result.rows : []
    this.rowIdentity = result?.rowIdentity || null
    if (!this.rowIdentity?.keyColumns?.length && this.columns.length) {
      const pkIdx = []
      const keyColumns = []
      this.columns.forEach((c, i) => {
        if (c?.primaryKey || c?.pk) {
          keyColumns.push(this._colLabel(c))
          pkIdx.push(i)
        }
      })
      if (keyColumns.length) {
        this.rowIdentity = {
          keyColumns,
          keys: this.rows.map((row) => pkIdx.map((i) => row[i]))
        }
      }
    }
    this.tableRef = tableRef || result?.tableRef || null
    this.readOnly = !!readOnly
    this.driverUpdatable = !!driverUpdatable
    this.viewContext = viewContext && typeof viewContext === 'object' ? { ...viewContext } : {}
    this.viewId = resolveResultView({ result, columns: this.columns, rows: this.rows, viewContext: this.viewContext })
    this._refreshEditable()
    this._syncResultDomMode()
    if (result?.tableRef && !this.tableRef) this.tableRef = result.tableRef
    this.rowState.clear()
    this.insertedRows = []
    this.committedDeletedRows = new Set()
    this.selectedRows.clear()
    this.cellSel = null
    this.selectionAnchor = null
    this.undoStack = []; this.redoStack = []
    this._lastChangeIdxs = null
    // 新结果集：视图状态归零（pageSize 取传入持久化值）
    const ps = Number(pageSize)
    if (ps > 0) this.pageSize = ps
    this.sortCol = serverPage?.order?.length ? this.columns.findIndex((column) => column.name === serverPage.order[0].column) : null
    this.sortDir = serverPage?.order?.[0]?.direction || null
    if (serverPage) this.pageSize = Math.max(1, this.rows.length)
    this.filters = {}
    this.page = 0
    this.filterOpen = false
    this.el.viewport.scrollTop = 0
    this.el.viewport.scrollLeft = 0
    if (this.el.resultView) this.el.resultView.replaceChildren()
    this._renderHead()
    this._applyView()
  }

  _syncResultDomMode() {
    const semantic = this.viewId !== 'table'
    this.root.classList.toggle('result-grid--semantic', semantic)
    this.root.dataset.resultView = this.viewId
    if (this.el.resultView) this.el.resultView.hidden = !semantic
    if (this.el.head) this.el.head.hidden = semantic
    if (this.el.viewport) this.el.viewport.hidden = semantic
    if (semantic) {
      if (this.el.empty) this.el.empty.hidden = true
      if (this.el.filterToggle) this.el.filterToggle.hidden = true
      if (this.el.columnSettings) this.el.columnSettings.hidden = true
    }
  }

  _refreshEditable() {
    this.editable = this.viewId === 'table'
      && !this.readOnly
      && this.driverUpdatable
      && this.data?.editable !== false
      && !!(this.rowIdentity?.keyColumns?.length || !this.rows.length && this.tableRef)
    return this.editable
  }

  _setResultView(viewId) {
    if (viewId === this.viewId) return false
    this._disposeSemanticView()
    this._pendingSemanticState = null
    this.viewId = viewId
    this._refreshEditable()
    this._syncResultDomMode()
    return true
  }

  /** Runtime-only tab state. Results remain immutable; only editable buffers are copied. */
  captureState() {
    this._commitEdit()
    const buffers = structuredClone({ rowState: this.rowState, insertedRows: this.insertedRows, committedDeletedRows: this.committedDeletedRows })
    return {
      data: this.data, columns: this.columns, rows: this.rows, rowIdentity: this.rowIdentity,
      tableRef: this.tableRef, readOnly: this.readOnly, editable: this.editable,
      driverUpdatable: this.driverUpdatable, serverPage: structuredClone(this.serverPage || null),
      ...buffers, selectedRows: new Set(this.selectedRows), cellSel: this.cellSel ? { ...this.cellSel } : null,
      selectionAnchor: this.selectionAnchor, dialect: this.dialect,
      columnWidths: { ...this.columnWidths },
      hiddenColumns: [...this.hiddenColumns],
      pinnedColumns: [...this.pinnedColumns],
      undoStack: structuredClone(this.undoStack), redoStack: structuredClone(this.redoStack),
      sortCol: this.sortCol, sortDir: this.sortDir, filterOpen: this.filterOpen,
      filters: { ...this.filters }, page: this.page, pageSize: this.pageSize,
      lastChangeIdxs: this._lastChangeIdxs?.slice() || null,
      scrollTop: this.el.viewport.scrollTop, scrollLeft: this.el.viewport.scrollLeft, rowHeight: this.rowHeight,
      viewId: this.viewId, viewContext: structuredClone(this.viewContext || {}),
      semanticState: this.semanticView?.captureState?.() || null
    }
  }

  /** Restore a retained result without setResult(), which intentionally clears pending edits. */
  restoreState(snapshot, options = {}) {
    if (!snapshot) return false
    this._closeColumnSettings()
    this._disposeSemanticView()
    this._cancelEdit()
    const buffers = structuredClone({ rowState: snapshot.rowState, insertedRows: snapshot.insertedRows, committedDeletedRows: snapshot.committedDeletedRows || new Set() })
    for (const key of ['data', 'columns', 'rows', 'rowIdentity', 'tableRef', 'readOnly', 'driverUpdatable', 'sortCol', 'sortDir', 'filterOpen', 'page', 'pageSize']) this[key] = snapshot[key]
    const savedContext = snapshot.viewContext && typeof snapshot.viewContext === 'object'
      ? structuredClone(snapshot.viewContext)
      : { ...this.viewContext }
    const latestContext = options.viewContext && typeof options.viewContext === 'object' ? options.viewContext : {}
    this.viewContext = { ...savedContext, ...latestContext }
    this.viewId = resolveResultView({ result: this.data, columns: this.columns, rows: this.rows, viewContext: this.viewContext })
    this._pendingSemanticState = this.viewId !== 'table' && snapshot.viewId === this.viewId
      ? snapshot.semanticState || null
      : null
    this._refreshEditable()
    this._syncResultDomMode()
    this.serverPage = structuredClone(snapshot.serverPage || null)
    this.rowState = buffers.rowState
    this.insertedRows = buffers.insertedRows
    this.committedDeletedRows = buffers.committedDeletedRows
    this.selectedRows = new Set(snapshot.selectedRows)
    this.cellSel = snapshot.cellSel ? { ...snapshot.cellSel } : null
    this.selectionAnchor = snapshot.selectionAnchor ?? null
    this.dialect = snapshot.dialect || 'mysql'
    this.columnWidths = { ...snapshot.columnWidths }
    const hiddenColumns = new Set((snapshot.hiddenColumns || []).filter(index => Number.isInteger(index) && index >= 0 && index < this.columns.length))
    this.hiddenColumns = hiddenColumns.size >= this.columns.length ? new Set() : hiddenColumns
    this.pinnedColumns = new Set((snapshot.pinnedColumns || []).filter(index => Number.isInteger(index) && index >= 0 && index < this.columns.length && !this.hiddenColumns.has(index)))
    this._layoutCache = null
    this.undoStack = structuredClone(snapshot.undoStack || []); this.redoStack = structuredClone(snapshot.redoStack || [])
    this.filters = { ...snapshot.filters }
    this._lastChangeIdxs = snapshot.lastChangeIdxs?.slice() || null
    this._renderHead()
    this._applyView()
    if (this.viewId !== 'table') return true
    // Apply after the canvas receives its height, otherwise the browser clamps the old scroll offset.
    this.el.viewport.scrollTop = (snapshot.scrollTop || 0) * this.rowHeight / (snapshot.rowHeight || this.rowHeight)
    this.el.viewport.scrollLeft = snapshot.scrollLeft || 0
    this._syncHorizontalScroll()
    this._renderRows()
    this.onSelectionChange(this.selectedRows)
    return true
  }

  hasPendingChanges() {
    this._commitEdit()
    return this.pendingChanges().length > 0
  }

  setTableRef(tableRef) {
    this.tableRef = tableRef
    this._refreshEditable()
    this._renderBadge()
  }

  updateColumnMetadata(columns) {
    if (!Array.isArray(columns) || columns.length !== this.columns.length || columns.some((column, index) => this._colLabel(column) !== this._colLabel(this.columns[index]))) return false
    this.columns = columns
    // Metadata only changes labels; never disturb the live cell editor or its selection.
    this._renderHead()
    this.el.canvas?.querySelectorAll?.('[role=gridcell][data-c]').forEach(cell => {
      cell.classList.remove('align-text', 'align-numeric', 'align-boolean')
      cell.classList.add(`align-${columnAlignment(columns[Number(cell.dataset.c)])}`)
    })
    if (this.el.cellEditor && !this.el.cellEditor.hidden) this.el.cellEditor.dataset.alignment = columnAlignment(columns[Number(this.el.cellEditor.dataset.c)])
    if (this.viewId !== 'table') this._syncSemanticView()
    return true
  }

  _mountSemanticView() {
    const host = this.el.resultView
    if (!host) return false
    const controller = createResultView(this.viewId, host, this)
    if (!controller) return false
    this.semanticView = controller
    try {
      host.replaceChildren()
      controller.mount?.()
      controller.update?.()
      if (this._pendingSemanticState) {
        controller.restoreState?.(this._pendingSemanticState)
        this._pendingSemanticState = null
      }
      return true
    } catch {
      controller.dispose?.()
      this.semanticView = null
      host.replaceChildren()
      return false
    }
  }

  _syncSemanticView() {
    if (this.viewId === 'table') return
    let mountedNow = false
    if (!this.semanticView) {
      mountedNow = this._mountSemanticView()
    }
    if (!this.semanticView) {
      this.viewId = 'table'
      this._syncResultDomMode()
      this._renderHead()
      this._renderRows()
      return
    }
    this._syncResultDomMode()
    if (!mountedNow) this.semanticView.update?.()
    this.semanticView.syncSelection?.()
    this._renderPager()
    this._renderStatus()
    this._renderBadge()
    this._renderSelbar()
  }

  _disposeSemanticView() {
    this.semanticView?.dispose?.()
    this.semanticView = null
    if (this.el?.resultView) this.el.resultView.replaceChildren()
  }

  getVisibleRowsData() {
    return this.viewIdxs.map(index => ({ index, row: this._getRow(index) || [] })).filter(entry => entry.row.length)
  }

  setSemanticSelection(indices, { active = null, range = false } = {}) {
    let next = [...new Set(indices || [])].filter(index => this._getRow(index))
    const activeIndex = active == null ? next[0] : active
    if (range && active != null && this.selectionAnchor != null) {
      const anchor = this.viewIdxs.indexOf(this.selectionAnchor), end = this.viewIdxs.indexOf(active)
      if (anchor >= 0 && end >= 0) next = this.viewIdxs.slice(Math.min(anchor, end), Math.max(anchor, end) + 1)
    }
    this.selectedRows = new Set(next)
    if (activeIndex != null && this._getRow(activeIndex)) {
      this.cellSel = { row: activeIndex, col: '0' }
      this.selectionAnchor = activeIndex
    } else if (!next.length) {
      this.cellSel = null
      this.selectionAnchor = null
    }
    this.semanticView?.syncSelection?.()
    this._renderSelbar()
    this.onSelectionChange(new Set(this.selectedRows))
  }

  openSemanticValue(value, title = '结果详情') {
    const selectedRow = this.selectedRows.size ? this._sortRow([...this.selectedRows][0]) : this.cellSel ? this._sortRow(this.cellSel.row) : null
    return openValueInspector(value, title, {
      connectionId: this.viewContext?.connectionId,
      taskId: this.viewContext?.tabId,
      editorId: this.viewContext?.editorId,
      resultId: this.viewContext?.resultId,
      column: this.cellSel ? this.columns[Number(this.cellSel.col)]?.name : title,
      row: selectedRow,
      columns: this.columns,
      sql: this.data?.sql || ''
    })
  }

  getSelectionContext(scope = 'selected') {
    if (this.semanticView?.getSelectionContext) return this.semanticView.getSelectionContext(scope)
    const indices = scope === 'selected'
      ? [...this.selectedRows]
      : scope === 'page' ? this.viewIdxs : [...this.viewAllIdxs, ...this.insertedRows.map(row => row._idx)]
    const rows = indices.filter(index => this._getRow(index)).map(index => (this._sortRow(index) || []).slice())
    return {
      ...this.viewContext,
      view: 'table',
      format: this.data?.format || 'table',
      scope,
      sql: this.data?.sql || '',
      columns: this.columns.map(column => ({ ...column })),
      rows
    }
  }

  /**
   * @param batchResult 宿主 BatchResult
   * @param changes 本次提交的 RowChange[]（含 _idx），用于 index → 本地行映射
   */
  applyBatchResult(batchResult, changes) {
    const list = Array.isArray(changes) && changes.length ? changes : this.toRowChanges()
    const result = applyBatchToBuffer(this, batchResult, list)
    this.undoStack = []; this.redoStack = []
    this._applyView()
    return result
  }

  applyBatchResultToState(snapshot, batchResult, changes = []) {
    if (!snapshot) return { snapshot, anyFail: false, results: [] }
    const buffers = structuredClone({ rowState: snapshot.rowState, insertedRows: snapshot.insertedRows, committedDeletedRows: snapshot.committedDeletedRows || new Set() })
    const next = { ...snapshot, ...buffers, selectedRows: new Set(snapshot.selectedRows), cellSel: snapshot.cellSel ? { ...snapshot.cellSel } : null, undoStack: [], redoStack: [] }
    const result = applyBatchToBuffer(next, batchResult, changes)
    return { snapshot: next, ...result }
  }

  /* ── 以下方法体已按职责搬到各子模块，这里保留同名委托以维持原型 API ── */
  _bind(...args) { return bind.bindGridEvents(this, ...args) }
  _rowProblem(...args) { return editing.rowProblem(this, ...args) }
  _cellProblem(...args) { return editing.cellProblem(this, ...args) }
  _targetRows(...args) { return navigation.targetRows(this, ...args) }
  _selectRow(...args) { return navigation.selectRow(this, ...args) }
  _moveCell(...args) { return navigation.moveCell(this, ...args) }
  _gridKey(...args) { return navigation.gridKey(this, ...args) }
  applyCellEdits(...args) { return editing.applyCellEdits(this, ...args) }
  pasteCells(...args) { return editing.pasteCells(this, ...args) }
  openBatchEditor(...args) { return editing.openBatchEditor(this, ...args) }
  selectAllVisible(...args) {
    if (this.viewId !== 'table') {
      this.setSemanticSelection([...this.viewIdxs], { active: this.viewIdxs[0] })
      return
    }
    return navigation.selectAllVisible(this, ...args)
  }
  duplicateSelectedRows(...args) { return editing.duplicateSelectedRows(this, ...args) }
  revertSelectedRows(...args) { return editing.revertSelectedRows(this, ...args) }
  openBulkEdit(...args) { return editing.openBulkEdit(this, ...args) }
  openPasteDialog(...args) { return editing.openPasteDialog(this, ...args) }
  setSelectedNull(...args) { return editing.setSelectedNull(this, ...args) }
  revertSelected(...args) { return editing.revertSelected(this, ...args) }
  copyRows(...args) { return editing.copyRows(this, ...args) }
  _cmpRows(...args) { return view.cmpRows(this, ...args) }
  _cycleSort(...args) { return view.cycleSort(this, ...args) }
  _cellText(...args) { return view.cellText(this, ...args) }
  _pageCount(...args) { return view.pageCount(this, ...args) }
  filterLoaded(...args) { return view.filterLoaded(this, ...args) }
  setViewOptions(...args) { return view.setViewOptions(this, ...args) }
  _applyView(...args) { return view.applyView(this, ...args) }
  _sortRow(...args) { return view.sortRow(this, ...args) }
  _renderSelbar(...args) { return render.renderSelbar(this, ...args) }
  openOverflowMenu(event) {
    if (this.viewId !== 'table' && this.semanticView?.openOverflowMenu) return this.semanticView.openOverflowMenu(event)
    return contextMenu.openOverflowMenu(this, event)
  }
  openCellContextMenu(...args) { return contextMenu.openCellContextMenu(this, ...args) }
  askAssistant(...args) { return contextMenu.askAssistantForSelection(this, ...args) }
  sortColumn(...args) { return contextMenu.sortColumn(this, ...args) }
  openColumnContextMenu(...args) { return contextMenu.openColumnContextMenu(this, ...args) }
  _visibleColumnIndices(...args) { return columns.visibleColumnIndices(this, ...args) }
  _setColumnHidden(...args) { return columns.setColumnHidden(this, ...args) }
  _toggleColumnPinned(...args) { return columns.toggleColumnPinned(this, ...args) }
  resetColumnSettings(...args) { return columns.resetColumnSettings(this, ...args) }
  openColumnSettings(...args) { return columns.openColumnSettings(this, ...args) }
  _closeColumnSettings(...args) { return columns.closeColumnSettings(this, ...args) }
  copyActiveCell(...args) { return editing.copyActiveCell(this, ...args) }
  copyRowJson(...args) { return editing.copyRowJson(this, ...args) }
  discardChange(...args) { return editing.discardChange(this, ...args) }
  _renderBadge(...args) { return render.renderBadge(this, ...args) }
  _colLabel(...args) { return model.colLabel(this, ...args) }
  _isPrimaryColumn(...args) { return model.isPrimaryColumn(this, ...args) }
  _columnLayout(...args) { return layout.columnLayout(this, ...args) }
  _gridTemplate(...args) { return layout.gridTemplate(this, ...args) }
  _rowWidth(...args) { return layout.rowWidth(this, ...args) }
  _syncHorizontalScroll(...args) { return layout.syncHorizontalScroll(this, ...args) }
  _applyColumnLayout(...args) { return layout.applyColumnLayout(this, ...args) }
  _setColumnWidth(...args) { return layout.setColumnWidth(this, ...args) }
  _fitColumn(...args) { return layout.fitColumn(this, ...args) }
  _startColumnResize(...args) { return layout.startColumnResize(this, ...args) }
  _positionCellEditor(...args) { return layout.positionCellEditor(this, ...args) }
  _revealColumn(...args) { return layout.revealColumn(this, ...args) }
  _renderHead(...args) { return render.renderHead(this, ...args) }
  _allRowIndices(...args) { return render.allRowIndices(this, ...args) }
  _getRow(...args) { return model.getRow(this, ...args) }
  _ensureState(...args) { return model.ensureState(this, ...args) }
  _keyOf(...args) { return model.keyOf(this, ...args) }
  _renderRows(...args) { return render.renderRows(this, ...args) }
  _renderPager(...args) { return render.renderPager(this, ...args) }
  _renderStatus(...args) { return render.renderStatus(this, ...args) }
  _beginEdit(...args) { return editing.beginEdit(this, ...args) }
  _commitEdit(...args) { return editing.commitEdit(this, ...args) }
  _cancelEdit(...args) { return editing.cancelEdit(this, ...args) }
  _applyCell(...args) { return editing.applyCell(this, ...args) }
  insertRow(...args) { return editing.insertRow(this, ...args) }
  duplicateRow(...args) { return editing.duplicateRow(this, ...args) }
  markDeleteSelected(...args) { return editing.markDeleteSelected(this, ...args) }
  revertAll(...args) { return editing.revertAll(this, ...args) }
  pendingChanges(...args) { return editing.pendingChanges(this, ...args) }
  toRowChanges(...args) { return exportData.toRowChanges(this, ...args) }
  _tableRefForChange(...args) { return exportData.tableRefForChange(this, ...args) }
  sqlPreview(...args) { return exportData.sqlPreview(this, ...args) }
  getExportData(...args) { return exportData.getExportData(this, ...args) }
}

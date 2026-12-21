/**
 * MongoDB 文档结果视图：左侧定位采样文档，右侧显示可展开的 BSON 文档树或原始 JSON。
 * 缺失字段不补齐，字段只在当前文档内展开；原始表格仍作为回退入口保留。
 */
import { svgIcon } from '../../icons.js'
import {
  RESULT_CONTEXT_LIMITS,
  appendJsonTree,
  bindMatrixSelection,
  buildSelectionContextPayload,
  compactJson,
  copyWithStatus,
  escapeHtml,
  isRecord,
  matrixMarkup,
  openValueMenu,
  parseLooseJson,
  prettyJson,
  valueSummary,
  valueType
} from './shared.js'

function displayId(value) {
  if (isRecord(value)) {
    if ('$oid' in value) return String(value.$oid)
    if ('$numberLong' in value) return String(value.$numberLong)
    if ('$numberDecimal' in value) return String(value.$numberDecimal)
    if ('$binary' in value) return `binary(${value.$binary?.subType || '?'})`
  }
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'object') return compactJson(value)
  return String(value)
}

function documentSummary(document) {
  if (!isRecord(document)) return valueSummary(document, 74)
  const fields = Object.entries(document)
    .filter(([key]) => key !== '_id')
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${valueSummary(value, 28)}`)
  if (fields.length) return fields.join(' · ')
  return `${Object.keys(document).length} 个字段`
}

const SENSITIVE_FIELD = /(?:password|passwd|pwd|secret|token|apikey|authorization|cookie|private.?key|credential|dsn|connection.?string)/i

function semanticDocumentSummary(document) {
  if (!isRecord(document)) return valueSummary(document, 74)
  const fields = Object.entries(document)
    .filter(([key]) => key !== '_id' && !SENSITIVE_FIELD.test(key))
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${valueSummary(value, 28)}`)
  return fields.length ? fields.join(' · ') : `${Object.keys(document).length} 个字段`
}

function docIdOf(document, fallback, preferredField = '') {
  if (preferredField && isRecord(document) && preferredField in document) return displayId(document[preferredField])
  if (isRecord(document) && '_id' in document) return displayId(document._id)
  return fallback
}

function parseDocuments(result, columns, rows, indices) {
  const preferredField = result?.formatMeta?.documentIdColumn || ''
  const fieldIndex = preferredField ? columns.findIndex(column => (column?.name ?? String(column)) === preferredField) : -1
  return indices.filter(index => rows[index] && rows[index].length).map((index, position) => {
    const row = rows[index]
    const raw = fieldIndex >= 0 ? row[fieldIndex] : row[0]
    const document = parseLooseJson(raw)
    const id = docIdOf(document, `第 ${index + 1} 行`, preferredField)
    const searchText = `${id} ${compactJson(document)}`.toLowerCase()
    return { index, position: position + 1, raw, document, id, searchText, summary: documentSummary(document) }
  })
}

function modeButton(label, mode, current) {
  return `<button type="button" class="rv-mode-btn" data-rv-mode="${mode}" aria-pressed="${current === mode}">${label}</button>`
}

export class DocumentsResultView {
  constructor(host, grid) {
    this.host = host
    this.grid = grid
    this.state = { mode: 'tree', search: '', selected: 0 }
    this.source = null
    this.pageSignature = null
    this.totalDocuments = 0
    this.documents = []
    this.disposed = false
    this.onClick = this.handleClick.bind(this)
    this.onInput = this.handleInput.bind(this)
    this.onKeydown = this.handleKeydown.bind(this)
    this.onDblclick = this.handleDblclick.bind(this)
    this.onContextMenu = this.handleContextMenu.bind(this)
  }

  mount() {
    this.host.innerHTML = `
      <div class="rv-shell rv-documents">
        <header class="rv-head">
          <span class="rv-title-icon">${svgIcon('documents', { size: 16 })}</span>
          <div class="rv-title-copy">
            <strong>文档结果</strong>
            <span data-rv-summary></span>
          </div>
          <span class="spacer"></span>
          <div class="rv-segmented" role="group" aria-label="文档展示方式" data-rv-modes></div>
        </header>
        <div class="rv-body" data-rv-body></div>
      </div>`
    this.host.addEventListener('click', this.onClick)
    this.host.addEventListener('input', this.onInput)
    this.host.addEventListener('keydown', this.onKeydown)
    this.host.addEventListener('dblclick', this.onDblclick)
    this.host.addEventListener('contextmenu', this.onContextMenu)
  }

  update() {
    if (this.disposed) return
    const pageSignature = this.grid.viewIdxs.join(',')
    const sourceChanged = this.source !== this.grid.data
    const pageChanged = !sourceChanged && this.pageSignature !== null && this.pageSignature !== pageSignature
    if (sourceChanged || pageSignature !== this.pageSignature) {
      this.source = this.grid.data
      this.pageSignature = pageSignature
      this.totalDocuments = this.grid.rows.length
      this.documents = parseDocuments(this.grid.data, this.grid.columns, this.grid.rows, this.grid.viewIdxs)
      if (sourceChanged) {
        const selectedFromGrid = [...this.grid.selectedRows].find(index => this.documents.some(item => item.index === index))
        this.state.selected = selectedFromGrid ?? this.documents[0]?.index ?? 0
        this.state.search = ''
      } else if (pageChanged) {
        if (!this.documents.some(item => item.index === this.state.selected)) this.state.selected = this.documents[0]?.index ?? 0
        if (this.state.search) this.syncVisibleSelection()
        else if (this.grid.selectedRows.size && !this.documents.some(item => this.grid.selectedRows.has(item.index))) {
          this.grid.setSemanticSelection([], { active: null })
        }
      }
    }
    this.renderHeader()
    this.renderBody()
  }

  renderHeader() {
    const summary = this.host.querySelector('[data-rv-summary]')
    const pageCount = this.documents.length
    const total = Math.max(this.totalDocuments, pageCount)
    const shown = this.visibleDocuments().length
    const pageLabel = total > pageCount ? `本页 ${pageCount} 份 · 共 ${total} 份` : `${total} 份文档`
    const filtered = this.state.mode !== 'table' && this.state.search.trim() ? ` · 匹配 ${shown} 份` : ''
    summary.textContent = `${pageLabel}${filtered} · 只读分析视图`
    const modes = this.host.querySelector('[data-rv-modes]')
    modes.innerHTML = [
      modeButton('文档', 'tree', this.state.mode),
      modeButton('JSON', 'json', this.state.mode),
      modeButton('表格', 'table', this.state.mode)
    ].join('')
  }

  visibleDocuments() {
    const query = this.state.search.trim().toLowerCase()
    return query ? this.documents.filter(item => item.searchText.includes(query)) : this.documents
  }

  selectedDocument() {
    const visible = this.visibleDocuments()
    return visible.find(item => item.index === this.state.selected) || visible[0] || null
  }

  renderBody() {
    const body = this.host.querySelector('[data-rv-body]')
    if (!body) return
    if (this.state.mode === 'table') {
      body.innerHTML = matrixMarkup({
        columns: this.grid.columns,
        rows: this.grid.rows,
        indices: this.grid.viewIdxs,
        selectedRows: this.grid.selectedRows,
        label: 'MongoDB 原始结果表格'
      })
      bindMatrixSelection(body, this.grid, {
        onActive: (index) => { this.state.selected = index },
        onInspect: (value, index) => this.inspectValue(value, `文档 ${index + 1}`)
      })
      return
    }
    if (!this.documents.length) {
      const emptyTitle = this.totalDocuments ? '当前页没有文档' : '没有返回文档'
      const emptyHint = this.totalDocuments ? '可以返回上一页或调整每页行数。' : '当前查询结果为空。'
      body.innerHTML = `<div class="rv-empty-state" role="status"><span class="rv-empty-icon">${svgIcon('documents', { size: 20 })}</span><strong>${emptyTitle}</strong><span>${emptyHint}</span></div>`
      return
    }
    body.innerHTML = `<div class="rv-master-detail rv-master-detail--documents">
      <aside class="rv-side-list" aria-label="文档列表">
        <div class="rv-list-tools"><input type="search" class="rv-search" data-rv-search placeholder="搜索本页文档 ID 或字段" aria-label="搜索本页文档 ID 或字段" value="${escapeHtml(this.state.search)}"></div>
        <div class="rv-list" role="listbox" aria-label="返回的文档" data-rv-list></div>
      </aside>
      <section class="rv-detail" data-rv-detail></section>
    </div>`
    this.renderList()
    this.renderDetail()
  }

  renderList() {
    const list = this.host.querySelector('[data-rv-list]')
    if (!list) return
    const documents = this.visibleDocuments()
    list.innerHTML = documents.map(document => {
      const selected = document.index === this.state.selected
      return `<button type="button" class="rv-list-row${selected ? ' is-active' : ''}" role="option" aria-selected="${selected}" tabindex="${selected ? 0 : -1}" data-rv-doc="${document.index}">
        <span class="rv-list-key">${escapeHtml(document.id)}</span>
        <span class="rv-list-summary">${escapeHtml(document.summary)}</span>
        <span class="rv-tag">${escapeHtml(valueType(document.document))}</span>
      </button>`
    }).join('') || `<p class="rv-empty-inline">没有匹配的文档</p>`
  }

  renderDetail() {
    const detail = this.host.querySelector('[data-rv-detail]')
    if (!detail) return
    const document = this.selectedDocument()
    if (!document) {
      detail.innerHTML = `<div class="rv-empty-state"><strong>没有匹配的文档</strong></div>`
      return
    }
    const fields = isRecord(document.document) ? Object.keys(document.document).length : 0
    detail.innerHTML = `
      <div class="rv-detail-head">
        <div class="rv-detail-title">
          <span class="rv-detail-kicker">本页第 ${document.position} 份</span>
          <strong>${escapeHtml(document.id)}</strong>
        </div>
        ${fields ? `<span class="rv-tag">${fields} 个字段</span>` : ''}
        <span class="spacer"></span>
        <button type="button" class="btn sm icon" data-rv-inspect title="在独立窗口查看" aria-label="在独立窗口查看">${svgIcon('view')}</button>
        <button type="button" class="btn sm" data-rv-copy>${svgIcon('copy', { size: 14 })}<span>复制 JSON</span></button>
        <span class="rv-copy-status" data-rv-copy-status role="status"></span>
      </div>
      <div class="rv-detail-content${this.state.mode === 'json' ? ' is-raw' : ''}" data-rv-detail-content tabindex="0"></div>`
    const content = detail.querySelector('[data-rv-detail-content]')
    if (this.state.mode === 'json') {
      const pre = document.createElement('pre')
      pre.className = 'rv-code-block'
      pre.textContent = prettyJson(document.document)
      content.append(pre)
    } else {
      appendJsonTree(content, document.document)
    }
  }

  inspectValue(value, title) {
    this.grid.openSemanticValue?.(value, title)
  }

  selectDocument(index, { focus = false } = {}) {
    const document = this.visibleDocuments().find(item => item.index === index)
    if (!document) return
    this.state.selected = document.index
    this.grid.setSemanticSelection([document.index], { active: document.index })
    this.renderList()
    this.renderDetail()
    if (focus) {
      const target = this.host.querySelector(`[data-rv-doc="${document.index}"]`)
      target?.scrollIntoView({ block: 'nearest' })
      target?.focus({ preventScroll: true })
    }
  }

  handleClick(event) {
    const mode = event.target.closest('[data-rv-mode]')
    if (mode) {
      this.state.mode = mode.dataset.rvMode
      this.renderHeader()
      this.renderBody()
      this.host.querySelector(`[data-rv-mode="${this.state.mode}"]`)?.focus({ preventScroll: true })
      return
    }
    const row = event.target.closest('[data-rv-doc]')
    if (row) {
      this.selectDocument(Number(row.dataset.rvDoc))
      return
    }
    if (event.target.closest('[data-rv-copy]')) {
      const document = this.selectedDocument()
      if (document) void copyWithStatus(prettyJson(document.document), this.host.querySelector('[data-rv-copy-status]'), '已复制 JSON')
      return
    }
    if (event.target.closest('[data-rv-inspect]')) {
      const document = this.selectedDocument()
      if (document) this.inspectValue(document.document, document.id)
    }
  }

  handleInput(event) {
    if (!event.target.matches('[data-rv-search]')) return
    this.state.search = event.target.value
    this.syncVisibleSelection()
    this.renderHeader()
    this.renderList()
    this.renderDetail()
  }

  syncVisibleSelection() {
    const visible = this.visibleDocuments()
    const active = visible.find(item => item.index === this.state.selected) || visible[0] || null
    this.state.selected = active?.index ?? 0
    if (active) this.grid.setSemanticSelection([active.index], { active: active.index })
    else this.grid.setSemanticSelection([], { active: null })
    return active
  }

  handleKeydown(event) {
    if (event.target.matches('input, textarea, select')) return
    const row = event.target.closest('[data-rv-doc], .rv-data-table [data-rv-row]')
    const detail = event.target.closest('[data-rv-detail-content]')
    if (detail && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      const document = this.selectedDocument()
      if (document) {
        this.state.selected = document.index
        this.grid.setSemanticSelection([document.index], { active: document.index })
        this.renderList()
        this.openMenu(event, detail, document)
      }
      return
    }
    if (!row) return
    const isList = row.matches('[data-rv-doc]')
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const candidates = isList ? this.visibleDocuments().map(item => item.index) : this.grid.viewIdxs
      const current = Number(isList ? row.dataset.rvDoc : row.dataset.rvRow)
      const position = Math.max(0, candidates.indexOf(current))
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? candidates.length - 1 : (position + (event.key === 'ArrowDown' ? 1 : -1) + candidates.length) % candidates.length
      const index = candidates[next]
      if (index == null) return
      if (isList) this.selectDocument(index, { focus: true })
      else {
        this.grid.setSemanticSelection([index], { active: index, range: event.shiftKey })
        this.host.querySelector(`[data-rv-row="${index}"]`)?.focus({ preventScroll: true })
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (isList) this.selectDocument(Number(row.dataset.rvDoc), { focus: true })
      else this.grid.setSemanticSelection([Number(row.dataset.rvRow)], { active: Number(row.dataset.rvRow) })
    } else if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
      event.preventDefault()
      if (!isList) {
        const index = Number(row.dataset.rvRow)
        this.selectDocument(index)
      }
      const document = this.selectedDocument()
      if (document) this.openMenu(event, row, document)
    }
  }

  handleDblclick(event) {
    const row = event.target.closest('[data-rv-doc]')
    if (!row) return
    const document = this.documents.find(item => item.index === Number(row.dataset.rvDoc))
    if (document) this.inspectValue(document.document, document.id)
  }

  handleContextMenu(event) {
    const row = event.target.closest('[data-rv-doc], [data-rv-row], [data-rv-detail-content]')
    if (!row) return
    event.preventDefault()
    const targetIndex = row.matches('[data-rv-doc]') ? Number(row.dataset.rvDoc)
      : row.matches('[data-rv-row]') ? Number(row.dataset.rvRow) : null
    if (targetIndex != null) this.selectDocument(targetIndex)
    const document = targetIndex != null
      ? this.documents.find(item => item.index === targetIndex)
      : this.selectedDocument()
    if (!document) return
    if (targetIndex == null) {
      this.state.selected = document.index
      this.grid.setSemanticSelection([document.index], { active: document.index })
      this.renderList()
    }
    this.openMenu(event, row, document)
  }

  openMenu(event, element, document) {
    const status = this.host.querySelector('[data-rv-copy-status]')
    openValueMenu({
      event,
      element,
      value: document.document,
      title: document.id,
      grid: this.grid,
      status,
      extraItems: [['copy-id', '复制文档 ID']],
      extraActions: { 'copy-id': () => copyWithStatus(document.id, status, '已复制文档 ID') }
    })
  }

  openOverflowMenu(event) {
    const selectedIndex = this.grid.selectedRows.size ? Math.min(...this.grid.selectedRows) : null
    const document = selectedIndex != null
      ? this.documents.find(item => item.index === selectedIndex)
      : this.selectedDocument()
    if (document) this.openMenu(event, event.target, document)
  }

  syncSelection() {
    this.host.querySelectorAll('.rv-data-table [data-rv-row]').forEach((row) => {
      const selected = this.grid.selectedRows.has(Number(row.dataset.rvRow))
      row.classList.toggle('is-selected', selected)
      row.setAttribute('aria-selected', String(selected))
    })
  }

  getSelectionContext(scope = 'selected') {
    const selected = this.grid.selectedRows.size
      ? this.documents.filter(item => this.grid.selectedRows.has(item.index))
      : []
    const sourceDocuments = scope === 'selected'
      ? selected
      : scope === 'all'
        ? parseDocuments(this.grid.data, this.grid.columns, this.grid.rows, this.grid.rows.map((_row, index) => index).slice(0, RESULT_CONTEXT_LIMITS.rows))
        : this.documents
    const documents = sourceDocuments.slice(0, RESULT_CONTEXT_LIMITS.semanticItems)
    const semantic = {
      view: 'documents',
      format: this.grid.data?.format || 'document',
      documentCount: sourceDocuments.length,
      pageDocumentCount: this.documents.length,
      totalDocuments: this.totalDocuments,
      search: this.state.search.trim(),
      documents: documents.map(item => {
        const fields = isRecord(item.document) ? Object.keys(item.document) : []
        return {
          index: item.index,
          position: item.position,
          id: item.id,
          fieldCount: fields.length,
          fields: fields.slice(0, RESULT_CONTEXT_LIMITS.columns),
          summary: semanticDocumentSummary(item.document)
        }
      }),
      truncated: sourceDocuments.length > documents.length
    }
    const rowIndices = scope === 'selected' ? [...this.grid.selectedRows] : []
    return buildSelectionContextPayload({
      grid: this.grid,
      scope,
      rowIndices,
      semantic
    })
  }

  captureState() {
    return structuredClone(this.state)
  }

  restoreState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return
    this.state = {
      mode: ['tree', 'json', 'table'].includes(snapshot.mode) ? snapshot.mode : 'tree',
      search: String(snapshot.search || ''),
      selected: Number.isInteger(snapshot.selected) ? snapshot.selected : 0
    }
    if (this.state.search) this.syncVisibleSelection()
    else {
      const visible = this.visibleDocuments()
      if (!visible.some(item => item.index === this.state.selected)) this.state.selected = visible[0]?.index ?? 0
    }
    this.renderHeader()
    this.renderBody()
  }

  dispose() {
    this.disposed = true
    this.host.removeEventListener('click', this.onClick)
    this.host.removeEventListener('input', this.onInput)
    this.host.removeEventListener('keydown', this.onKeydown)
    this.host.removeEventListener('dblclick', this.onDblclick)
    this.host.removeEventListener('contextmenu', this.onContextMenu)
  }
}

export function createDocumentsResultView(host, grid) {
  return new DocumentsResultView(host, grid)
}

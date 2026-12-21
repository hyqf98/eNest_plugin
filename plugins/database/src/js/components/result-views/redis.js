/**
 * Redis 键值结果视图：按命令和返回形状展示标量、字段列表、INFO 指标或扫描结果，
 * 保留原始值与通用表格回退，并提供复制、检查与选中行上下文。
 */
import { svgIcon } from '../../icons.js'
import {
  RESULT_CONTEXT_LIMITS,
  appendJsonTree,
  bindMatrixSelection,
  buildSelectionContextPayload,
  copyWithStatus,
  displayScalar,
  escapeHtml,
  matrixMarkup,
  openValueMenu,
  parseLooseJson,
  prettyJson,
  valueSummary,
  valueType
} from './shared.js'
import { parseRedisResult } from './redis-model.js'

function controlButton(label, mode, current) {
  return `<button type="button" class="rv-mode-btn" data-rv-mode="${mode}" aria-pressed="${current === mode}">${label}</button>`
}

export class RedisResultView {
  constructor(host, grid) {
    this.host = host
    this.grid = grid
    this.state = { mode: 'fields', search: '', selected: 0 }
    this.source = null
    this.parsed = null
    this.disposed = false
    this.onClick = this.handleClick.bind(this)
    this.onInput = this.handleInput.bind(this)
    this.onKeydown = this.handleKeydown.bind(this)
    this.onDblclick = this.handleDblclick.bind(this)
    this.onContextMenu = this.handleContextMenu.bind(this)
  }

  mount() {
    this.host.innerHTML = `
      <div class="rv-shell rv-redis">
        <header class="rv-head">
          <span class="rv-title-icon">${svgIcon('key', { size: 16 })}</span>
          <div class="rv-title-copy">
            <strong>键值结果</strong>
            <span data-rv-summary></span>
          </div>
          <span class="spacer"></span>
          <div class="rv-segmented" role="group" aria-label="键值展示方式" data-rv-modes></div>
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
    if (this.source !== this.grid.data) {
      this.source = this.grid.data
      this.parsed = parseRedisResult(this.grid.data, this.grid.rows)
      this.state.selected = 0
      this.state.search = ''
    }
    this.renderHeader()
    this.renderBody()
  }

  renderHeader() {
    const parsed = this.parsed
    const summary = this.host.querySelector('[data-rv-summary]')
    const parts = [parsed.command?.name || 'Redis 结果', parsed.type]
    if (parsed.key) parts.push(parsed.key)
    if (parsed.cursor) parts.push(`游标 ${parsed.cursor}`)
    summary.textContent = parts.join(' · ')
    summary.title = parsed.commandLabel
    const modes = this.host.querySelector('[data-rv-modes]')
    modes.innerHTML = [
      controlButton(parsed.shape === 'scalar' ? '值' : '字段', 'fields', this.state.mode),
      controlButton('原始', 'raw', this.state.mode),
      controlButton('表格', 'table', this.state.mode)
    ].join('')
  }

  visibleEntries() {
    const query = this.state.search.trim().toLowerCase()
    const entries = this.parsed?.entries || []
    if (!query) return entries
    return entries.filter(entry => `${entry.key} ${valueSummary(entry.value, 400)}`.toLowerCase().includes(query))
  }

  selectedEntry() {
    const entries = this.visibleEntries()
    const active = entries.find(entry => entry.index === this.state.selected) || entries[0]
    if (active) return active
    if (this.parsed?.shape === 'scalar' && !this.parsed.entries?.length) {
      return {
        index: 0,
        key: this.parsed.key || this.parsed.command?.name || 'value',
        value: this.parsed.value,
        type: this.parsed.type,
        rowIndex: 0
      }
    }
    return null
  }

  renderBody({ listOnly = false, detailOnly = false } = {}) {
    const body = this.host.querySelector('[data-rv-body]')
    if (!body || !this.parsed) return
    const parsed = this.parsed
    if (this.state.mode === 'raw') {
      body.innerHTML = this.rawMarkup()
      return
    }
    if (this.state.mode === 'table') {
      body.innerHTML = matrixMarkup({
        columns: this.grid.columns,
        rows: this.grid.rows,
        indices: this.grid.viewIdxs,
        selectedRows: this.grid.selectedRows,
        label: 'Redis 原始结果表格'
      })
      bindMatrixSelection(body, this.grid, { onInspect: (value, index) => this.inspectValue(value, `结果第 ${index + 1} 行`) })
      return
    }
    if (!parsed.entries.length) {
      body.innerHTML = `<div class="rv-empty-state" role="status"><span class="rv-empty-icon">${svgIcon('key', { size: 20 })}</span><strong>没有可展示的键值</strong><span>命令返回了空结果${parsed.command ? `：${escapeHtml(parsed.commandLabel)}` : ''}</span></div>`
      return
    }
    if (parsed.shape === 'scalar') {
      const entry = parsed.entries[0] || { key: parsed.key || 'value', value: parsed.value, type: parsed.type, index: 0, rowIndex: 0 }
      body.innerHTML = this.detailMarkup(entry, { scalar: true })
      this.mountDetailContent(body.querySelector('[data-rv-detail-content]'), entry.value)
      return
    }
    if (!body.querySelector('.rv-master-detail')) {
      body.innerHTML = `<div class="rv-master-detail">
        <aside class="rv-side-list" aria-label="键值字段">
          <div class="rv-list-tools"><input type="search" class="rv-search" data-rv-search placeholder="筛选字段或值" aria-label="筛选字段或值" value="${escapeHtml(this.state.search)}"></div>
          <div class="rv-list" role="listbox" data-rv-list></div>
        </aside>
        <section class="rv-detail" data-rv-detail></section>
      </div>`
    }
    if (!detailOnly) this.renderList()
    if (!listOnly) this.renderDetail()
  }

  renderList() {
    const list = this.host.querySelector('[data-rv-list]')
    if (!list) return
    const entries = this.visibleEntries()
    list.innerHTML = entries.map(entry => {
      const selected = entry.index === this.state.selected
      return `<button type="button" class="rv-list-row${selected ? ' is-active' : ''}" role="option" aria-selected="${selected}" tabindex="${selected ? 0 : -1}" data-rv-entry="${entry.index}">
        <span class="rv-list-key">${escapeHtml(entry.key)}</span>
        <span class="rv-list-summary">${escapeHtml(valueSummary(entry.value))}</span>
        <span class="rv-tag">${escapeHtml(valueType(entry.value))}</span>
      </button>`
    }).join('') || `<p class="rv-empty-inline">没有匹配的字段</p>`
  }

  renderDetail() {
    const detail = this.host.querySelector('[data-rv-detail]')
    const entry = this.selectedEntry()
    if (!detail) return
    if (!entry) {
      detail.innerHTML = `<div class="rv-empty-state"><strong>没有匹配项</strong></div>`
      return
    }
    detail.innerHTML = this.detailMarkup(entry)
    this.mountDetailContent(detail.querySelector('[data-rv-detail-content]'), entry.value)
  }

  detailMarkup(entry, { scalar = false } = {}) {
    const key = scalar ? this.parsed.key || this.parsed.command?.name || 'value' : entry.key
    return `
      <div class="rv-detail-head">
        <div class="rv-detail-title">
          <span class="rv-detail-kicker">${scalar ? escapeHtml(this.parsed.command?.name || '值') : '字段'}</span>
          <strong>${escapeHtml(key)}</strong>
        </div>
        <span class="rv-tag">${escapeHtml(entry.type || valueType(entry.value))}</span>
        <span class="spacer"></span>
        <button type="button" class="btn sm icon" data-rv-inspect title="查看内容" aria-label="查看内容">${svgIcon('view')}</button>
        <button type="button" class="btn sm icon" data-rv-copy title="复制原始值" aria-label="复制原始值">${svgIcon('copy')}</button>
        <span class="rv-copy-status" data-rv-copy-status role="status"></span>
      </div>
      ${this.parsed.command ? `<div class="rv-command-line"><code>${escapeHtml(this.parsed.commandLabel)}</code>${this.ttlText() ? `<span class="rv-tag warn">${escapeHtml(this.ttlText())}</span>` : ''}</div>` : ''}
      <div class="rv-detail-content" data-rv-detail-content tabindex="0"></div>`
  }

  mountDetailContent(host, value) {
    if (!host) return
    if (value !== null && typeof value === 'object') {
      appendJsonTree(host, value)
    } else {
      const pre = document.createElement('pre')
      pre.className = 'rv-code-block'
      pre.textContent = displayScalar(value)
      host.append(pre)
    }
  }

  rawMarkup() {
    const value = this.parsed.raw
    const text = typeof value === 'string' ? value : prettyJson(this.parsed.value)
    return `<div class="rv-raw-view"><div class="rv-raw-toolbar"><span>${escapeHtml(this.parsed.commandLabel)}</span><span class="spacer"></span><button type="button" class="btn sm" data-rv-copy>${svgIcon('copy', { size: 14 })}复制</button><span class="rv-copy-status" data-rv-copy-status role="status"></span></div><pre class="rv-code-block">${escapeHtml(text)}</pre></div>`
  }

  ttlText() {
    const name = this.parsed?.command?.name
    if (name !== 'TTL' && name !== 'PTTL') return ''
    const value = Number(this.parsed.value)
    if (value === -1) return '永久'
    if (value === -2) return '键不存在'
    if (!Number.isFinite(value)) return ''
    return `${value} ${name === 'PTTL' ? '毫秒' : '秒'}`
  }

  currentValue() {
    if (this.state.mode === 'fields') return this.selectedEntry()?.value ?? this.parsed.value
    return this.parsed.raw
  }

  inspectValue(value, title) {
    this.grid.openSemanticValue?.(value, title)
  }

  selectEntry(index, { focus = false } = {}) {
    const entries = this.visibleEntries()
    const entry = entries.find(item => item.index === index)
    if (!entry) return
    this.state.selected = entry.index
    this.grid.setSemanticSelection([entry.rowIndex], { active: entry.rowIndex })
    this.renderList()
    this.renderDetail()
    if (focus) {
      const target = this.host.querySelector(`[data-rv-entry="${entry.index}"]`)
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
    const entry = event.target.closest('[data-rv-entry]')
    if (entry) {
      this.selectEntry(Number(entry.dataset.rvEntry))
      return
    }
    if (event.target.closest('[data-rv-copy]')) {
      const status = event.target.closest('.rv-detail, .rv-raw-view')?.querySelector('[data-rv-copy-status]')
      void copyWithStatus(displayScalar(this.currentValue()), status)
      return
    }
    if (event.target.closest('[data-rv-inspect]')) {
      const entry = this.selectedEntry()
      this.inspectValue(entry?.value ?? this.parsed.value, entry?.key || this.parsed.key || '键值详情')
    }
  }

  handleInput(event) {
    if (!event.target.matches('[data-rv-search]')) return
    this.state.search = event.target.value
    this.syncVisibleSelection()
    this.renderList()
    this.renderDetail()
  }

  syncVisibleSelection() {
    const visible = this.visibleEntries()
    const active = visible.find(entry => entry.index === this.state.selected) || visible[0] || null
    this.state.selected = active?.index ?? 0
    if (active && this.grid._getRow(active.rowIndex)) this.grid.setSemanticSelection([active.rowIndex], { active: active.rowIndex })
    else this.grid.setSemanticSelection([], { active: null })
    return active
  }

  handleKeydown(event) {
    if (event.target.matches('input, textarea, select')) return
    const row = event.target.closest('[data-rv-entry], .rv-data-table [data-rv-row]')
    const detail = event.target.closest('[data-rv-detail-content]')
    if (detail && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      const entry = this.selectedEntry()
      if (entry && this.grid._getRow(entry.rowIndex)) this.grid.setSemanticSelection([entry.rowIndex], { active: entry.rowIndex })
      this.openMenu(event, detail, entry?.value ?? this.parsed.value, entry?.key || '键值详情', entry)
      return
    }
    if (row?.matches('[data-rv-entry]') && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const entries = this.visibleEntries()
      const current = entries.findIndex(entry => entry.index === this.state.selected)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length
      if (entries[next]) this.selectEntry(entries[next].index, { focus: true })
      return
    }
    if (row?.matches('.rv-data-table [data-rv-row]') && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault()
      const next = event.key === 'ArrowDown' ? row.nextElementSibling : event.key === 'ArrowUp' ? row.previousElementSibling : row
      if (!next) return
      const index = Number(next.dataset.rvRow)
      this.grid.setSemanticSelection([index], { active: index, range: event.shiftKey })
      this.host.querySelector(`[data-rv-row="${index}"]`)?.focus({ preventScroll: true })
      return
    }
    if (row && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      if (row.matches('[data-rv-row]')) {
        const index = Number(row.dataset.rvRow)
        this.grid.setSemanticSelection([index], { active: index })
      }
      const entry = this.selectedEntry()
      const rowValue = row.matches('[data-rv-row]')
        ? this.grid._sortRow(Number(row.dataset.rvRow))?.map(item => parseLooseJson(item))
        : entry?.value ?? this.parsed.value
      this.openMenu(event, row, rowValue, entry?.key || '键值详情', entry)
    }
  }

  handleDblclick(event) {
    const entry = event.target.closest('[data-rv-entry]')
    if (!entry) return
    const item = this.parsed.entries.find(candidate => candidate.index === Number(entry.dataset.rvEntry))
    if (item) this.inspectValue(item.value, item.key)
  }

  handleContextMenu(event) {
    const row = event.target.closest('[data-rv-entry], [data-rv-row], [data-rv-detail-content]')
    if (!row) return
    event.preventDefault()
    if (row.matches('[data-rv-entry]')) {
      this.selectEntry(Number(row.dataset.rvEntry))
    } else if (row.matches('[data-rv-row]')) {
      const index = Number(row.dataset.rvRow)
      this.grid.setSemanticSelection([index], { active: index })
    } else if (row.matches('[data-rv-detail-content]')) {
      const entry = this.selectedEntry()
      if (entry && this.grid._getRow(entry.rowIndex)) this.grid.setSemanticSelection([entry.rowIndex], { active: entry.rowIndex })
    }
    const entry = this.selectedEntry()
    const value = row.matches('[data-rv-row]')
      ? this.grid._sortRow(Number(row.dataset.rvRow))?.map(item => parseLooseJson(item))
      : entry?.value ?? this.parsed.value
    this.openMenu(event, row, value, entry?.key || '键值详情', entry)
  }

  openMenu(event, element, value, title, entry) {
    const status = this.host.querySelector('[data-rv-copy-status]')
    openValueMenu({
      event,
      element,
      value,
      title,
      grid: this.grid,
      status,
      extraItems: entry ? [['copy-key', '复制字段名']] : [],
      extraActions: entry ? { 'copy-key': () => copyWithStatus(entry.key, status, '已复制字段名') } : {}
    })
  }

  openOverflowMenu(event) {
    const entry = this.selectedEntry()
    this.openMenu(event, event.target, entry?.value ?? this.parsed.value, entry?.key || '键值详情', entry)
  }

  syncSelection() {
    this.host.querySelectorAll('.rv-data-table [data-rv-row]').forEach((row) => {
      const selected = this.grid.selectedRows.has(Number(row.dataset.rvRow))
      row.classList.toggle('is-selected', selected)
      row.setAttribute('aria-selected', String(selected))
    })
  }

  getSelectionContext(scope = 'selected') {
    const visible = this.visibleEntries()
    const selectedEntry = this.selectedEntry()
    const scalarEntries = this.parsed?.shape === 'scalar' ? [selectedEntry].filter(Boolean) : []
    const sourceEntries = scope === 'selected'
      ? (this.grid.selectedRows.size && selectedEntry && this.grid.selectedRows.has(selectedEntry.rowIndex) ? [selectedEntry] : [])
      : scope === 'all' ? (this.parsed?.entries?.length ? this.parsed.entries : scalarEntries)
        : (visible.length ? visible : scalarEntries)
    const entries = sourceEntries.slice(0, RESULT_CONTEXT_LIMITS.semanticItems)
    const mappedEntries = entries.map(entry => ({
      index: entry.index,
      key: entry.key,
      type: entry.type,
      valueType: valueType(entry.value),
      preview: valueSummary(entry.value, 400)
    }))
    const semantic = {
      view: 'redis',
      format: this.grid.data?.format || 'key-value',
      command: this.parsed?.command?.raw || null,
      commandName: this.parsed?.command?.name || '',
      key: this.parsed?.key || '',
      cursor: this.parsed?.cursor ?? null,
      type: this.parsed?.type || '',
      shape: this.parsed?.shape || '',
      entryCount: this.parsed?.entries.length || entries.length,
      visibleEntryCount: visible.length,
      search: this.state.search.trim(),
      entries: mappedEntries,
      truncated: sourceEntries.length > entries.length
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
      mode: ['fields', 'raw', 'table'].includes(snapshot.mode) ? snapshot.mode : 'fields',
      search: String(snapshot.search || ''),
      selected: Number.isInteger(snapshot.selected) ? snapshot.selected : 0
    }
    if (this.state.search) this.syncVisibleSelection()
    else {
      const visible = this.visibleEntries()
      if (!visible.some(entry => entry.index === this.state.selected)) this.state.selected = visible[0]?.index ?? 0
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

export function createRedisResultView(host, grid) {
  return new RedisResultView(host, grid)
}

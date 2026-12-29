/**
 * TDengine 时序结果视图：曲线与表格共享同一批数据点，支持时间范围、指标切换和
 * 客户端分钟均值展示。图表只负责呈现，原始结果与通用导出保持不变。
 */
import { svgIcon } from '../../icons.js'
import {
  RESULT_CONTEXT_LIMITS,
  bindMatrixSelection,
  buildSelectionContextPayload,
  escapeHtml,
  formatNumber,
  matrixMarkup,
  openValueMenu,
  themePalette
} from './shared.js'
import { buildTimeSeriesChartOption } from './time-series-chart.js'
import { analyzeTimeSeries, buildSeriesPoints, timestampOf } from './time-series-model.js'

const RANGE_LABELS = { all: '全部数据', last100: '最近 100 点', '1h': '最近 1 小时', '24h': '最近 24 小时' }

function modeButton(label, mode, current) {
  return `<button type="button" class="rv-mode-btn" data-rv-mode="${mode}" aria-pressed="${current === mode}">${label}</button>`
}

function rowObject(columns, row) {
  return Object.fromEntries(columns.map((column, index) => [column?.name ?? String(column), row?.[index]]))
}

export class TimeSeriesResultView {
  constructor(host, grid) {
    this.host = host
    this.grid = grid
    this.state = { mode: 'chart', timeIndex: null, metricIndices: [], range: 'all', aggregation: 'raw', activeRow: null }
    this.source = null
    this.analysis = null
    this.points = []
    this.chart = null
    this.chartHost = null
    this.chartToken = 0
    this.resizeObserver = null
    this.themeObserver = null
    this.disposed = false
    this.onClick = this.handleClick.bind(this)
    this.onChange = this.handleChange.bind(this)
    this.onPointerDown = this.handlePointerDown.bind(this)
    this.onKeydown = this.handleKeydown.bind(this)
    this.onContextMenu = this.handleContextMenu.bind(this)
  }

  mount() {
    this.host.innerHTML = `
      <div class="rv-shell rv-timeseries">
        <header class="rv-head">
          <span class="rv-title-icon">${svgIcon('running', { size: 16 })}</span>
          <div class="rv-title-copy">
            <strong>时序结果</strong>
            <span data-rv-summary></span>
          </div>
          <span class="spacer"></span>
          <div class="rv-segmented" role="group" aria-label="时序展示方式" data-rv-modes></div>
        </header>
        <div class="rv-controls" data-rv-controls></div>
        <div class="rv-body" data-rv-body></div>
      </div>`
    this.host.addEventListener('click', this.onClick)
    this.host.addEventListener('change', this.onChange)
    this.host.addEventListener('pointerdown', this.onPointerDown)
    this.host.addEventListener('keydown', this.onKeydown)
    this.host.addEventListener('contextmenu', this.onContextMenu)
    this.themeObserver = new MutationObserver(() => {
      if (!this.disposed && this.state.mode === 'chart' && this.chartHost?.isConnected) {
        this.disposeChart()
        this.renderChart()
      }
    })
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-scheme', 'data-anim', 'data-transparency', 'data-contrast']
    })
  }

  update() {
    if (this.disposed) return
    if (this.source !== this.grid.data) {
      this.source = this.grid.data
      this.analysis = analyzeTimeSeries(this.grid.columns, this.grid.rows, this.grid.data?.formatMeta || {})
      this.state.timeIndex = this.analysis.timeIndex
      this.state.metricIndices = this.analysis.metricIndices.slice(0, 4)
      this.state.range = 'all'
      this.state.aggregation = 'raw'
      this.state.activeRow = this.grid.selectedRows.size ? Math.min(...this.grid.selectedRows) : null
    }
    if (!this.analysis?.timeCandidates.some(item => item.index === this.state.timeIndex)) {
      this.state.timeIndex = this.analysis?.timeIndex ?? -1
    }
    const availableMetrics = new Set(this.analysis?.metricIndices || [])
    this.state.metricIndices = this.state.metricIndices.filter(index => availableMetrics.has(index))
    if (!this.state.metricIndices.length) this.state.metricIndices = [...availableMetrics].slice(0, 4)
    this.renderHeader()
    this.renderControls()
    this.renderBody()
  }

  hasValidTimes() {
    return (this.grid.rows || []).some(row => timestampOf(row?.[this.state.timeIndex]) != null)
  }

  computePoints() {
    return buildSeriesPoints({
      columns: this.grid.columns,
      rows: this.grid.rows,
      indices: this.grid.viewIdxs,
      timeIndex: this.state.timeIndex,
      metricIndices: this.state.metricIndices,
      range: this.state.range,
      aggregation: this.state.aggregation
    })
  }

  renderHeader() {
    const summary = this.host.querySelector('[data-rv-summary]')
    const timeColumn = this.grid.columns[this.state.timeIndex]
    const truncated = this.grid.data?.truncated ? ' · 已达行数上限' : ''
    summary.textContent = `时间列 ${timeColumn?.name ?? '—'} · ${this.state.metricIndices.length} 个指标 · ${this.points.length} 个展示点${truncated}`
    this.host.querySelector('[data-rv-modes]').innerHTML = [
      modeButton('图表', 'chart', this.state.mode),
      modeButton('表格', 'table', this.state.mode)
    ].join('')
  }

  renderControls() {
    const host = this.host.querySelector('[data-rv-controls]')
    const candidates = this.analysis?.timeCandidates || []
    const metrics = this.analysis?.metricIndices || []
    const timed = this.hasValidTimes()
    const timeOptions = candidates.map(item => `<option value="${item.index}"${item.index === this.state.timeIndex ? ' selected' : ''}>${escapeHtml(item.name)}</option>`).join('')
    const metricButtons = metrics.map(index => {
      const active = this.state.metricIndices.includes(index)
      const name = this.grid.columns[index]?.name ?? String(this.grid.columns[index])
      return `<button type="button" class="rv-metric-chip" data-rv-metric="${index}" aria-pressed="${active}" title="${active && this.state.metricIndices.length === 1 ? '至少保留一个指标' : '切换曲线'}"><i></i>${escapeHtml(name)}</button>`
    }).join('')
    const rangeOptions = Object.entries(RANGE_LABELS).map(([value, label]) => {
      const disabled = !timed && (value === '1h' || value === '24h')
      return `<option value="${value}"${value === this.state.range ? ' selected' : ''}${disabled ? ' disabled' : ''}>${label}</option>`
    }).join('')
    host.innerHTML = `
      <label class="rv-control"><span>时间列</span><select data-rv-time aria-label="时间列">${timeOptions}</select></label>
      <div class="rv-control rv-control--metrics"><span>指标</span><div class="rv-metric-chips">${metricButtons}</div></div>
      <label class="rv-control"><span>范围</span><select data-rv-range aria-label="时间范围">${rangeOptions}</select></label>
      <label class="rv-control"><span>显示</span><select data-rv-aggregation aria-label="图表显示方式"><option value="raw"${this.state.aggregation === 'raw' ? ' selected' : ''}>原始点</option><option value="minute"${this.state.aggregation === 'minute' ? ' selected' : ''}${timed ? '' : ' disabled'}>每分钟均值</option></select></label>`
  }

  renderBody() {
    this.disposeChart()
    this.points = this.computePoints()
    this.renderHeader()
    const body = this.host.querySelector('[data-rv-body]')
    if (!this.grid.rows.length) {
      body.innerHTML = `<div class="pk-empty-state is-compact" role="status"><span class="pk-empty-icon">${svgIcon('running', { size: 20 })}</span><strong>没有时序数据</strong><span>当前查询结果为空。</span></div>`
      return
    }
    if (!this.points.length) {
      body.innerHTML = `<div class="pk-empty-state is-compact" role="status"><span class="pk-empty-icon">${svgIcon('filter', { size: 20 })}</span><strong>当前时间范围内没有数据</strong><span>可以扩大范围，或切回原始表格查看全部行。</span>${this.state.range !== 'all' ? '<button type="button" class="btn primary sm" data-rv-reset-range>查看全部数据</button>' : ''}</div>`
      return
    }
    if (this.state.mode === 'table') {
      body.innerHTML = `<div class="rv-table-stage">${matrixMarkup({
        columns: this.grid.columns,
        rows: this.grid.rows,
        indices: this.grid.viewIdxs,
        selectedRows: this.grid.selectedRows,
        highlightColumn: this.state.timeIndex,
        label: 'TDengine 原始时序表格'
      })}<div class="rv-point-strip" data-rv-point></div></div>`
      bindMatrixSelection(body, this.grid, {
        onActive: (index) => {
          this.state.activeRow = index
          this.renderPointReadout()
        },
        onInspect: (value, index) => this.grid.openSemanticValue?.(value, `时间点 ${index + 1}`)
      })
      this.renderPointReadout()
      return
    }
    body.innerHTML = `<div class="rv-timeseries-stage">
      <div class="rv-chart" data-rv-chart tabindex="0" role="application" aria-label="时序曲线，左右方向键选择数据点，Enter 查看详情，Shift+F10 打开菜单"></div>
      <div class="rv-point-strip" data-rv-point></div>
    </div>`
    this.renderPointReadout()
    this.renderChart()
  }

  activePoint() {
    const selected = this.state.activeRow != null ? this.points.find(point => point.rowIndices.includes(this.state.activeRow)) : null
    return selected || this.points.at(-1) || null
  }

  readoutPoint() {
    if (this.state.mode !== 'table') return this.activePoint()
    const index = this.state.activeRow != null && this.grid._getRow(this.state.activeRow) ? this.state.activeRow : this.grid.viewIdxs.at(-1)
    if (index == null) return null
    return this.rawPoint(index)
  }

  rawPoint(index) {
    const row = this.grid._getRow(index) || []
    return {
      rowIndex: index,
      rowIndices: [index],
      ms: timestampOf(row[this.state.timeIndex]),
      label: String(row[this.state.timeIndex] ?? 'NULL'),
      rawLabel: String(row[this.state.timeIndex] ?? 'NULL'),
      numeric: Object.fromEntries(this.state.metricIndices.map(metric => {
        const value = row[metric]
        return [metric, value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null]
      })),
      sampled: false
    }
  }

  renderPointReadout() {
    const host = this.host.querySelector('[data-rv-point]')
    const point = this.readoutPoint()
    if (!host) return
    if (!point) {
      host.innerHTML = ''
      return
    }
    const values = this.state.metricIndices.map(index => {
      const name = this.grid.columns[index]?.name ?? String(this.grid.columns[index])
      return `<span><b>${escapeHtml(name)}</b> ${escapeHtml(formatNumber(point.numeric[index]))}</span>`
    }).join('')
    host.innerHTML = `
      <span class="rv-point-time">${escapeHtml(point.sampled ? `均值 ${point.label}` : point.rawLabel)}</span>
      <div class="rv-point-values">${values}</div>
      ${point.sampled ? `<span class="rv-tag">${point.rowIndices.length} 点均值</span>` : ''}
      <span class="spacer"></span>
      <span class="rv-point-hint">${this.state.aggregation === 'minute' ? '客户端展示聚合，不改变原始结果' : '点击表格行或曲线点可定位'}</span>`
  }

  async renderChart() {
    const host = this.host.querySelector('[data-rv-chart]')
    if (!host || this.disposed || this.state.mode !== 'chart') return
    this.chartHost = host
    const token = ++this.chartToken
    if (!this.points.length || !this.state.metricIndices.length) return
    try {
      const echarts = await import('@enest/ai-assistant/chart-engine')
      if (this.disposed || token !== this.chartToken || !host.isConnected) return
      const palette = themePalette()
      const chart = echarts.init(host, null, { renderer: 'canvas' })
      this.chart = chart
      const option = buildTimeSeriesChartOption({
        columns: this.grid.columns,
        metricIndices: this.state.metricIndices,
        points: this.points,
        palette
      })
      chart.setOption(option)
      chart.on('click', params => {
        const point = this.points[params.dataIndex]
        if (point) this.selectPoint(point)
      })
      this.resizeObserver = new ResizeObserver(() => {
        if (this.chart && host.isConnected && host.clientWidth && host.clientHeight) this.chart.resize()
      })
      this.resizeObserver.observe(host)
    } catch {
      if (token === this.chartToken) {
        this.disposeChart()
        if (host.isConnected) host.innerHTML = '<div class="pk-empty-state is-compact"><span>图表暂时无法显示，可切换到表格查看数据。</span></div>'
      }
    }
  }

  disposeChart() {
    this.chartToken++
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.chart?.dispose()
    this.chart = null
    this.chartHost = null
  }

  selectPoint(point) {
    this.state.activeRow = point.rowIndex
    this.grid.setSemanticSelection(point.rowIndices, { active: point.rowIndex })
    this.renderPointReadout()
    this.syncSelection()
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
    if (event.target.closest('[data-rv-reset-range]')) {
      this.state.range = 'all'
      this.renderControls()
      this.renderBody()
      return
    }
    const metric = event.target.closest('[data-rv-metric]')
    if (!metric) return
    const index = Number(metric.dataset.rvMetric)
    const active = this.state.metricIndices.includes(index)
    if (active && this.state.metricIndices.length === 1) return
    this.state.metricIndices = active
      ? this.state.metricIndices.filter(item => item !== index)
      : this.analysis.metricIndices.filter(item => item === index || this.state.metricIndices.includes(item))
    this.renderControls()
    this.renderBody()
    this.host.querySelector(`[data-rv-metric="${index}"]`)?.focus({ preventScroll: true })
  }

  handlePointerDown(event) {
    const chart = event.target.closest('[data-rv-chart]')
    if (chart) chart.focus({ preventScroll: true })
  }

  handleChange(event) {
    const target = event.target
    if (target.matches('[data-rv-time]')) {
      this.state.timeIndex = Number(target.value)
      this.state.activeRow = null
      if (!this.hasValidTimes()) {
        this.state.range = 'all'
        this.state.aggregation = 'raw'
      }
    } else if (target.matches('[data-rv-range]')) this.state.range = target.value
    else if (target.matches('[data-rv-aggregation]')) this.state.aggregation = target.value
    else return
    this.renderControls()
    this.renderBody()
    const selector = target.matches('[data-rv-time]') ? '[data-rv-time]'
      : target.matches('[data-rv-range]') ? '[data-rv-range]' : '[data-rv-aggregation]'
    this.host.querySelector(selector)?.focus({ preventScroll: true })
  }

  handleKeydown(event) {
    const chart = event.target.closest('[data-rv-chart]')
    if (chart && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      const point = this.activePoint()
      if (!point) return
      this.selectPoint(point)
      this.openRowMenu(event, chart, point.rowIndex)
      return
    }
    if (chart && ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(event.key)) {
      event.preventDefault()
      const current = this.points.findIndex(point => point.rowIndices.includes(this.state.activeRow))
      if (event.key === 'Enter') {
        const row = this.activePoint()
        if (row) this.grid.openSemanticValue?.(rowObject(this.grid.columns, this.grid._getRow(row.rowIndex)), `时间点 ${row.rowIndex + 1}`)
        return
      }
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? this.points.length - 1
        : Math.min(this.points.length - 1, Math.max(0, (current < 0 ? this.points.length - 1 : current) + (event.key === 'ArrowRight' ? 1 : -1)))
      if (this.points[index]) this.selectPoint(this.points[index])
    }
    const tableRow = event.target.closest('.rv-data-table [data-rv-row]')
    if (tableRow) {
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault()
        const rows = [...this.host.querySelectorAll('.rv-data-table [data-rv-row]')]
        const current = rows.indexOf(tableRow)
        const next = event.key === 'Home' ? rows[0] : event.key === 'End' ? rows.at(-1)
          : rows[(current + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]
        if (!next) return
        const index = Number(next.dataset.rvRow)
        this.state.activeRow = index
        this.grid.setSemanticSelection([index], { active: index, range: event.shiftKey })
        this.renderPointReadout()
        next.focus({ preventScroll: true })
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        const index = Number(tableRow.dataset.rvRow)
        this.state.activeRow = index
        this.grid.setSemanticSelection([index], { active: index, range: event.shiftKey })
        this.renderPointReadout()
      } else if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
        event.preventDefault()
        const index = Number(tableRow.dataset.rvRow)
        this.state.activeRow = index
        this.grid.setSemanticSelection([index], { active: index })
        this.renderPointReadout()
        this.openRowMenu(event, tableRow, index)
      }
    }
  }

  handleContextMenu(event) {
    const tableRow = event.target.closest('.rv-data-table [data-rv-row]')
    const chart = event.target.closest('[data-rv-chart]')
    if (!tableRow && !chart) return
    event.preventDefault()
    const point = chart ? this.activePoint() : null
    const rowIndex = point?.rowIndex ?? Number(tableRow.dataset.rvRow)
    if (tableRow) {
      this.state.activeRow = rowIndex
      this.grid.setSemanticSelection([rowIndex], { active: rowIndex })
      this.renderPointReadout()
    } else if (point) this.selectPoint(point)
    this.openRowMenu(event, tableRow || chart, rowIndex)
  }

  openRowMenu(event, element, rowIndex) {
    const row = this.grid._getRow(rowIndex)
    if (!row) return
    const object = rowObject(this.grid.columns, row)
    openValueMenu({
      event,
      element,
      value: object,
      title: `时间点 ${rowIndex + 1}`,
      grid: this.grid
    })
  }

  openOverflowMenu(event) {
    const selected = this.grid.selectedRows.size ? Math.min(...this.grid.selectedRows) : null
    const rowIndex = selected ?? this.state.activeRow ?? (this.state.mode === 'table' ? this.grid.viewIdxs.at(-1) : this.points.at(-1)?.rowIndex)
    if (rowIndex != null) this.openRowMenu(event, event.target, rowIndex)
  }

  syncSelection() {
    this.host.querySelectorAll('.rv-data-table [data-rv-row]').forEach((row) => {
      const selected = this.grid.selectedRows.has(Number(row.dataset.rvRow))
      row.classList.toggle('is-selected', selected)
      row.setAttribute('aria-selected', String(selected))
    })
  }

  getSelectionContext(scope = 'selected') {
    let sourcePoints
    if (scope === 'selected' && this.grid.selectedRows.size) {
      sourcePoints = this.points.filter(point => point.rowIndices.some(index => this.grid.selectedRows.has(index)))
      const covered = new Set(sourcePoints.flatMap(point => point.rowIndices))
      const missing = [...this.grid.selectedRows].filter(index => !covered.has(index)).map(index => this.rawPoint(index))
      if (missing.length) sourcePoints = [...sourcePoints, ...missing]
    } else if (scope === 'selected') {
      sourcePoints = []
    } else if (scope === 'all') {
      sourcePoints = buildSeriesPoints({
        columns: this.grid.columns,
        rows: this.grid.rows,
        indices: this.grid.viewAllIdxs.slice(0, RESULT_CONTEXT_LIMITS.rows),
        timeIndex: this.state.timeIndex,
        metricIndices: this.state.metricIndices,
        range: this.state.range,
        aggregation: this.state.aggregation
      })
    } else {
      sourcePoints = this.points
    }
    const points = sourcePoints.slice(0, RESULT_CONTEXT_LIMITS.semanticItems)
    const timeColumn = this.grid.columns[this.state.timeIndex]?.name || ''
    const metricColumns = this.state.metricIndices.map(index => this.grid.columns[index]?.name ?? String(this.grid.columns[index]))
    const semantic = {
      view: 'timeSeries',
      format: this.grid.data?.format || 'time-series',
      timeColumn,
      timeColumns: (this.analysis?.timeCandidates || []).slice(0, RESULT_CONTEXT_LIMITS.columns).map(item => item.name),
      metricColumns,
      availableMetricColumns: (this.analysis?.metricIndices || []).slice(0, RESULT_CONTEXT_LIMITS.columns)
        .map(index => this.grid.columns[index]?.name ?? String(this.grid.columns[index])),
      range: this.state.range,
      aggregation: this.state.aggregation,
      displayMode: this.state.mode,
      pointCount: sourcePoints.length,
      points: points.map(point => ({
        rowIndices: point.rowIndices.slice(0, RESULT_CONTEXT_LIMITS.rows),
        rowCount: point.rowIndices.length,
        time: point.rawLabel,
        timestamp: point.ms,
        values: Object.fromEntries(this.state.metricIndices.map(index => [this.grid.columns[index]?.name ?? String(this.grid.columns[index]), point.numeric[index]])),
        sampled: point.sampled
      })),
      truncated: sourcePoints.length > points.length
    }
    const rowIndices = scope === 'selected'
      ? [...this.grid.selectedRows].filter(index => this.grid._getRow(index))
      : []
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
    const analysis = analyzeTimeSeries(this.grid.columns, this.grid.rows, this.grid.data?.formatMeta || {})
    const available = new Set(analysis.metricIndices)
    const metrics = Array.isArray(snapshot.metricIndices) ? snapshot.metricIndices.filter(index => available.has(index)) : []
    this.state = {
      mode: snapshot.mode === 'table' ? 'table' : 'chart',
      timeIndex: analysis.timeCandidates.some(item => item.index === snapshot.timeIndex) ? snapshot.timeIndex : analysis.timeIndex,
      metricIndices: metrics.length ? metrics : analysis.metricIndices.slice(0, 4),
      range: Object.hasOwn(RANGE_LABELS, snapshot.range) ? snapshot.range : 'all',
      aggregation: snapshot.aggregation === 'minute' ? 'minute' : 'raw',
      activeRow: Number.isInteger(snapshot.activeRow) ? snapshot.activeRow : null
    }
    this.renderControls()
    this.renderBody()
  }

  dispose() {
    this.disposed = true
    this.disposeChart()
    this.themeObserver?.disconnect()
    this.host.removeEventListener('click', this.onClick)
    this.host.removeEventListener('change', this.onChange)
    this.host.removeEventListener('pointerdown', this.onPointerDown)
    this.host.removeEventListener('keydown', this.onKeydown)
    this.host.removeEventListener('contextmenu', this.onContextMenu)
  }
}

export function createTimeSeriesResultView(host, grid) {
  return new TimeSeriesResultView(host, grid)
}

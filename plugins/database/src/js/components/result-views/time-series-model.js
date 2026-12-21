/**
 * 时序结果的纯数据模型：识别时间列与数值指标，并计算当前范围、客户端展示聚合和图表坐标。
 * 聚合只影响图表/当前视图，不改变原始结果或导出数据。
 */

const TIME_TYPE = /^(?:timestamp|timestamptz|datetime|datetime2|date|time)(?:\s*\([^)]*\))?$/i
const TIME_NAME = /^(?:_?ts|_?time|timestamp|datetime|time_stamp|created_at|updated_at|_wstart|_wend)$/i
const NUMERIC_TYPE = /(?:int|integer|number|decimal|numeric|float|double|real|unsigned|bigint|smallint|tinyint|uint|int64|float64|double64)/i
const TIME_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
})

export function timestampOf(value) {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null
  if (typeof value === 'number' && Number.isFinite(value)) {
    const absolute = Math.abs(value)
    if (absolute >= 1e11) return value
    if (absolute >= 1e8) return value * 1000
    return null
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (/^\d{10}(?:\.\d+)?$/.test(text)) return Number(text) * 1000
    if (/^\d{13}(?:\.\d+)?$/.test(text)) return Number(text)
    const parsed = Date.parse(text)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function typeOf(column) {
  return String(column?.dataType || column?.type || '').trim()
}

function sampleRatio(rows, columnIndex, predicate) {
  const samples = rows.slice(0, 50).map(row => row?.[columnIndex]).filter(value => value !== null && value !== undefined)
  if (!samples.length) return 0
  return samples.filter(predicate).length / samples.length
}

function timeScore(column, index, rows) {
  const declared = typeOf(column)
  const name = String(column?.name ?? column ?? '')
  let score = 0
  if (TIME_TYPE.test(declared)) score += 4
  if (TIME_NAME.test(name)) score += 3
  if (sampleRatio(rows, index, value => timestampOf(value) != null) >= 0.8) score += 2
  return score
}

function numericScore(column, index, rows) {
  const declared = typeOf(column)
  const name = String(column?.name ?? column ?? '')
  let score = 0
  const numericType = NUMERIC_TYPE.test(declared)
  if (/bool/i.test(declared)) return 0
  if (numericType) score += 3
  if (sampleRatio(rows, index, value => typeof value === 'number' || typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) >= 0.75) score += 2
  if (score && /^(_?ts|_?time|timestamp|datetime|label|tag|name)$/i.test(name) && !numericType) score -= 1
  return score
}

export function analyzeTimeSeries(columns, rows, formatMeta = {}) {
  const timeCandidates = columns.map((column, index) => ({
    index,
    name: column?.name ?? String(column),
    score: timeScore(column, index, rows)
  })).filter(item => item.score > 0).sort((a, b) => b.score - a.score)

  let timeIndex = timeCandidates[0]?.index ?? -1
  if (formatMeta.timeColumn) {
    const explicit = columns.findIndex(column => (column?.name ?? String(column)) === formatMeta.timeColumn)
    if (explicit >= 0 && timeScore(columns[explicit], explicit, rows) > 0) timeIndex = explicit
  }

  const numericCandidates = columns.map((column, index) => ({
    index,
    name: column?.name ?? String(column),
    score: numericScore(column, index, rows)
  })).filter(item => item.index !== timeIndex && item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)

  let metricIndices = numericCandidates.map(item => item.index)
  if (Array.isArray(formatMeta.metricColumns) && formatMeta.metricColumns.length) {
    const explicit = formatMeta.metricColumns
      .map(name => columns.findIndex(column => (column?.name ?? String(column)) === name))
      .filter(index => index >= 0 && index !== timeIndex)
    if (explicit.length) metricIndices = explicit
  }

  return { timeCandidates, timeIndex, metricIndices, numericCandidates }
}

export function canRenderTimeSeries(columns, rows, formatMeta = {}) {
  if (!rows?.length || !columns?.length) return false
  const analysis = analyzeTimeSeries(columns, rows, formatMeta)
  return analysis.timeIndex >= 0 && analysis.metricIndices.length > 0
}

function metricNumber(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && Number.isFinite(Number(value))) return Number(value)
  return null
}

function rawLabel(columns, row, timeIndex) {
  const value = row?.[timeIndex]
  if (value === null || value === undefined) return 'NULL'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function compactTime(ms) {
  if (ms == null) return ''
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  const parts = TIME_FORMATTER.formatToParts(date)
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${value.month}-${value.day} ${value.hour}:${value.minute}:${value.second}`
}

function aggregatePoints(points, columns, timeIndex, metricIndices, mode) {
  if (mode !== 'minute') return points
  const groups = new Map()
  let valid = true
  points.forEach(point => {
    if (point.ms == null) {
      valid = false
      return
    }
    const bucket = Math.floor(point.ms / 60000) * 60000
    const group = groups.get(bucket) || {
      bucket,
      rowIndex: point.rowIndex,
      rowIndices: [],
      values: Object.fromEntries(metricIndices.map(index => [index, []])),
      samples: 0
    }
    group.rowIndices.push(point.rowIndex)
    group.samples++
    metricIndices.forEach(index => {
      const value = point.numeric[index]
      if (value != null) group.values[index].push(value)
    })
    groups.set(bucket, group)
  })
  if (!valid || groups.size === points.length) return points
  return [...groups.values()].sort((a, b) => a.bucket - b.bucket).map(group => {
    const numeric = {}
    metricIndices.forEach(index => {
      const values = group.values[index]
      numeric[index] = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
    })
    return {
      rowIndex: group.rowIndex,
      rowIndices: group.rowIndices,
      ms: group.bucket,
      label: compactTime(group.bucket),
      rawTime: columns[timeIndex]?.name ?? 'time',
      numeric,
      sampled: true
    }
  })
}

export function buildSeriesPoints({ columns, rows, indices, timeIndex, metricIndices, range = 'all', aggregation = 'raw' }) {
  let points = indices.map(rowIndex => {
    const row = rows[rowIndex] || []
    const rawTime = row[timeIndex]
    const ms = timestampOf(rawTime)
    return {
      rowIndex,
      rowIndices: [rowIndex],
      ms,
      label: ms == null ? rawLabel(columns, row, timeIndex) : compactTime(ms),
      rawLabel: rawLabel(columns, row, timeIndex),
      numeric: Object.fromEntries(metricIndices.map(index => [index, metricNumber(row[index])])),
      sampled: false
    }
  })

  const timed = points.filter(point => point.ms != null)
  const latest = timed.length ? Math.max(...timed.map(point => point.ms)) : null
  if (range === 'last100') points = points.slice(-100)
  else if ((range === '1h' || range === '24h') && latest != null) {
    const span = range === '1h' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000
    points = points.filter(point => point.ms != null && point.ms >= latest - span)
  }
  return aggregatePoints(points, columns, timeIndex, metricIndices, aggregation)
}

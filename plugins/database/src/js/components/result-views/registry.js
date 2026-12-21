/**
 * 结果视图适配器注册表：按结果格式、驱动能力和数据形状选择语义视图。
 * 未知格式与快捷小窗稳定回退到原 ResultGrid，不要求后端传递组件名或样式类名。
 */
import { createDocumentsResultView } from './documents.js'
import { createRedisResultView } from './redis.js'
import { createTimeSeriesResultView } from './time-series.js'
import { canRenderTimeSeries } from './time-series-model.js'

const VIEW_LABELS = {
  table: '表格',
  redis: '键值',
  documents: '文档',
  timeSeries: '时序'
}

function available(value) {
  return value === true || value?.state === 'available'
}

function normalizeViewName(value) {
  return String(value || '').replace(/[-_\s]/g, '').toLowerCase()
}

export function resolveResultView({ result, columns = [], rows = [], viewContext = {} } = {}) {
  if (!result || viewContext.surface === 'quick') return 'table'
  const format = normalizeViewName(result.format)
  const defaultView = normalizeViewName(result.formatMeta?.defaultView)

  if (format === 'keyvalue' || defaultView === 'keyvalue') return 'redis'
  if (format === 'document' || format === 'documents' || defaultView === 'document' || defaultView === 'documents') return 'documents'
  const requestsTimeSeries = format === 'timeseries'
    || defaultView === 'timeseries'
    || available(viewContext.capabilities?.timeSeries)
  if (requestsTimeSeries && canRenderTimeSeries(columns, rows, result.formatMeta || {})) return 'timeSeries'
  return 'table'
}

export function resultViewLabel(id) {
  return VIEW_LABELS[id] || VIEW_LABELS.table
}

export function createResultView(id, host, grid) {
  if (id === 'redis') return createRedisResultView(host, grid)
  if (id === 'documents') return createDocumentsResultView(host, grid)
  if (id === 'timeSeries') return createTimeSeriesResultView(host, grid)
  return null
}

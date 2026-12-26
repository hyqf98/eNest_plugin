/** 概览和监控共用指标描述。保留原始键作标题，便于对照消息服务器的系统主题。 */
import { el } from './el.js'
import { fmtMetricValue } from './format.js'

const systemMetrics = new Map([
  ['version', '服务版本'], ['uptime', '运行时长'],
  ['clients/active', '活跃客户端'], ['clients/connected', '在线客户端'], ['clients/disconnected', '离线客户端'],
  ['clients/inactive', '非活跃客户端'], ['clients/maximum', '客户端峰值'], ['clients/total', '客户端总数'],
  ['clients/expired', '已过期客户端'], ['connections', '连接数'], ['sockets', '套接字连接'],
  ['heap/current', '当前堆内存'], ['heap/maximum', '堆内存峰值'], ['subscriptions/count', '订阅数'],
  ['messages/received', '接收消息'], ['messages/sent', '发送消息'], ['messages/stored', '已存消息'],
  ['store/messages/count', '存储消息数'], ['store/messages/bytes', '消息占用空间'],
  ['retained messages/count', '保留消息数'], ['messages/inflight', '待确认消息'],
  ['publish/messages/received', '接收发布消息'], ['publish/messages/sent', '发出发布消息'],
  ['publish/messages/dropped', '丢弃发布消息'], ['publish/dropped', '丢弃发布消息'],
  ['publish/received', '接收发布消息'], ['publish/sent', '发出发布消息'],
  ['bytes/received', '接收流量'], ['bytes/sent', '发送流量'],
  ['publish/bytes/received', '接收发布流量'], ['publish/bytes/sent', '发送发布流量'],
])

function describe(key, declared, kind) {
  const path = key.toLowerCase().replace(/^\$sys\/[^/]+\//, '')
  const load = kind === 'mqtt' && /^load\/(.+)\/(\d+)min$/.exec(path)
  const metric = load ? load[1] : path
  const label = kind === 'mqtt' && systemMetrics.get(metric)
  const readable = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replaceAll('/', ' / ')
  const spec = { ...declared, key, label: label || declared?.label || readable }
  if (load) spec.window = load[2] + ' 分钟'
  if (kind === 'mqtt' && (metric.startsWith('heap/') || metric.includes('bytes'))) spec.unit = 'bytes'
  if (kind === 'mqtt' && metric === 'uptime') spec.unit = 'seconds'
  if (!spec.unit && /bytes|size|disk|storage/i.test(key) && !/rate/i.test(key)) spec.unit = 'bytes'
  if (!spec.unit && /(latency|duration|ms|time)\b/i.test(key)) spec.unit = 'ms'
  return spec
}

export function metricSpecs(kind, metrics, declared = []) {
  const specs = new Map()
  for (const spec of declared) {
    if (Object.hasOwn(metrics, spec.key)) specs.set(spec.key, describe(spec.key, spec, kind))
  }
  // 通用 MQTT 的系统主题来自实际消息，可能与管理接口声明的指标同时出现。
  if (kind === 'mqtt' || !declared.length) {
    for (const key of Object.keys(metrics)) {
      if (!specs.has(key)) specs.set(key, describe(key, null, kind))
    }
  }
  return specs
}

function metricText(spec, value) {
  if (value == null || String(value).trim() === '') return '—'
  if (spec.unit === 'seconds') {
    const seconds = Number(String(value).replace(/\s+seconds?$/i, ''))
    if (Number.isFinite(seconds) && seconds >= 0) {
      if (seconds >= 86400) return Math.floor(seconds / 86400) + ' 天 ' + Math.floor(seconds / 3600 % 24) + ' 小时'
      if (seconds >= 3600) return Math.floor(seconds / 3600) + ' 小时 ' + Math.floor(seconds / 60 % 60) + ' 分'
      if (seconds >= 60) return Math.floor(seconds / 60) + ' 分 ' + Math.floor(seconds % 60) + ' 秒'
      return seconds + ' 秒'
    }
  }
  return fmtMetricValue(spec, value)
}

export function updateMetricValue(node, spec, value) {
  const text = metricText(spec, value)
  if (node.textContent !== text) node.textContent = text
  node.title = String(value ?? '—')
  node.classList.toggle('metric-text', spec.unit === 'text' || !Number.isFinite(Number(value)) && spec.unit !== 'seconds')
}

export function metricCard(spec, value) {
  const header = el('div', { class: 'k', title: spec.key }, [
    el('span', {}, spec.label),
    spec.window && el('small', {}, spec.window),
  ])
  const reading = el('div', { class: 'v' })
  updateMetricValue(reading, spec, value)
  const spark = el('div', { class: 'spark', 'aria-hidden': 'true', hidden: true })
  const card = el('div', { class: 'metric-card' }, [header, reading, spark])
  return { card, value: reading, spark }
}

/**
 * format.js — 数字 / 字节 / 时长 / 日期格式化器与描述符指标格式化
 * 纯函数，无 DOM 依赖。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'
import { placeholder } from './templates.js'

export const fmt = {
  num(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '—'
    return n.toLocaleString('zh-CN')
  },
  compact(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '—'
    if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(1) + ' 亿'
    if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(1) + 'w'
    return n.toLocaleString('zh-CN')
  },
  bytes(value) {
    const n = Number(value)
    if (!Number.isFinite(n) || n < 0) return '—'
    if (n < 1024) return n + ' B'
    const units = ['KB', 'MB', 'GB', 'TB']
    let v = n / 1024, i = 0
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
    return v.toFixed(v >= 100 ? 0 : 1) + ' ' + units[i]
  },
  ms(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '—'
    if (n < 1000) return Math.round(n) + 'ms'
    return (n / 1000).toFixed(1) + 's'
  },
  datetime(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return '—'
    const d = new Date(Number(ts))
    const p = (x) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  },
  datetimeMs(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return '—'
    const d = new Date(Number(ts))
    return `${fmt.datetime(ts)}.${String(d.getMilliseconds()).padStart(3, '0')}`
  }
}

/** 描述符指标 → 卡片文本（overview/monitor 共用）；spec 缺失时回落 LABELS+智能猜测，保证 EMQX $SYS 动态键仍可显示 */
export function fmtMetricValue(specEntry, value) {
  const unit = specEntry?.unit
  if (value === undefined || value === null || value === '') return placeholder()
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string') return escapeHtml(value)
  const n = Number(value)
  if (!Number.isFinite(n)) return escapeHtml(String(value))
  if (unit === 'bytes') return fmt.bytes(n)
  if (unit === 'ms') return fmt.ms(n)
  if (unit === 'percent') return n < 0 ? placeholder() : `${Math.round(n)}%`
  if (unit === 'rate') return fmt.compact(n) + '/s'
  return fmt.compact(n)
}

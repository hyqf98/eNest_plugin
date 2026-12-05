/**
 * shared.js — 工作台共享展示模型：快捷键归一化、单元格文本、资源中心指标与列类型判定。
 * 只读表格/KPI 的公开 HTML 函数保留在此委托 ./shared-markup.js；两者均不读 DOM 或业务状态。
 */
import { normalizeShortcut as sharedShortcut } from '@enest/plugin-kit/workbench'
import { OBSERVE_KPI_PLANS, OBSERVE_STATE_TONES } from '../../constants.js'
import { tableMarkup, observeMetricsMarkup, inspectionTableMarkup } from './shared-markup.js'

// Modified Option keys can produce non-letter glyphs on macOS; bindings use the physical letter.
export function normalizeShortcut(event) {
  const key = event.altKey && (event.metaKey || event.ctrlKey) && /^Key[A-Z]$/.test(event.code || '') ? event.code.slice(3) : event.key
  return sharedShortcut({ key, code: event.code, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey })
}

/** 单元格文本：NULL / —（undefined）/ JSON / 字符串 */
export const textValue = (value) => value === null ? 'NULL' : value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value)

/** 通用只读表格（结构页字段 / 索引 / 属性） */
export function tableHtml(columns, rows, empty = '没有数据') {
  return tableMarkup(columns, rows?.map(row => row.map(textValue)), empty)
}

/** 资源中心：按 kind 提取关键指标（中英文列名包含匹配），匹配不到回退带 unit 的数值列 */
export function observeKpiEntries(kind, columns, rows) {
  if (!rows?.length) return []
  const cols = columns.map((column, index) => ({ name: String(column?.name ?? column), unit: column?.unit || '', index }))
  const first = rows[0]
  const entries = []
  for (const plan of OBSERVE_KPI_PLANS[kind] || []) {
    const col = cols.find((item) => plan.match.some((needle) => item.name.toLowerCase().includes(needle)))
    const value = col ? first[col.index] : undefined
    if (value !== null && value !== undefined && value !== '') entries.push({ label: plan.label, value: textValue(value), unit: col?.unit || '' })
  }
  if (entries.length < 2) {
    for (const col of cols) {
      if (!col.unit || entries.some((entry) => entry.label === col.name)) continue
      const value = first[col.index]
      if (value !== null && value !== undefined && /^-?\d/.test(textValue(value))) entries.push({ label: col.name, value: textValue(value), unit: col.unit })
      if (entries.length >= 4) break
    }
  }
  if (entries.length < 2) entries.push({ label: '记录数', value: String(rows.length), unit: '行' })
  return entries.slice(0, 4)
}

export function observeKpiHtml(kind, columns, rows) {
  return observeMetricsMarkup(observeKpiEntries(kind, columns, rows))
}

/** 资源中心表格：数值右对齐 + 状态徽章 + 斑马纹（不改动共用 tableHtml） */
export function observeStateTone(text) {
  for (const [pattern, tone] of OBSERVE_STATE_TONES) if (pattern.test(text)) return tone
  return ''
}

export function inspectTableHtml(columns, rows, empty = '没有数据') {
  if (!rows?.length) return inspectionTableMarkup([], [], empty)
  const cols = columns.map((column, index) => {
    const name = String(column?.name ?? column)
    const numeric = rows.slice(0, 20).filter((row) => row[index] !== null && row[index] !== '' && /^-?[\d.,]+\s*[kmgbi%]?$|^null$/i.test(textValue(row[index]))).length >= Math.min(rows.length, 5)
    // 仅明确的「状态」列渲染徽章，避免把普通文本列（如等待原因）误判为状态
    const state = /state|status|状态/i.test(name)
    return { name, unit: column?.unit || '', numeric, state, index }
  })
  const cells = rows.map(row => cols.map(col => {
    const text = textValue(row[col.index])
    return { col, text, tone: col.state ? observeStateTone(text.slice(0, 24)) : '' }
  }))
  return inspectionTableMarkup(cols, cells, empty)
}

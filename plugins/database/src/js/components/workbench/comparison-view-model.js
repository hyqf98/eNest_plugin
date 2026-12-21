import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { COMPARE_STATUS_LABEL } from '../../constants.js'
import { textValue } from './shared.js'
import { comparisonStructureFields } from './comparison-markup.js'

export const COMPARISON_CANCEL_PATTERN = /comparison cancelled|query cancelled|cancelled|canceled|取消/i

export function createComparisonId() {
  const crypto = globalThis.crypto
  const suffix = crypto?.getRandomValues
    ? [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
  return `cmp_${suffix}`.slice(0, 120)
}

export function comparisonPairs(result, kind) {
  if (kind !== 'data' || !result) return []
  const mappings = result.columnMappings?.length
    ? result.columnMappings
    : (result.left.columns || []).map((column) => ({ left: column.name, right: column.name }))
  return mappings.map((mapping) => ({
    leftName: mapping.left,
    rightName: mapping.right,
    rule: mapping.rule || 'strict',
    leftIndex: result.left.columns.findIndex((column) => column.name === mapping.left),
    rightIndex: result.right.columns.findIndex((column) => column.name === mapping.right)
  })).filter((mapping) => mapping.leftIndex >= 0 && mapping.rightIndex >= 0)
}

export function comparisonChangedFields(result, row, kind) {
  if (!row) return []
  if (kind === 'structure') return comparisonStructureFields(row).filter((field) => field.changed).map((field) => field.field)
  if (Array.isArray(row.differentColumns)) return row.differentColumns
  if (row.status !== 'different') return []
  return comparisonPairs(result, kind)
    .filter((mapping) => JSON.stringify(row.left?.[mapping.leftIndex]) !== JSON.stringify(row.right?.[mapping.rightIndex]))
    .map((mapping) => mapping.leftName)
}

export function comparisonVisibleRows(result, diffOnly, kind) {
  if (!result) return []
  return result.rows
    .map((row, index) => ({ ...row, __index: index }))
    .filter((row) => !diffOnly || row.status !== 'equal')
    .map((row) => ({ ...row, differentColumns: comparisonChangedFields(result, row, kind) }))
}

export function comparisonKeyLabel(result, row, config, kind) {
  if (!row) return ''
  if (kind === 'structure') {
    const value = row.left || row.right
    const kindLabel = { column: '字段', index: '索引', 'foreign-key': '外键' }[value?.kind] || '结构项'
    return `${kindLabel} ${value?.name || row.key}`
  }
  const pairs = comparisonPairs(result, kind)
  const parts = (config?.keyColumns || []).map((keyColumn) => {
    const mapping = pairs.find((pair) => pair.leftName === keyColumn)
    if (!mapping) return keyColumn
    if (Array.isArray(row.left)) return `${keyColumn}=${textValue(row.left[mapping.leftIndex])}`
    if (Array.isArray(row.right)) return `${keyColumn}=${textValue(row.right[mapping.rightIndex])}`
    return keyColumn
  })
  if (parts.length) return parts.join(', ')
  const raw = String(row.key || '')
  return raw.length > 48 ? `${raw.slice(0, 45)}…` : raw
}

export function comparisonSelectionLabel(result, row, config, kind) {
  if (!row) return result?.rows.length ? '请选择一行' : '没有可比较的行'
  const label = comparisonKeyLabel(result, row, config, kind)
  const changedCount = comparisonChangedFields(result, row, kind).length
  const suffix = row.status === 'equal' ? '相同' : `${COMPARE_STATUS_LABEL[row.status]}${changedCount ? ` · ${changedCount} 个字段` : ''}`
  return `当前：${label} · ${suffix}`
}

export function comparisonSummary(result, kind) {
  const differences = result.rows.filter((row) => row.status !== 'equal').length
  if (kind === 'structure') {
    return `${result.rows.length} 个结构项 · ${differences} 项差异${result.rows.some((row) => row.status === 'ambiguous') ? ' · 请检查重复定义' : ''}`
  }
  return `${result.coverage ? `左侧 ${result.coverage.leftRows} 行 / 右侧 ${result.coverage.rightRows} 行 · ` : ''}${result.rows.length} 个对齐键 · ${differences} 项差异${result.partial ? ' · 仅比较已读取的部分数据，不能据此判断全部相同' : ''}${result.rows.some((row) => row.status === 'ambiguous') ? ' · 存在重复键，请更换键列' : ''}`
}

export function comparisonStateMarkup(state, title, detail) {
  const symbol = state === 'error' ? '!' : state === 'cancelled' ? '■' : '↻'
  return `<div class="wb-compare-state" data-state="${esc(state)}" role="status"><span class="wb-compare-state-symbol" aria-hidden="true">${symbol}</span><div class="wb-compare-state-copy"><strong>${esc(title)}</strong><p>${esc(detail)}</p></div><button type="button" class="btn primary sm" data-retry-compare>重新比较</button></div>`
}

export function comparisonAssistantPayload(result, row, config, kind) {
  const pairs = comparisonPairs(result, kind)
  const changedFields = comparisonChangedFields(result, row, kind)
  const ownValue = (value, field) => (value && Object.hasOwn(value, field) ? value[field] : null)
  const changes = kind === 'data'
    ? changedFields.map((field) => {
        const pair = pairs.find((entry) => entry.leftName === field)
        return {
          field,
          left: pair ? row.left?.[pair.leftIndex] ?? null : null,
          right: pair ? row.right?.[pair.rightIndex] ?? null : null
        }
      })
    : changedFields.map((field) => ({
        field,
        left: ownValue(row.left, field),
        right: ownValue(row.right, field)
      }))
  const keyLabel = comparisonKeyLabel(result, row, config, kind)
  const structureItem = kind === 'structure' ? (row.left || row.right || {}) : null
  return {
    keyLabel,
    payload: {
      compareKind: kind,
      scope: 'current-difference',
      difference: {
        key: keyLabel,
        canonicalKey: row.key,
        status: row.status,
        changedFields,
        changes,
        ...(structureItem ? {
          itemKind: structureItem.kind || 'item',
          itemName: structureItem.name || keyLabel
        } : {})
      },
      ...(kind === 'data' ? {
        columnMappings: result.columnMappings,
        leftQuery: config.left.sql,
        rightQuery: config.right.sql
      } : {}),
      summary: {
        totalRows: result.rows.length,
        totalDifferences: result.rows.filter((entry) => entry.status !== 'equal').length,
        partial: result.partial
      }
    }
  }
}

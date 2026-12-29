/**
 * 结果语义视图共用工具：安全文本、值格式化、原始矩阵回退、文档树和右键菜单。
 * 这些函数只处理传入纯数据，不读取当前选择或全局活动结果。
 */
import { clipboardWrite } from '../../api.js'
import { openCtxMenu } from '../../ctxMenu.js'
import { openValueInspector } from '../../documentInspector.js'
import { columnAlignment } from '../../gridLayout.js'
import { openAssistantWithContext } from '../../ai/launcher.mjs'
import { rt } from '../../runtime.js'

export const RESULT_CONTEXT_LIMITS = Object.freeze({
  rows: 200,
  columns: 50,
  semanticItems: 100
})

/**
 * 结果语义视图的统一上下文载荷：原始行只取当前选区或当前页，语义信息单独放进
 * 受限的 semantic 对象；超出范围时同时返回总量，供 AI 侧清洗和摘要使用。
 */
export function buildSelectionContextPayload({ grid, scope = 'selected', rowIndices = [], semantic = {}, totalRows }) {
  const normalizedScope = ['selected', 'page', 'all'].includes(scope) ? scope : 'selected'
  const source = normalizedScope === 'selected'
    ? [...new Set(rowIndices)].filter(index => grid._getRow(index))
    : normalizedScope === 'page' ? grid.viewIdxs : grid.viewAllIdxs
  const allColumns = grid.columns || []
  const columns = allColumns.slice(0, RESULT_CONTEXT_LIMITS.columns)
  const rows = source.slice(0, RESULT_CONTEXT_LIMITS.rows).flatMap(index => {
    const row = grid._sortRow(index) || grid._getRow(index)
    if (!row) return []
    if (Array.isArray(row)) return [row.slice(0, RESULT_CONTEXT_LIMITS.columns)]
    if (typeof row === 'object') return [Object.fromEntries(Object.entries(row).slice(0, RESULT_CONTEXT_LIMITS.columns))]
    return [[row]]
  })
  const knownTotalRows = Number.isFinite(Number(totalRows))
    ? Math.max(Number(totalRows), rows.length)
    : source.length
  const totalCount = normalizedScope === 'selected' ? Math.max(source.length, rows.length) : knownTotalRows
  const omittedRows = Math.max(0, totalCount - rows.length)
  const omittedColumns = Math.max(0, allColumns.length - columns.length)
  return {
    ...grid.viewContext,
    view: semantic.view || 'table',
    format: semantic.format || grid.data?.format || 'table',
    scope: normalizedScope,
    columns: columns.map(column => ({ ...column })),
    rows,
    totalRows: totalCount,
    totalColumns: allColumns.length,
    includedRows: rows.length,
    includedColumns: columns.length,
    omittedRows,
    omittedColumns,
    semantic: {
      ...semantic,
      scope: normalizedScope,
      page: grid.page,
      resultRows: grid.rows.length,
      ...(normalizedScope === 'selected' ? { selectionRows: source.length } : {})
    },
    truncated: omittedRows > 0 || omittedColumns > 0 || !!semantic.truncated
  }
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseLooseJson(value) {
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text || !/^[\[{]/.test(text)) return value
  try { return JSON.parse(text) } catch { return value }
}

export function jsonReplacer(_key, value) {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Map) return Object.fromEntries(value)
  return value
}

export function prettyJson(value, space = 2) {
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return value
  try { return JSON.stringify(value, jsonReplacer, space) ?? String(value) } catch { return String(value) }
}

export function compactJson(value) {
  try { return JSON.stringify(value, jsonReplacer) ?? String(value) } catch { return String(value) }
}

export function valueType(value) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  if (isRecord(value)) {
    if ('$oid' in value) return 'ObjectId'
    if ('$numberLong' in value) return 'Long'
    if ('$numberDecimal' in value) return 'Decimal'
    if ('$date' in value) return 'Date'
    if ('$binary' in value) return 'binary'
    return 'object'
  }
  if (typeof value === 'number') return Number.isInteger(value) ? 'number' : 'decimal'
  return typeof value
}

export function valueSummary(value, max = 88) {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `${value.length} 项`
  if (isRecord(value)) return `${Object.keys(value).length} 个字段`
  const text = typeof value === 'string' ? value : String(value)
  const singleLine = text.replace(/\s+/g, ' ').trim()
  return singleLine.length > max ? `${singleLine.slice(0, max)}…` : singleLine
}

export function displayScalar(value) {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'string') return value
  return prettyJson(value)
}

export function formatNumber(value) {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return String(value)
  if (number !== 0 && (Math.abs(number) >= 1e9 || Math.abs(number) < 1e-4)) return number.toExponential(3)
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(number)
}

function resolvedColor(token, fallback) {
  const probe = document.createElement('span')
  probe.hidden = true
  probe.style.color = `var(${token}, ${fallback})`
  document.body.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color || fallback
}

export function themePalette() {
  return {
    accent: resolvedColor('--db-accent', '#006fe6'),
    ok: resolvedColor('--ok', '#0d9f6e'),
    warn: resolvedColor('--warn', '#d97706'),
    danger: resolvedColor('--danger', '#e11d48'),
    text: resolvedColor('--text', '#101521'),
    muted: resolvedColor('--text-2', '#586276'),
    grid: resolvedColor('--border', 'rgba(0,0,0,.1)'),
    surface: resolvedColor('--surface', '#ffffff'),
    font: getComputedStyle(document.documentElement).getPropertyValue('--db-ui-font').trim() || 'system-ui, sans-serif',
    reducedMotion: document.documentElement.dataset.anim === 'low'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  }
}

export function copyText(text) {
  return clipboardWrite(String(text ?? ''))
}

export async function copyWithStatus(text, status, label = '已复制') {
  try {
    const copied = await copyText(text)
    if (status) status.textContent = copied === false ? '复制失败' : label
    return copied !== false
  } catch {
    if (status) status.textContent = '复制失败'
    return false
  }
}

export function matrixMarkup({ columns, rows, indices, selectedRows, highlightColumn = -1, label = '结果表格' }) {
  const head = columns.map((column, index) => {
    const name = column?.name ?? String(column)
    const align = columnAlignment(column)
    return `<th scope="col" class="align-${align}${index === highlightColumn ? ' is-time' : ''}"${index === highlightColumn ? ' data-time-column="true"' : ''}>${escapeHtml(name)}</th>`
  }).join('')
  const body = indices.map((index, order) => {
    const row = rows[index] || []
    const selected = selectedRows?.has(index)
    const cells = columns.map((column, columnIndex) => {
      const value = row[columnIndex]
      const sourceText = value === null || value === undefined ? 'NULL'
        : typeof value === 'object' ? compactJson(value) : String(value)
      const text = sourceText.length > 240 ? `${sourceText.slice(0, 240)}…` : sourceText
      return `<td class="align-${columnAlignment(column)}${value === null || value === undefined ? ' is-null' : ''}${columnIndex === highlightColumn ? ' is-time' : ''}">${escapeHtml(text)}</td>`
    }).join('')
    return `<tr tabindex="0" data-rv-row="${index}" aria-selected="${selected ? 'true' : 'false'}" class="${selected ? 'is-selected' : ''}"><th scope="row" class="rv-row-index">${order + 1}</th>${cells}</tr>`
  }).join('')
  return `<div class="rv-table-scroll" role="region" aria-label="${escapeHtml(label)}" tabindex="0"><table class="rv-data-table"><thead><tr><th scope="col" class="rv-row-index">#</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`
}

export function bindMatrixSelection(root, grid, { onActive, onInspect } = {}) {
  const table = root.querySelector('.rv-data-table')
  if (!table) return
  const selectRow = (row, event) => {
    if (!row) return
    const index = Number(row.dataset.rvRow)
    grid.setSemanticSelection([index], { active: index, range: event.shiftKey })
    onActive?.(index)
  }
  table.addEventListener('click', (event) => {
    const row = event.target.closest('[data-rv-row]')
    if (row) selectRow(row, event)
  })
  table.addEventListener('dblclick', (event) => {
    const row = event.target.closest('[data-rv-row]')
    if (!row) return
    const index = Number(row.dataset.rvRow)
    const data = grid._getRow(index) || []
    const object = Object.fromEntries(grid.columns.map((column, columnIndex) => [column?.name ?? String(column), data[columnIndex]]))
    onInspect?.(object, index)
  })
}

export function appendJsonTree(host, value) {
  host.replaceChildren()
  const limit = 100
  const appendNode = (parent, key, item, depth = 0) => {
    const complex = item !== null && typeof item === 'object'
    const node = document.createElement(complex ? 'details' : 'div')
    node.className = `rv-json-node${depth ? ' is-nested' : ''}`
    const label = document.createElement(complex ? 'summary' : 'div')
    label.className = 'rv-json-line'
    const name = document.createElement('span')
    name.className = 'rv-json-key'
    name.textContent = key
    label.append(name)
    const type = document.createElement('span')
    type.className = 'rv-json-type'
    type.textContent = Array.isArray(item)
      ? `array · ${item.length}`
      : isRecord(item) ? `${valueType(item)} · ${Object.keys(item).length}` : valueType(item)
    label.append(type)
    if (!complex) {
      const scalar = document.createElement('span')
      scalar.className = `rv-json-value is-${item === null ? 'null' : typeof item}`
      scalar.textContent = item === null || item === undefined ? 'null' : String(item)
      label.append(scalar)
    }
    node.append(label)
    parent.append(node)
    if (!complex) return

    const entries = Array.isArray(item) ? item.map((child, index) => [String(index), child]) : Object.entries(item)
    if (!entries.length) {
      const empty = document.createElement('span')
      empty.className = 'rv-json-empty'
      empty.textContent = Array.isArray(item) ? '[]' : '{}'
      node.append(empty)
      return
    }
    let loaded = false
    const load = () => {
      if (loaded) return
      loaded = true
      const children = document.createElement('div')
      children.className = 'rv-json-children'
      node.append(children)
      let offset = 0
      const more = document.createElement('button')
      more.type = 'button'
      more.className = 'btn sm rv-json-more'
      const batch = () => {
        more.remove()
        for (const [childKey, child] of entries.slice(offset, offset + limit)) appendNode(children, childKey, child, depth + 1)
        offset += limit
        if (offset < entries.length) {
          more.textContent = `继续加载 ${Math.min(limit, entries.length - offset)} 项`
          children.append(more)
        }
      }
      more.onclick = batch
      batch()
    }
    node.addEventListener('toggle', () => { if (node.open) load() })
    if (depth < 2) {
      node.open = true
      load()
    }
  }

  if (value !== null && typeof value === 'object') {
    const entries = Array.isArray(value) ? value.map((child, index) => [String(index), child]) : Object.entries(value)
    if (!entries.length) {
      const empty = document.createElement('p')
      empty.className = 'pk-empty-state is-compact'
      const hint = document.createElement('span')
      hint.textContent = Array.isArray(value) ? '空数组' : '空对象'
      empty.append(hint)
      host.append(empty)
    } else {
      let offset = 0
      const more = document.createElement('button')
      more.type = 'button'
      more.className = 'btn sm rv-json-more'
      const batch = () => {
        more.remove()
        for (const [key, child] of entries.slice(offset, offset + limit)) appendNode(host, key, child, 0)
        offset += limit
        if (offset < entries.length) {
          more.textContent = `继续加载 ${Math.min(limit, entries.length - offset)} 项`
          host.append(more)
        }
      }
      more.onclick = batch
      batch()
    }
  } else {
    appendNode(host, '值', value, 0)
  }
}

export function openValueMenu({ event, element, value, title, grid, status, extraItems = [], extraActions = {} }) {
  const source = { clientX: event?.clientX, clientY: event?.clientY }
  if (!event?.clientX && !event?.clientY && element) {
    const rect = element.getBoundingClientRect()
    source.clientX = rect.left + Math.min(28, rect.width / 2)
    source.clientY = rect.top + Math.min(20, rect.height / 2)
  }
  const items = [
    ['inspect', '查看内容'],
    ['copy-value', '复制值'],
    ['copy-json', '复制 JSON'],
    'sep',
    ['ai-compose', '发送到助手草稿'],
    ['ai-send', '让助手分析选择'],
    'sep',
    ['copy-row', '复制当前行'],
    ['export-selected', '导出选中行'],
    ...extraItems
  ]
  return openCtxMenu(source, items, async (action) => {
    if (extraActions[action]) return extraActions[action]()
    if (action === 'inspect') {
      const row = grid.selectedRows.size ? grid._sortRow([...grid.selectedRows][0]) : grid.cellSel ? grid._sortRow(grid.cellSel.row) : null
      openValueInspector(value, title, {
        connectionId: grid.viewContext?.connectionId,
        taskId: grid.viewContext?.tabId,
        editorId: grid.viewContext?.editorId,
        resultId: grid.viewContext?.resultId,
        column: title,
        row,
        columns: grid.columns,
        sql: grid.data?.sql || ''
      })
    }
    else if (action === 'copy-value') await copyWithStatus(displayScalar(value), status, '已复制值')
    else if (action === 'copy-json') await copyWithStatus(prettyJson(value), status, '已复制 JSON')
    else if (action === 'copy-row') {
      const row = grid.selectedRows.size ? grid._sortRow([...grid.selectedRows][0]) : null
      if (row) await copyWithStatus(JSON.stringify(Object.fromEntries(grid.columns.map((column, index) => [column?.name ?? String(column), row[index]])), null, 2), status, '已复制当前行')
    } else if (action === 'export-selected') grid.onExport?.(grid.selectedRows.size ? 'selected' : 'page')
    else if (action === 'ai-compose' || action === 'ai-send') {
      const selected = grid.getSelectionContext('selected')
      const connectionId = selected?.connectionId || grid.viewContext?.connectionId
      try {
        if (!connectionId) throw new Error('当前结果没有可用的来源连接')
        await openAssistantWithContext({
          kind: 'resultSelection',
          connectionId,
          taskId: selected?.tabId || grid.viewContext?.tabId,
          editorId: selected?.editorId || grid.viewContext?.editorId,
          resultId: selected?.resultId || grid.viewContext?.resultId,
          prompt: action === 'ai-send' ? '请分析当前选中的结果，指出数据特征、异常或下一步查询思路。' : '',
          payload: selected
        }, { mode: action === 'ai-send' ? 'send' : 'compose' })
      } catch (error) {
        rt.ui?.showLocalToast?.(error?.message || String(error), 'error')
      }
    }
  })
}

export function supportsSelectionContext(grid, scope = 'selected') {
  const indices = scope === 'selected' && grid.selectedRows.size
    ? [...grid.selectedRows]
    : grid.viewIdxs
  return indices.filter(index => grid._getRow(index)).map(index => grid._sortRow(index) || [])
}

export function encodeDataAttribute(value) {
  return encodeURIComponent(String(value ?? ''))
}

export function decodeDataAttribute(value) {
  try { return decodeURIComponent(String(value ?? '')) } catch { return String(value ?? '') }
}

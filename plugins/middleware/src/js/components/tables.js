/**
 * tables.js — 通用表格渲染 simpleGrid + 描述符列 columnsFromSpec + sparkline
 * simpleGrid 返回 { root, update(rows, message), updateLive(rows), setSelected(key), getSelectedRow }；
 * 列 render 输出必须是已转义 HTML 或受控片段（直接 innerHTML 赋值）。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'
import { el } from './dom.js'
import { fmt } from './format.js'
import { chip, healthChip, lagBar, booleanChip, typeChipText } from './badges.js'
import { createGridElements, placeholder, routeTemplate, sparklineTemplate } from './templates.js'

export function simpleGrid({ columns, rowKey, onRowClick, onRowCtx, onRowDblClick, emptyText = '暂无数据' }) {
  const { tbody, wrap, placeholderNode } = createGridElements(columns, Boolean(onRowCtx), emptyText)
  let current = []
  let selectedKey = null
  function update(rows, message = emptyText) {
    current = rows
    tbody.replaceChildren()
    wrap.classList.toggle('is-empty', !rows.length)
    placeholderNode.hidden = Boolean(rows.length)
    if (!rows.length) {
      if (placeholderNode.firstElementChild.textContent !== message) placeholderNode.firstElementChild.textContent = message
      return
    }
    prepend(rows)
  }
  // 实时监听只在队首增加消息并截断队尾。用已渲染的首行定位本批新增部分，
  // 暂停时间过长导致整批淘汰时，回到普通的完整更新。
  function updateLive(rows) {
    const first = tbody.firstElementChild
    const added = first ? rows.findIndex(row => String(rowKey(row)) === first.dataset.key) : -1
    if (added < 0) return update(rows)
    current = rows
    while (tbody.childElementCount > rows.length - added) tbody.lastElementChild.remove()
    if (added) prepend(rows.slice(0, added))
  }
  function prepend(rows) {
    const fragment = document.createDocumentFragment()
    for (const row of rows) {
      const key = String(rowKey(row))
      const tr = el('tr', {
        class: row.__dim ? 'dim' : '',
        onclick: () => { setSelected(key); onRowClick?.(row) },
        ondblclick: () => onRowDblClick?.(row),
        oncontextmenu: (e) => { if (onRowCtx) { e.preventDefault(); setSelected(key); onRowCtx(e, row) } }
      })
      tr.tabIndex = onRowClick || onRowDblClick || onRowCtx ? 0 : -1
      tr.addEventListener('keydown', event => {
        if (event.target !== tr || event.isComposing) return
        if (event.key === 'Enter') { event.preventDefault(); setSelected(key); (onRowDblClick || onRowClick)?.(row) }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); (event.key === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling)?.focus() }
      })
      if (key === selectedKey) tr.classList.add('sel')
      for (const c of columns) {
        const value = c.render ? c.render(row) : row[c.key]
        tr.appendChild(el('td', { class: `${c.num ? 'num' : ''} ${c.mono ? 'name' : ''}` }))
        // 直接 innerHTML 赋值（render 输出已 escapeHtml 或受控片段）
        const td = tr.lastChild
        td.innerHTML = value === undefined || value === null || value === '' ? placeholder() : c.render ? String(value) : escapeHtml(String(value))
        td.title = String(c.tooltip?.(row) ?? (c.key && row[c.key] != null ? row[c.key] : td.textContent))
      }
      if (onRowCtx) {
        const more = el('button', { type: 'button', class: 'pk-btn pk-btn-ghost pk-btn-sm', 'aria-label': '此行更多操作', 'aria-haspopup': 'menu', onclick: event => {
          event.stopPropagation()
          setSelected(key)
          const rect = more.getBoundingClientRect()
          onRowCtx({ clientX: rect.right, clientY: rect.bottom }, row)
        } }, '⋯')
        more.addEventListener('dblclick', event => event.stopPropagation())
        tr.append(el('td', { class: 'grid-actions' }, [el('span', { class: 'pk-row-actions' }, [more])]))
      }
      tr.dataset.key = key
      fragment.appendChild(tr)
    }
    tbody.prepend(fragment)
  }
  function setSelected(key) {
    selectedKey = key
    for (const tr of tbody.children) tr.classList.toggle('sel', tr.dataset.key === key)
  }
  function getSelectedRow() { return current.find(r => String(rowKey(r)) === selectedKey) ?? null }
  update([])
  return { root: wrap, update, updateLive, setSelected, getSelectedRow }
}

/* —— 描述符列 → simpleGrid columns（schema 驱动页面的统一入口） ——
 * spec: MwListColumn[]（驱动 pageColumns 声明）；值先取 row 后取 row.extras。
 * 未知 format 按 text 处理，保证新 kind 无需前端改动即可出表。
 */
export function columnsFromSpec(spec) {
  return (spec ?? []).map(col => {
    const base = col.width ? { width: col.width } : {}
    switch (col.format) {
      case 'mono': return { key: col.key, title: col.title, mono: true, ...base, render: r => monoText(cellValue(r, col)) }
      case 'num': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.num(cellValue(r, col))) }
      case 'compact': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.compact(cellValue(r, col))) }
      case 'bytes': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.bytes(cellValue(r, col))) }
      case 'ms': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.ms(cellValue(r, col))) }
      case 'datetime': return { key: col.key, title: col.title, ...base, render: r => dash(r, fmt.datetime(cellValue(r, col))) }
      case 'chip': return { key: col.key, title: col.title, ...base, render: r => cellValue(r, col) == null || cellValue(r, col) === '' ? placeholder() : chip(String(cellValue(r, col)), col.chipClass ?? '') }
      case 'bool': return { key: col.key, title: col.title, ...base, render: r => booleanChip(cellValue(r, col)) }
      case 'lag': return { key: col.key, title: col.title, ...base, render: r => lagBar(cellValue(r, col)) }
      case 'health': return { key: col.key, title: col.title, ...base, render: r => healthChip(cellValue(r, col)) }
      case 'type': return { key: col.key, title: col.title, ...base, render: r => typeChipText(cellValue(r, col)) }
      default: return { key: col.key, title: col.title, ...base, render: r => col.route ? routeText(r, col) : dash(r, cellValue(r, col)) }
    }
  })
}

function cellValue(row, col) {
  const direct = col.from === 'extras' ? undefined : row[col.key]
  if (direct !== undefined && direct !== null && direct !== '') return direct
  return row.extras?.[col.key]
}

function dash(row, rendered) {
  const v = rendered === '—' || rendered == null ? '' : rendered
  return v === '' ? placeholder() : String(rendered)
}
function monoText(value) {
  if (value === undefined || value === null || value === '') return placeholder()
  return escapeHtml(String(value))
}
function routeText(row, col) {
  const source = row.source ?? row.extras?.source ?? '—'
  const destination = row.destination ?? row.extras?.destination ?? '—'
  return routeTemplate(source, destination)
}

/* —— sparkline 迷你趋势（返回 svg 片段；少于 2 个有效点不出图） —— */
export function sparkline(values, { stroke = 'var(--accent)', width = 160, height = 28 } = {}) {
  const pts = (values ?? []).map(Number).filter(Number.isFinite)
  if (pts.length < 2) return ''
  const max = Math.max(...pts), min = Math.min(...pts)
  const span = max - min || 1
  const step = width / (pts.length - 1)
  const path = pts.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(height - 3 - ((v - min) / span) * (height - 6)).toFixed(1)}`).join(' ')
  const last = pts[pts.length - 1]
  return sparklineTemplate({ width, height, path, stroke, lastY: (height - 3 - ((last - min) / span) * (height - 6)).toFixed(1) })
}

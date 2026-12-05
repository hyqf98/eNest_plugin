/**
 * templates.js — 通用表格骨架、占位文本、路由与动态趋势图的呈现模板，不处理行事件。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'

import { el, emptyState } from './dom.js'

export function createGridElements(columns, hasRowContext, emptyText) {
  const tbody = el('tbody')
  const widths = columns.map(column => Math.max(72, (String(column.width).endsWith('%') ? (column.mono ? 240 : 160) : parseInt(column.width, 10)) || (column.mono ? 240 : 150)))
  if (hasRowContext) widths.push(44)
  const table = el('table', { class: 'grid' }, [
    el('colgroup', {}, widths.map(width => {
      const col = el('col')
      col.style.width = `${width}px`
      return col
    })),
    el('thead', {}, [el('tr', {}, [
      ...columns.map(c => {
        const th = el('th', { class: c.num ? 'num' : '' }, c.title)
        if (c.width) th.style.width = c.width
        return th
      }),
      ...(hasRowContext ? [el('th', { class: 'grid-actions-heading', 'aria-label': '行操作' })] : []),
    ])]),
    tbody
  ])
  table.style.minWidth = `${widths.reduce((sum, width) => sum + width, 0)}px`
  const scroll = el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': '数据列表，可左右滚动' }, [table])
  const placeholderNode = emptyState(emptyText)
  const wrap = el('div', { class: 'mw-grid-region' }, [scroll, placeholderNode])
  return { tbody, wrap, placeholderNode }
}

export function placeholder() {
  return '<span class="mw-muted">—</span>'
}

export function routeTemplate(source, destination) {
  return `${escapeHtml(String(source))} <span class="mw-muted">→</span> ${escapeHtml(String(destination))}`
}

export function lagBarTemplate(title, count, cls, percent) {
  // 唯一内联值是运行时数据计算出的宽度；轨道、颜色及布局由 CSS 决定。
  return `<span class="lag-bar" title="堆积 ${title}"><span class="track"><span class="fill ${cls}" style="width:${percent}%"></span></span>${count}</span>`
}

export function sparklineTemplate({ width, height, path, stroke, lastY }) {
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/><circle cx="${width - 1}" cy="${lastY}" r="2.2" fill="${stroke}"/></svg>`
}

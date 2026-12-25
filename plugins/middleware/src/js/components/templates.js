/**
 * templates.js — 通用表格骨架、占位文本、路由与动态趋势图的呈现模板，不处理行事件。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'

import { el, emptyState } from './dom.js'

/* 每列的最小可读宽度：表格按比例自适应容器，容器窄到让某列低于这个值时才横向滚动 */
const MIN_COL_WIDTH = 72

/* 描述符给的列宽（像素或百分比）在这里只当「比例提示」，不当死值：
   以前 <col> 直接写像素、min-width 写总和，1106 宽的容器放 1184 宽的表，底部常驻一条横向滚动条。
   现在按比例算百分比写进 <col>，表格 width:100% 自适应；min-width 只保证每列不低于 MIN_COL_WIDTH。 */
function columnWeights(columns) {
  return columns.map(column => {
    const text = String(column.width ?? '')
    const px = text.endsWith('%') ? (column.mono ? 240 : 160) : parseInt(text, 10)
    return Math.max(MIN_COL_WIDTH, px || (column.mono ? 240 : 150))
  })
}

export function createGridElements(columns, hasRowContext, emptyText) {
  const tbody = el('tbody')
  const weights = columnWeights(columns)
  const total = weights.reduce((sum, w) => sum + w, 0) || 1
  const minWidth = columns.length * MIN_COL_WIDTH + (hasRowContext ? 44 : 0)
  const table = el('table', { class: 'grid' }, [
    el('colgroup', {}, [
      ...weights.map(weight => {
        const col = el('col')
        // 列宽先满足最小可读宽度，剩下的空间按驱动权重分配。行菜单固定 44px。
        const ratio = weight / total
        col.style.width = `calc(${MIN_COL_WIDTH}px + (100% - ${minWidth}px) * ${ratio})`
        return col
      }),
      hasRowContext ? el('col', { class: 'grid-actions-col' }) : null
    ]),
    el('thead', {}, [el('tr', {}, [
      ...columns.map(c => el('th', { class: c.num ? 'num' : '' }, c.title)),
      ...(hasRowContext ? [el('th', { class: 'grid-actions-heading', 'aria-label': '行操作' })] : [])
    ])]),
    tbody
  ])
  // 容器比「每列都缩到下限」还窄时才滚动
  table.style.minWidth = `${minWidth}px`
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

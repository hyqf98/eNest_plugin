/** ResultGrid HTML only. Inputs are read-only display snapshots; no DOM, events or state writes. */
import { svgIcon } from '@db/icons.js'
import { columnAlignment } from '../../gridLayout.js'
import { ROW_H, hasBufferedValues, formatCell, escape } from './model.js'

export function gridMarkup() {
  return `
      <div class="grid-bar">
        <span class="badge" data-el="badge">—</span>
        <div class="grid-selbar" data-el="selbar" hidden></div>
        <div class="spacer"></div>
        <button type="button" class="btn sm icon rg-column-settings" data-el="columnSettings" title="列设置：显示、固定与重置" aria-label="列设置" aria-haspopup="dialog" hidden>${svgIcon('column')}</button>
        <button type="button" class="btn sm icon rg-filter-toggle" data-el="filterToggle" hidden title="列筛选" aria-label="筛选">${svgIcon('filter')}</button>
        <span class="grid-meta" data-el="status"></span>
      </div>
      <div class="grid-body" data-el="body">
        <div class="rg-row-metric" data-el="rowMetric" aria-hidden="true"></div>
        <div class="grid-head" data-el="head"></div>
        <div class="grid-viewport" data-el="viewport" tabindex="0" role="grid" aria-label="查询结果，方向键移动，F2 编辑，Shift 空格选行">
          <div class="grid-canvas" data-el="canvas"></div>
        </div>
        <div class="rg-empty pk-empty-state" data-el="empty" role="status" hidden><strong class="pk-empty-title"></strong></div>
        <div class="result-view-host" data-el="resultView" hidden></div>
        <input class="cell-editor" data-el="cellEditor" hidden />
      </div>
      <div class="rg-pager" data-el="pager" hidden></div>
      <div class="grid-cellview" data-el="cellview" hidden></div>
    `
}

export function selectionBarMarkup({ sel, pending, dirty, canWrite, undoAvailable }) {
  const parts = []
  if (sel) parts.push(`<span class="muted sm">${sel} 行</span>`)
  if (dirty) parts.push(`<span class="badge warn">变更 ${pending.length}</span>`)
  if (dirty && canWrite) {
    parts.push(`<button type="button" class="btn sm primary" data-sel="commit">提交</button>`)
    parts.push(`<button type="button" class="btn sm" data-sel="revert">放弃</button>`)
  }
  if (canWrite) parts.push(`<button type="button" class="btn sm" data-sel="insert">新增</button>`)
  if (sel) parts.push(`<button type="button" class="btn sm" data-sel="ai">问助手</button>`)
  // 「批量编辑」保留文字：铅笔图标读不出「批量」，与旁边的「新增」也容易混淆。
  if (canWrite && sel) parts.push(`<button type="button" class="btn sm" data-sel="batch">批量编辑</button><button type="button" class="btn sm icon" data-sel="delete" title="删除选中行" aria-label="删除">${svgIcon('trash')}</button>`)
  if (canWrite && undoAvailable) parts.push(`<button type="button" class="btn sm icon" data-sel="undo" title="撤销上一步本地操作" aria-label="撤销">${svgIcon('undo')}</button>`)
  parts.push(
    `<button type="button" class="btn sm icon" data-sel="more" title="更多" aria-label="更多">${svgIcon('more')}</button>`
  )
  return parts.join('')
}

export function gridHeadMarkup({ cols, tpl, rowWidth, primaryColumns, labels, sortCol, sortDir, serverPage, rowHeight, filterOpen, filters, hiddenColumns, pinnedColumns }) {
  const cells = [
    '<div class="th sel"><input type="checkbox" data-act="sel-all" aria-label="选择当前页全部行" /></div>',
    '<div class="th idx">#</div>'
  ]
    .concat(
      cols.map((c, i) => {
        const pk = primaryColumns[i] ? '<span class="pk">PK</span>' : ''
        const typeName = c?.dataType || c?.type || ''
        const type = typeName ? `<span class="col-type">${escape(typeName)}</span>` : '<span class="col-type">—</span>'
        const label = labels[i], comment = c?.comment || c?.remarks || c?.description || ''
        const sorted = sortCol === i && sortDir
        const hidden = hiddenColumns?.has(i) || false
        const pinned = pinnedColumns?.has(i) || false
        const arrow = sorted
          ? `<span class="sort-ind">${sortDir === 'asc' ? '▲' : '▼'}</span>`
          : ''
        const title = [label, comment, typeName, `${serverPage ? '服务器排序' : '仅排序已加载结果'}（升序 → 降序 → 取消）`].filter(Boolean).join(' · ')
        const tip = [typeName ? `类型：${typeName}` : '', comment ? `说明：${comment}` : ''].filter(Boolean).join(' · ')
        return `<div class="th align-${columnAlignment(c)}${sorted ? ' sorted' : ''}${hidden ? ' is-column-hidden' : ''}${pinned ? ' is-pinned' : ''}" data-c="${i}" role="columnheader" ${hidden ? 'aria-hidden="true"' : ''} tabindex="${hidden ? '-1' : '0'}" aria-sort="${sorted ? sortDir === 'asc' ? 'ascending' : 'descending' : 'none'}" title="${escape(title)}"><span class="rg-header-content"><span class="rg-column-label"><span class="rg-column-name">${escape(label)}</span>${comment ? `<span class="rg-column-comment">${escape(comment)}</span>` : ''}${arrow}</span><span class="rg-column-meta">${type}${pk}</span>${tip ? `<span class="rg-column-tip" aria-hidden="true">${escape(tip)}</span>` : ''}</span><span class="rg-column-resize" data-resize-column="${i}" role="separator" aria-orientation="vertical" tabindex="${hidden ? '-1' : '0'}" aria-label="调整 ${escape(label)} 列宽" aria-valuemin="${Math.round(96 * rowHeight / ROW_H)}" aria-valuemax="${Math.round(960 * rowHeight / ROW_H)}" title="拖动调整列宽；双击自动适应。方向键微调，Home 自动适应。"></span></div>`
      })
    )
    .concat('<div class="th status" title="本地行变更状态">状态</div>').join('')
  let html = `<div class="tr head-row" style="grid-template-columns:${tpl};min-width:${rowWidth}">${cells}</div>`
  if (filterOpen && cols.length) {
    const fcells = [
      '<div class="th sel"></div>',
      '<div class="th idx">#</div>'
    ]
      .concat(
        cols.map((c, i) => {
          const v = escape(filters[i] ?? '')
          const hidden = hiddenColumns?.has(i) || false
          const pinned = pinnedColumns?.has(i) || false
          return `<div class="th${hidden ? ' is-column-hidden' : ''}${pinned ? ' is-pinned' : ''}" data-fc="${i}" ${hidden ? 'aria-hidden="true"' : ''}><input type="text" class="rg-filter-input" data-filter-c="${i}" value="${v}" placeholder="筛选…" ${hidden ? 'tabindex="-1"' : ''} /></div>`
        })
      )
      .concat('<div class="th status"></div>').join('')
    html += `<div class="tr rg-filter-row" style="grid-template-columns:${tpl};min-width:${rowWidth}">${fcells}</div>`
  }
  return html
}

export function gridRowMarkup({ i, row, st, rowNo, selected, columns, primaryColumns, cellSel, hiddenColumns, pinnedColumns }) {
  const checked = selected ? 'checked' : ''
  let html = `<div class="td sel"><input type="checkbox" class="row-check" aria-label="选择第 ${rowNo} 行" ${checked} /></div><div class="td idx">${rowNo}</div>`
  columns.forEach((col, ci) => {
    const raw = row[ci]
    const cur = hasBufferedValues(st) ? st.current?.[ci] : raw
    const dirtyCell = hasBufferedValues(st) && !st.insert && st.original?.[ci] !== st.current?.[ci]
    const isNull = cur === null || cur === undefined
    const cls = [
      'td',
      `align-${columnAlignment(col)}`,
      hiddenColumns?.has(ci) ? 'is-column-hidden' : '',
      pinnedColumns?.has(ci) ? 'is-pinned' : '',
      primaryColumns[ci] ? 'pk-cell' : '',
      isNull ? 'null-cell' : '',
      dirtyCell ? 'dirty-cell' : '',
      cellSel?.row === i && String(cellSel?.col) === String(ci) ? 'cell-active' : ''
    ]
      .filter(Boolean)
      .join(' ')
    const text = isNull ? 'NULL' : formatCell(cur)
    html += `<div class="${cls}" role="gridcell" data-r="${i}" data-c="${ci}" title="${escape(text)}"><span class="rg-cell-text">${escape(text)}</span></div>`
  })
  const statusText = st.committedInsert ? '已写入·待刷新' :
    st.status === 'clean'
      ? ''
      : st.status === 'dirty'
        ? '已修改'
        : st.status === 'inserted'
          ? '新增'
          : st.status === 'deleted'
            ? '删除'
            : st.status === 'failed'
              ? '失败'
              : st.status
  const statusIcon = st.committedInsert ? 'refresh' : st.status === 'dirty' ? 'edit' : st.status === 'inserted' ? 'plus' : st.status === 'deleted' ? 'trash' : st.status === 'failed' ? 'close' : ''
  html += `<div class="td status ${st.status}" title="${st.committedInsert ? '此行已写入；请刷新以读取数据库默认值和生成主键' : statusText}">${statusIcon ? svgIcon(statusIcon) : ''}${statusText ? `<span>${statusText}</span>` : ''}${
    st.error ? `<span class="err" title="${escape(st.error)}">!</span>` : ''
  }</div>`
  return html
}

export function pagerMarkup({ from, to, total, confirmedInserts, page, pages, sizes, pageSize }) {
  return `
    <span class="muted sm" data-loaded-range>已加载 ${from}–${to} / ${total} 行${confirmedInserts ? ` · ${confirmedInserts} 行已写入待刷新` : ''}</span>
    <button type="button" class="btn sm" data-pager="prev" aria-label="已加载结果上一页" ${page <= 0 ? 'disabled' : ''}>‹</button>
    <span class="muted sm">${page + 1} / ${pages}</span>
    <button type="button" class="btn sm" data-pager="next" aria-label="已加载结果下一页" ${page >= pages - 1 ? 'disabled' : ''}>›</button>
    <select data-pager-select="size" title="每页行数">
      ${sizes.map((s) => `<option value="${s}" ${s === pageSize ? 'selected' : ''}>${s} 行/页</option>`).join('')}
    </select>
  `
}

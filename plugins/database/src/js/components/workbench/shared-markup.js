/** Pure workbench markup. No DOM, events, storage or asynchronous work. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'

export function tableMarkup(columns, rows, empty) {
  if (!rows?.length) return `<div class="pk-empty-state is-compact"><span>${esc(empty)}</span></div>`
  return `<div class="wb-table-wrap"><table class="wb-table"><thead><tr>${columns.map((column) => `<th>${esc(column.name || column)}${column.unit ? ` <small>${esc(column.unit)}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td title="${esc(cell)}">${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

export function observeMetricsMarkup(entries) {
  if (!entries.length) return ''
  return `<div class="wb-observe-kpis">${entries.map((entry) => `<div class="wb-observe-kpi"><b>${esc(entry.value)}${entry.unit ? `<small>${esc(entry.unit)}</small>` : ''}</b><span>${esc(entry.label)}</span></div>`).join('')}</div>`
}

export function inspectionTableMarkup(cols, rows, empty) {
  if (!rows?.length) return `<div class="wb-observe-card"><strong>${esc(empty)}</strong></div>`
  return `<div class="wb-observe-table-wrap"><table class="wb-observe-table"><thead><tr>${cols.map((col) => `<th class="${col.numeric ? 'num' : ''}">${esc(col.name)}${col.unit ? ` <small>${esc(col.unit)}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map(({ col, text, tone }) => {
    if (col.state) { if (tone) return `<td><span class="wb-observe-badge tone-${tone}" title="${esc(text)}">${esc(text)}</span></td>` }
    return `<td class="${col.numeric ? 'num' : ''} ${col.index === 0 ? 'lead' : ''}" title="${esc(text)}">${esc(text)}</td>`
  }).join('')}</tr>`).join('')}</tbody></table></div>`
}

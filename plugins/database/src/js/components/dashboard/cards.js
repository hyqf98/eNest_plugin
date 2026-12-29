/** 首页数据卡只提供一个放大入口，卡内图表与文字也供弹框直接复用。 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { dashButton } from '@enest/plugin-kit/dashboard'

const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const number = (value, unit = '') => Number.isFinite(value) ? decimal.format(value) + unit : '—'
export const timestamp = value => value > 0 && Number.isFinite(new Date(value).getTime()) ? shortDate.format(value) : ''
export const duration = value => value >= 1000 ? number(value / 1000, ' 秒') : number(value, ' 毫秒')
export function bytes(value) {
  if (!Number.isFinite(value)) return '—'
  const index = Math.max(0, Math.min(4, Math.floor(Math.log2(value) / 10)))
  return number(value / 1024 ** index, [' B', ' KB', ' MB', ' GB', ' TB'][index])
}

export function card(key, title, content, { hero = false, scope = 'local', name, time, expandable = false } = {}) {
  const heading = name ? name + ' · ' + title : title
  return `<section class="dash-card db-chart-card${hero ? ' dash-hero' : ''}" data-dash-key="${esc(key)}" data-dash-scope="${esc(scope)}" data-dash-title="${esc(heading)}" data-dash-time="${esc(timestamp(time))}">
    <div class="dash-title" title="${esc(heading)}">${esc(heading)}</div>
    ${expandable ? dashButton('expand', '放大' + title) : ''}${content}</section>`
}

export function stats(items) {
  return `<div class="db-stats">${items.map(([label, value, warn]) => `<div${warn ? ' class="db-warn"' : ''}><span class="dash-meta">${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}</div>`
}

export function list(items) {
  return `<div class="db-numbers">${items.map(([label, value, warn]) => `<div><span class="dash-meta" title="${esc(label)}">${esc(label)}</span><strong${warn ? ' class="db-warn"' : ''}>${esc(value)}</strong></div>`).join('')}</div>`
}

export function bars(entries) {
  const max = Math.max(1, ...entries.map(entry => entry.value))
  return `<div class="db-bars">${entries.map(({ label, value, text, color }) => `<div title="${esc(label)} · ${esc(text || value)}">
    <span>${esc(label)}</span><i><b style="--db-size:${value / max * 100}%;--db-ink:${color || 'var(--dash-accent)'}"></b></i><strong>${esc(text ?? value)}</strong></div>`).join('')}</div>`
}

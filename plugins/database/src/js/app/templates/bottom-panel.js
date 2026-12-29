/** Bottom result-window markup; no DOM access or application-state mutations. */
import { svgIcon } from '@db/icons.js'
import { esc } from './html.js'

export function bottomHeadMarkup({ tabs, activeTab, bottomView, meta, objectData, running, canCancel }) {
  return `
    ${tabs.map((t, i) => `<button type="button" class="ide-tool-tab${bottomView === 'results' && i === activeTab ? ' active' : ''}" data-rt="${i}">${esc(t.label || `结果 ${i + 1}`)}</button>`).join('')}
    <span class="spacer"></span>
    ${running ? `<span class="db-result-running" role="status"><span class="enest-runner" aria-hidden="true"></span><span>${canCancel ? '正在执行' : '正在连接'}</span></span>${canCancel ? `<button type="button" class="btn sm danger db-result-cancel" data-bottom="cancel" title="只取消当前查询，不影响已显示的结果" aria-label="取消查询">${svgIcon('close')}<span>取消查询</span></button>` : ''}` : ''}
    <span class="ide-tool-meta" data-el="meta">${meta.join(' · ')}</span>
    <span data-el="pager"></span>
    ${objectData ? '' : `<button type="button" class="ide-tool-btn" data-bottom="maximize" title="放大结果" aria-label="放大结果">${svgIcon('maximize')}</button>`}
    ${objectData ? '' : `<button type="button" class="ide-tool-btn" data-bottom="hide" title="隐藏底部工具窗口" aria-label="隐藏底部工具窗口">${svgIcon('close')}</button>`}
  `
}

/** One execution summary, with each error rendered once. */
export function renderMessages(rs, ed) {
  const lines = []
  const seenErrors = new Set()
  const pushError = (text) => { if (!text || seenErrors.has(text)) return; seenErrors.add(text); lines.push(`<div class="ide-msg error"><div class="ide-msg-head"><strong>错误</strong><button type="button" class="btn sm" data-message-ai>让助手分析错误</button></div><pre>${esc(text)}</pre></div>`) }
  const tabs = rs?.tabs || []
  for (const t of tabs) if (t.label === '错误') pushError(t.result?.rows?.[0]?.[0] || '')
  if (rs?.error) pushError(typeof rs.error === 'string' ? rs.error : rs.error.message || String(rs.error))
  for (const t of tabs) {
    if (/执行计划/.test(t.label)) lines.push(`<div class="ide-msg"><strong>${esc(t.label)}</strong> · ${t.result?.rows?.length || 0} 步 · ${t.result?.durationMs ?? ''} ms</div>`)
    else if (t.label !== '错误' && t.result) lines.push(`<div class="ide-msg"><strong>${esc(t.label || '结果')}</strong> ${t.result.rowCount ?? t.result.rows?.length ?? 0} 行 · ${t.result.durationMs ?? ''} ms${t.result.truncated ? ' · 已达行数上限' : ''}</div>`)
  }
  if (!lines.length) lines.push('<div class="pk-empty-state is-compact"><span>暂无消息。执行查询后，这里显示行数、耗时与错误。</span></div>')
  const last = ed?.lastRun
  return `<div class="ide-msg-list">${last ? `<div class="ide-msg-ts">最近一次执行 ${new Date(last.ts).toLocaleTimeString()}</div>` : ''}${lines.join('')}</div>`
}

export function quickResultBarMarkup(description, remote, expanded) {
  const escaped = esc(description)
  const copyLabel = `复制${remote ? '服务器当前页' : '筛选后的已加载结果'}`
  return `<span class="wb-quick-results-meta" title="${escaped}">${escaped}</span><span class="spacer"></span><button class="btn" data-expand-results>${expanded ? '返回查询' : '展开结果'}</button><button class="btn" data-copy-results title="${copyLabel}" aria-label="复制">复制</button><button class="btn" data-export-results title="导出${remote ? '服务器当前页' : '筛选后的已加载结果'}">导出</button>`
}

export function quickFilterMarkup({ names, activeColumn, remote, activeText }) {
  return `<select aria-label="Quick 筛选字段" data-quick-filter-column>${names.map((name) => `<option ${name === activeColumn ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select><input data-quick-filter-text aria-label="${remote ? '服务器' : '已加载结果'}包含文本" placeholder="包含文本" value="${esc(activeText)}"><button class="btn" type="submit" data-quick-filter-apply>${remote ? '服务器筛选' : '筛选'}</button><button class="btn" type="button" data-quick-filter-clear title="清除所有筛选条件">清除</button>`
}

export function serverPagerMarkup({ offset, rows, paging, request, quickOrigin, limit }) {
  // 「筛选」带条件计数时属于状态文字，保留原文；翻页与刷新是纯动作，换成图标。
  const filterCount = request.filters?.length || 0
  const filterButton = filterCount
    ? `<button class="btn" data-server-filter>筛选 (${filterCount})</button>`
    : `<button class="btn icon sm" data-server-filter title="筛选" aria-label="筛选">${svgIcon('filter')}</button>`
  return `<span>服务器 · ${offset + (rows ? 1 : 0)}–${offset + rows} 行</span>${paging.stableOrder ? '' : '<span class="muted">翻页顺序可能变化</span>'}<span class="spacer"></span>${filterButton}<button class="btn icon sm" data-server-prev title="上一页" aria-label="上一页" ${offset === 0 ? 'disabled' : ''}>${svgIcon('chevronUp')}</button><button class="btn icon sm" data-server-next title="下一页" aria-label="下一页" ${!paging.hasMore ? 'disabled' : ''}>${svgIcon('chevronDown')}</button><select aria-label="服务器每页行数">${[50, 100, 200, ...(quickOrigin ? [] : [500, 1000])].map((size) => `<option ${size === limit ? 'selected' : ''}>${size}</option>`).join('')}</select><button class="btn icon sm" data-server-refresh title="刷新" aria-label="刷新">${svgIcon('refresh')}</button>`
}

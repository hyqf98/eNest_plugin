/**
 * chrome.js — render 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { escapeHtml, fmtRelTime } from '../services/display.js'
import { icon, iconFilled } from '../icons.js'

export function snippetsListHtml(list, hasFilteredSnippets) {
  return (
    list
      .map(
        (s) =>
          '<div class="snip-item" data-snip="' +
          escapeHtml(s.id) +
          '" title="右键操作"><div class="cmd">' +
          escapeHtml(s.command) +
          '</div><div class="meta"><span>' +
          escapeHtml(s.title || '') +
          '</span>' +
          (s.tags || []).map((t) => '<span>#' + escapeHtml(t) + '</span>').join('') +
          '</div></div>'
      )
      .join('') || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${hasFilteredSnippets ? '没有匹配的常用命令' : '暂无常用命令'}</strong></div>`
  )
}

export function historyListHtml(list, hasHistory, query) {
  return (
    list
      .slice(0, 200)
      .map(
        (h) =>
          '<div class="hist-item" data-hist="' +
          escapeHtml(h.id) +
          '" title="右键操作"><div class="cmd">' +
          escapeHtml(h.command || '') +
          '</div><div class="meta"><span>' +
          fmtRelTime(h.ts) +
          '</span></div></div>'
      )
      .join('') || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${hasHistory && query ? '没有匹配的历史记录' : '暂无历史记录'}</strong></div>`
  )
}

/**
 * 会话标签：两行结构（和数据库工作台的标签同款）。
 * 图标块 18×18 + 标题（连接名）+ 副标题（user@host）；关闭钮悬停才出现。
 * @param {object} s 会话
 * @param {string} title 标签标题（会话自定义名或连接名）
 * @param {string} details 悬停提示全文
 * @param {string} activeSessionId 当前激活会话 id
 * @param {string} [subtitle] 副标题，通常是 user@host；本机终端传显示名
 */
export function sessionTabHtml(s, title, details, activeSessionId, subtitle = '') {
  const active = s.tabId === activeSessionId
  return (
    '<div class="session-tab ' +
    (active ? 'active' : '') +
    '" draggable="true" data-tab="' +
    escapeHtml(s.tabId) +
    '" role="tab" tabindex="' + (active ? '0' : '-1') + '" aria-selected="' + active + '" title="' + escapeHtml(details) + '">' +
    '<span class="wb-tab-icon" aria-hidden="true">' + iconFilled('terminal', { size: 12 }) + '</span>' +
    '<span class="wb-tab-copy"><span class="title">' +
    escapeHtml(title) +
    '</span>' + (subtitle ? '<span class="wb-tab-sub">' + escapeHtml(subtitle) + '</span>' : '') + '</span>' +
    (s.pinned ? '<span class="wb-tab-pinned" title="已固定 · 右键取消固定" aria-label="已固定">固定</span>' : '<button class="close-x" data-close="' +
    escapeHtml(s.tabId) +
    '" title="关闭" aria-label="关闭标签">×</button>') + '</div>'
  )
}

export function sessionActionsHtml(canMerge) {
  // 分屏是工具条上的视图动作，换成图标；可发现性靠 aria-label 与 title 补足。
  return (
    `<div class="wb-session-actions"><button type="button" data-terminal-command="split-horizontal" title="左右分屏（终端）" aria-label="左右分屏">${icon('splitHorizontal', { size: 15 })}</button><button type="button" data-terminal-command="split-vertical" title="上下分屏（终端）" aria-label="上下分屏">${icon('splitVertical', { size: 15 })}</button><button type="button" data-terminal-command="unsplit" title="合并分屏（终端）" aria-label="合并分屏"${canMerge ? '' : ' hidden'}>${icon('merge', { size: 15 })}</button></div>`
  )
}

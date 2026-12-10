/**
 * chrome.js — render 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { escapeHtml, fmtRelTime } from '../services/display.js'
import { icon } from '../icons.js'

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

export function sessionTabHtml(s, title, details, activeSessionId) {
  return (
    '<div class="session-tab ' +
    (s.tabId === activeSessionId ? 'active' : '') +
    '" draggable="true" data-tab="' +
    escapeHtml(s.tabId) +
    '" role="tab" tabindex="' + (s.tabId === activeSessionId ? '0' : '-1') + '" aria-selected="' + (s.tabId === activeSessionId) + '" title="' + escapeHtml(details) + '"><span class="status-dot ' +
    escapeHtml(s.status) +
    '"></span><span class="title">' +
    escapeHtml(title) +
    '</span>' + (s.pinned ? '<span class="wb-tab-pinned" title="已固定 · 右键取消固定" aria-label="已固定">固定</span>' : '<button class="close-x" data-close="' +
    escapeHtml(s.tabId) +
    '" title="关闭">×</button>') + '</div>'
  )
}

export function sessionActionsHtml(canMerge) {
  // 分屏是工具条上的视图动作，换成图标；可发现性靠 aria-label 与 title 补足。
  return (
    `<div class="wb-session-actions"><button type="button" data-terminal-command="split-horizontal" title="左右分屏（终端）" aria-label="左右分屏">${icon('splitHorizontal', { size: 15 })}</button><button type="button" data-terminal-command="split-vertical" title="上下分屏（终端）" aria-label="上下分屏">${icon('splitVertical', { size: 15 })}</button><button type="button" data-terminal-command="unsplit" title="合并分屏（终端）" aria-label="合并分屏"${canMerge ? '' : ' hidden'}>${icon('merge', { size: 15 })}</button></div>`
  )
}

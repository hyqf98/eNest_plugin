/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svg as navIcon } from '../../icons.js'

export function tabsMarkup({ tabs, activeId, focusableId }) {
  return tabs.map((tab) => {
      const summary = tab.summary
      const running = summary.running
      return `<div class="wb-tab ${activeId === tab.id ? 'active' : ''}" draggable="true" data-workspace-tab="${esc(tab.id)}"><button type="button" role="tab" id="tab-${esc(tab.id)}" aria-selected="${activeId === tab.id}" aria-controls="${['query', 'object'].includes(tab.kind) ? 'query-surface' : `page-${esc(tab.id)}`}" tabindex="${focusableId === tab.id ? '0' : '-1'}" data-workspace-tab="${esc(tab.id)}" title="${esc(summary.description)}"><span class="wb-tab-icon ${running ? 'running' : ''}">${navIcon(running ? 'running' : summary.icon)}</span><span class="wb-tab-title">${esc(summary.title)}</span><span class="wb-tab-sub">${esc(summary.subtitle)}</span>${summary.transaction ? '<span class="wb-tab-transaction" aria-label="事务中"></span>' : ''}</button><button type="button" class="wb-tab-close" data-close-tab="${esc(tab.id)}" aria-label="关闭 ${esc(summary.title)}" title="关闭标签">×</button></div>`
    }).join('')
}

export function tabListMarkup(tabs) {
  return `<div class="wb-command-list">${tabs.map((tab) => `<button data-jump-tab="${esc(tab.id)}">${esc(tab.title)}<small>${esc(tab.connectionName)}</small></button>`).join('') || '<p class="muted">尚未打开标签</p>'}</div>`
}

/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svg as navIcon } from '../../icons.js'

/** 数据库对象 / SQL 执行的工作 Tab（query、object、structure）与纯菜单功能页 Tab 区分。 */
export const isWorkTab = (kind) => kind === 'query' || kind === 'object' || kind === 'structure'

export function tabsMarkup({ tabs, activeId, focusableId }) {
  let previousGroup = null
  // 标签栏只放真正打开的工作区（查询控制台、数据库对象）；「新建连接」「工作入口」
  // 这类菜单页不占标签位，否则一排里混着入口和文档，看不出哪些是正在用的。
  return tabs.filter((tab) => isWorkTab(tab.kind)).map((tab) => {
      const summary = tab.summary
      const running = summary.running
      const work = true
      const group = work ? 'work' : 'menu'
      const separator = previousGroup !== null && previousGroup !== group ? '<span class="wb-tab-sep" aria-hidden="true"></span>' : ''
      previousGroup = group
      return `${separator}<div class="wb-tab ${work ? 'wb-tab--work' : 'wb-tab--menu'} ${activeId === tab.id ? 'active' : ''}" draggable="true" data-workspace-tab="${esc(tab.id)}"><button type="button" role="tab" id="tab-${esc(tab.id)}" aria-selected="${activeId === tab.id}" aria-controls="${['query', 'object'].includes(tab.kind) ? 'query-surface' : `page-${esc(tab.id)}`}" tabindex="${focusableId === tab.id ? '0' : '-1'}" data-workspace-tab="${esc(tab.id)}" title="${esc(summary.description)}"><span class="wb-tab-icon ${running ? 'running' : ''}">${running ? '<span class="enest-runner" aria-hidden="true"></span>' : navIcon(summary.icon)}</span><span class="wb-tab-text"><span class="wb-tab-title">${esc(summary.title)}</span>${work ? `<span class="wb-tab-sub">${esc(summary.subtitle)}</span>` : ''}</span>${summary.transaction ? '<span class="wb-tab-transaction" aria-label="事务中"></span>' : ''}</button><button type="button" class="wb-tab-close" data-close-tab="${esc(tab.id)}" aria-label="关闭 ${esc(summary.title)}" title="关闭标签">×</button></div>`
    }).join('')
}

export function tabListMarkup(tabs) {
  return `<div class="wb-command-list">${tabs.map((tab) => `<button data-jump-tab="${esc(tab.id)}">${esc(tab.title)}<small>${esc(tab.connectionName)}</small></button>`).join('') || '<p class="pk-empty-state is-compact"><span>尚未打开标签</span></p>'}</div>`
}

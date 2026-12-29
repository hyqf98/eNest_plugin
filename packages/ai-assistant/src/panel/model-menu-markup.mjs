/** Model-menu HTML only; provider selection, filtering, focus and persistence remain in modelMenu.mjs. */
import { CHEVRON, CHECK } from './icons.mjs'

const esc = (text) => String(text ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function modelTriggerMarkup(model, effort) {
  return `<span class="dbai-model-name">${esc(model)}</span>${effort ? `<span class="dbai-model-effort">${esc(effort)}</span>` : ''}${CHEVRON}`
}

export function modelOptionMarkup({ attribute, value, label, hint, selected, id }) {
    return `<button type="button" tabindex="-1" role="menuitemradio" aria-checked="${selected}" class="dbai-menu-option" ${attribute}="${esc(value)}"${id ? ` id="${esc(id)}"` : ''}>
      <span class="dbai-option-copy"><span class="dbai-option-name">${esc(label)}</span>${hint ? `<span class="dbai-option-meta">${esc(hint)}</span>` : ''}</span>
      <span class="dbai-option-check" aria-hidden="true">${selected ? CHECK : ''}</span>
    </button>`
  }

export function modelGroupsMarkup(groups, hasProviders) {
  return [...groups.entries()].map(([name, options]) => `
      <div class="dbai-menu-group" role="group" aria-label="${esc(name)}">
        <div class="dbai-menu-group-label" aria-hidden="true">${esc(name)}</div>${options.map(modelOptionMarkup).join('')}
      </div>`).join('') || `<div class="dbai-menu-empty pk-empty-state is-compact">${hasProviders ? '没有匹配的模型' : '尚未配置模型'}</div>`
}

export function modelRootMarkup({ model, hasEfforts, effortLabel }) {
  return `
        <button type="button" tabindex="-1" role="menuitem" class="dbai-menu-cell" data-pane="model">
          <span class="dbai-cell-label">模型</span><span class="dbai-cell-value">${esc(model)}</span>${CHEVRON}
        </button>
        ${hasEfforts ? `<button type="button" tabindex="-1" role="menuitem" class="dbai-menu-cell" data-pane="effort">
          <span class="dbai-cell-label">思考程度</span><span class="dbai-cell-value">${esc(effortLabel)}</span>${CHEVRON}
        </button>` : ''}
        <button type="button" tabindex="-1" role="menuitem" class="dbai-menu-cell dbai-menu-config" data-pane="settings">配置供应商…</button>`
}

export function modelSearchMarkup(hasSearch, menuId) {
  return `${hasSearch ? `<div class="dbai-menu-search"><input type="search" aria-controls="${menuId}-results" placeholder="搜索模型" aria-label="搜索模型"></div>` : ''}
        <div class="dbai-menu-results" id="${menuId}-results"></div>`
}

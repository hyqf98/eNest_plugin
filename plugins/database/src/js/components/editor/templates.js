/** Lightweight editor HTML; callers resolve metadata and completion state before rendering. */
import { svgIcon } from '@db/icons.js'

export function editorMarkup() {
  return `
      <div class="sql-editor">
        <div class="gutter" data-el="gutter"></div>
        <div class="editor-scroll">
          <div class="editor-wrap">
            <pre class="hl" data-el="hl" aria-hidden="true"></pre>
            <textarea class="ta" data-el="ta" aria-autocomplete="list" aria-controls="db-completions" spellcheck="false" autocomplete="off" autocapitalize="off"></textarea>
          </div>
          <div class="current-line" data-el="curline"></div>
        </div>
        <div class="completion-popup" id="db-completions" data-el="popup" role="listbox" aria-label="查询补全" hidden></div>
        <div class="editor-ai-bar" data-el="aiBar" role="toolbar" aria-label="选中 SQL 的助手操作" hidden>
          <button type="button" data-editor-ai="explain">解释</button>
          <button type="button" data-editor-ai="optimize">优化</button>
          <button type="button" data-editor-ai="ask">问助手</button>
        </div>
      </div>
    `
}

export function findMarkup() {
  return '<label>查找<input data-find-query aria-label="查找查询文本"></label><label data-replace-row>替换<input data-find-replacement aria-label="替换为"></label><button type="button" class="btn icon sm" data-find-next title="下一处" aria-label="下一处">' + svgIcon('chevronDown') + '</button><button type="button" data-find-replace>替换</button><button type="button" data-find-all>全部替换</button><span data-find-status role="status"></span><button type="button" data-find-close aria-label="关闭查找">×</button>'
}

/** HTML 文本转义（编辑器浮层与查找面板共用） */
export function escape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 补全列表 label 渲染：按 _matchRanges 高亮模糊命中的字符 */
function highlightLabel(it) {
  const label = String(it.label || '')
  const ranges = it.matchRanges || it._matchRanges
  if (!ranges?.length) return escape(label)
  const set = new Set(ranges.filter((i) => i >= 0 && i < label.length))
  let out = ''
  for (let i = 0; i < label.length; i++) {
    out += set.has(i) ? `<b class="comp-hit">${escape(label[i])}</b>` : escape(label[i])
  }
  return out
}


export function completionEmptyMarkup(message) {
  return `<div class="pk-empty-state is-compact"><span>${escape(message)}</span></div>`
}

export function completionItemsMarkup(items, index) {
  return items
    .map((it, idx) => {
      const active = idx === index ? ' active' : ''
      const { type, description, mark } = it.display
      return `<div class="comp-item${active}${it.nonInsert ? ' comp-info' : ''}" id="db-suggestion-${idx}" data-idx="${idx}" role="option" aria-disabled="${!!it.nonInsert}" aria-selected="${idx === index}" title="${escape([it.label, it.detail, description].filter(Boolean).join(' · '))}">
        <span class="comp-kind" data-kind="${escape(it.kind)}" aria-hidden="true">${escape(mark || '')}</span>
        <span class="comp-label">${highlightLabel(it)}${type ? `<span class="comp-type">${escape(type)}</span>` : ''}</span>
        ${description ? `<span class="comp-detail">${escape(description)}</span>` : ''}
      </div>`
    })
    .join('')
}

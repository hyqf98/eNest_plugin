/** Right tool-window templates. All state and actions are supplied by the render controller. */
import { svgIcon } from '@db/icons.js'
import { esc } from './html.js'

export function rightToolHeadMarkup(label, changeCount) {
  return `<span class="ide-tool-title">${esc(label)}</span><span class="spacer"></span>${changeCount ? `<span class="ide-tool-meta"><strong>${changeCount}</strong> 项</span>` : ''}<button type="button" class="ide-tool-btn" data-rp="close" title="隐藏工具窗口" aria-label="隐藏工具窗口">${svgIcon('close')}</button>`
}

export function changesMarkup(changes) {
  return `
      <div class="changes-actions">
        <button type="button" class="btn primary sm" data-c="commit">提交</button>
        <button type="button" class="btn sm" data-c="revert">放弃</button>
        <button type="button" class="btn sm" data-c="sql">SQL</button>
        <button type="button" class="btn sm" data-c="ai">问助手</button>
      </div>
      <div class="changes-list">
        ${changes.map(c => `<div class="change-item ${esc(c.status)}" data-idx="${c.idx}">
          <div class="ci-head"><strong>${esc(c.statusLabel)}</strong> <span class="muted">#${c.idx + 1}</span></div>
          <div class="ci-body"><code>${esc(c.summary)}</code></div>
          ${c.error ? `<div class="ci-err">${esc(c.error)}</div>` : ''}
        </div>`).join('')}
      </div>`
}

export function completionDocMarkup(lastItem, meta) {
  return `<div class="doc-panel">
        <div class="doc-kind" data-kind="${esc(lastItem.kind || '')}">${esc(meta.label)}${
          lastItem.owner ? ' · ' + esc(lastItem.owner) : ''
        }</div>
        <div class="doc-label">${esc(lastItem.label)}</div>
        ${lastItem.detail ? `<div class="doc-detail">${esc(lastItem.detail)}</div>` : ''}
        ${lastItem.doc ? `<div class="doc-body">${esc(lastItem.doc)}</div>` : ''}
      </div>`
}

export function ddlMarkup(source) {
  if (!source) return '<div class="pk-empty-state" role="status"><strong class="pk-empty-title">暂无 DDL</strong><p class="pk-empty-hint">在左侧树里右键表 → 查看 DDL</p></div>'

  const action = !source.loading && !source.error && source.ddl
    ? '<button type="button" class="btn sm" data-ddl-ai>发送到助手</button>'
    : ''
  const title = source.title ? `<div class="ddl-title"><span>${esc(source.title)}</span>${action}</div>` : ''
  if (source.loading) return `${title}<div class="pk-loading-state" role="status">正在读取 DDL…</div>`
  if (source.error) return `${title}<div class="pk-empty-state" role="status"><strong class="pk-empty-title">无法读取 DDL</strong><p class="pk-empty-hint">${esc(source.error)}</p></div>`
  if (!source.ddl) return `${title}<div class="pk-empty-state is-compact" role="status"><span>服务器未返回定义</span></div>`
  return `${title}<pre class="ddl">${esc(source.ddl)}</pre>`
}

export function rightRailMarkup(tools, rightOpen, rightMode, changes) {
  return Object.entries(tools).map(([id, tool]) => `<button type="button" class="ide-rail-button${rightOpen && rightMode === id ? ' active' : ''}" data-rt="${id}" aria-label="${tool.label}" title="${tool.label}" aria-pressed="${rightOpen && rightMode === id}">${svgIcon(tool.icon)}${id === 'changes' && changes ? `<span class="ide-rail-badge" data-el="badge">${changes > 99 ? '99+' : changes}</span>` : ''}</button>`).join('')
}

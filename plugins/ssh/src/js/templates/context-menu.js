/**
 * context-menu.js — core 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { escapeHtml } from '../services/display.js'

export function contextMenuHtml(items) {
  return (
    items
        .map((it, i) => {
          if (it.sep) return '<div class="ctx-sep"></div>'
          if (it.title) return '<div class="ctx-label">' + escapeHtml(it.title) + '</div>'
          const cls = 'ctx-item' + (it.danger ? ' danger' : '') + (it.primary ? ' primary' : '')
          return (
            '<button type="button" class="' +
            cls +
            '" data-idx="' +
            i +
            '" role="menuitem"' +
            (it.disabled ? ' disabled' : '') +
            ' title="' +
            escapeHtml(it.label || '') +
            '">' +
            escapeHtml(it.label || '') +
            '</button>'
          )
        })
        .join('')
  )
}

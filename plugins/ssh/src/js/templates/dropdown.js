/**
 * dropdown.js — dropdown 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { escapeHtml } from '../services/display.js'

export function dropdownOptionsHtml(items, currentValue) {
  return (
    items
          .map((it) => {
            const selected = String(it.id) === String(currentValue ?? '') ? ' selected' : ''
            const color = it.color
              ? '<span class="cs-dot" style="background:' + escapeHtml(it.color) + '"></span>'
              : ''
            const hint = it.hint
              ? '<span class="cs-opt-hint">' + escapeHtml(it.hint) + '</span>'
              : ''
            return (
              '<div class="cs-option' +
              selected +
              '" role="option" data-id="' +
              escapeHtml(String(it.id)) +
              '" data-action="' +
              escapeHtml(it.action || '') +
              '">' +
              color +
              '<span class="cs-opt-label">' +
              escapeHtml(it.label) +
              '</span>' +
              hint +
              '</div>'
            )
          })
          .join('')
  )
}

/**
 * find-replace.js — 轻量编辑器自绘的查找/替换面板（生产环境用 Monaco 自带查找，这里是 textarea 回退路径）。
 * 类方法函数接收 SqlEditor 实例 editor（原类方法体原样搬出，this → editor）。
 */

import { findMarkup } from './templates.js'

export function openFind(editor, replace = false) {
  editor.closeCompletion()
  let panel = editor.root.querySelector('.db-editor-find')
  if (!panel) {
    panel = document.createElement('div'); panel.className = 'db-editor-find'; panel.setAttribute('role', 'search')
    panel.innerHTML = findMarkup()
    editor.root.append(panel)
    const query = panel.querySelector('[data-find-query]'), replacement = panel.querySelector('[data-find-replacement]'), status = panel.querySelector('[data-find-status]')
    const next = () => {
      if (!query.value) { status.textContent = ''; return false }
      const value = editor.el.ta.value, offset = editor.el.ta.selectionEnd
      const at = value.indexOf(query.value, offset), start = at < 0 ? value.indexOf(query.value) : at
      status.textContent = start < 0 ? '没有匹配项' : at < 0 ? '已回到开头' : '已找到'
      if (start < 0) return false
      editor.el.ta.setSelectionRange(start, start + query.value.length); editor._highlightCurrentLine(); return true
    }
    panel.querySelector('[data-find-next]').onclick = next
    panel.querySelector('[data-find-replace]').onclick = () => {
      const ta = editor.el.ta
      if (query.value && ta.value.slice(ta.selectionStart, ta.selectionEnd) === query.value) editor._replaceRange(ta.selectionStart, ta.selectionEnd, replacement.value)
      next(); replacement.focus()
    }
    panel.querySelector('[data-find-all]').onclick = () => {
      if (!query.value) return
      const source = editor.el.ta.value, matches = source.split(query.value), count = matches.length - 1
      if (count) editor._replaceRange(0, source.length, matches.join(replacement.value), 0)
      status.textContent = `已替换 ${count} 处`; replacement.focus()
    }
    const close = () => { panel.hidden = true; editor.focus() }
    panel.querySelector('[data-find-close]').onclick = close
    panel.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); close() } else if (event.key === 'Enter') { event.preventDefault(); next() } })
  }
  panel.hidden = false
  panel.querySelector('[data-replace-row]').hidden = !replace; panel.querySelector('[data-find-replace]').hidden = !replace; panel.querySelector('[data-find-all]').hidden = !replace
  const input = panel.querySelector('[data-find-query]'), ta = editor.el.ta
  if (ta.selectionEnd > ta.selectionStart) input.value = ta.value.slice(ta.selectionStart, ta.selectionEnd)
  input.focus(); input.select()
}

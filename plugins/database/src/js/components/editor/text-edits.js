/**
 * text-edits.js — 轻量编辑器的文本编辑原语：换行自动缩进、整行增减缩进、切换行注释（纯字符串函数，被快捷键与单测共用），以及把它们应用到 textarea 的 _replaceRange/_indent/_newline/toggleComment。
 * 类方法函数接收 SqlEditor 实例 editor（原类方法体原样搬出，this → editor）。
 */

import { driverEditorMode } from '../../driverDirectory.js'

export function newlineEdit(value, start, end = start) {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1, before = value.slice(lineStart, start)
  const indent = before.match(/^[\t ]*/)[0], opening = /[([{]\s*$/.test(before)
  const closing = /^\s*[)\]}]/.test(value.slice(end))
  const nextIndent = indent + (opening ? '  ' : '')
  const text = '\n' + nextIndent + (opening && closing ? '\n' + indent : '')
  return { start, end, text, cursor: start + 1 + nextIndent.length }
}

export function indentEdit(value, start, end, direction = 1) {
  if (start === end && direction > 0) return { start, end, text: '  ', selectionStart: start + 2, selectionEnd: start + 2 }
  const from = value.lastIndexOf('\n', start - 1) + 1
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end
  let to = value.indexOf('\n', last); if (to < 0) to = value.length
  const lines = value.slice(from, to).split('\n'), offsets = []
  const text = lines.map(line => { const removed = direction < 0 ? (line.match(/^(?: {1,2}|\t)/)?.[0].length || 0) : 0; offsets.push(direction > 0 ? 2 : -removed); return direction > 0 ? '  ' + line : line.slice(removed) }).join('\n')
  const shiftStart = Math.max(from, start + offsets[0]), shiftEnd = Math.max(shiftStart, end + offsets.reduce((a, b) => a + b, 0))
  return { start: from, end: to, text, selectionStart: shiftStart, selectionEnd: shiftEnd }
}

export function commentEdit(value, start, end, prefix = '--') {
  const from = value.lastIndexOf('\n', start - 1) + 1
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end
  let to = value.indexOf('\n', last); if (to < 0) to = value.length
  const lines = value.slice(from, to).split('\n'), remove = lines.every(line => !line.trim() || line.trimStart().startsWith(prefix))
  const updated = lines.map(line => { if (!line.trim()) return line; const indentation = line.match(/^[\t ]*/)[0], content = line.slice(indentation.length); return remove ? indentation + content.slice(prefix.length).replace(/^ /, '') : indentation + prefix + ' ' + content })
  const text = updated.join('\n'), firstDelta = updated[0].length - lines[0].length
  return { start: from, end: to, text, selectionStart: Math.max(from, start + firstDelta), selectionEnd: Math.max(from, end + text.length - (to - from)) }
}

export function replaceRange(editor, start, end, text, selectionStart = start + text.length, selectionEnd = selectionStart) {
  const ta = editor.el.ta, scrollTop = ta.scrollTop, scrollLeft = ta.scrollLeft
  ta.focus(); ta.setSelectionRange(start, end)
  // insertText joins the browser's native undo history; setRangeText is the fallback.
  const previous = ta.value
  try { document.execCommand('insertText', false, text) } catch { /* unsupported browser */ }
  if (ta.value === previous && previous.slice(start, end) !== text) ta.setRangeText(text, start, end, 'end')
  ta.setSelectionRange(selectionStart, selectionEnd)
  ta.scrollTop = scrollTop; ta.scrollLeft = scrollLeft
  editor._highlight(); editor.onChange(ta.value, editor.getCursor())
}

export function indent(editor, dir) {
  const ta = editor.el.ta, edit = indentEdit(ta.value, ta.selectionStart, ta.selectionEnd, dir)
  editor._replaceRange(edit.start, edit.end, edit.text, edit.selectionStart, edit.selectionEnd)
}

export function indentSelection(editor, direction = 1) { editor._indent(direction) }

export function newline(editor) {
  const ta = editor.el.ta, edit = newlineEdit(ta.value, ta.selectionStart, ta.selectionEnd)
  editor._replaceRange(edit.start, edit.end, edit.text, edit.cursor)
}

export function toggleComment(editor) {
  if (driverEditorMode(editor.getDialect()) !== 'sql') return
  const ta = editor.el.ta, edit = commentEdit(ta.value, ta.selectionStart, ta.selectionEnd)
  editor._replaceRange(edit.start, edit.end, edit.text, edit.selectionStart, edit.selectionEnd)
}

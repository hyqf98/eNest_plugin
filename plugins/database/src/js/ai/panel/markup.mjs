/** HTML 文本转义 */
export function esc(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function sessionRowMarkup(title, updatedLabel) {
  return `<strong>${esc(title)}</strong><small>${esc(updatedLabel)}</small>`
}

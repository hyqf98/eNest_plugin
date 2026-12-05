/**
 * json.js — JSON 文本高亮 payloadHighlight（先 escape 再着色，文本安全）
 * 非法 JSON 或非 { / [ 开头的内容原样转义返回纯文本。
 */
import { escapeHtml } from '@enest/plugin-kit/workbench'

const TOKEN = /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g

export function payloadHighlight(text) {
  const raw = String(text ?? '')
  const trimmed = raw.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const pretty = JSON.stringify(JSON.parse(trimmed), null, 2)
      return escapeHtml(pretty).replace(TOKEN, m => {
        let cls = 'j-n'
        if (/^"/.test(m)) cls = /:$/.test(m) ? 'j-k' : 'j-s'
        else if (/true|false|null/.test(m)) cls = 'j-b'
        return `<span class="${cls}">${m}</span>`
      })
    } catch { /* 非法 JSON 走纯文本 */ }
  }
  return escapeHtml(raw)
}

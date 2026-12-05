/**
 * editorSuggestions.js — 本地确定性 JSON 补全：收集字段名、按键位产出建议、换行编辑；不请求元数据也不发消息
 */
import { jsonCompletionContext } from './jsonContext.js'

/** Local, deterministic JSON assistance. It never requests metadata or sends a message. */
export function collectJsonKeys(value) {
  const keys = new Set()
  try {
    const visit = node => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(visit); return }
      for (const [key, child] of Object.entries(node)) { keys.add(key); visit(child) }
    }
    visit(JSON.parse(value))
  } catch { /* Incomplete JSON is normal during editing. */ }
  return [...keys]
}

export function jsonSuggestions(value, caret, knownKeys = []) {
  const context = jsonCompletionContext(value, caret)
  if (!context) return []
  const { from, to, prefix, quoted, closed, role } = context
  if (quoted && role === 'key') {
    return [...new Set(knownKeys)].filter(key => key.toLowerCase().startsWith(prefix.toLowerCase()) && (key !== prefix || to > caret)).slice(0, 8).map(key => ({ label: key, detail: '当前内容中的字段', from, to, text: JSON.stringify(key).slice(1, -1) + (closed ? '' : '"') }))
  }
  if (role !== 'value' || quoted || !/^[a-z]*$/i.test(prefix) || /^["{\[]/.test(value.slice(from, from + 1))) return []
  const candidates = [
    { label: 'true', detail: '布尔值 · 真', text: 'true' },
    { label: 'false', detail: '布尔值 · 假', text: 'false' },
    { label: 'null', detail: '空值', text: 'null' },
    { label: '{}', detail: 'JSON 对象', text: '{}' },
    { label: '[]', detail: 'JSON 数组', text: '[]' }
  ]
  return candidates.filter(item => item.label.startsWith(prefix.toLowerCase())).map(item => ({ ...item, from, to }))
}

export function newlineEdit(value, start, end = start) {
  const line = value.slice(0, start).split('\n').at(-1)
  const indent = line.match(/^\s*/)?.[0] || ''
  const opens = /[\[{]\s*$/.test(line)
  const closes = /^[\]}]/.test(value.slice(end))
  const text = `\n${indent}${opens ? '  ' : ''}${opens && closes ? `\n${indent}` : ''}`
  return { from: start, to: end, text, caret: start + 1 + indent.length + (opens ? 2 : 0) }
}

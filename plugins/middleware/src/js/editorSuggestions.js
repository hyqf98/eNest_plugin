/**
 * editorSuggestions.js — 本地确定性 JSON 补全：收集字段名、按键位产出建议、换行编辑；不请求元数据也不发消息
 */
import { rankSuggestions } from './completionMatch.js'
import { jsonCompletionContext, jsonKeyEdit } from './jsonContext.js'

/** Local, deterministic JSON assistance. It never requests metadata or sends a message. */
export function collectJsonKeys(value) {
  return inspectJson(value).keys
}

export function inspectJson(value) {
  const keys = new Set()
  try {
    const visit = node => {
      if (!node || typeof node !== 'object' || keys.size >= 200) return
      if (Array.isArray(node)) { node.forEach(visit); return }
      for (const [key, child] of Object.entries(node)) {
        keys.add(key)
        if (keys.size >= 200) break
        visit(child)
      }
    }
    visit(JSON.parse(value))
    return { valid: true, keys: [...keys] }
  } catch { return { valid: false, keys: [] } }
}

export function jsonSuggestions(value, caret, knownKeys = [], context = jsonCompletionContext(value, caret)) {
  if (!context) return []
  const { from, to, prefix, quoted, role } = context
  if (role === 'key') {
    if (!quoted && value[from] === '"') return []
    const keys = new Set([...context.knownKeys, ...knownKeys])
    const items = [...keys].map(key => ({ label: key, detail: '当前内容中的字段', ...jsonKeyEdit(value, context, key) }))
    return rankSuggestions(items, prefix)
  }
  if (role !== 'value' || quoted || !/^[a-z]*$/i.test(prefix) || /^["{\[]/.test(value.slice(from, from + 1))) return []
  const candidates = [
    { label: 'true', detail: '布尔值 · 真', text: 'true' },
    { label: 'false', detail: '布尔值 · 假', text: 'false' },
    { label: 'null', detail: '空值', text: 'null' },
    { label: '{}', detail: 'JSON 对象', text: '{}' },
    { label: '[]', detail: 'JSON 数组', text: '[]' }
  ]
  return rankSuggestions(candidates, prefix).map(item => ({ ...item, from, to, caret: from + (['{}', '[]'].includes(item.text) ? 1 : item.text.length) }))
}

export function newlineEdit(value, start, end = start) {
  const line = value.slice(0, start).split('\n').at(-1)
  const indent = line.match(/^\s*/)?.[0] || ''
  const opens = /[\[{]\s*$/.test(line)
  const closes = /^[\]}]/.test(value.slice(end))
  const text = `\n${indent}${opens ? '  ' : ''}${opens && closes ? `\n${indent}` : ''}`
  return { from: start, to: end, text, caret: start + 1 + indent.length + (opens ? 2 : 0) }
}

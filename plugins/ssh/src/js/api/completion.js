/**
 * completion.js — 宿主命令补全请求与候选项映射
 */
import { has, missing } from './common.js'

export function createCompletionApi(api) {
  async function completionSuggest(sessionId, prefixOrInput, extra) {
    const c = api?.ssh?.completion
    if (!has(c?.suggest)) throw missing('ssh.completion.suggest')
    if (prefixOrInput && typeof prefixOrInput === 'object') {
      const o = prefixOrInput
      const line = o.line != null ? String(o.line) : String(o.prefix ?? '')
      return c.suggest({ ...o, line, prefix: line })
    }
    const line = String(prefixOrInput ?? '')
    return c.suggest({ sessionId, line, prefix: line, ...(extra || {}) })
  }

  function mapHostCompletionItems(res) {
    const raw = (res && (res.items || res.suggestions || res.candidates)) || []
    if (!Array.isArray(raw)) return []
    return raw
      .map((it) => {
        if (typeof it === 'string') {
          return { kind: 'path', text: it, detail: '', dangerous: false }
        }
        const dangerous = it.dangerous != null && it.dangerous !== false && it.dangerous !== 0
        return {
          kind: it.kind || 'cmd',
          text: String(it.insertText || it.label || it.text || it.value || it.name || ''),
          detail: it.detail || '',
          dangerous: Boolean(dangerous),
          dangerDetail: typeof it.dangerous === 'string' ? it.dangerous : '',
        }
      })
      .filter((it) => it.text)
  }

  return { completionSuggest, mapHostCompletionItems }
}

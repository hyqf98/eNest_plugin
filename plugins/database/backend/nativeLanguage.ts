import type { CompletionCatalog, CompletionItemKind, CompletionResponse, DbCompletionInput } from '@backend/contracts/ssh-db'

type JsonChoice = { label: string; insertText?: string; kind?: CompletionItemKind }
type JsonContext = { before: string; after: string }

export function jsonCompletion(label: string, templates: Array<[string, string]>, choices: (context: JsonContext, catalog: CompletionCatalog | null) => JsonChoice[]) {
  return (input: DbCompletionInput, catalog: CompletionCatalog | null): CompletionResponse => {
    const cursor = Math.max(0, Math.min(input.cursor ?? input.sql.length, input.sql.length))
    let from = cursor, to = cursor, prefix = ''
    for (const match of input.sql.matchAll(/"(?:\\[^\r\n]|[^"\\\r\n])*"?|[^\s"\[\]{},:]+/gu)) {
      const start = match.index!, token = match[0], end = start + token.length
      if (start > cursor) break
      if (end < cursor) continue
      from = start; to = end
      const quoted = token.startsWith('"')
      prefix = input.sql.slice(from + Number(quoted), cursor)
      if (quoted && cursor === end && prefix.endsWith('"')) prefix = prefix.slice(0, -1)
      if (quoted) { try { prefix = JSON.parse(`"${prefix}"`) } catch { /* Incomplete escapes retain their input. */ } }
      break
    }
    const before = input.sql.slice(0, from).trimEnd(), after = input.sql.slice(to).trimStart()
    const lower = prefix.toLowerCase()
    const options: JsonChoice[] = !before.trim() && !after.trim()
      ? templates.map(([name, insertText]) => ({ label: name, insertText, kind: 'snippet' }))
      : choices({ before, after }, catalog)
    const items = [...new Map(options.map(item => [item.label, item])).values()]
      .filter(item => item.label.toLowerCase().includes(lower))
      .sort((left, right) => Number(right.label.toLowerCase().startsWith(lower)) - Number(left.label.toLowerCase().startsWith(lower)))
      .slice(0, 201).map((item, index) => ({ label: item.label, insertText: item.insertText ?? JSON.stringify(item.label), kind: item.kind ?? 'keyword', sortText: String(index).padStart(4, '0'), detail: label }))
    return { replace: { from, to }, items: items.slice(0, 200), isIncomplete: items.length > 200 }
  }
}

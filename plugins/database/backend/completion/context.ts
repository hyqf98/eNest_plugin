/**
 * context.ts — SQL 光标上下文解析：语句中和、词法边界、FROM/JOIN 别名与光标上下文检测
 */
// —— 结构中和：字符串/注释内容替换为等长空格，保持与原文偏移一致 ——

/**
 * 与原文等长：'…' / "…" / `…` 字符串与 -- 注释、块注释的内容全部替换为空格。
 * 后续所有结构解析（正则/括号匹配/列名截取）都基于 neutralize 后的文本，
 * 截取名字时用相同偏移回原文 slice。
 */
export function neutralize(sql: string): string {
  const chars = sql.split('')
  let i = 0
  while (i < chars.length) {
    const ch = chars[i]!
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch
      i++
      while (i < chars.length) {
        if (chars[i] === '\\' && q !== '`') {
          chars[i] = ' '
          if (i + 1 < chars.length) chars[i + 1] = ' '
          i += 2
          continue
        }
        if (chars[i] === q) break
        chars[i] = ' '
        i++
      }
      i++
      continue
    }
    if (ch === '-' && chars[i + 1] === '-') {
      while (i < chars.length && chars[i] !== '\n') {
        chars[i] = ' '
        i++
      }
      continue
    }
    if (ch === '/' && chars[i + 1] === '*') {
      while (i < chars.length && !(chars[i] === '*' && chars[i + 1] === '/')) {
        chars[i] = ' '
        i++
      }
      if (i < chars.length) {
        chars[i] = ' '
        chars[i + 1] = ' '
        i += 2
      }
      continue
    }
    i++
  }
  return chars.join('')
}

/** 兼容旧调用：剥离字符串/注释（不再用于需要偏移的解析） */
function stripLiterals(sql: string): string {
  return neutralize(sql)
}

// —— 词法：跳过字符串/注释，找到光标处标识符范围 ——

interface TokenSpan {
  from: number
  to: number
  text: string
}

/** 从 cursor 向前取当前标识符（含引号形态） */
export function identifierAtCursor(sql: string, cursor: number): TokenSpan {
  const pos = Math.max(0, Math.min(cursor, sql.length))
  let start = pos
  let end = pos
  const isIdent = (ch: string): boolean => /[\w$#\u4e00-\u9fff"`[\]]/.test(ch)
  // 反引号 / 双引号包裹
  const before = sql.slice(0, pos)
  if (before.endsWith('`') || before.endsWith('"')) {
    const q = before[before.length - 1]!
    const open = before.lastIndexOf(q, before.length - 2)
    if (open >= 0) {
      const closeIdx = sql.indexOf(q, pos)
      return { from: open, to: closeIdx >= 0 ? closeIdx + 1 : pos, text: sql.slice(open, closeIdx >= 0 ? closeIdx + 1 : pos) }
    }
  }
  while (start > 0 && isIdent(sql[start - 1]!)) start--
  while (end < sql.length && isIdent(sql[end]!)) end++
  return { from: start, to: end, text: sql.slice(start, end) }
}

/** 取光标前的「限定词.」前缀（alias. 或 table.） */
function qualifierBeforeCursor(sql: string, cursor: number): { qualifier: string; ident: TokenSpan } | null {
  const pos = Math.max(0, Math.min(cursor, sql.length))
  let i = pos
  while (i > 0 && /[\w$#\u4e00-\u9fff"`[\]]/.test(sql[i - 1]!)) i--
  // 跳过标识符后的空格检查点
  const identStart = i
  const ident = identifierAtCursor(sql, pos)
  // 标识符前应是 '.'
  if (identStart > 0 && sql[identStart - 1] === '.') {
    let qEnd = identStart - 1
    let qStart = qEnd
    while (qStart > 0 && /[\w$#\u4e00-\u9fff"`[\]]/.test(sql[qStart - 1]!)) qStart--
    const qualifier = sql.slice(qStart, qEnd)
    if (qualifier) return { qualifier, ident }
  }
  return null
}

export interface TableAliasInfo {
  table: string
  alias: string
  schema?: string
  /** FROM/JOIN 关键字在语句中的起始偏移（用于 JOIN ON 只取光标前的表） */
  index?: number
}

export const FROM_JOIN_RE = () => /\b(FROM|JOIN)\s+((?:"[^"]*"|`[^`]+`|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|[\w$#]+))?|(\())\s*(?:AS\s+)?(`[^`]+`|"[^"]+"|[\w$#]+)?/gi

/** 从当前语句中解析 FROM/JOIN 表与别名（含派生表 `(...) alias`，table 记为 '(subquery)'） */
export function extractTableAliases(statement: string): Array<TableAliasInfo> {
  const results: Array<TableAliasInfo> = []
  const zoned = neutralize(statement)
  const re = FROM_JOIN_RE()
  let m: RegExpExecArray | null
  while ((m = re.exec(zoned)) !== null) {
    const kwIndex = m.index
    const sourceMatch = FROM_JOIN_RE().exec(statement.slice(m.index, m.index + m[0].length)) || m
    const isParen = m[3] === '('
    let alias = sourceMatch[4]?.replace(/["`]/g, '') ?? ''
    if (alias && /^(WHERE|GROUP|ORDER|LIMIT|ON|LEFT|RIGHT|INNER|OUTER|CROSS|JOIN|HAVING|UNION|SET|VALUES|AS|USING|WINDOW|FULL)$/i.test(alias)) {
      alias = ''
    }
    if (isParen) {
      // 派生表：别名后置才合法；无别名时跳过
      if (!alias) continue
      results.push({ table: '(subquery)', alias, index: kwIndex })
      continue
    }
    const rawTable = sourceMatch[2] ?? ''
    const parts = rawTable.split('.').map((p) => p.replace(/["`]/g, '').trim())
    const table = parts[parts.length - 1] ?? ''
    const schema = parts.length > 1 ? parts[parts.length - 2] : undefined
    results.push({ table, alias: alias || table, schema, index: kwIndex })
  }
  return results
}

/** 括号匹配：openIdx 指向 '('，返回对应 ')' 下标（字符串/注释已中和的文本上运算） */
export function matchParen(zoned: string, openIdx: number): number {
  let depth = 0
  for (let i = openIdx; i < zoned.length; i++) {
    if (zoned[i] === '(') depth++
    else if (zoned[i] === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** 提取当前语句（光标所在，分号切分但忽略字符串内分号） */
export function currentStatement(sql: string, cursor: number): { text: string; start: number; end: number } {
  const pos = Math.max(0, Math.min(cursor, sql.length))
  const start = findSemiBoundary(sql, pos, -1)
  const end = findSemiBoundary(sql, pos, 1)
  return { text: sql.slice(start, end), start, end }
}

function findSemiBoundary(sql: string, pos: number, dir: -1 | 1): number {
  let i = pos
  let inStr: string | null = null
  // 向前或向后扫描未闭合引号外的分号
  if (dir < 0) {
    for (i = pos; i > 0; i--) {
      const ch = sql[i - 1]!
      if (inStr) {
        if (ch === inStr) inStr = null
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        inStr = ch
        continue
      }
      if (ch === ';') return i
    }
    return 0
  }
  inStr = null
  for (i = pos; i < sql.length; i++) {
    const ch = sql[i]!
    if (inStr) {
      if (ch === inStr && sql[i - 1] !== '\\') inStr = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch
      continue
    }
    if (ch === ';') return i
  }
  return sql.length
}


// —— 上下文检测 ——

export type CompletionContext =
  | 'stmt_start'
  | 'select_list'
  | 'from_item'
  | 'join_on'
  | 'where'
  | 'group_order_having'
  | 'qualified'
  | 'alias_suggest'
  | 'insert_columns'
  | 'insert_table'
  | 'update_set'
  | 'unknown'

export function detectContext(statement: string, cursorInStmt: number): {
  context: CompletionContext
  qualifier?: string
  prefix: string
  target?: { table: string; schema?: string; written: string[] }
} {
  const before = statement.slice(0, cursorInStmt)
  const cleanedBefore = stripLiterals(before)
  const q = qualifierBeforeCursor(statement, cursorInStmt)
  if (q && q.qualifier) {
    return { context: 'qualified', qualifier: q.qualifier, prefix: q.ident.text }
  }
  // INSERT INTO t ( 已写列… → 建议剩余列
  const insCols = parseInsertColumnsContext(cleanedBefore)
  if (insCols) {
    return { context: 'insert_columns', prefix: lastWord(cleanedBefore), target: insCols }
  }
  // INSERT INTO t_ → 建议表
  if (/\bINSERT\s+INTO\s+[`"\w$#]*$/i.test(cleanedBefore)) {
    return { context: 'insert_table', prefix: lastWord(cleanedBefore) }
  }
  // UPDATE t SET 已赋值… → 建议未赋值列
  const updSet = parseUpdateSetContext(cleanedBefore)
  if (updSet) {
    return { context: 'update_set', prefix: lastWord(cleanedBefore), target: updSet }
  }
  // FROM / JOIN 后
  // AS 之后建议别名
  if (/\b(?:FROM|JOIN)\s+\S+\s+(?:AS\s+)?$/i.test(cleanedBefore)) {
    return { context: 'alias_suggest', prefix: '' }
  }
  if (/\bON\s+$/i.test(cleanedBefore) || /\bON\s+[\w.]*$/i.test(cleanedBefore)) {
    return { context: 'join_on', prefix: q?.ident.text ?? lastWord(cleanedBefore) }
  }
  if (/\bWHERE\s+[\w\s.`"']*(?:AND|OR)?\s*$/i.test(cleanedBefore) && /\bWHERE\b/i.test(cleanedBefore)) {
    return { context: 'where', prefix: q?.ident.text ?? lastWord(cleanedBefore) }
  }
  if (/\b(GROUP|ORDER|HAVING)\s+(BY\s+)?[\w.`]*$/i.test(cleanedBefore)) {
    return { context: 'group_order_having', prefix: q?.ident.text ?? lastWord(cleanedBefore) }
  }
  if (/(?:FROM|JOIN)\s+[`"\w$#.\s]*$/i.test(cleanedBefore) && !/\bON\b/i.test(cleanedBefore.split(/\bFROM\b|\bJOIN\b/i).pop() ?? '')) {
    return { context: 'from_item', prefix: q?.ident.text ?? lastWord(cleanedBefore) }
  }
  const selectIdx = cleanedBefore.search(/\bSELECT\b/i)
  const fromIdx = cleanedBefore.search(/\bFROM\b/i)
  if (selectIdx >= 0 && (fromIdx < 0 || fromIdx < selectIdx)) {
    return { context: 'select_list', prefix: q?.ident.text ?? lastWord(cleanedBefore) }
  }
  if (/^\s*(?:[;\s]|$)/.test(cleanedBefore) || /;\s*[\w]*$/.test(cleanedBefore)) {
    return { context: 'stmt_start', prefix: lastWord(cleanedBefore) }
  }
  return { context: 'unknown', prefix: lastWord(cleanedBefore) }
}

/** INSERT INTO t (col1, col2 → { table, written } */
function parseInsertColumnsContext(before: string): { table: string; schema?: string; written: string[] } | null {
  const m = /\bINSERT\s+INTO\s+((?:"[^"]+"|`[^`]+`|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|[\w$#]+))?)\s*\(([^()]*)$/i.exec(before)
  if (!m) return null
  const parts = (m[1] ?? '').split('.').map((p) => p.replace(/["`]/g, '').trim())
  const table = parts[parts.length - 1] ?? ''
  if (!table) return null
  const written = (m[2] ?? '')
    .split(',')
    .map((s) => s.replace(/["`]/g, '').trim().toLowerCase())
    .filter(Boolean)
  return { table, schema: parts.length > 1 ? parts[parts.length - 2] : undefined, written }
}

/** UPDATE t SET a = 1, b = → { table, written }（written 为已赋值列） */
function parseUpdateSetContext(before: string): { table: string; schema?: string; written: string[] } | null {
  const m = /\bUPDATE\s+((?:"[^"]+"|`[^`]+`|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|[\w$#]+))?)\s+SET\s+(.*)$/is.exec(before)
  if (!m) return null
  const parts = (m[1] ?? '').split('.').map((p) => p.replace(/["`]/g, '').trim())
  const table = parts[parts.length - 1] ?? ''
  if (!table) return null
  const assignText = (m[2] ?? '').replace(/\((?:[^()]|\([^()]*\))*\)/g, '()') // 折叠括号避免逗号误切
  const written = assignText
    .split(',')
    .map((s) => (/^\s*([\w$#]+)/.exec(s)?.[1] ?? '').toLowerCase())
    .filter(Boolean)
  return { table, schema: parts.length > 1 ? parts[parts.length - 2] : undefined, written }
}

function lastWord(s: string): string {
  const m = /([\w$#`"\u4e00-\u9fff]*)$/.exec(s)
  return m?.[1] ?? ''
}

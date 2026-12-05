/**
 * virtual.ts — CTE 与派生表虚拟表解析：从子查询推导列（供补全引擎引用）
 */
import { FROM_JOIN_RE, matchParen, neutralize } from './context'

// —— CTE / 派生表虚拟表解析 ——

export interface VirtualColumn {
  name: string
  type?: string
  comment?: string
  pk?: boolean
}

export interface VirtualTable {
  name: string
  kind: 'cte' | 'derived'
  columns: VirtualColumn[]
}

/**
 * 解析语句中的 CTE（WITH x AS (SELECT ...)）与派生表（FROM (SELECT ...) t）。
 * 列名从子查询最外层 SELECT 列表推导：别名 > t.col 的 col > 函数名 > 首个标识符。
 * `SELECT *` 且内层 FROM 是单表时，可用 catalog 展开为真实列（resolveColumns 回调）。
 */
export function parseVirtualTables(
  statement: string,
  resolveColumns?: (table: string, schema?: string) => VirtualColumn[] | null
): Map<string, VirtualTable> {
  const zoned = neutralize(statement)
  const out = new Map<string, VirtualTable>()
  const put = (vt: VirtualTable): void => {
    if (vt.columns.length || vt.kind === 'cte') out.set(vt.name.toLowerCase(), vt)
  }

  // CTE：WITH [RECURSIVE] name AS ( ... ) [, name AS ( ... )]*
  const withM = /^\s*WITH\s+(?:RECURSIVE\s+)?/i.exec(zoned)
  if (withM) {
    let i = withM[0].length
    for (let guard = 0; guard < 32; guard++) {
      // name
      const idM = /^[\s]*([\w$#]+)/.exec(zoned.slice(i))
      if (!idM) break
      const name = idM[1]!
      i += idM[0].length
      // AS
      const asM = /^\s*AS\b/.exec(zoned.slice(i))
      if (!asM) break
      i += asM[0].length
      // ( body )
      const open = zoned.indexOf('(', i)
      if (open < 0) break
      const close = matchParen(zoned, open)
      if (close < 0) break
      const body = statement.slice(open + 1, close)
      put({ name, kind: 'cte', columns: deriveSelectColumns(body, resolveColumns, 0) })
      i = close + 1
      const commaM = /^\s*,/.exec(zoned.slice(i))
      if (!commaM) break
      i += commaM[0].length
    }
  }

  // 派生表：FROM/JOIN ( SELECT ... ) alias
  const re = FROM_JOIN_RE()
  let m: RegExpExecArray | null
  while ((m = re.exec(zoned)) !== null) {
    if (m[3] !== '(') continue
    const alias = m[4]?.replace(/["`]/g, '') ?? ''
    if (!alias) continue
    // m[2] 以 '(' 开头，其偏移在 FROM/JOIN 关键字之后
    const parenOffset = zoned.indexOf('(', m.index)
    const close = matchParen(zoned, parenOffset)
    if (close < 0) continue
    const body = statement.slice(parenOffset + 1, close)
    put({ name: alias, kind: 'derived', columns: deriveSelectColumns(body, resolveColumns, 0) })
  }
  return out
}

/** 从子查询文本推导最外层 SELECT 列表（depth 防递归失控） */
function deriveSelectColumns(
  body: string,
  resolveColumns: ((table: string, schema?: string) => VirtualColumn[] | null) | undefined,
  depth: number
): VirtualColumn[] {
  if (depth > 4) return []
  const zoned = neutralize(body)
  const selM = /\bSELECT\b/i.exec(zoned)
  if (!selM) return []
  let fromIdx = -1
  {
    const fm = /\bFROM\b/i.exec(zoned.slice(selM.index + 6))
    fromIdx = fm ? selM.index + 6 + fm.index : zoned.length
  }
  const listText = zoned.slice(selM.index + 6, fromIdx)
  const rawText = body.slice(selM.index + 6, fromIdx)
  const cols: VirtualColumn[] = []
  // 顶层逗号切分
  const items = splitTopLevel(listText)
  for (const { start, end } of items) {
    const segZ = listText.slice(start, end)
    const seg = rawText.slice(start, end)
    const trimmed = segZ.trim()
    if (!trimmed) continue
    // expr AS alias
    const asM = /^(.*?)\bAS\s+([\w$#]+)\s*$/i.exec(trimmed)
    if (asM && asM[2]) {
      cols.push({ name: asM[2] })
      continue
    }
    // t.col → col
    const dotM = /^(?:[\w$#]+|"([^"]+)"|`([^`]+)`)\s*\.\s*([\w$#]+|"([^"]+)"|`([^`]+)`)$/.exec(trimmed)
    if (dotM) {
      const col = dotM[3] || dotM[4] || dotM[5]
      if (col && col !== '*') cols.push({ name: col })
      continue
    }
    // t.* → 用内层 FROM 单表展开
    const starM = /^([\w$#]+)\s*\.\s*\*$/.exec(trimmed)
    if (starM && resolveColumns && depth < 4) {
      const t = resolveColumns(starM[1]!)
      if (t) cols.push(...t)
      continue
    }
    // 纯 *：尝试内层 FROM 单表展开
    if (trimmed === '*' && resolveColumns && depth < 4) {
      const inner = singleFromTable(zoned.slice(fromIdx))
      if (inner) {
        const t = resolveColumns(inner.table, inner.schema)
        if (t) {
          cols.push(...t)
          continue
        }
      }
      continue
    }
    // 函数调用 → 函数名
    const fnM = /^([\w$#]+)\s*\(/.exec(trimmed)
    if (fnM) {
      cols.push({ name: fnM[1]!.toLowerCase() === 'count' ? 'count' : fnM[1]! })
      continue
    }
    // 裸标识符
    const idM = /^([\w$#]+)$/.exec(trimmed)
    if (idM) {
      cols.push({ name: idM[1]! })
      continue
    }
    // 兜底：首个标识符
    const first = /^([\w$#]+)/.exec(trimmed)
    if (first) cols.push({ name: first[1]! })
  }
  return cols
}

/** 顶层逗号切分（忽略括号内逗号），返回原文偏移区间 */
function splitTopLevel(text: string): Array<{ start: number; end: number }> {
  const parts: Array<{ start: number; end: number }> = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      parts.push({ start, end: i })
      start = i + 1
    }
  }
  parts.push({ start, end: text.length })
  return parts
}

/** 从 FROM 子句文本中取首个表名（供 SELECT * 展开回退） */
function singleFromTable(fromClause: string): { table: string; schema?: string } | null {
  const m = /\b(?:FROM|JOIN)\s+((?:"[^"]+"|`[^`]+`|[\w$#]+)(?:\s*\.\s*(?:"[^"]+"|`[^`]+`|[\w$#]+))?)/i.exec(fromClause)
  if (!m) return null
  const parts = (m[1] ?? '').split('.').map((p) => p.replace(/["`]/g, '').trim())
  const table = parts[parts.length - 1] ?? ''
  if (!table) return null
  return { table, schema: parts.length > 1 ? parts[parts.length - 2] : undefined }
}

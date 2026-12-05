/**
 * engine.ts — 补全候选生成与排序：模糊匹配、各类上下文的候选组装（Spec DB-E 增强）
 */
import type { CompletionCatalog, CompletionItem, CompletionResponse, DbCompletionInput } from '@backend/contracts/ssh-db'
import {
  currentStatement,
  detectContext,
  extractTableAliases,
  identifierAtCursor
} from './context'
import { parseVirtualTables, type VirtualColumn } from './virtual'
import { fuzzyMatch, makeItem, type ItemPartial } from './rank'

const commonKeywords = 'SELECT FROM WHERE AND OR NOT INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER DROP INDEX VIEW JOIN LEFT RIGHT INNER OUTER ON GROUP BY ORDER ASC DESC LIMIT OFFSET UNION ALL DISTINCT HAVING AS IN BETWEEN LIKE IS NULL TRUE FALSE CASE WHEN THEN ELSE END EXISTS COUNT PRIMARY KEY FOREIGN REFERENCES CONSTRAINT DEFAULT UNIQUE CHECK EXPLAIN BEGIN COMMIT ROLLBACK'.split(' ')

export interface CompletionBuildContext {
  input: DbCompletionInput
  dialect: string
  catalog: CompletionCatalog | null
}

export function buildCompletion({ input, dialect, catalog }: CompletionBuildContext): CompletionResponse {
  const sql = String(input.sql ?? '')
  const cursor = typeof input.cursor === 'number' && Number.isFinite(input.cursor) ? input.cursor : sql.length
  const stmt = currentStatement(sql, cursor)
  const cursorInStmt = Math.max(0, Math.min(cursor - stmt.start, stmt.text.length))
  const { context, qualifier, prefix, target } = detectContext(stmt.text, cursorInStmt)
  const keywords = catalog?.keywords?.length ? catalog.keywords : commonKeywords
  const functions = catalog?.functions ?? []
  const snippets = catalog?.snippets ?? []
  const usage = input.usageBoost ?? catalog?.usageBoost
  const ident = identifierAtCursor(sql, cursor)
  const prefixLower = (prefix || ident.text).toLowerCase().replace(/["`]/g, '')
  const items: CompletionItem[] = []
  const tables = catalog?.tables ?? []

  const quoteIdent = (name: string): string => {
    if (/^[a-z_][a-z0-9_]*$/i.test(name)) return name
    const quote = dialect === 'mysql' || dialect === 'tdengine' ? '`' : '"'
    return quote + name.replaceAll(quote, quote + quote) + quote
  }

  // CTE / 派生表虚拟表（SELECT * / t.* 可借 catalog 展开）
  const resolveCatalogColumns = (table: string, schema?: string): VirtualColumn[] | null => {
    const hit =
      tables.find((t) => t.name.toLowerCase() === table.toLowerCase() && (!schema || !t.schema || t.schema === schema)) ??
      tables.find((t) => t.name.toLowerCase() === table.toLowerCase())
    return hit ? hit.columns.map((c) => ({ name: c.name, type: c.type })) : null
  }
  const virtuals = parseVirtualTables(stmt.text, resolveCatalogColumns)

  /** 别名/表名 → 列（虚拟表优先，catalog 兜底） */
  const resolveColumns = (name: string, schema?: string): VirtualColumn[] | null => {
    const vt = virtuals.get(name.toLowerCase())
    if (vt) return vt.columns
    return resolveCatalogColumns(name, schema)
  }

  /**
   * 统一 push：先对 bare（过滤目标，通常是不带 qualifier 的名字）做模糊匹配，
   * 命中才入列；ranges 平移 offset 后挂到 label 上供前端高亮。
   */
  const push = (partial: ItemPartial, bare?: string, offset = 0): void => {
    const filterTarget = (bare ?? partial.label).toLowerCase().replace(/["`]/g, '')
    const fz = fuzzyMatch(filterTarget, prefixLower)
    if (!fz) return
    const ranges = fz.ranges.length ? fz.ranges.map((i) => i + offset) : undefined
    items.push(makeItem(fz.rank, ranges ? { ...partial, matchRanges: ranges } : partial))
  }

  // qualified：alias. 或 table. → 该表列；库/schema → 子对象；CTE → 其推导列
  if (context === 'qualified' && qualifier) {
    const q = qualifier.toLowerCase().replace(/["`]/g, '')
    const aliases = extractTableAliases(stmt.text)
    const aliasHit = aliases.find((a) => a.alias.toLowerCase() === q || a.table.toLowerCase() === q)
    const tableName = aliasHit?.table ?? q
    const schemaName = aliasHit?.schema
    const qualifiedPrefix = `${aliasHit?.alias ?? q}.`
    // 派生表/CTE 名或真实表列
    const cols = resolveColumns(tableName, schemaName)
    if (cols) {
      for (const col of cols) {
        push(
          {
            label: `${qualifiedPrefix}${quoteIdent(col.name)}`,
            kind: 'column',
            detail: col.type ?? '',
            insertText: quoteIdent(col.name),
            owner: tableName,
            boost: 90,
            usage
          },
          col.name,
          qualifiedPrefix.length
        )
      }
    } else {
      const tableHit =
        tables.find((t) => t.name.toLowerCase() === tableName.toLowerCase() && (!schemaName || !t.schema || t.schema === schemaName)) ??
        tables.find((t) => t.name.toLowerCase() === tableName.toLowerCase())
      if (tableHit) {
        for (const col of tableHit.columns) {
          push(
            {
              label: `${qualifiedPrefix}${quoteIdent(col.name)}`,
              kind: 'column',
              detail: col.type ?? '',
              doc: col.comment,
              insertText: quoteIdent(col.name),
              owner: tableHit.name,
              boost: col.pk ? 90 : 70,
              usage
            },
            col.name,
            qualifiedPrefix.length
          )
        }
      }
    }
    // 库名 / schema 名下的表
    const asDb = catalog?.databases?.find((d) => d.toLowerCase() === q)
    const asSchema = catalog?.schemas?.find((s) => s.toLowerCase() === q)
    if (asDb || asSchema) {
      for (const t of tables) {
        push(
          {
            label: t.name,
            kind: t.type === 'view' ? 'view' : 'table',
            detail: t.schema ?? asDb ?? '',
            insertText: quoteIdent(t.name),
            boost: 80,
            usage
          }
        )
      }
    }
  } else if (context === 'insert_columns' && target) {
    // INSERT INTO t (… → 尚未列出的列
    const cols = resolveColumns(target.table, target.schema) ?? []
    const written = new Set(target.written)
    for (const col of cols) {
      if (written.has(col.name.toLowerCase())) continue
      push(
        {
          label: quoteIdent(col.name),
          kind: 'column',
          detail: `${col.type ?? ''}${col.pk ? ' · PK' : ''}`,
          doc: col.comment,
          insertText: quoteIdent(col.name),
          owner: target.table,
          boost: 92,
          usage
        },
        col.name
      )
    }
  } else if (context === 'insert_table') {
    for (const t of tables) {
      push(
        {
          label: t.schema ? `${t.schema}.${t.name}` : t.name,
          kind: t.type === 'view' ? 'view' : 'table',
          detail: t.comment ?? t.type,
          insertText: quoteIdent(t.name),
          boost: 88,
          usage
        }
      )
    }
  } else if (context === 'update_set' && target) {
    // UPDATE t SET … → 未赋值列
    const cols = resolveColumns(target.table, target.schema) ?? []
    const written = new Set(target.written)
    for (const col of cols) {
      if (written.has(col.name.toLowerCase())) continue
      push(
        {
          label: quoteIdent(col.name),
          kind: 'column',
          detail: `${col.type ?? ''} = `,
          doc: col.comment,
          insertText: `${quoteIdent(col.name)} = `,
          owner: target.table,
          boost: 90,
          usage
        },
        col.name
      )
    }
  } else if (context === 'from_item' || context === 'alias_suggest') {
    if (context === 'alias_suggest') {
      for (const [i, a] of extractTableAliases(stmt.text).entries()) {
        if (!a.alias) continue
        const suggest = `${a.alias[0]}${i + 1}`
        items.push(makeItem(2, { label: suggest, kind: 'alias', detail: a.table, insertText: suggest, boost: 85 }))
      }
      items.push(makeItem(2, { label: 't1', kind: 'alias', insertText: 't1', boost: 40 }))
      items.push(makeItem(2, { label: 'a', kind: 'alias', insertText: 'a', boost: 30 }))
    } else {
      // CTE 优先于真实表（IDEA 行为）
      for (const vt of virtuals.values()) {
        if (vt.kind !== 'cte') continue
        push(
          {
            label: vt.name,
            kind: 'table',
            detail: `CTE · ${vt.columns.length} 列`,
            insertText: vt.name,
            boost: 85,
            usage
          }
        )
      }
      for (const d of catalog?.databases ?? []) {
        push({ label: d, kind: 'database', insertText: quoteIdent(d), boost: 50, usage })
      }
      for (const t of tables) {
        push(
          {
            label: t.schema ? `${t.schema}.${t.name}` : t.name,
            kind: t.type === 'view' ? 'view' : t.type === 'measurement' ? 'measurement' : 'table',
            detail: t.comment ?? t.type,
            insertText: quoteIdent(t.name),
            boost: t.type === 'table' ? 80 : 70,
            usage
          }
        )
      }
    }
  } else {
    // select_list / where / group_order_having / join_on / stmt_start / unknown / insert_table 之外的通用路径
    const aliases = extractTableAliases(stmt.text)
    const useAliasPrefix = context === 'select_list' && aliases.length > 1
    const pushColumns = (boostBase: number): void => {
      const fromTables = aliases
      if (fromTables.length === 0) {
        for (const t of tables) {
          for (const col of t.columns) {
            push(
              {
                label: col.name,
                kind: 'column',
                detail: `${t.name}.${col.type ?? ''}`,
                doc: col.comment,
                insertText: quoteIdent(col.name),
                owner: t.name,
                boost: boostBase + (col.pk ? 10 : 0),
                usage
              },
              col.name
            )
          }
        }
        return
      }
      for (const a of fromTables) {
        const cols = resolveColumns(a.table, a.schema)
        if (!cols) continue
        for (const col of cols) {
          const display = useAliasPrefix ? `${a.alias}.${quoteIdent(col.name)}` : quoteIdent(col.name)
          const prefixLen = useAliasPrefix ? `${a.alias}.`.length : 0
          push(
            {
              label: display,
              kind: 'column',
              detail: `${a.table}${col.type ? ` · ${col.type}` : ''}`,
              doc: col.comment,
              insertText: display,
              owner: a.table,
              boost: boostBase + (col.pk ? 15 : 0) + (aliases.length > 1 ? 5 : 0),
              usage
            },
            col.name,
            prefixLen
          )
        }
      }
    }

    if (context === 'select_list') {
      pushColumns(75)
      push({ label: '*', kind: 'column', detail: '全部列', insertText: '*', boost: 40 })
    } else if (context === 'where' || context === 'join_on' || context === 'group_order_having') {
      pushColumns(80)
    }

    // JOIN ON：同名列 / 后缀关联 / FK → 完整等值条件（IDEA 式一键补全）
    if (context === 'join_on') {
      const beforeAliases = aliases.filter((a) => a.index === undefined || a.index < cursorInStmt)
      if (beforeAliases.length >= 2) {
        const newA = beforeAliases[beforeAliases.length - 1]!
        let pushed = 0
        for (let j = beforeAliases.length - 2; j >= 0 && pushed < 8; j--) {
          const other = beforeAliases[j]!
          const newCols = resolveColumns(newA.table, newA.schema) ?? []
          const otherCols = resolveColumns(other.table, other.schema) ?? []
          const otherByName = new Map(otherCols.map((c) => [c.name.toLowerCase(), c]))
          // FK 元数据（driver 提供时）
          const fkList = tables.find((t) => t.name.toLowerCase() === newA.table.toLowerCase())?.fks ?? []
          for (const fk of fkList) {
            if (fk.refTable.toLowerCase() !== other.table.toLowerCase()) continue
            pushCondition(newA.alias, fk.column, other.alias, fk.refColumn, 96)
            pushed++
          }
          for (const c of newCols) {
            if (pushed >= 8) break
            const cl = c.name.toLowerCase()
            const same = otherByName.get(cl)
            if (same) {
              pushCondition(newA.alias, c.name, other.alias, same.name, 95)
              pushed++
              continue
            }
            // user_id ↔ id 后缀关联
            for (const oc of otherCols) {
              const ocl = oc.name.toLowerCase()
              if (cl.endsWith(`_${ocl}`) || ocl.endsWith(`_${cl}`)) {
                pushCondition(newA.alias, c.name, other.alias, oc.name, 88)
                pushed++
                break
              }
            }
          }
        }
      }
    }

    if (context === 'stmt_start' || context === 'unknown' || context === 'select_list' || context === 'where') {
      for (const fn of functions ?? []) {
        push(
          {
            label: fn.name,
            kind: 'function',
            detail: fn.signature,
            doc: fn.doc,
            insertText: context === 'select_list' || context === 'where' ? `${fn.name}(` : fn.name,
            boost: context === 'select_list' || context === 'where' ? 60 : 50,
            usage
          }
        )
      }
      for (const kw of keywords ?? []) {
        push({
          label: kw,
          kind: 'keyword',
          insertText: kw,
          boost: context === 'stmt_start' ? 30 : 10
        })
      }
      for (const sn of snippets ?? []) {
        const snPrefix = sn.prefix ?? sn.name ?? ''
        const snBody = sn.body ?? sn.sql ?? sn.text ?? ''
        const fz = fuzzyMatch(snPrefix.toLowerCase(), prefixLower)
        const bodyHit = !fz && prefixLower && snBody.toLowerCase().includes(prefixLower)
        if (!fz && !bodyHit) continue
        items.push(
          makeItem(bodyHit ? 1 : fz!.rank, {
            label: snPrefix || snBody.slice(0, 20),
            kind: 'snippet',
            detail: sn.detail ?? sn.label,
            doc: snBody,
            insertText: snBody,
            boost: context === 'stmt_start' ? 70 : 20
          })
        )
      }
    }
  }

  function pushCondition(leftAlias: string, leftCol: string, rightAlias: string, rightCol: string, boost: number): void {
    const label = `${leftAlias}.${quoteIdent(leftCol)} = ${rightAlias}.${quoteIdent(rightCol)}`
    // 条件项对光标前缀（可能是任一侧列名片段）做子序列匹配
    const fz = fuzzyMatch(label.toLowerCase().replace(/["`]/g, ''), prefixLower)
    if (!fz) return
    items.push(
      makeItem(fz.rank, {
        label,
        kind: 'column',
        detail: 'JOIN 条件',
        doc: `${leftAlias}.${leftCol} = ${rightAlias}.${rightCol}`,
        insertText: label,
        boost,
        usage
      })
    )
  }

  // Catalog 未就绪时仍返回关键字+片段（静态回退已在上方关键字路径覆盖）
  const seen = new Set<string>()
  const unique = items.filter((it) => {
    const k = `${it.kind}:${it.label}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  unique.sort((a, b) => (a.sortText < b.sortText ? -1 : a.sortText > b.sortText ? 1 : 0))

  return {
    replace: { from: ident.from, to: ident.to },
    items: unique.slice(0, 200),
    isIncomplete: unique.length > 200
  }
}

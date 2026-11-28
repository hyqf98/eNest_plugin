/**
 * tokenizer.js — 轻量 SQL 语法高亮分词（无 Monaco/CDN）
 */

import { driverEditorDefinition } from './driverDirectory.js'

const SQL_KEYWORDS = [
  'SELECT','FROM','WHERE','INSERT','INTO','VALUES','UPDATE','SET','DELETE','CREATE','TABLE','DATABASE','SCHEMA',
  'DROP','ALTER','TRUNCATE','INDEX','VIEW','JOIN','LEFT','RIGHT','INNER','OUTER','FULL','CROSS','ON','USING','AS',
  'AND','OR','NOT','IN','EXISTS','BETWEEN','LIKE','IS','NULL','TRUE','FALSE','GROUP','BY','ORDER','HAVING','LIMIT',
  'OFFSET','UNION','ALL','DISTINCT','CASE','WHEN','THEN','ELSE','END','ASC','DESC','PRIMARY','KEY','FOREIGN','REFERENCES',
  'CONSTRAINT','DEFAULT','UNIQUE','CHECK','EXPLAIN','GRANT','REVOKE','BEGIN','COMMIT','ROLLBACK','TRANSACTION','IF',
  'WITH','RECURSIVE','OVER','PARTITION','WINDOW','LATERAL','INTERSECT','EXCEPT','FETCH','FIRST','ROWS','ONLY','FOR'
]

const SQL_FUNCTIONS = [
  'COUNT','SUM','AVG','MIN','MAX','COALESCE','NULLIF','ROUND','CAST','SUBSTRING','LENGTH','TRIM','UPPER','LOWER','ABS',
  'FLOOR','CEIL','ROW_NUMBER','RANK','DENSE_RANK','LAG','LEAD'
]

const BUILTIN_SNIPPETS = [
  { trigger: 'sel', insert: 'SELECT * FROM ${table} WHERE 1=1 LIMIT 200;', doc: '基础查询' },
  { trigger: 'ins', insert: 'INSERT INTO ${table} (${cols}) VALUES ();', doc: '插入语句' },
  { trigger: 'upd', insert: 'UPDATE ${table} SET ${col} = ${value} WHERE 1=1;', doc: '更新语句' },
  { trigger: 'del', insert: 'DELETE FROM ${table} WHERE 1=1;', doc: '删除语句' },
  { trigger: 'join', insert: 'JOIN ${table} AS ${alias} ON ${alias}.${col} = ${lhs}', doc: 'JOIN 子句' },
  { trigger: 'count', insert: 'SELECT COUNT(*) AS cnt FROM ${table};', doc: '计数' },
  { trigger: 'show', insert: 'SHOW TABLES;', doc: '列出表' }
]

export function keywordsFor(dialect) {
  return [...SQL_KEYWORDS, ...(driverEditorDefinition(dialect)?.keywords || [])]
}

export function functionsFor(dialect) {
  return [...SQL_FUNCTIONS, ...(driverEditorDefinition(dialect)?.functions || []).map(fn => fn.name)]
}

export function snippets() {
  return BUILTIN_SNIPPETS
}

const SQL_VOCABULARY = { keywords: new Set(SQL_KEYWORDS), functions: new Set(SQL_FUNCTIONS) }
const editorVocabularies = new WeakMap()
function sqlVocabulary(dialect) {
  const definition = driverEditorDefinition(dialect)
  if (!definition) return SQL_VOCABULARY
  if (!editorVocabularies.has(definition)) editorVocabularies.set(definition, {
    keywords: new Set(keywordsFor(dialect).map(keyword => keyword.toUpperCase())),
    functions: new Set(functionsFor(dialect).map(name => name.toUpperCase()))
  })
  return editorVocabularies.get(definition)
}

/** 分词：[{ type, value }] type: kw|fn|string|comment|number|ident|op|punct */
export function tokenize(sql, dialect = 'sql') {
  const out = []
  if (!sql) return out
  const { keywords, functions } = sqlVocabulary(dialect)
  const n = sql.length
  let i = 0
  let line = 1
  while (i < n) {
    const ch = sql[i]
    const start = i
    // whitespace
    if (ch === '\n') {
      out.push({ type: 'ws', value: ch, line })
      line++
      i++
      continue
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++
      while (i < n && ' \t\r'.includes(sql[i])) i++
      out.push({ type: 'ws', value: sql.slice(start, i), line })
      continue
    }
    // line comment
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2
      while (i < n && sql[i] !== '\n') i++
      out.push({ type: 'comment', value: sql.slice(start, i), line })
      continue
    }
    // block comment
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] === '\n') line++
        i++
      }
      i = Math.min(n, i + 2)
      out.push({ type: 'comment', value: sql.slice(start, i), line })
      continue
    }
    // strings
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < n) {
        if (sql[i] === '\\' && i + 1 < n) {
          i += 2
          continue
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2
            continue
          }
          i++
          break
        }
        if (sql[i] === '\n') line++
        i++
      }
      const type = quote === '`' || quote === '"' ? 'identq' : 'string'
      out.push({ type, value: sql.slice(start, i), line })
      continue
    }
    // number
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] || ''))) {
      i++
      while (i < n && /[0-9._eE+-]/.test(sql[i])) {
        if ((sql[i] === '+' || sql[i] === '-') && !/[eE]/.test(sql[i - 1])) break
        i++
      }
      out.push({ type: 'number', value: sql.slice(start, i), line })
      continue
    }
    // identifier / keyword
    if (/[A-Za-z_$\u4e00-\u9fff]/.test(ch)) {
      i++
      while (i < n && /[A-Za-z0-9_$\u4e00-\u9fff]/.test(sql[i])) i++
      const word = sql.slice(start, i)
      const up = word.toUpperCase()
      let type = 'ident'
      if (keywords.has(up)) type = 'kw'
      else if (functions.has(up)) type = 'fn'
      // function call heuristic
      if (type === 'ident' && sql[i] === '(') type = 'fn'
      out.push({ type, value: word, line })
      continue
    }
    // operators / punct
    const two = sql.slice(i, i + 2)
    if (['<=', '>=', '<>', '!=', '||', '&&', '::'].includes(two)) {
      out.push({ type: 'op', value: two, line })
      i += 2
      continue
    }
    if ('+-*/%=<>!|&'.includes(ch)) {
      out.push({ type: 'op', value: ch, line })
      i++
      continue
    }
    out.push({ type: 'punct', value: ch, line })
    i++
  }
  return out
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function highlightJsonHtml(text) {
  let html = '', offset = 0
  for (const match of text.matchAll(/"(?:\\[^\r\n]|[^"\\\r\n])*"?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    const token = match[0]
    const className = token.startsWith('"') ? 'tok-str' : /^[-\d]/.test(token) ? 'tok-num' : 'tok-kw'
    html += escapeHtml(text.slice(offset, match.index)) + `<span class="${className}">${escapeHtml(token)}</span>`
    offset = match.index + token.length
  }
  return html + escapeHtml(text.slice(offset))
}

export function highlightHtml(sql, dialect = 'sql') {
  const tokens = tokenize(sql, dialect)
  let html = ''
  for (const t of tokens) {
    const esc = escapeHtml(t.value)
    switch (t.type) {
      case 'ws':
        html += esc
        break
      case 'kw':
        html += `<span class="tok-kw">${esc}</span>`
        break
      case 'fn':
        html += `<span class="tok-fn">${esc}</span>`
        break
      case 'string':
        html += `<span class="tok-str">${esc}</span>`
        break
      case 'comment':
        html += `<span class="tok-cmt">${esc}</span>`
        break
      case 'number':
        html += `<span class="tok-num">${esc}</span>`
        break
      case 'identq':
        html += `<span class="tok-identq">${esc}</span>`
        break
      case 'op':
        html += `<span class="tok-op">${esc}</span>`
        break
      case 'punct':
        html += esc
        break
      default:
        html += esc
    }
  }
  return html
}

/** 剥离字符串/注释后的文本（用于语句切分与别名解析） */
export function stripStringsAndComments(sql) {
  let out = ''
  const n = sql.length
  let i = 0
  while (i < n) {
    const ch = sql[i]
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++
      continue
    }
    if (ch === '#') {
      while (i < n && sql[i] !== '\n') i++
      continue
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++
      i = Math.min(n, i + 2)
      out += ' '
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      while (i < n) {
        if (sql[i] === '\\' && i + 1 < n) {
          i += 2
          continue
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      out += quote === '`' ? '``' : "''"
      continue
    }
    out += ch
    i++
  }
  return out
}

/** 切分语句，识别字符串/注释内分号；返回 [{ sql, start, end }] */
export function splitStatements(sql) {
  const stmts = []
  if (!sql) return stmts
  const n = sql.length
  let i = 0
  let start = 0
  let inSingle = false
  let inDouble = false
  let inBack = false
  let inLine = false
  let inBlock = false
  const push = (end) => {
    const raw = sql.slice(start, end)
    if (raw.trim()) stmts.push({ sql: raw, start, end })
  }
  while (i < n) {
    const ch = sql[i]
    if (inLine) {
      if (ch === '\n') inLine = false
      i++
      continue
    }
    if (inBlock) {
      if (ch === '*' && sql[i + 1] === '/') {
        inBlock = false
        i += 2
        continue
      }
      i++
      continue
    }
    if (!inSingle && !inDouble && !inBack) {
      if (ch === '-' && sql[i + 1] === '-') {
        inLine = true
        i += 2
        continue
      }
      if (ch === '#') {
        inLine = true
        i++
        continue
      }
      if (ch === '/' && sql[i + 1] === '*') {
        inBlock = true
        i += 2
        continue
      }
      if (ch === ';') {
        push(i + 1)
        start = i + 1
        i++
        continue
      }
    }
    if (!inDouble && !inBack && ch === "'") {
      inSingle = !inSingle
      i++
      continue
    }
    if (!inSingle && !inBack && ch === '"') {
      inDouble = !inDouble
      i++
      continue
    }
    if (!inSingle && !inDouble && ch === '`') {
      inBack = !inBack
      i++
      continue
    }
    i++
  }
  push(n)
  return stmts
}

export function statementAtCursor(sql, cursor) {
  const list = splitStatements(sql)
  if (!list.length) return { sql: '', start: 0, end: 0 }
  for (const s of list) {
    if (cursor >= s.start && cursor <= s.end) return s
  }
  return cursor >= sql.length ? list[list.length - 1] : list[0]
}

/** 解析 FROM/JOIN 表别名（P0） */
export function parseAliases(stmtSql) {
  const bare = stripStringsAndComments(stmtSql || '')
  const aliases = new Map() // aliasLower -> table
  const tables = [] // { name, alias, schema? }
  const re =
    /\b(?:from|join)\s+(`?[A-Za-z0-9_$\u4e00-\u9fff]+`?(?:\s*\.\s*`?[A-Za-z0-9_$\u4e00-\u9fff]+`?)?)(?:\s+(?:as\s+)?(`?[A-Za-z0-9_$\u4e00-\u9fff]+`?))?/gi
  let m
  while ((m = re.exec(bare))) {
    let rawTable = m[1].replace(/\s+/g, '').replace(/`/g, '')
    let schema
    let name = rawTable
    if (rawTable.includes('.')) {
      const parts = rawTable.split('.')
      schema = parts[0]
      name = parts[1]
    }
    let alias = m[2] ? m[2].replace(/`/g, '') : null
    // "FROM t alias" 时，alias 可能是关键字误吞
    if (alias && /^(where|join|left|right|inner|outer|cross|full|on|group|order|limit|having|union|set|values)$/i.test(alias)) {
      alias = null
    }
    const rec = { name, alias, schema }
    tables.push(rec)
    const key = (alias || name).toLowerCase()
    aliases.set(key, rec)
  }
  return { aliases, tables }
}

/** 危险 SQL 检测（DB-D3.8） */
export function detectDangerousSql(sql) {
  const bare = stripStringsAndComments(sql || '').trim()
  if (!bare) return null
  const upper = bare.toUpperCase()
  if (/\b(DROP|TRUNCATE)\b/.test(upper)) {
    return { level: 'danger', reason: '包含 DROP/TRUNCATE' }
  }
  if (/\bALTER\b/.test(upper)) {
    return { level: 'warn', reason: '包含 ALTER' }
  }
  if (/\bUPDATE\b[\s\S]*\bSET\b/i.test(bare) && !/\bWHERE\b/i.test(bare)) {
    return { level: 'danger', reason: '无 WHERE 的 UPDATE' }
  }
  if (/\bDELETE\s+FROM\b/i.test(bare) && !/\bWHERE\b/i.test(bare)) {
    return { level: 'danger', reason: '无 WHERE 的 DELETE' }
  }
  return null
}

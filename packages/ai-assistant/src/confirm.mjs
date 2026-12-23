/**
 * confirm.mjs — 写操作判定 + 参数摘要（A2UI 版只保留纯逻辑）
 * SQL 只对明确的只读脚本跳过确认；最终执行权限仍由数据库后端校验。
 * isWriteCall/summarizeArgs 供 agent 循环、确认卡和工具行渲染共用。
 */

import { getOptions } from './assistant.mjs'

/* SQL 解析与脱敏由业务插件经 createAiAssistant({ confirm }) 注入（原 executionParser.js 的
 * planSqlScript / maskSql）；没有确认需求的插件传 null，此时不走 db_query 分支。 */
const planSqlScript = (source, dialect, options) => getOptions().confirm.plan(source, dialect, options)
const maskSql = (source, dialect, keepIdentifiers) => getOptions().confirm.mask(source, dialect, keepIdentifiers)

const READ_START = /^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|VALUES|PRAGMA)\b/i
const WRITE_WORD = /\b(INSERT|UPDATE|DELETE|REPLACE|MERGE|UPSERT|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|CALL|EXEC|EXECUTE|COPY|LOAD|ATTACH|DETACH|VACUUM|INTO|LOCK|UNLOCK|NEXTVAL|SETVAL|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND|PG_RELOAD_CONF|PG_ROTATE_LOGFILE|PG_LOG_BACKEND_MEMORY_CONTEXTS|PG_NOTIFY|DBLINK_EXEC|LO_IMPORT|LO_EXPORT|PG_READ_FILE|PG_WRITE_FILE|SYS_EXEC|SYS_EVAL|GET_LOCK|RELEASE_LOCK)\b/i
const READ_PRAGMA = /^PRAGMA\s+(?:\w+\.)?(table_info|table_xinfo|index_list|index_info|index_xinfo|foreign_key_list|database_list|page_count|page_size|freelist_count|compile_options|integrity_check|quick_check)\b/i

/** 是否为写操作（需要用户确认） */
export function isWriteCall(name, args, dialect) {
  const id = String(name || '')
  if (id === 'db_connection_delete') return true
  if (id === 'db_apply_changes') return true
  if (id === 'db_import_csv' && args?.run === true) return true
  if (id === 'db_query') {
    const sql = String(args?.sql || '')
    try {
      const statements = planSqlScript(sql, dialect).filter((unit) => unit.kind !== 'directive')
      if (!statements.length) return false
      return statements.some((unit) => {
        if (unit.error) return true
        const words = maskSql(unit.sql, dialect, true).trim()
        const commands = maskSql(unit.sql, dialect).split(';').map((part) => part.trim()).filter(Boolean)
        return commands.some((command) => !READ_START.test(command)) || WRITE_WORD.test(words) || (/^PRAGMA\b/i.test(words) && !READ_PRAGMA.test(words))
      })
    } catch {
      return true
    }
  }
  return false
}

export function approvalTitle(name) {
  return ({ db_query: '执行数据库命令', db_apply_changes: '提交数据变更', db_import_csv: '导入 CSV', db_connection_delete: '删除已保存的连接' })[name] || '执行写操作'
}

/** 参数一句话摘要（确认卡与工具树行共用） */
export function summarizeArgs(name, args) {
  const id = String(name || '')
  const a = args && typeof args === 'object' ? args : {}
  const short = (v, n = 80) => String(v ?? '').replace(/\s+/g, ' ').slice(0, n)
  if (id === 'db_query') return short(a.sql, 100)
  if (id === 'db_apply_changes') {
    const changes = Array.isArray(a.changes) ? a.changes : []
    const counts = {}
    for (const c of changes) counts[c?.type] = (counts[c?.type] || 0) + 1
    const parts = Object.entries(counts).map(([type, n]) => `${type} ${n}`)
    const table = changes[0]?.table?.table || changes[0]?.table || ''
    return `${table ? `${table} · ` : ''}${parts.join(' / ') || '无变更'}`
  }
  if (id === 'db_import_csv') {
    const table = typeof a.table === 'string' ? a.table : a.table?.table || ''
    return `${table} · ${a.run === true ? '执行导入' : '预览'}`
  }
  if (id === 'db_schema_tree' || id === 'db_schema_describe' || id === 'db_schema_ddl') {
    return short(a.table || a.filter || a.parent || '', 60)
  }
  if (id === 'db_connection_delete') return short(a.connectionId, 60)
  if (id === 'db_connection_open' || id === 'db_connection_test') return short(a.connectionId, 60)
  try { return short(JSON.stringify(a), 60) } catch { return '' }
}

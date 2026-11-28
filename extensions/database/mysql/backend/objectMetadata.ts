import type { DbObjectDetail, DbObjectScope } from '@backend/contracts/db-workbench'
import type { SchemaObject } from '@backend/contracts/ssh-db'
import type { DbDriver, DriverHandle } from '@backend/drivers'
import { quoteIdentifier } from '@backend/queryPolicy'

const routines = new Set<SchemaObject['type']>(['procedure', 'function'])

function invocation(type: string, name: string, parameters: NonNullable<DbObjectDetail['parameters']>): string {
  const lines = ['仅生成调用草稿，不会自动执行。', '过程和函数可能写入数据或产生外部副作用；先检查定义、参数、连接和事务。', '填写所有 <…> 占位符并逐行取消注释后，再由你决定执行。', '']
  const outputs: string[] = []
  const bindings = parameters.filter(parameter => parameter.position !== 0).sort((left, right) => left.position - right.position).map((parameter, index) => {
    const direction = parameter.mode.toUpperCase(), label = (parameter.name || `参数${index + 1}`).replace(/[\r\n]/g, ' '), dataType = parameter.dataType.replace(/[\r\n]/g, ' ')
    if (type === 'procedure' && ['OUT', 'INOUT'].includes(direction)) {
      const variable = `@enest_arg_${index + 1}`
      lines.push(`SET ${variable} = ${direction === 'OUT' ? 'NULL' : `<${label}: ${dataType}>`};  /* ${direction} ${label} */`)
      outputs.push(variable)
      return variable
    }
    return `<${label}: ${dataType}>`
  })
  lines.push(type === 'procedure' ? `CALL ${name}(${bindings.join(', ')});` : `SELECT ${name}(${bindings.join(', ')}) AS result;`)
  if (outputs.length) lines.push(`SELECT ${outputs.join(', ')};`)
  return lines.flatMap(line => line.split(/\r?\n/)).map(line => `-- ${line}`).join('\n')
}

export function attachObjectMetadata(driver: DbDriver): void {
  async function query(handle: DriverHandle, sql: string, signal: AbortSignal, params?: unknown[]) {
    signal.throwIfAborted()
    const result = await driver.execute(handle, sql, { params, signal, maxRows: 1001 })
    const rows = result.rows.map(row => Object.fromEntries(result.columns.map((column, index) => [column.name.toLowerCase(), row[index]])))
    return { rows, truncated: !!result.truncated }
  }

  driver.listObjects = async (handle, scope: DbObjectScope, signal) => {
    const { database, type } = scope
    if (!database) throw new Error('请先选择数据库，再读取此类对象')
    let sql: string
    const params = [database]
    if (routines.has(type)) {
      sql = 'SELECT ROUTINE_NAME AS name, ROUTINE_COMMENT AS comment FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = ? ORDER BY ROUTINE_NAME LIMIT 1001'
      params.push(type.toUpperCase())
    } else if (type === 'trigger') sql = 'SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS related_table FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME LIMIT 1001'
    else if (type === 'event') sql = 'SELECT EVENT_NAME AS name, STATUS AS status FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME LIMIT 1001'
    else throw new Error('此对象分组不支持独立元数据查询')
    const result = await query(handle, sql, signal, params)
    const nodes: SchemaObject[] = result.rows.slice(0, 1000).map(row => ({ name: String(row.name), type, database, comment: String(row.comment || row.related_table || row.status || '') }))
    if (result.truncated || result.rows.length > 1000) nodes.push({ name: '仅显示前 1000 个对象', type: 'notice', comment: '请在查询文档中按名称筛选系统目录' })
    return nodes
  }

  driver.describeObject = async (handle, object, signal) => {
    const { database, name, type } = object
    if (!database) throw new Error('对象缺少数据库名称，请从连接树重新打开')
    let sql: string, properties: string[][]
    const params = [database, name]
    if (routines.has(type)) {
      sql = 'SELECT ROUTINE_DEFINITION AS definition, DATA_TYPE AS return_type, IS_DETERMINISTIC AS deterministic, SQL_DATA_ACCESS AS data_access, SECURITY_TYPE AS security, DEFINER AS definer, CREATED AS created, LAST_ALTERED AS altered, ROUTINE_COMMENT AS comment FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_NAME = ? AND ROUTINE_TYPE = ?'
      params.push(type.toUpperCase())
      properties = [['return_type', '返回类型'], ['deterministic', '确定性'], ['data_access', '数据访问'], ['security', '安全上下文'], ['definer', '定义者'], ['created', '创建时间'], ['altered', '修改时间'], ['comment', '备注']]
    } else if (type === 'trigger') {
      sql = 'SELECT ACTION_STATEMENT AS definition, EVENT_OBJECT_TABLE AS related_table, EVENT_MANIPULATION AS manipulation, ACTION_TIMING AS timing, ACTION_ORIENTATION AS orientation, DEFINER AS definer, SQL_MODE AS sql_mode FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? AND TRIGGER_NAME = ?'
      properties = [['related_table', '关联表'], ['manipulation', '触发事件'], ['timing', '触发时机'], ['orientation', '执行粒度'], ['definer', '定义者'], ['sql_mode', 'SQL 模式']]
    } else if (type === 'event') {
      sql = 'SELECT EVENT_DEFINITION AS definition, EVENT_TYPE AS event_type, EXECUTE_AT AS execute_at, INTERVAL_VALUE AS interval_value, INTERVAL_FIELD AS interval_field, STARTS AS starts, ENDS AS ends, STATUS AS status, ON_COMPLETION AS on_completion, TIME_ZONE AS time_zone, DEFINER AS definer, LAST_EXECUTED AS last_executed, EVENT_COMMENT AS comment FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? AND EVENT_NAME = ?'
      properties = [['event_type', '计划类型'], ['execute_at', '执行时间'], ['interval_value', '间隔'], ['interval_field', '间隔单位'], ['starts', '开始时间'], ['ends', '结束时间'], ['status', '状态'], ['on_completion', '完成后保留'], ['time_zone', '时区'], ['definer', '定义者'], ['last_executed', '上次执行'], ['comment', '备注']]
    } else if (type === 'view') {
      sql = 'SELECT VIEW_DEFINITION AS definition, CHECK_OPTION AS check_option, IS_UPDATABLE AS is_updatable, SECURITY_TYPE AS security, DEFINER AS definer, CHARACTER_SET_CLIENT AS character_set, COLLATION_CONNECTION AS collation FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?'
      properties = [['check_option', '检查选项'], ['is_updatable', '服务器可更新标记'], ['security', '安全上下文'], ['definer', '定义者'], ['character_set', '字符集'], ['collation', '排序规则']]
    } else throw new Error('此对象类型没有扩展详情')
    const qualified = [database, name].map(part => quoteIdentifier(part, 'mysql')).join('.')
    const found = (await query(handle, sql, signal, params)).rows[0]
    if (!found) return { state: 'unavailable', reason: '服务器未返回此对象。对象可能已删除，或当前账号没有查看权限。' }
    const reasons: string[] = [], detail: DbObjectDetail = { state: 'available',
      properties: properties.filter(([key]) => type !== 'procedure' || key !== 'return_type').map(([key, label]) => [label!, found[key!]]),
      definition: String(found.definition || ''), definitionLabel: type === 'view' ? '视图查询（服务器原文）' : '定义主体（服务器原文）' }
    if (routines.has(type)) {
      try {
        const values = await query(handle, 'SELECT ORDINAL_POSITION AS position, PARAMETER_MODE AS mode, PARAMETER_NAME AS name, DTD_IDENTIFIER AS data_type FROM information_schema.PARAMETERS WHERE SPECIFIC_SCHEMA = ? AND SPECIFIC_NAME = ? AND ROUTINE_TYPE = ? ORDER BY ORDINAL_POSITION LIMIT 1001', signal, params)
        detail.parameters = values.rows.slice(0, 1000).map(row => ({ position: Number(row.position), name: String(row.name || (Number(row.position) === 0 ? '返回值' : '')), mode: String(row.mode || (Number(row.position) === 0 ? 'RETURN' : 'IN')), dataType: String(row.data_type || '未返回') }))
        detail.parametersKnown = !values.truncated && values.rows.length <= 1000
        if (detail.parametersKnown) detail.invocationTemplate = invocation(type, qualified, detail.parameters)
        else reasons.push('参数列表超出读取上限，不生成调用模板。')
      } catch (error) { detail.parametersKnown = false; reasons.push(`参数未读取：${(error as Error).message}`) }
    }
    if (type === 'view') {
      try { signal.throwIfAborted(); detail.columns = (await driver.describeTable(handle, object, name)).columns } catch (error) { reasons.push(`字段未读取：${(error as Error).message}`) }
      reasons.push('视图数据在此工作台中按只读方式浏览，不能使用表结构设计。')
    }
    try {
      const row = (await query(handle, `SHOW CREATE ${type.toUpperCase()} ${qualified}`, signal)).rows[0] || {}
      const text = row[`create ${type}`] || row['sql original statement']
      if (typeof text === 'string' && text.trim()) { detail.definition = text; detail.definitionLabel = '创建定义（服务器原文）' }
    } catch (error) { reasons.push(`完整创建定义未读取：${(error as Error).message}`) }
    if (!detail.definition) reasons.push('服务器未公开定义，当前账号可能缺少 SHOW VIEW / SHOW ROUTINE 等查看权限。')
    detail.reason = reasons.join('\n')
    return detail
  }
}

/**
 * dbSchema.ts — 元数据通道：schema 树、表描述/DDL、键扫描、对象目录与驱动视图
 */
import type { DbSchemaTreeInput, SchemaObject, TableDetail } from '@backend/contracts/ssh-db'
import { driverDescriptors } from '@backend/driverRuntime'
import type { DbKeyScanInput, DbKeyScanResult, DbObjectDetail, DbObjectScope } from '@backend/contracts/db-workbench'
import { normalizeLimit } from '@backend/queryPolicy'
import { inSession, requireSession, sessions } from './dbSessionCore'

export async function dbScanKeys(pluginId: string, input: DbKeyScanInput): Promise<DbKeyScanResult> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver
  if (!driver.scanKeys) throw new Error('This driver does not provide key scanning')
  for (const value of [input.cursor, input.match]) if (value !== undefined && (typeof value !== 'string' || value.length > 1024)) throw new Error('Invalid key scan cursor or pattern')
  return inSession(session, 'key scanning', () => driver.scanKeys!(session.handle, { cursor: input.cursor, match: input.match, count: normalizeLimit(input.count, true) },
    AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(5000)])))
}

export async function dbObjectsList(pluginId: string, input: DbObjectScope & { sessionKey: string }): Promise<SchemaObject[]> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver
  if (!driver.listObjects) throw new Error('This driver does not provide a named object catalog')
  return inSession(session, 'object catalog', () => driver.listObjects!(session.handle, input, AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(8000)])))
}

export async function dbObjectDetails(pluginId: string, input: DbObjectScope & { sessionKey: string; name: string }): Promise<DbObjectDetail> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver
  if (!driver.describeObject) throw new Error('This driver does not provide extended object metadata')
  if (typeof input.name !== 'string' || !input.name || input.name.length > 256 || input.name.includes('\0')) throw new Error('Invalid object name')
  return inSession(session, 'extended object metadata', () => driver.describeObject!(session.handle, input, AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(8000)])))
}

async function schemaTree(
  pluginId: string,
  input: DbSchemaTreeInput & { node?: { type?: string; database?: string; schema?: string; table?: string } }
): Promise<SchemaObject[]> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  // 兼容插件传 node.type 作为 parent
  const parent =
    input.parent ??
    (input.node?.type === 'root' || !input.node?.type
      ? 'root'
      : ['table','view','collection','key','measurement','supertable'].includes(input.node.type)
        ? 'table'
        : input.node.type)
  const scope = {
    database: input.database ?? input.node?.database ?? s.config.database,
    schema: input.schema ?? input.node?.schema ?? s.config.options?.schema
  }
  const filter = input.filter?.toLowerCase()

  if (!parent || parent === 'root') {
    // 连接层：库列表 +（无 schemas 的驱动直接表）
    const databases = await driver.listDatabases(s.handle)
    const dbName = (d: string | { name?: string; comment?: string }) => typeof d === 'string' ? d : String(d?.name || '')
    const dbComment = (d: string | { name?: string; comment?: string }) => typeof d === 'object' && d && typeof d.comment === 'string' ? d.comment : undefined
    if (!driver.capabilities.schemas && databases.length <= 1) {
      const tables = await driver.listTables(s.handle, scope)
      const filtered = filter ? tables.filter((t) => t.name.toLowerCase().includes(filter)) : tables
      const first = databases[0]
      return [
        {
          name: first ? dbName(first) : scope.database ?? 'main',
          type: 'database',
          comment: first ? dbComment(first) : undefined,
          children: filtered
        }
      ]
    }
    return databases
      .filter((d) => !filter || dbName(d).toLowerCase().includes(filter))
      .map((d) => ({ name: dbName(d), type: 'database' as const, database: dbName(d), comment: dbComment(d) }))
  }

  if (parent === 'database') {
    if (driver.capabilities.schemas) {
      const schemas = await driver.listSchemas(s.handle, scope.database)
      return schemas
        .filter((sc) => !filter || sc.toLowerCase().includes(filter))
        .map((sc) => ({ name: sc, type: 'schema' as const, schema: sc, database: scope.database }))
    }
    const tables = await driver.listTables(s.handle, scope)
    const filtered = filter ? tables.filter((t) => t.name.toLowerCase().includes(filter)) : tables
    return filtered
  }

  if (parent === 'schema') {
    const tables = await driver.listTables(s.handle, scope)
    const filtered = filter ? tables.filter((t) => t.name.toLowerCase().includes(filter)) : tables
    return filtered
  }

  const tableName = input.table ?? input.node?.table
  if (['table','view','collection','key','measurement','supertable'].includes(parent) && tableName) {
    const detail = await driver.describeTable(s.handle, scope, tableName)
    return detail.columns
      .filter((c) => !filter || c.name.toLowerCase().includes(filter))
      .map((c) => ({
        name: c.name,
        type: 'column' as const,
        schema: scope.schema,
        database: scope.database,
        column: c
      }))
  }

  return []
}

export async function dbSchemaTree(pluginId: string, input: DbSchemaTreeInput): Promise<SchemaObject[]> {
  return inSession(requireSession(pluginId, input.sessionKey), 'schema discovery', () => schemaTree(pluginId, input))
}

export async function dbSchemaDescribe(
  pluginId: string,
  input: { sessionKey: string; database?: string; schema?: string; table: string }
): Promise<TableDetail> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  return inSession(s, 'object metadata', () => driver.describeTable(s.handle, { database: input.database, schema: input.schema }, input.table))
}

export async function dbSchemaDdl(
  pluginId: string,
  input: { sessionKey: string; database?: string; schema?: string; table: string }
): Promise<string> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  if (!driver.getDdl) throw new Error(`driver ${s.driverId} does not support ddl`)
  return inSession(s, 'DDL inspection', () => driver.getDdl!(s.handle, { database: input.database, schema: input.schema }, input.table))
}

export const dbDialectsList = driverDescriptors

export async function dbReleaseView(viewToken: string): Promise<void> {
  await Promise.allSettled([...sessions.values()].map(session => session.driver.releaseView?.(session.handle, viewToken)))
}

export async function dbInvokeView(pluginId: string, request: {
  sessionKey: string; driverId: string; viewId: string; viewToken: string; operation: string; input: unknown;
  authorize(write: boolean): Promise<void>;
}): Promise<unknown> {
  const session = requireSession(pluginId, request.sessionKey)
  if (session.driverId !== request.driverId || !session.driver.invokeView) throw new Error('数据库会话与页面扩展不匹配')
  const write = session.driver.isViewWrite?.(request.viewId, request.operation)
  if (typeof write !== 'boolean') throw new Error('扩展页面未声明此操作')
  if (write && session.readOnly) throw new Error('只读连接不允许此操作')
  await request.authorize(write)
  if (requireSession(pluginId, request.sessionKey) !== session) throw new Error('数据库会话已更新，请重开页面')
  return inSession(session, 'driver view', () => session.driver.invokeView!(session.handle, request.viewId, request.operation, request.input,
    AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(10_000)]), request.viewToken))
}

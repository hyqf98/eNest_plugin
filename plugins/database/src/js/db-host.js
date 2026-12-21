/**
 * db-host.js — 宿主 db.* 调用层：SQLite 文件句柄授权、DbHost（open/close/test/执行/事务/浏览/结构/DDL/驱动目录）、
 * 连接配置 → 宿主输入的归一化与会话键。从 api.js 按职责拆出；api.js 仍 re-export 这些名字以保持现有 import 不变。
 */
import { api, hostCall, hostLag, toast } from './host-bridge.js'
import { driverDescriptor, driverOptions } from './driverDirectory.js'

/* ── db.* Host API（Spec DB-K）── */

const runtimeFileHandles = new Set()
const connectionFileHandles = new Map()
export function acceptDatabaseFileHandle(handle) { if (handle && typeof handle.id === 'string') runtimeFileHandles.add(handle.id) }
async function authorizeDatabaseFile(input) {
  const config = input.config || input
  if (config.driver !== 'sqlite' || config.database === ':memory:') return input
  if (!driverDescriptor(config.driver)) throw new Error('SQLite 驱动不可用，请在驱动市场安装或启用后重试。')
  const scope = `${config.connectionId || ''}:${!!config.readOnly}`
  const cached = connectionFileHandles.get(scope)
  const handleId = runtimeFileHandles.has(config.fileHandleId) ? config.fileHandleId : cached
  if (runtimeFileHandles.has(handleId)) {
    config.fileHandleId = handleId
    return input
  }
  await toast('请选择并授权此连接使用的数据库文件')
  const picked = await DbHost.pickSqliteFile({ readOnly: !!config.readOnly })
  if (!picked) throw new Error('已取消数据库文件授权')
  config.fileHandleId = picked.id
  connectionFileHandles.set(scope, picked.id)
  return input
}

export const DbHost = {
  supportsWorkbench() { return typeof api?.db?.workbench === 'function' },
  workbench(action, input) { return hostCall('db.workbench', [{ action, input }]) },
  inspect(input) { return DbHost.workbench('inspect', input) },
  transaction(input) { return DbHost.workbench('transaction', input) },
  compare(input) { return DbHost.workbench('compare', input) },
  compareStructure(input) { return DbHost.workbench('compare.structure', input) },
  browse(input) { return DbHost.workbench('browse', input) },
  dialectsList() {
    return DbHost.workbench('drivers.list')
  },
  async test(input) {
    return hostCall('db.test', [await authorizeDatabaseFile(input)])
  },
  async open(input) {
    // 宿主接受 { config, sessionKey } 或扁平 config
    return hostCall('db.open', [await authorizeDatabaseFile(input)])
  },
  close(sessionKey) {
    return hostCall('db.close', [typeof sessionKey === 'string' ? sessionKey : sessionKey?.sessionKey])
  },
  listSessions() {
    return hostCall('db.listSessions', [])
  },
  async pickSqliteFile(options = {}) {
    const handle = await hostCall('db.pickSqliteFile', [options])
    acceptDatabaseFileHandle(handle)
    return handle
  },
  pickImportFile() {
    return hostCall('db.pickImportFile', [])
  },
  execute(req) {
    if (DbHost.supportsWorkbench()) return DbHost.workbench('execute', req).then((value) => value.results)
    return hostCall('db.execute', [req])
  },
  explain(req) {
    return hostCall('db.explain', [{ sessionKey: req?.sessionKey, sql: req?.sql ?? '' }])
  },
  cancel(req) {
    if (DbHost.supportsWorkbench()) return DbHost.workbench('cancel', typeof req === 'string' ? { sessionKey: req } : req)
    const sid = typeof req === 'string' ? req : req?.sessionKey
    return hostCall('db.cancel', [sid ?? req])
  },
  /** Spec：方法名 completion.suggest；preload 同时暴露函数形 */
  completion(req) {
    return hostCall('db.completion.suggest', [req]).catch((e) => {
      if (e?.code === 'HOST_LAG' || e?.code === 'NO_API') {
        try {
          const fn = api?.db?.completion
          if (typeof fn === 'function') return fn.call(api.db, req)
          const suggest = api?.db?.completion?.suggest
          if (typeof suggest === 'function') return suggest.call(api.db.completion, req)
        } catch {
          /* fallthrough */
        }
      }
      throw e
    })
  },
  applyChanges(req) {
    return hostCall('db.applyChanges', [req])
  },
  importPreview(req) {
    return hostCall('db.importPreview', [req])
  },
  importRun(req) {
    return hostCall('db.importRun', [req])
  },
  schema: {
    tree(req) {
      return hostCall('db.schema.tree', [req])
    },
    async databases(req) {
      const t = await DbHost.schema.tree({ ...req, parent: 'root', node: { type: 'root' } })
      return Array.isArray(t) ? t.filter((n) => n?.type === 'database' || n?.name) : []
    },
    async schemas(req) {
      return DbHost.schema.tree({ ...req, parent: 'database', node: { type: 'database' } })
    },
    async tables(req) {
      const parent = req?.parent || (req?.schema ? 'schema' : 'database')
      return DbHost.schema.tree({ ...req, parent, node: { type: parent } })
    },
    async columns(req) {
      return DbHost.schema.tree({
        ...req,
        parent: 'table',
        node: { type: 'table', table: req?.table || req?.name }
      })
    },
    describe(req) {
      return hostCall('db.schema.describe', [req])
    },
    async tableDetail(req) {
      // 优先 describe；失败则用 tree 列信息
      try {
        return await hostCall('db.schema.describe', [req])
      } catch (e) {
        if (hostLag(e)) throw e
        const cols = await DbHost.schema.columns(req)
        return {
          name: req?.table || req?.name,
          columns: Array.isArray(cols)
            ? cols.map((c) => ({
                name: c.name || c.label,
                type: c.type || c.dataType,
                comment: c.comment,
                pk: c.pk || c.primaryKey,
                primaryKey: c.primaryKey || c.pk
              }))
            : []
        }
      }
    },
    ddl(req) {
      return hostCall('db.schema.ddl', [req])
    }
  }
}

/** 组装连接入参（密钥只传 secretRef） */
export function toConnectionInput(conn, overrides = {}) {
  const { file, filePath: ignoredPath, sqlitePath: ignoredSqlitePath, ...safeOptions } = conn.options || {}
  return {
    connectionId: conn.id,
    driver: conn.driver,
    host: conn.host,
    port: conn.port,
    database: conn.database,
    username: conn.username,
    secretRef: conn.secretRef || undefined,
    options: {
      ...driverOptions(conn.driver),
      ...safeOptions,
      readOnly: conn.readOnly ?? conn.options?.readOnly ?? false,
      env: conn.env ?? conn.options?.env,
      schema: conn.schema ?? conn.options?.schema,
      createIfMissing: conn.createIfMissing ?? conn.options?.createIfMissing,
      org: conn.org || conn.options?.org,
      bucket: conn.bucket || conn.options?.bucket,
      requireConfirm: conn.options?.requireConfirm
    },
    readOnly: !!conn.readOnly,
    env: conn.env,
    fileHandleId: conn.fileHandleId,
    createIfMissing: !!(conn.createIfMissing ?? conn.options?.createIfMissing),
    org: conn.org || conn.options?.org,
    bucket: conn.bucket || conn.options?.bucket,
    ...overrides
  }
}

export function sessionKeyOf(connectionId, database) {
  return database ? `${connectionId}::${database}` : String(connectionId || '')
}

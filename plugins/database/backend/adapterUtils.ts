import type { DbDriver, DriverHandle } from '@backend/drivers'
import type { DbDriverId, QueryResult, SchemaObject } from '@backend/contracts/ssh-db'
import { normalizeLimit, wireValue, ResultBudget } from '@backend/queryPolicy'

export function tableResult(sql: string, started: number, names: string[], rows: unknown[][], limit?: number): QueryResult {
  const max = normalizeLimit(limit)
  const budget = new ResultBudget(); for (const row of rows.slice(0, max)) budget.add(row)
  return { sql, columns: names.map(name => ({ name })), rows: rows.slice(0, max).map(row => row.map(wireValue)), rowCount: Math.min(max, rows.length), truncated: rows.length > max, durationMs: Date.now() - started }
}
export function unsupported(feature: string): never { throw new Error(`${feature} is not supported by this driver`) }

/** Every advertised adapter has a real open/test/execute implementation. Optional features default unavailable. */
export function adapterBase(id: DbDriverId, label: string, dialect: string, defaultPort?: number): DbDriver {
  const driver: DbDriver = {
    id, label, dialect, defaultPort,
    capabilities: { multiStatement: false, explain: false, schemas: false, timeSeries: false, fileBased: false, updatableResult: false, ddl: false, import: false },
    async open() { return unsupported('Connection') },
    async close() {},
    async execute() { return unsupported('Query') },
    async test(config, password, runtime) {
      const started = Date.now(); let handle: DriverHandle | undefined
      try { handle = await driver.open(config, password, runtime); return { ok: true, message: 'Connected', latencyMs: Date.now() - started } }
      catch (error) { return { ok: false, message: (error as Error).message, latencyMs: Date.now() - started } }
      finally { if (handle) await driver.close(handle).catch(() => undefined) }
    },
    async listDatabases(h) { return h.database ? [h.database] : [] },
    async listSchemas() { return [] },
    async listTables() { return unsupported('Object discovery') },
    async describeTable() { return unsupported('Object description') },
    async completionCatalog(h, scope) {
      const tables = await driver.listTables(h, scope)
      return { dialect, databases: (await driver.listDatabases(h)).map((d) => typeof d === 'string' ? d : d.name), schemas: await driver.listSchemas(h, scope.database), tables: tables.map((t: SchemaObject) => ({ name: t.name, schema: t.schema, type: t.type, columns: [] })) }
    }
  }
  return driver
}

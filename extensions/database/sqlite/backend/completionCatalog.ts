import type { CompletionCatalog } from '@backend/contracts/ssh-db'
import type { DbDriver, DriverHandle } from '@backend/drivers'

const batchSize = 10
const metadataLimit = 1000
const columns = 'SELECT name, type, pk FROM pragma_table_info(?, \'main\') ORDER BY cid'
const references = 'SELECT "from", "table", "to" FROM pragma_foreign_key_list(?, \'main\') ORDER BY id, seq'

export async function sqliteCompletionCatalog(driver: DbDriver, handle: DriverHandle): Promise<CompletionCatalog> {
  const schema = await driver.execute(handle, "SELECT name, type FROM main.sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' LIMIT 300", { maxRows: 300 })
  const tables: CompletionCatalog['tables'] = schema.rows.map(([name, type]) => ({ name: String(name), type: String(type), columns: [], fks: [] }))

  async function readBatch(batch: typeof tables, query: typeof columns | typeof references): Promise<void> {
    const part = `SELECT ? AS owner, entry.* FROM (${query} LIMIT ${metadataLimit}) AS entry`
    const sql = batch.map(() => part).join(' UNION ALL ')
    let rows
    try {
      const result = await driver.execute(handle, sql, { params: batch.flatMap((table, index) => [index, table.name]), maxRows: batch.length * metadataLimit })
      rows = result.rows
    } catch (error) {
      if (batch.length === 1 || !(error instanceof Error) || !error.message.startsWith('Result exceeds 6 MiB')) throw error
      const middle = Math.ceil(batch.length / 2)
      await readBatch(batch.slice(0, middle), query)
      await readBatch(batch.slice(middle), query)
      return
    }
    for (const [owner, first, second, third] of rows) {
      const table = batch[Number(owner)]
      if (query === columns) table.columns.push({ name: String(first), type: String(second), pk: Number(third) > 0 })
      else table.fks!.push({ column: String(first), refTable: String(second), refColumn: String(third) })
    }
  }

  for (let offset = 0; offset < tables.length; offset += batchSize) {
    const batch = tables.slice(offset, offset + batchSize)
    await readBatch(batch, columns)
    await readBatch(batch, references)
  }
  return { dialect: 'sqlite', databases: ['main'], schemas: [], tables }
}

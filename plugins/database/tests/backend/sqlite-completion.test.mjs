import assert from 'node:assert/strict'
import test from 'node:test'
import { loadDatabaseDriver } from '../database-provider.fixture.mjs'

test('SQLite completion batches bounded columns and foreign keys, binding rather than interpolating names', async () => {
  const driver = await loadDatabaseDriver('sqlite')
  const names = Array.from({ length: 12 }, (_, index) => `table "${index}"`)
  const queries = []
  driver.execute = async (_handle, sql, options) => {
    queries.push(sql)
    if (sql.includes('sqlite_schema')) return { rows: names.map(name => [name, 'table']) }
    assert.ok(!names.some(name => sql.includes(name)))
    assert.ok(options.maxRows <= 10000)
    const rows = []
    for (let index = 0; index < options.params.length; index += 2) {
      const [owner, name] = options.params.slice(index, index + 2)
      rows.push(sql.includes('pragma_table_info') ? [String(owner), name, 'INTEGER', '1'] : [String(owner), name, 'parent', 'id'])
    }
    return { rows }
  }
  const catalog = await driver.completionCatalog({}, {})
  assert.equal(queries.length, 5)
  for (const table of catalog.tables) {
    assert.equal(table.columns[0].name, table.name)
    assert.equal(table.columns[0].pk, true)
    assert.equal(table.fks[0].refTable, 'parent')
  }
})

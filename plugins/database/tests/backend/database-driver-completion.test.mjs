import assert from 'node:assert/strict'
import test from 'node:test'
import { loadCompletionProvider, loadDatabaseDriver } from '../database-provider.fixture.mjs'

function expectCompletion(provide, marked, label, catalog = null) {
  const cursor = marked.indexOf('|'), sql = marked.replace('|', '')
  const response = provide({ sql, cursor }, catalog)
  const item = response.items.find(candidate => candidate.label === label)
  assert.ok(item, `missing suggestion ${label} for ${marked}`)
  return sql.slice(0, response.replace.from) + item.insertText + sql.slice(response.replace.to)
}

test('Redis provider completes both the command and a namespaced catalog key inside JSON without suffix duplication', async () => {
  const provide = await loadCompletionProvider('redis')
  const catalog = { tables: [{ name: 'order:recent', columns: [] }] }
  assert.deepEqual(JSON.parse(expectCompletion(provide, '["GE|other","key"]', 'GET')), ['GET', 'key'])
  assert.deepEqual(JSON.parse(expectCompletion(provide, '["GET","order:re|old"]', 'order:recent', catalog)), ['GET', 'order:recent'])
  assert.deepEqual(JSON.parse(expectCompletion(provide, 'sca|', 'scan keys')).slice(0, 2), ['SCAN', '0'])
})

test('MongoDB provider completes operation values, object keys and catalog collections with JSON escaping', async () => {
  const provide = await loadCompletionProvider('mongodb')
  const catalog = { tables: [{ name: 'odd"name', columns: [] }] }
  assert.deepEqual(JSON.parse(expectCompletion(provide, '{"collection":"orders","operation":"agg|op","pipeline":[]}', 'aggregate')), { collection: 'orders', operation: 'aggregate', pipeline: [] })
  assert.deepEqual(JSON.parse(expectCompletion(provide, '{"op|er": "find"}', 'operation')), { operation: 'find' })
  assert.deepEqual(JSON.parse(expectCompletion(provide, '{"collection":"odd|"}', 'odd"name', catalog)), { collection: 'odd"name' })
  assert.equal(JSON.parse(expectCompletion(provide, 'fin|', 'find documents')).operation, 'find')
})

test('TDengine metadata uses the requested database without switching the live session', async () => {
  const driver = await loadDatabaseDriver('tdengine'), handle = { database: 'default_db' }, scope = { database: 'qa`east' }
  const queries = []
  driver.execute = async (_handle, sql) => {
    queries.push(sql)
    return { rows: sql.endsWith('.TABLES') ? [['meters']] : sql.startsWith('DESCRIBE') ? [['voltage', 'INT']] : [] }
  }
  assert.equal((await driver.completionCatalog(handle, scope)).tables[0].name, 'meters')
  assert.equal((await driver.describeTable(handle, scope, 'meters')).columns[0].name, 'voltage')
  await driver.getDdl(handle, scope, 'meters')
  await driver.listTables(handle, {})
  assert.deepEqual(queries, ['SHOW `qa``east`.TABLES', 'SHOW `qa``east`.STABLES', 'SHOW DATABASES', 'DESCRIBE `qa``east`.`meters`', 'SHOW CREATE TABLE `qa``east`.`meters`', 'SHOW `default_db`.TABLES', 'SHOW `default_db`.STABLES'])
})

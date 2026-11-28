import assert from 'node:assert/strict'
import test from 'node:test'
import { loadCompletionProvider } from '../database-provider.fixture.mjs'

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

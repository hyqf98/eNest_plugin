import assert from 'node:assert/strict'
import test from 'node:test'
import { driverOptions, loadDriverPreferences, refreshDriverPreferences, replaceDriverDirectory, saveDriverPreferences } from '../src/js/driverDirectory.js'

const legacyKey = 'db.driverPreferences'
const mysqlKey = `${legacyKey}.mysql`
const mongoKey = `${legacyKey}.mongodb`
const poolSize = { key: 'poolSize', type: 'number', default: 5, min: 1, max: 20 }
const mysql = { id: 'mysql', settings: [poolSize, { key: 'api_token', type: 'text' }] }
const mongo = { id: 'mongodb', settings: [poolSize] }

test('enabled drivers read legacy defaults and can save independent preferences concurrently', async () => {
  const legacy = { mysql: { poolSize: 7, api_token: 'not-a-preference', unknown: true }, mongodb: { poolSize: 9 } }
  const data = new Map([[legacyKey, structuredClone(legacy)]])
  const reads = [], writes = []
  let resume
  const barrier = new Promise(resolve => { resume = resolve })
  const storage = {
    async get(key) { reads.push(key); return structuredClone(data.get(key)) },
    async commit(operations) {
      writes.push(...operations.map(operation => operation.key))
      await barrier
      for (const { key, value } of operations) data.set(key, structuredClone(value))
      return { committedKeys: operations.length }
    }
  }

  replaceDriverDirectory([mysql])
  await refreshDriverPreferences(storage)
  assert.deepEqual(reads.splice(0), [mysqlKey, legacyKey])
  assert.deepEqual(driverOptions('mysql'), { poolSize: 7 })
  assert.deepEqual(driverOptions('mongodb'), {})
  await assert.rejects(loadDriverPreferences(storage, mongo), /目录已改变/)

  replaceDriverDirectory([mysql, mongo])
  await refreshDriverPreferences(storage)
  assert.deepEqual(driverOptions('mongodb'), { poolSize: 9 })
  assert.deepEqual(await loadDriverPreferences(storage, mysql), { poolSize: 7 })
  const saves = [saveDriverPreferences(storage, mysql, { poolSize: 11 }), saveDriverPreferences(storage, mongo, { poolSize: 13 })]
  assert.deepEqual(writes, [mysqlKey, mongoKey])
  resume()
  await Promise.all(saves)
  assert.deepEqual(data.get(mysqlKey), { poolSize: 11 })
  assert.deepEqual(data.get(mongoKey), { poolSize: 13 })
  assert.deepEqual(data.get(legacyKey), legacy)
  assert.deepEqual(driverOptions('mysql'), { poolSize: 11 })
  assert.deepEqual(driverOptions('mongodb'), { poolSize: 13 })

  await saveDriverPreferences(storage, mysql, {})
  assert.deepEqual(await loadDriverPreferences(storage, mysql), {})
  assert.deepEqual(driverOptions('mysql'), { poolSize: 5 })
  await assert.rejects(saveDriverPreferences(storage, mysql, { api_token: 'forbidden' }), /非敏感字段/)
  await assert.rejects(saveDriverPreferences({ commit: async () => false }, mongo, { poolSize: 20 }), /拒绝保存/)
  await assert.rejects(loadDriverPreferences({ get: async () => { throw new Error('存储读失败') } }, mongo), /存储读失败/)
  assert.deepEqual(driverOptions('mongodb'), { poolSize: 13 })
})

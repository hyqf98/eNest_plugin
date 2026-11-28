import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createExtensionRuntime, readLocalExtensionZip } from '../../../../packages/workbench-extensions/src/index.ts'
import { createMongoFixture } from './fixtures/mongodb.mjs'
import { createMysqlFixture } from './fixtures/mysql.mjs'
import { createPostgresFixture } from './fixtures/postgres.mjs'
import { createRedisFixture } from './fixtures/redis.mjs'
import { createTdengineFixture } from './fixtures/tdengine.mjs'

const artifactDirectory = process.env.ENEST_TEST_EXTENSION_ZIPS_DIR
const packaged = { skip: !artifactDirectory && 'Set ENEST_TEST_EXTENSION_ZIPS_DIR to the database extension ZIP directory', timeout: 25000 }

async function withDriver(context, id, fixture, run) {
  context.after(() => fixture.close())
  const { version } = JSON.parse(await readFile(new URL(`../../../../extensions/database/${id}/extension.json`, import.meta.url), 'utf8'))
  const root = await mkdtemp(join(await realpath(tmpdir()), 'enest-packaged-database-'))
  const owner = 'com.github.eNest.database'
  const runtime = createExtensionRuntime({ target: 'database', owner, root, host: {
    confirm: async () => true,
    async readLocal(handleId) {
      assert.equal(handleId, id)
      return readLocalExtensionZip(await realpath(join(artifactDirectory, `database-${id}-${version}.zip`)))
    }
  } })
  context.after(async () => { runtime.dispose(); await rm(root, { recursive: true, force: true }) })
  await runtime.market('importLocal', { handleId: id })
  const { provider, release } = await runtime.acquire(id)
  try {
    const handle = await provider.open({ driver: id, host: '127.0.0.1', port: fixture.port, ...fixture.config })
    try { await run(provider, handle) } finally { await provider.close(handle) }
    assert.equal(handle.closed, true)
    await socketCount(fixture, 0)
    assert.deepEqual(fixture.errors, [])
  } catch (error) {
    if (fixture.errors.length) throw new AggregateError(fixture.errors, `Loopback fixture failed: ${fixture.errors[0].message}`, { cause: error })
    throw error
  } finally { release() }
  assert.deepEqual((await runtime.market('uninstall', { id })).installed, [])
}

async function socketCount(fixture, count) {
  const deadline = Date.now() + 1500
  while (fixture.sockets.size !== count && Date.now() < deadline) await delay(20)
  assert.equal(fixture.sockets.size, count, 'loopback connection count')
}

for (const [id, start] of [['mysql', createMysqlFixture], ['postgres', createPostgresFixture]]) {
  test(`packaged ${id} connects, reads typed SQL rows and closes`, packaged, async context => {
    await withDriver(context, id, await start(), async (driver, handle) => {
      const result = await driver.execute(handle, 'SELECT 42 AS answer')
      assert.deepEqual(result.columns.map(column => column.name), ['answer'])
      assert.deepEqual(result.rows, [[42]])
      assert.equal(result.rowCount, 1)
    })
  })
}

test('packaged PostgreSQL reports a rejected login and retries without disturbing the active console', packaged, async context => {
  const fixture = await createPostgresFixture()
  await withDriver(context, 'postgres', fixture, async (driver, handle) => {
    fixture.rejectNextLogin()
    const denied = await driver.test(handle.config)
    assert.equal(denied.ok, false)
    assert.match(denied.message, /fixture login rejected/)
    await socketCount(fixture, 1)
    assert.equal((await driver.test(handle.config)).ok, true)
    await socketCount(fixture, 1)
    assert.deepEqual((await driver.execute(handle, 'SELECT 42 AS answer')).rows, [[42]])
  })
})

test('packaged MongoDB runs find and preserves BSON long values', packaged, async context => {
  await withDriver(context, 'mongodb', await createMongoFixture(), async (driver, handle) => {
    const query = { collection: 'contacts', operation: 'find', filter: { name: 'Ada' } }
    const result = await driver.execute(handle, JSON.stringify(query))
    assert.equal(result.format, 'document')
    assert.deepEqual(result.rows, [[{ name: 'Ada', score: { $numberLong: '9007199254740993' } }]])
  })
})

test('packaged TDengine reads a typed binary row and releases its result', packaged, async context => {
  const fixture = await createTdengineFixture()
  await withDriver(context, 'tdengine', fixture, async (driver, handle) => {
    const result = await driver.execute(handle, 'SELECT 42 AS answer')
    assert.deepEqual(result.columns, [{ name: 'answer' }])
    assert.deepEqual(result.rows, [[42]])
  })
  assert.deepEqual(fixture.events.slice(-4), ['SELECT 42 AS answer', 'fetch.row', 'fetch.end', 'free_result'])
})

test('packaged Redis executes commands, streams and Pub/Sub and closes scoped listeners', packaged, async context => {
  const fixture = await createRedisFixture()
  await withDriver(context, 'redis', fixture, async (driver, handle) => {
    assert.deepEqual((await driver.execute(handle, '["GET","fixture:value"]')).rows, [['enest']])
    assert.deepEqual((await driver.scanKeys(handle, { count: 10 })).keys, [fixture.stream, 'fixture:value'])
    const signal = AbortSignal.timeout(8000)
    const action = (operation, input = {}, scope = 'stream-view') => driver.invokeView(handle, 'messages', operation, input, signal, scope)
    const stream = { name: fixture.stream }, topic = { name: fixture.channel }
    assert.deepEqual(await action('streams'), { cursor: '0', streams: [fixture.stream] })
    assert.deepEqual(await action('history', stream), [{ id: '1-0', body: '{"data":"initial"}' }])
    assert.equal(await action('group.create', { ...stream, group: 'workbench', position: '0' }), 'OK')
    assert.equal((await action('groups', stream))[0].name, 'workbench')
    assert.equal(await action('group.reset', { ...stream, group: 'workbench', position: '1-0' }), 'OK')
    assert.equal((await action('groups', stream))[0]['last-delivered-id'], '1-0')
    assert.deepEqual(await action('consumers', { ...stream, group: 'workbench' }), [])
    assert.equal(await action('group.delete', { ...stream, group: 'workbench' }), 1)
    assert.deepEqual(await action('groups', stream), [])
    assert.equal(await action('listen.start', { ...stream, mode: 'streams' }), true)
    assert.equal(await action('append', { ...stream, payload: '事件' }), '2-0')
    assert.deepEqual(await action('listen.poll'), { messages: [{ id: '2-0', body: '{"data":"事件"}' }], dropped: 0 })
    assert.deepEqual(await action('listen.poll'), { messages: [], dropped: 0 })
    assert.equal(await action('listen.start', { ...topic, mode: 'pubsub' }, 'topics'), true)
    assert.deepEqual(await action('channels', { name: 'fixture:' }), [fixture.channel])
    assert.equal(await action('publish', { ...topic, payload: '通知' }), 1)
    let received
    for (let attempt = 0; attempt < 15 && !received; attempt++) {
      received = (await action('listen.poll', {}, 'topics')).messages[0]
      if (!received) await delay(20)
    }
    assert.equal(received?.body, '通知')
    await socketCount(fixture, 3)
    await driver.releaseView(handle, 'topics')
    await socketCount(fixture, 2)
    await assert.rejects(action('listen.poll', {}, 'topics'), /监听已停止/)
    await action('listen.stop')
    await socketCount(fixture, 1)
    await action('listen.start', { ...stream, mode: 'streams' })
    await socketCount(fixture, 2)
  })
})

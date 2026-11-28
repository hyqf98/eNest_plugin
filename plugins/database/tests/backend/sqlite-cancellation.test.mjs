import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const bundle = await build({
  stdin: {
    contents: `export { default as sqlite } from './extensions/database/sqlite/backend/index.ts';
      export * as service from './plugins/database/backend/dbService.ts';
      export { setDriverRuntime } from './plugins/database/backend/driverRuntime.ts'`,
    resolveDir: root
  },
  bundle: true, write: false, platform: 'node', format: 'esm', tsconfig: join(root, 'plugins/database/backend/tsconfig.json')
})
const { sqlite, service, setDriverRuntime } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)

function assertExited(pid) {
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
}

test('cancelling native SQLite work waits for its process to exit without closing a sibling', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'enest-sqlite-cancel-'))
  const filePath = join(root, 'fixture.sqlite')
  const probe = new DatabaseSync(filePath)
  const pids = [], untracked = new Set()
  let leases = 0
  const owner = 'com.github.eNest.database'
  const writer = 'writer', reader = 'reader', executionId = 'sqlite-cancel'
  setDriverRuntime({ async acquire() {
    leases++
    return { provider: sqlite, manifest: {}, release: () => { leases-- } }
  } }, {
    appExecPath: process.execPath,
    async trackProcess(pid) { assert.doesNotThrow(() => process.kill(pid, 0)); pids.push(pid) },
    async untrackProcess(pid) { untracked.add(pid) }
  })
  try {
    probe.exec('CREATE TABLE fixture (value INTEGER); INSERT INTO fixture VALUES (42)')
    await service.dbOpen(owner, { config: { driver: 'sqlite', filePath }, sessionKey: writer })
    await service.dbOpen(owner, { config: { driver: 'sqlite', filePath, options: { readOnly: true } }, sessionKey: reader })
    const [writerPid, readerPid] = pids
    const query = service.dbExecute(owner, { sessionKey: writer, executionId,
      sql: 'WITH RECURSIVE seq(value) AS (VALUES (0) UNION ALL SELECT value + 1 FROM seq WHERE value < 2000000) INSERT INTO fixture SELECT sum(value) FROM seq' })
    const rejected = assert.rejects(query, /query cancelled/)
    void rejected.catch(() => {})
    let busy = false
    const deadline = performance.now() + 1000
    while (!busy && performance.now() < deadline) {
      try { probe.exec('BEGIN IMMEDIATE; ROLLBACK') }
      catch (error) { assert.equal(error.errcode, 5); busy = true }
      if (!busy) await delay(2)
    }
    assert.ok(busy, 'the native INSERT held the SQLite write lock before cancellation')
    const select = () => service.dbExecute(owner, { sessionKey: reader, sql: 'SELECT value FROM fixture' })
    const sibling = select()
    const started = performance.now()
    assert.equal(await service.dbCancel(owner, { sessionKey: writer, executionId }), true)
    const elapsed = performance.now() - started
    assert.ok(elapsed < 250, `cancellation took ${Math.round(elapsed)} ms`)
    assertExited(writerPid)
    await rejected

    assert.deepEqual((await sibling).rows, [['42']])
    assert.deepEqual((await select()).rows, [['42']])
    assert.deepEqual((await service.dbListSessions(owner)).map(session => session.sessionKey), [reader])
    assert.equal(leases, 1)
    assert.equal(untracked.has(writerPid), true)
    assert.equal(untracked.has(readerPid), false)
    assert.doesNotThrow(() => process.kill(readerPid, 0))

    await service.dbClose(owner, reader)
    assertExited(readerPid)
    assert.equal(leases, 0)
  } finally {
    await service.releaseDbSessions(owner)
    probe.close()
    await rm(root, { recursive: true, force: true })
  }
})

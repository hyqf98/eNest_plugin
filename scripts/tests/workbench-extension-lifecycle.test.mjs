import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { unzipSync, zipSync } from 'fflate'
import { createExtensionRuntime, readLocalExtensionZip } from '../../packages/workbench-extensions/src/index.ts'

const official = 'hyqf98/eNest_plugin'
const thirdParty = 'fixture-org/fixture-extensions'
const databaseOwner = 'com.example.fixture.database'
const middlewareOwner = 'com.example.fixture.middleware'
const artifactDirectory = process.env.ENEST_TEST_EXTENSION_ZIPS_DIR
const realPackageSupport = artifactDirectory ? {} : { skip: 'Set ENEST_TEST_EXTENSION_ZIPS_DIR to an existing directory of built extension ZIPs' }
const sha256 = contents => createHash('sha256').update(contents).digest('hex')

async function fixture(context) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'enest-extension-test-'))
  const runtimes = []
  context.after(async () => {
    for (const runtime of runtimes) runtime.dispose()
    await rm(base, { recursive: true, force: true })
  })
  const isolatedRoot = async owner => {
    const root = join(base, 'plugin-documents', sha256(owner), 'extensions')
    await mkdir(root, { recursive: true, mode: 0o700 })
    return root
  }
  const roots = { database: await isolatedRoot(databaseOwner), middleware: await isolatedRoot(middlewareOwner) }
  function runtime(target, host, overrides = {}) {
    const instance = createExtensionRuntime({ target, owner: target === 'database' ? databaseOwner : middlewareOwner, root: roots[target], host, ...overrides })
    runtimes.push(instance)
    return instance
  }
  return { roots, runtime }
}

async function loadArtifact(target, id) {
  const { version } = JSON.parse(await readFile(new URL(`../../extensions/${target}/${id}/extension.json`, import.meta.url), 'utf8'))
  const path = await realpath(resolve(artifactDirectory, `${target}-${id}-${version}.zip`))
  return bundle(await readLocalExtensionZip(path))
}

function bundle(bytes) {
  const files = unzipSync(bytes)
  return { bytes, manifest: JSON.parse(Buffer.from(files['extension.json']).toString('utf8')), files, sha256: sha256(bytes) }
}

function repack(pkg, version) {
  const manifest = { ...pkg.manifest, version }
  const files = { ...pkg.files, 'extension.json': Buffer.from(JSON.stringify(manifest)) }
  return bundle(zipSync(files, { mtime: new Date('2001-01-01T00:00:00') }))
}

function nextPatch(pkg, offset = 1) {
  const [major, minor, patch] = pkg.manifest.version.split('-')[0].split('.').map(Number)
  return `${major}.${minor}.${patch + offset}`
}

function asset(pkg, overridden = {}) {
  const { id, name, target, version } = pkg.manifest
  return { id, name, target, version, tag: `drivers-v${version}`, asset: `${target}-${id}-${version}.zip`, sha256: pkg.sha256, size: pkg.bytes.length, ...overridden }
}

const registryUrl = source => `https://raw.githubusercontent.com/${source}/main/extensions-registry.json`
const assetUrl = (source, entry) => `https://github.com/${source}/releases/download/${entry.tag}/${entry.asset}`
const registry = (source, entries) => Response.json({ schemaVersion: 1, repository: source, extensions: entries })

function mockHost({ packages = {}, urls = new Map(), accept = true } = {}) {
  const calls = [], confirmations = [], decisions = { accept }
  return { calls, confirmations, decisions, host: {
    async confirm(title, message, detail) {
      confirmations.push({ title, message, detail })
      return decisions.accept
    },
    async readLocal(handleId) {
      assert.ok(Object.hasOwn(packages, handleId), 'test only permits explicitly selected ZIP handles')
      return packages[handleId].bytes
    },
    async fetch(url, signal) {
      signal.throwIfAborted()
      calls.push(url)
      assert.ok(urls.has(url), `unexpected route in an offline-only test: ${url}`)
      return urls.get(url)()
    }
  } }
}

async function filesUnder(root) {
  const results = []
  for (const item of await readdir(root, { withFileTypes: true })) {
    const path = join(root, item.name)
    if (item.isDirectory()) results.push(...await filesUnder(path))
    else { assert.ok(item.isFile(), `expected a regular installed file: ${path}`); results.push(path) }
  }
  return results
}

test('stalled GitHub indexes do not block offline operations or overwrite newer sources', { timeout: 5000 }, async context => {
  const { runtime } = await fixture(context)
  const manifest = { schemaVersion: 1, target: 'database', id: 'offline', name: 'Offline', version: '1.0.0', apiVersion: 1, entry: 'backend/index.cjs', descriptor: {} }
  const pkg = bundle(zipSync({ 'extension.json': Buffer.from(JSON.stringify(manifest)), 'backend/index.cjs': Buffer.from('exports.default={offline:true}') }))
  const waiting = Promise.withResolvers(), download = Promise.withResolvers()
  let calls = 0
  const mock = mockHost({ packages: { disk: pkg }, urls: new Map([
    [registryUrl(official), async () => { calls++; waiting.resolve(); await download.promise; return registry(official, []) }],
    [registryUrl(thirdParty), () => registry(thirdParty, [asset(pkg)])]
  ]) })
  const instance = runtime('database', mock.host)
  try {
    const refresh = instance.market('refresh'), duplicate = instance.market('refresh')
    await waiting.promise
    await assert.rejects(instance.market('importLocal', { handleId: 'disk', id: 'different', version: manifest.version }), /驱动包清单/)
    await assert.rejects(instance.market('importLocal', { handleId: 'disk', id: manifest.id, version: '2.0.0' }), /驱动包清单/)
    assert.deepEqual(mock.confirmations, [])
    const { installed: [installed] } = await instance.market('importLocal', { handleId: 'disk', id: manifest.id, version: manifest.version })
    assert.equal(installed.installedBytes, Object.values(pkg.files).reduce((total, bytes) => total + bytes.byteLength, 0))
    assert.equal(installed.rollbackBytes, 0)
    const active = await instance.acquire('offline'); assert.equal(active.provider.offline, true); active.release()
    await instance.market('disable', { id: 'offline' }); assert.deepEqual(await instance.descriptors(), [])
    await instance.market('addSource', { repository: thirdParty })
    await instance.market('removeSource', { source: thirdParty })
    download.resolve()
    for (const result of await Promise.all([refresh, duplicate])) {
      assert.equal(result.installed[0].enabled, false); assert.deepEqual(result.catalog, []); assert.equal(result.sources.length, 1)
    }
    assert.equal(calls, 1)
    await instance.market('refresh'); await instance.market('refresh', { ifStale: true }); assert.equal(calls, 2)
    await instance.market('refresh'); assert.equal(calls, 3)
  } finally { download.resolve() }
})

test('descriptors read only the manifest, while first acquire checks and executes the pinned bundle', async context => {
  const { runtime, roots } = await fixture(context)
  const manifest = { schemaVersion: 1, target: 'database', id: 'fixture-driver', name: 'Fixture', version: '1.0.0', apiVersion: 1, entry: 'backend/index.cjs', descriptor: {}, completion: true }
  const control = '__enest_extension_execution_count__'
  delete globalThis[control]
  context.after(() => { delete globalThis[control] })
  const pkg = bundle(zipSync({
    'extension.json': Buffer.from(JSON.stringify(manifest)),
    'backend/index.cjs': Buffer.from(`globalThis.${control} = (globalThis.${control} || 0) + 1; module.exports = { default: { value: 1 }, completion: value => value };`)
  }))
  const mock = mockHost({ packages: { picked: pkg } })
  const running = runtime('database', mock.host)
  await running.market('importLocal', { handleId: 'picked' })
  assert.deepEqual((await running.descriptors()).map(item => item.id), [manifest.id])
  assert.equal(globalThis[control], undefined)
  const first = await running.acquire(manifest.id)
  assert.equal(first.provider.value, 1)
  assert.equal(first.manifest.completion, true)
  assert.equal(globalThis[control], 1)
  first.manifest.name = 'caller-local copy'
  first.release()

  const [object] = await readdir(join(roots.database, 'objects'))
  const entry = join(roots.database, 'objects', object, 'backend', 'index.cjs')
  await chmod(entry, 0o600)
  await writeFile(entry, '\n', { flag: 'a' })
  assert.equal((await running.descriptors())[0].name, manifest.name)
  const cached = await running.acquire(manifest.id)
  assert.equal(cached.provider, first.provider)
  cached.release()
  assert.equal(await running.completion(manifest.id, 42), 42)
  assert.equal(globalThis[control], 1)
  running.dispose()

  const restarted = runtime('database', mock.host)
  assert.deepEqual((await restarted.descriptors()).map(item => item.id), [manifest.id])
  await assert.rejects(restarted.acquire(manifest.id), /approved content size|approved ZIP/)
  assert.equal(globalThis[control], 1)
  await restarted.market('importLocal', { handleId: 'picked' })
  const repaired = await restarted.acquire(manifest.id)
  repaired.release()
  assert.equal(globalThis[control], 2)
  assert.equal((await readdir(join(roots.database, 'objects'))).length, 1)
})

test('retains only the two most recent idle modules and rechecks evicted bundles without touching active leases', async context => {
  const { runtime, roots } = await fixture(context)
  const entry = 'backend/index.cjs'
  const ids = ['session-driver', 'view-driver', 'completion-driver', 'spare-first', 'spare-second', 'spare-third']
  const packages = Object.fromEntries(ids.map(id => {
    const manifest = { schemaVersion: 1, target: 'database', id, name: id, version: '1.0.0', apiVersion: 1, entry, descriptor: {} }
    const files = { [entry]: Buffer.from(`exports.default = { id: ${JSON.stringify(id)} }; exports.completion = input => { input.started(); return input.result }`) }
    if (id === 'completion-driver') manifest.completion = true
    if (id === 'view-driver') {
      const viewEntry = 'views/topology/index.html'
      manifest.views = [{ id: 'topology', title: 'Topology', entry: viewEntry, actions: ['overview'] }]
      files[viewEntry] = Buffer.from('<p>Fixture</p>')
    }
    return [id, bundle(zipSync({ ...files, 'extension.json': Buffer.from(JSON.stringify(manifest)) }))]
  }))
  const running = runtime('database', mockHost({ packages }).host)
  for (const id of ids) await running.market('importLocal', { handleId: id })
  const state = JSON.parse(await readFile(join(roots.database, 'installed.json'), 'utf8'))
  const corruptEntry = async id => {
    const path = join(roots.database, 'objects', state.drivers[id].active.object, entry)
    await chmod(path, 0o600)
    await writeFile(path, '\n', { flag: 'a' })
    return path
  }

  const session = await running.acquire('session-driver')
  const viewProvider = await running.load('view-driver')
  const view = await running.view('view-driver', 'topology')
  assert.equal(view.entry, 'index.html')
  const completionProvider = await running.load('completion-driver')
  const started = Promise.withResolvers(), result = Promise.withResolvers()
  const completion = running.completion('completion-driver', { started: started.resolve, result: result.promise })
  try {
    await Promise.race([started.promise, completion.then(() => assert.fail('completion did not invoke the installed module'))])
    const first = await running.load('spare-first')
    const second = await running.load('spare-second')
    assert.equal(await running.load('spare-first'), first)
    const third = await running.load('spare-third')
    const evicted = await corruptEntry('spare-second')
    await assert.rejects(running.acquire('spare-second'), /approved content size|approved ZIP/)
    assert.equal(await running.load('spare-first'), first)
    assert.equal(await running.load('spare-third'), third)
    await writeFile(evicted, packages['spare-second'].files[entry])
    assert.notEqual(await running.load('spare-second'), second)

    for (const [id, provider] of [['session-driver', session.provider], ['view-driver', viewProvider], ['completion-driver', completionProvider]]) {
      await corruptEntry(id)
      await assert.rejects(running.market('disable', { id }), /active sessions or views/)
      assert.equal(await running.load(id), provider)
    }
  } finally {
    session.release()
    view.release()
    result.resolve('completed')
    assert.equal(await completion, 'completed')
  }
  await assert.rejects(running.load('session-driver'), /approved content size|approved ZIP/)
  assert.equal(await running.load('view-driver'), viewProvider)
  assert.equal(await running.load('completion-driver'), completionProvider)
})

test('real Redis ZIP: offline cancel, import, view/session leases, owner state and uninstall cleanup', realPackageSupport, async context => {
  const { roots, runtime } = await fixture(context)
  const redis = await loadArtifact('database', 'redis'), repacked = repack(redis, redis.manifest.version)
  assert.notEqual(repacked.sha256, redis.sha256)
  const mock = mockHost({ packages: { picked: redis, repacked }, accept: false })
  const running = runtime('database', mock.host)
  await assert.rejects(running.market('importLocal', { handleId: 'picked' }), /cancelled/)
  assert.deepEqual(await readdir(roots.database), [])
  mock.decisions.accept = true
  const installed = (await running.market('importLocal', { handleId: 'picked' })).installed[0]
  assert.equal(installed.id, 'redis')
  assert.equal(installed.source, 'local')
  assert.equal(installed.sha256, redis.sha256)
  assert.ok(mock.confirmations.at(-1).detail.includes(redis.sha256))
  assert.deepEqual((await running.descriptors()).map(item => item.id), ['redis'])
  await assert.rejects(running.market('importLocal', { handleId: 'repacked' }), /SHA-256/)

  const view = await running.view('redis', 'messages')
  assert.equal(view.entry, 'index.html')
  assert.equal(view.digest, redis.sha256)
  assert.deepEqual(Object.keys(view.files).sort(), ['index.html', 'view.css', 'view.js'])
  for (const [path, digest] of Object.entries(view.files)) assert.equal(sha256(await readFile(join(view.root, path))), digest)
  assert.deepEqual(view.actions, installed.views[0].actions)
  const lease = await running.acquire('redis')
  assert.equal(typeof lease.provider.open, 'function')
  assert.equal(lease.manifest.version, redis.manifest.version)
  await assert.rejects(running.market('disable', { id: 'redis' }), /active sessions or views/)
  lease.release()
  lease.release()
  await assert.rejects(running.market('uninstall', { id: 'redis' }), /active sessions or views/)
  view.release()
  assert.equal((await running.market('disable', { id: 'redis' })).installed[0].enabled, false)
  assert.equal(await running.acquire('redis'), null)
  assert.equal(await running.view('redis', 'messages'), null)
  assert.deepEqual(await running.descriptors(), [])
  assert.equal((await running.market('enable', { id: 'redis' })).installed[0].enabled, true)

  const originalFiles = await filesUnder(roots.database)
  assert.equal(originalFiles.length, Object.keys(redis.files).length + 1)
  const writtenBytes = (await Promise.all(originalFiles.map(readPath => readFile(readPath)))).reduce((total, file) => total + file.length, 0)
  assert.ok(writtenBytes >= Object.values(redis.files).reduce((total, file) => total + file.length, 0))
  context.diagnostic(`Redis private store: ${originalFiles.length} regular files, ${writtenBytes} bytes including metadata before uninstall`)
  assert.deepEqual(await readdir(roots.middleware), [])
  await assert.rejects(runtime('database', mock.host, { owner: 'com.example.fixture.invalid' }).market('state'), /another workbench/)
  await assert.rejects(runtime('middleware', mock.host, { root: roots.database }).market('state'), /another workbench/)
  await assert.rejects(runtime('middleware', mock.host).market('importLocal', { handleId: 'picked' }), /Incompatible extension manifest/)

  running.dispose()
  const restarted = runtime('database', mock.host)
  const confirmationCount = mock.confirmations.length
  const persisted = await restarted.acquire('redis')
  assert.equal(persisted.manifest.version, redis.manifest.version)
  persisted.release()
  assert.equal(mock.confirmations.length, confirmationCount)
  assert.deepEqual((await restarted.market('uninstall', { id: 'redis' })).installed, [])
  assert.deepEqual(await readdir(join(roots.database, 'objects')), [])
  assert.deepEqual(await filesUnder(roots.database), [join(roots.database, 'installed.json')])
  assert.deepEqual((await runtime('database', mock.host).market('state')).installed, [])
  assert.deepEqual(mock.calls, [])
})

test('real ZIP bytes via mocked GitHub: digest checks, origin pinning, updates, rollback and release cleanup', realPackageSupport, async context => {
  const { roots, runtime } = await fixture(context)
  const redis = await loadArtifact('database', 'redis'), rabbit = await loadArtifact('middleware', 'rabbitmq')
  const update = repack(redis, nextPatch(redis)), differentBytes = repack(redis, redis.manifest.version)
  const first = asset(redis), second = asset(update), officialAsset = asset(rabbit)
  const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/fixture.zip'
  let entries = [first, asset(update, { sha256: 'f'.repeat(64) })]
  const routes = new Map([
    [registryUrl(official), () => registry(official, [officialAsset, first])],
    [registryUrl(thirdParty), () => registry(thirdParty, entries)],
    [assetUrl(official, officialAsset), () => new Response(rabbit.bytes)],
    [assetUrl(thirdParty, first), () => new Response(null, { status: 302, headers: { location: cdn } })],
    [cdn, () => new Response(redis.bytes)],
    [assetUrl(thirdParty, second), () => new Response(update.bytes)]
  ])
  const mock = mockHost({ packages: { picked: redis }, urls: routes })
  const install = (running, entry, source = thirdParty) => running.market('install', { source, id: entry.id, version: entry.version })
  const remote = runtime('database', mock.host)
  const middleware = runtime('middleware', mock.host)
  const added = await remote.market('addSource', { repository: thirdParty })
  assert.deepEqual(added.sources.map(source => source.id), [official, thirdParty])
  assert.equal(added.catalog.length, 2)
  await install(remote, first)
  assert.ok(mock.calls.includes(cdn))
  const confirmationCount = mock.confirmations.length
  await assert.rejects(install(remote, second), /size or SHA-256/)
  await assert.rejects(remote.market('importLocal', { handleId: 'picked' }), /来源/)
  assert.equal(mock.confirmations.length, confirmationCount)
  assert.equal((await remote.market('state')).installed[0].version, redis.manifest.version)
  assert.equal((await readdir(join(roots.database, 'objects'))).length, 1)

  entries = [asset(differentBytes), second]
  await remote.market('refresh')
  const requestCount = mock.calls.length
  await assert.rejects(install(remote, first), /SHA-256/)
  await assert.rejects(install(remote, first, official), /来源/)
  assert.equal(mock.calls.length, requestCount)
  entries = [first, second]
  await remote.market('refresh')

  const firstLease = await remote.acquire('redis')
  await assert.rejects(install(remote, second), /active sessions or views/)
  firstLease.release()
  mock.decisions.accept = false
  await assert.rejects(install(remote, second), /cancelled/)
  assert.equal((await readdir(join(roots.database, 'objects'))).length, 1)
  mock.decisions.accept = true
  const upgraded = (await install(remote, second)).installed[0]
  assert.equal(upgraded.version, update.manifest.version)
  assert.equal(upgraded.canRollback, true)
  assert.equal(upgraded.rollbackBytes, Object.values(redis.files).reduce((total, bytes) => total + bytes.byteLength, 0))
  assert.equal(upgraded.installedBytes - upgraded.rollbackBytes, Object.values(update.files).reduce((total, bytes) => total + bytes.byteLength, 0))
  assert.equal((await readdir(join(roots.database, 'objects'))).length, 2)

  const openView = await remote.view('redis', 'messages')
  await assert.rejects(remote.market('rollback', { id: 'redis' }), /active sessions or views/)
  openView.release()
  remote.dispose()
  const restarted = runtime('database', mock.host)
  assert.equal((await restarted.market('state')).installed[0].version, update.manifest.version)
  const rolledBack = (await restarted.market('rollback', { id: 'redis' })).installed[0]
  assert.equal(rolledBack.version, redis.manifest.version)
  assert.equal(rolledBack.sha256, redis.sha256)
  assert.equal(rolledBack.source, thirdParty)
  const prior = await restarted.acquire('redis')
  assert.equal(prior.manifest.version, redis.manifest.version)
  prior.release()

  await middleware.market('refresh')
  const installedOfficial = (await install(middleware, officialAsset, official)).installed[0]
  assert.equal(installedOfficial.source, official)
  assert.equal(installedOfficial.sha256, rabbit.sha256)
  const officialProvider = await middleware.acquire('rabbitmq')
  assert.equal(typeof officialProvider.provider.open, 'function')
  officialProvider.release()
  assert.equal((await restarted.market('removeSource', { source: thirdParty })).installed[0].source, thirdParty)
  await restarted.market('uninstall', { id: 'redis' })
  assert.deepEqual(await readdir(join(roots.database, 'objects')), [])
  assert.equal((await middleware.market('state')).installed[0].id, 'rabbitmq')
  assert.equal((await readdir(join(roots.middleware, 'objects'))).length, 1)
})

test('all 12 built ZIPs install and expose their provider without opening connections', realPackageSupport, async context => {
  const { roots, runtime } = await fixture(context)
  const entries = {
    database: ['mongodb', 'mysql', 'postgres', 'redis', 'sqlite', 'tdengine'],
    middleware: ['activemq', 'kafka', 'mqtt', 'pulsar', 'rabbitmq', 'rocketmq']
  }
  for (const [target, ids] of Object.entries(entries)) {
    const packages = {}
    for (const id of ids) packages[id] = await loadArtifact(target, id)
    const mock = mockHost({ packages })
    const running = runtime(target, mock.host)
    for (const id of ids) {
      await running.market('importLocal', { handleId: id })
      const lease = await running.acquire(id)
      assert.equal(lease.manifest.id, id)
      assert.equal(typeof lease.provider.open, 'function', `${id} should expose its bundled adapter`)
      lease.release()
    }
    assert.deepEqual((await running.descriptors()).map(item => item.id).sort(), ids)
    assert.equal((await readdir(join(roots[target], 'objects'))).length, ids.length)
    assert.deepEqual(mock.calls, [])
  }
})

test('stalled GitHub downloads leave offline operations usable and cannot overwrite later driver decisions', { ...realPackageSupport, timeout: 7000 }, async context => {
  const { runtime } = await fixture(context)
  const redis = await loadArtifact('database', 'redis'), postgres = await loadArtifact('database', 'postgres')
  const second = repack(redis, nextPatch(redis)), third = repack(redis, nextPatch(redis, 2))
  const entries = [asset(redis), asset(second), asset(third)]
  const urls = new Map([[registryUrl(official), () => registry(official, entries)]])
  const response = pkg => () => new Response(pkg.bytes)
  for (const [index, pkg] of [redis, second, third].entries()) urls.set(assetUrl(official, entries[index]), response(pkg))
  const mock = mockHost({ packages: { postgres, redis }, urls })
  const running = runtime('database', mock.host)
  const requestInstall = index => running.market('install', { id: 'redis', source: official, version: entries[index].version })
  async function stalled(url, start, doOffline, reply, expected) {
    const original = urls.get(url), arrived = Promise.withResolvers(), finish = Promise.withResolvers()
    urls.set(url, () => { arrived.resolve(); return finish.promise })
    const rejected = assert.rejects(start(), expected)
    try {
      await arrived.promise
      await doOffline()
    } finally {
      finish.resolve(reply())
      if (original) urls.set(url, original)
      else urls.delete(url)
      await rejected
    }
  }
  const current = async id => (await running.market('state')).installed.find(item => item.id === id)

  await running.market('refresh')
  await requestInstall(0)
  await stalled(registryUrl(thirdParty), () => running.market('addSource', { repository: thirdParty }), async () => {
    await running.market('importLocal', { handleId: 'postgres' })
    const lease = await running.acquire('postgres'); lease.release()
    assert.equal((await current('postgres')).source, 'local')
    await running.market('removeSource', { source: thirdParty })
  }, () => registry(thirdParty, []), /source changed while its index was downloading/)
  assert.deepEqual((await running.market('state')).sources.map(source => source.id), [official])

  await stalled(assetUrl(official, entries[1]), () => requestInstall(1), async () => {
    assert.equal((await current('redis')).version, redis.manifest.version)
    const lease = await running.acquire('redis'); assert.equal(lease.manifest.version, redis.manifest.version); lease.release()
    await assert.rejects(requestInstall(1), /download is already in progress/)
    await running.market('disable', { id: 'redis' })
    await running.market('enable', { id: 'redis' })
  }, response(second), /driver or source changed while the ZIP was downloading/)
  assert.equal((await current('redis')).version, redis.manifest.version)
  assert.equal(mock.confirmations.filter(item => item.detail?.includes(second.sha256)).length, 0)

  await requestInstall(1)
  await stalled(assetUrl(official, entries[2]), () => requestInstall(2), async () => {
    await running.market('rollback', { id: 'redis' })
    assert.equal((await current('redis')).version, redis.manifest.version)
  }, response(third), /driver or source changed while the ZIP was downloading/)

  await stalled(assetUrl(official, entries[2]), () => requestInstall(2), async () => {
    await running.market('uninstall', { id: 'redis' })
    await running.market('importLocal', { handleId: 'redis' })
    assert.equal((await current('redis')).source, 'local')
  }, response(third), /driver or source changed while the ZIP was downloading/)

  await stalled(assetUrl(official, entries[2]), async () => {
    await running.market('uninstall', { id: 'redis' })
    return requestInstall(2)
  }, async () => {
    const lease = await running.acquire('postgres'); assert.ok(lease); lease.release()
    assert.equal((await current('postgres')).trusted, true)
  }, () => new Response(null, { status: 503 }), /GitHub asset unavailable/)
  assert.equal(await current('redis'), undefined)
  assert.equal(mock.confirmations.filter(item => item.detail?.includes(third.sha256)).length, 0)
})

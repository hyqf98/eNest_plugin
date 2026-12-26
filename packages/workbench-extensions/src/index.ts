/**
 * index.ts — 工作台扩展运行时：内置/已安装驱动的加载、视图租约与市场操作
 */
import { Module, createRequire, isBuiltin } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import { compileFunction } from 'node:vm'
import { hash, inspectZip, readLocalExtensionZip } from '#extension-archive'
import { ENTRY, MAX_ZIP_BYTES, OFFICIAL_REPOSITORY, compatible, extensionId, record, repositoryName, targetName, text, validateManifest, versionNumber } from '#extension-contract'
import type { ExtensionAsset, ExtensionDescriptor, ExtensionTarget } from '#extension-contract'
import { createExtensionFetch, fetchAsset, fetchRegistry } from '#extension-network'
import type { ExtensionFetch } from '#extension-network'
import { MAX_INSTALLED, MAX_SOURCES, MAX_STORAGE_BYTES, collectGarbage, loadStore, ownedDirectory, saveObject, saveStore, verifyInstalledManifest, verifyObject, verifyPackageContent, verifyPackageManifest } from '#extension-store'
import type { DriverRecord, ExtensionContent, ExtensionStore, Installation } from '#extension-store'

export { readLocalExtensionZip, createExtensionFetch }
export type { ExtensionDescriptor, ExtensionTarget }

export interface BundledExtension extends ExtensionContent {
  viewFiles: Readonly<Record<string, string>>
}

interface BundledVersion extends BundledExtension {
  object: string
  directory: string
  sha256: string
}
type DriverVersion = Installation | BundledVersion

export interface ExtensionRuntimeOptions {
  target: ExtensionTarget
  owner: string
  root?: string
  bundled?: { root: string, entries: readonly BundledExtension[] }
  host: {
    confirm(title: string, message: string, detail?: string): boolean | Promise<boolean>
    readLocal?(handleId: string): Promise<Uint8Array>
    resolveProxy?(url: string): Promise<unknown>
    fetch?: ExtensionFetch
  }
  assertCurrent?: () => void
}

export interface ExtensionState {
  installed: (ExtensionDescriptor & { enabled: boolean, trusted: boolean, source: string, sha256: string, canRollback: boolean, installedBytes: number, rollbackBytes: number, builtin: boolean, builtinVersion?: string, bundledBytes?: number })[]
  catalog: (ExtensionAsset & { source: string })[]
  sources: { id: string, label: string, official: boolean, counts?: { published: number, forTarget: number, compatible: number } }[]
  errors: string[]
}

export interface ExtensionViewLease {
  type: 'view' | 'settings'
  root: string
  entry: string
  digest: string
  files: Readonly<Record<string, string>>
  actions: string[]
  title: string
  release(): void
}

export interface ExtensionRuntime<Provider> {
  descriptors(): Promise<ExtensionDescriptor[]>
  load(key: string): Promise<Provider | null>
  acquire(key: string): Promise<{ provider: Provider, manifest: ExtensionDescriptor, release(): void } | null>
  view(key: string, viewId: string): Promise<ExtensionViewLease | null>
  completion(key: string, input: unknown): Promise<unknown>
  market(action: string, input?: unknown): Promise<ExtensionState>
  dispose(): void
}

const copy = <Value>(value: Value): Value => structuredClone(value)
const isApproved = (item: Installation): boolean => item.approved === item.sha256 && compatible(item.manifest)
const sameSource = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()
const describeError = (error: unknown): string => error instanceof Error ? error.message.slice(0, 256) : 'Unknown extension error'
const confirmations = { enable: '启用驱动', disable: '禁用驱动', uninstall: '卸载驱动', trust: '信任驱动', rollback: '回退驱动' }
const MAX_REMOTE_OPERATIONS = 4
const MAX_IDLE_MODULES = 2

function copyStore(current: ExtensionStore): ExtensionStore {
  const state = copy(current)
  state.drivers = Object.assign(Object.create(null), state.drivers)
  return state
}

export function createExtensionRuntime<Provider = unknown>(options: ExtensionRuntimeOptions): ExtensionRuntime<Provider> {
  const target = targetName(options.target), owner = text(options.owner, 180, 'parent plugin ID'), root = options.root
  if (root !== undefined && !isAbsolute(root)) throw new Error('Extension directory is not an absolute host path')
  const builtins = new Map<string, BundledVersion>()
  if (options.bundled) {
    if (!isAbsolute(options.bundled.root)) throw new Error('Bundled extension directory is not an absolute plugin package path')
    for (const entry of options.bundled.entries) {
      const manifest = validateManifest(entry.manifest, target)
      if (builtins.has(manifest.id)) throw new Error('Duplicate bundled extension ID')
      if (!compatible(manifest)) continue
      builtins.set(manifest.id, { ...copy(entry), manifest, object: `builtin:${manifest.id}`, directory: join(options.bundled.root, manifest.id), sha256: entry.tree })
    }
  }
  const abort = new AbortController(), versions = new Map<string, number>(), catalogs = new Map<string, ExtensionAsset[]>()
  // 仅保留通过平台校验的可安装包，另外记录各阶段数量，便于区分空索引、其他工作台和平台差异。
  const sourceCounts = new Map<string, { published: number, forTarget: number, compatible: number }>()
  const updateCatalog = (sourceKey: string, entries: ExtensionAsset[]) => {
    const forTarget = entries.filter(item => item.target === target)
    const available = forTarget.filter(compatible)
    sourceCounts.set(sourceKey, { published: entries.length, forTarget: forTarget.length, compatible: available.length })
    catalogs.set(sourceKey, available)
  }
  const modules = new Map<string, { default: Provider, completion?: (input: unknown) => unknown }>()
  const remoteRequests = new Map<string, { changed: boolean }>()
  const fetch = options.host.fetch ?? createExtensionFetch(options.host.resolveProxy)
  let errors: string[] = [], loaded: ExtensionStore | undefined, work = Promise.resolve(), pending = 0
  let refreshing: Promise<ExtensionState> | undefined, sourcesRevision = 0, refreshedAt = 0
  const assertCurrent = () => { abort.signal.throwIfAborted(); options.assertCurrent?.() }
  const requireRoot = (): string => {
    if (!root) throw new Error('This eNest version does not provide a private extension store; update eNest')
    return root
  }
  const serial = <Value>(callback: () => Promise<Value>): Promise<Value> => {
    assertCurrent()
    if (pending >= 12) throw new Error('Extension operation queue is full')
    pending++
    const result = work.then(() => { assertCurrent(); return callback() })
    work = result.then(() => { pending-- }, () => { pending-- })
    return result
  }
  const remote = async <Value>(key: string, callback: (request: { changed: boolean }) => Promise<Value>): Promise<Value> => {
    assertCurrent()
    if (remoteRequests.has(key)) throw new Error('A download is already in progress for this driver or source')
    if (remoteRequests.size >= MAX_REMOTE_OPERATIONS) throw new Error('Too many extension downloads in progress')
    const request = { changed: false }
    remoteRequests.set(key, request)
    try { return await callback(request) }
    finally { remoteRequests.delete(key) }
  }
  const invalidate = (key: string): void => {
    const request = remoteRequests.get(key)
    if (request) request.changed = true
  }
  const store = async (): Promise<ExtensionStore> => {
    if (loaded) return loaded
    if (!root) return { schemaVersion: 1, owner, target, sources: [], drivers: Object.create(null) }
    const state = await loadStore(root, owner, target)
    assertCurrent()
    loaded = state
    return state
  }
  const listedSources = (state: ExtensionStore) => [OFFICIAL_REPOSITORY, ...state.sources.filter(source => !sameSource(source, OFFICIAL_REPOSITORY))]
  const listedIds = (state: ExtensionStore) => new Set([...builtins.keys(), ...Object.keys(state.drivers)])
  const snapshot = (state: ExtensionStore): ExtensionState => copy({
    installed: [
      ...[...builtins.values()].filter(item => !state.drivers[item.manifest.id]).map(item => ({ ...item.manifest, enabled: true, trusted: true, source: 'builtin', sha256: item.sha256, canRollback: false, installedBytes: 0, rollbackBytes: 0, builtin: true, builtinVersion: item.manifest.version, bundledBytes: item.bytes })),
      ...Object.entries(state.drivers).map(([id, driver]) => {
        const builtinVersion = builtins.get(id)?.manifest.version, rollbackBytes = driver.previous?.bytes ?? 0
        return { ...driver.active.manifest, enabled: driver.enabled, trusted: isApproved(driver.active), source: driver.active.source, sha256: driver.active.sha256, canRollback: !!driver.previous && isApproved(driver.previous), installedBytes: driver.active.bytes + rollbackBytes, rollbackBytes, builtin: false, ...(builtinVersion ? { builtinVersion } : {}) }
      })
    ],
    catalog: listedSources(state).flatMap(source => (catalogs.get(source.toLowerCase()) ?? []).map(item => ({ ...item, source }))),
    sources: listedSources(state).map(source => ({
      id: source, label: source, official: sameSource(source, OFFICIAL_REPOSITORY), counts: sourceCounts.get(source.toLowerCase()),
    })),
    errors
  })
  const selectedVersion = (state: ExtensionStore, id: string): DriverVersion | undefined => state.drivers[id]?.active ?? builtins.get(id)
  const availableVersion = (state: ExtensionStore, id: string): DriverVersion | undefined => {
    const driver = state.drivers[id]
    if (driver) return driver.enabled && isApproved(driver.active) ? driver.active : undefined
    return builtins.get(id)
  }
  const ensureIdle = (state: ExtensionStore, id: string): void => {
    const item = selectedVersion(state, id)
    if (item && versions.has(item.object)) throw new Error('The driver has active sessions or views; close them first')
  }
  const assertInstallIdentity = (existing: DriverRecord | undefined, source: string, version: string, digest: string): void => {
    if (existing && !sameSource(existing.active.source, source)) throw new Error('此驱动 ID 已由另一来源安装。请先卸载现有驱动，再切换来源。')
    for (const item of [existing?.active, existing?.previous]) {
      if (item?.manifest.version === version && item.sha256 !== digest) throw new Error('同一来源的此版本已存在，但 SHA-256 不一致；不得覆盖已安装版本。')
    }
  }
  const rememberIdleModule = (object: string): void => {
    const cached = modules.get(object)
    if (!cached) return
    modules.delete(object)
    modules.set(object, cached)
    const idle = [...modules.keys()].filter(key => !versions.has(key))
    for (const expired of idle.slice(0, -MAX_IDLE_MODULES)) modules.delete(expired)
  }
  const pin = (item: DriverVersion): (() => void) => {
    versions.set(item.object, (versions.get(item.object) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const count = versions.get(item.object)
      if (count === 1) {
        versions.delete(item.object)
        rememberIdleModule(item.object)
      } else if (count !== undefined) versions.set(item.object, count - 1)
    }
  }
  const approved = async (key: string): Promise<DriverVersion | undefined> => {
    const item = availableVersion(await store(), extensionId(key))
    assertCurrent()
    return item
  }
  const driverModule = async (item: DriverVersion) => {
    const cached = modules.get(item.object)
    if (cached) return cached
    const { directory, code } = 'directory' in item
      ? await verifyPackageContent(item.directory, item, true)
      : await verifyObject(requireRoot(), item, true)
    assertCurrent()
    if (!code) throw new Error('Verified driver entry is missing')
    const entry = join(directory, ENTRY), module = new Module(entry), builtinRequire = createRequire(entry)
    const builtinName = (name: string): string => {
      if (!isBuiltin(name)) throw Object.assign(new Error(`Driver dependency is not in the approved single-file bundle: ${name}`), { code: 'MODULE_NOT_FOUND' })
      return name.startsWith('node:') ? name : `node:${name}`
    }
    const require = Object.assign((name: string) => builtinRequire(builtinName(name)), { resolve: (name: string) => builtinRequire.resolve(builtinName(name)) })
    module.filename = entry
    module.require = require
    const execute = compileFunction(new TextDecoder('utf-8', { fatal: true }).decode(code), ['exports', 'require', 'module', '__filename', '__dirname'], { filename: entry })
    execute.call(module.exports, module.exports, require, module, entry, dirname(entry))
    module.loaded = true
    const exports = module.exports
    if (!exports || !Object.hasOwn(exports, 'default') || !exports.default || !['object', 'function'].includes(typeof exports.default)) {
      throw new Error('Driver does not export its provider as default')
    }
    const result = { default: exports.default as Provider, ...(typeof exports.completion === 'function' ? { completion: exports.completion as (input: unknown) => unknown } : {}) }
    modules.set(item.object, result)
    return result
  }
  const leaseModule = async (item: DriverVersion) => {
    const release = pin(item)
    try {
      const driver = await driverModule(item)
      assertCurrent()
      return { driver, release }
    } catch (error) { release(); throw error }
  }
  const confirm = async (title: string, message: string, detail?: string): Promise<void> => {
    const accepted = await options.host.confirm(title, message, detail)
    assertCurrent()
    if (accepted !== true) throw new Error('Driver operation was cancelled')
  }
  const persist = async (next: ExtensionStore, changedDriver?: string): Promise<void> => {
    const directory = requireRoot()
    await saveStore(directory, next, assertCurrent)
    loaded = next
    if (changedDriver) invalidate(`driver:${changedDriver}`)
    const kept = new Set([...listedIds(next)].map(id => availableVersion(next, id)?.object))
    for (const object of modules.keys()) {
      if (kept.has(object) || versions.has(object)) continue
      modules.delete(object)
    }
    await collectGarbage(directory, next, assertCurrent).catch(() => { errors = [...errors.slice(-11), 'Unused driver files could not be cleaned; retry from the market.'] })
  }
  const refreshIndexes = async (ifStale: boolean): Promise<ExtensionState> => {
    const start = await serial(async () => {
      requireRoot()
      const state = await store()
      if (ifStale && Date.now() - refreshedAt < 60000) return { cached: snapshot(state) }
      return { sources: listedSources(state), revision: sourcesRevision }
    })
    if (start.cached) return start.cached
    const results = await Promise.all(start.sources!.map(async source => {
      try { return { source, registry: await fetchRegistry(source, abort.signal, fetch) } }
      catch (error) { return { source, error: describeError(error) } }
    }))
    return serial(async () => {
      const state = await store()
      if (sourcesRevision === start.revision) {
        errors = []
        for (const result of results) {
          const sourceKey = result.source.toLowerCase()
          if (result.registry) updateCatalog(sourceKey, result.registry.extensions)
          else {
            catalogs.delete(sourceKey)
            sourceCounts.delete(sourceKey)
            errors.push(`${result.source}: ${result.error}`)
          }
        }
        refreshedAt = Date.now()
      }
      return snapshot(state)
    })
  }
  const install = async (state: ExtensionStore, bytes: Uint8Array, source: string, expected?: ExtensionAsset | Pick<ExtensionAsset, 'id' | 'version'>): Promise<void> => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength <= 0 || bytes.byteLength > MAX_ZIP_BYTES) throw new Error('Driver ZIP exceeds the supported size')
    const packageBytes = Buffer.from(bytes)
    const published = expected && 'sha256' in expected ? expected : undefined
    if (published && (packageBytes.length !== published.size || hash(packageBytes) !== published.sha256)) throw new Error('ZIP size or SHA-256 does not match its release index')
    const archive = inspectZip(packageBytes, target), manifest = archive.manifest
    if (expected && (manifest.id !== expected.id || manifest.version !== expected.version)) throw new Error('驱动包清单与所选的驱动或版本不符')
    if (!compatible(manifest) || (published && (manifest.target !== published.target || JSON.stringify(manifest.platforms ?? []) !== JSON.stringify(published.platforms ?? [])))) throw new Error('Driver package is not compatible with the requested release')
    const existing = state.drivers[manifest.id]
    ensureIdle(state, manifest.id)
    assertInstallIdentity(existing, source, manifest.version, archive.sha256)
    const repairing = existing?.active.manifest.version === manifest.version
    if (existing && repairing && isApproved(existing.active) && await verifyObject(requireRoot(), existing.active).catch(() => null)) return
    if (!existing && Object.keys(state.drivers).length >= MAX_INSTALLED) throw new Error('Too many installed extensions')
    const bytesStored = [...archive.files.values()].reduce((size, file) => size + file.length, 0)
    const retained = Object.values(state.drivers).reduce((size, driver) => size + driver.active.bytes + (driver.previous?.bytes ?? 0), 0) - ((repairing ? existing?.active : existing?.previous)?.bytes ?? 0)
    if (retained + bytesStored > MAX_STORAGE_BYTES) throw new Error('Private extension storage quota reached')
    const override = builtins.has(manifest.id) ? '\n安装后将使用此版本覆盖随插件提供的版本；卸载此安装版本可恢复内置版本。' : ''
    await confirm('信任并安装驱动', `${manifest.name} ${manifest.version} 可在该工作台中执行本机代码。请核对来源和摘要，仅安装您信任的驱动。${override}`, `工作台：${owner}\n驱动 ID：${manifest.id}\n来源：${source === 'local' ? '本地 ZIP' : source}\nSHA-256：${archive.sha256}`)
    await collectGarbage(requireRoot(), state, assertCurrent)
    const item = await saveObject(requireRoot(), archive, source, assertCurrent)
    const previous = repairing ? existing?.previous : existing?.active
    state.drivers[manifest.id] = { active: item, ...(previous ? { previous } : {}), enabled: existing?.enabled ?? true }
    try { await persist(state, manifest.id) }
    catch (error) {
      const current = await store()
      await collectGarbage(requireRoot(), current, assertCurrent).catch(() => {})
      throw error
    }
  }
  const mutateDriver = async (state: ExtensionStore, action: keyof typeof confirmations, id: string): Promise<void> => {
    const driver = state.drivers[id]
    if (!driver) throw new Error(builtins.has(id) ? '内置驱动只读，可安装扩展版本覆盖。' : 'Driver is not installed')
    if ((action === 'enable' && driver.enabled && isApproved(driver.active)) || (action === 'disable' && !driver.enabled)) return
    ensureIdle(state, id)
    const selected = action === 'rollback' ? driver.previous : driver.active
    if (!selected || (action === 'rollback' && !isApproved(selected))) throw new Error('No approved prior driver version is available')
    if (['enable', 'trust', 'rollback'].includes(action)) await verifyObject(requireRoot(), selected)
    if (action === 'enable' && !isApproved(selected)) throw new Error('Driver must be explicitly trusted before enabling')
    const restoringBuiltin = action === 'uninstall' && builtins.has(id)
    const restore = restoringBuiltin ? '\n将卸载当前安装版本，恢复随插件提供的内置版本。' : ''
    await confirm(restoringBuiltin ? '恢复内置版' : confirmations[action], `${selected.manifest.name} ${selected.manifest.version}${restore}`, `工作台：${owner}\n来源：${selected.source === 'local' ? '本地 ZIP' : selected.source}\nSHA-256：${selected.sha256}`)
    if (action === 'uninstall') delete state.drivers[id]
    else if (action === 'enable' || action === 'disable') driver.enabled = action === 'enable'
    else if (action === 'trust') driver.active.approved = selected.sha256
    else if (action === 'rollback') { driver.previous = driver.active; driver.active = selected }
    await persist(state, id)
  }
  const acquire = (key: string) => serial(async () => {
    const item = await approved(key)
    if (!item) return null
    const manifest = copy(item.manifest)
    const { driver, release } = await leaseModule(item)
    return { provider: driver.default, manifest, release }
  })
  const refresh = async (input: unknown): Promise<ExtensionState> => {
    assertCurrent()
    const params = record(input, 'extension operation arguments')
    return refreshing ??= refreshIndexes(params.ifStale === true).finally(() => { refreshing = undefined })
  }
  const addSource = async (input: unknown): Promise<ExtensionState> => {
    const source = repositoryName(record(input, 'extension operation arguments').repository)
    return remote(`source:${source.toLowerCase()}`, async request => {
      const initial = await serial(async () => {
        requireRoot()
        const state = await store()
        if (listedSources(state).some(registered => sameSource(registered, source))) return snapshot(state)
        if (state.sources.length >= MAX_SOURCES) throw new Error('Too many extension sources')
      })
      if (initial) return initial
      await confirm('添加 GitHub 驱动来源', `允许此工作台从 ${source} 读取驱动索引吗？`, '此操作不会安装任何驱动。安装时仍需要核对来源和摘要并单独确认。')
      const registry = await fetchRegistry(source, abort.signal, fetch)
      return serial(async () => {
        const current = await store()
        if (request.changed) throw new Error('The extension source changed while its index was downloading; retry from the market')
        if (listedSources(current).some(registered => sameSource(registered, source))) return snapshot(current)
        if (current.sources.length >= MAX_SOURCES) throw new Error('Too many extension sources')
        const state = copyStore(current)
        state.sources.push(source)
        await persist(state)
        sourcesRevision++; refreshedAt = 0
        updateCatalog(source.toLowerCase(), registry.extensions)
        return snapshot(state)
      })
    })
  }
  const installRemote = async (input: unknown): Promise<ExtensionState> => {
    const params = record(input, 'extension operation arguments')
    const id = extensionId(params.id), version = versionNumber(params.version), repository = repositoryName(params.source)
    return remote(`driver:${id}`, async request => {
      const picked = await serial(async () => {
        requireRoot()
        const state = await store()
        const source = listedSources(state).find(registered => sameSource(registered, repository))
        if (!source) throw new Error('Unknown extension source')
        const existing = state.drivers[id]
        ensureIdle(state, id)
        const asset = (catalogs.get(source.toLowerCase()) ?? []).find(candidate => candidate.id === id && candidate.version === version)
        if (!asset) throw new Error('Driver release is not in the verified source index; refresh and retry')
        assertInstallIdentity(existing, source, asset.version, asset.sha256)
        return { source, asset, revision: sourcesRevision }
      })
      const bytes = await fetchAsset(picked.source, picked.asset, abort.signal, fetch)
      return serial(async () => {
        const current = await store()
        const asset = (catalogs.get(picked.source.toLowerCase()) ?? []).find(candidate => candidate.id === id && candidate.version === version)
        if (request.changed || sourcesRevision !== picked.revision || !asset || asset.sha256 !== picked.asset.sha256
          || asset.size !== picked.asset.size || asset.tag !== picked.asset.tag || asset.asset !== picked.asset.asset) throw new Error('The driver or source changed while the ZIP was downloading; retry from the market')
        await install(copyStore(current), bytes, picked.source, picked.asset)
        assertCurrent()
        return snapshot(loaded ?? current)
      })
    })
  }

  return {
    descriptors: () => serial(async () => {
      const state = await store(), manifests: ExtensionDescriptor[] = []
      for (const id of listedIds(state)) {
        const item = availableVersion(state, id)
        if (!item) continue
        const valid = await ('directory' in item ? verifyPackageManifest(item.directory, item) : verifyInstalledManifest(requireRoot(), item)).catch(() => null)
        assertCurrent()
        if (valid) manifests.push(valid)
      }
      return manifests
    }),
    load: key => serial(async () => {
      const item = await approved(key)
      if (!item) return null
      const { driver, release } = await leaseModule(item)
      release()
      return driver.default
    }),
    acquire,
    view: (key, viewId) => serial(async () => {
      const item = await approved(key)
      const view = item?.manifest.views?.find(view => view.id === extensionId(viewId))
      if (!view || !item) return null
      const prefix = `views/${view.id}/`
      const found = 'directory' in item
        ? { directory: item.directory, files: new Map(Object.entries(item.viewFiles)) }
        : await verifyObject(requireRoot(), item)
      if ('directory' in item) {
        await verifyPackageManifest(item.directory, item)
        await ownedDirectory(join(item.directory, 'views', view.id))
        if (!found.files.has(view.entry)) throw new Error('Bundled driver view entry is missing from the package inventory')
      }
      assertCurrent()
      const files = Object.fromEntries([...found.files].filter(([name]) => name.startsWith(prefix)).map(([name, digest]) => [name.slice(prefix.length), digest]))
      return { type: view.type ?? 'view', root: join(found.directory, 'views', view.id), entry: view.entry.slice(prefix.length), digest: item.sha256, files, actions: [...(view.actions ?? [])], title: view.title, release: pin(item) }
    }),
    completion: async (key, input) => {
      const lease = await serial(async () => {
        const item = await approved(key)
        return item?.manifest.completion ? leaseModule(item) : null
      })
      if (!lease) return null
      try { const result = await lease.driver.completion?.(input); assertCurrent(); return result ?? null }
      finally { lease.release() }
    },
    market: (action, input = {}) => {
      if (action === 'refresh') return refresh(input)
      if (action === 'addSource') return addSource(input)
      if (action === 'install') return installRemote(input)
      return serial(async () => {
        const params = record(input, 'extension operation arguments'), current = await store()
        if (action === 'state') return snapshot(current)
        requireRoot()
        const state = copyStore(current)
        if (action === 'removeSource') {
          const source = repositoryName(params.source), key = source.toLowerCase()
          if (sameSource(source, OFFICIAL_REPOSITORY)) throw new Error('The official source cannot be removed')
          if (!state.sources.some(registered => sameSource(registered, source))) { invalidate(`source:${key}`); return snapshot(current) }
          await confirm('移除 GitHub 驱动来源', source, '此前已安装并信任的驱动会保留。')
          state.sources = state.sources.filter(registered => !sameSource(registered, source))
          await persist(state)
          invalidate(`source:${key}`)
          sourcesRevision++; refreshedAt = 0
          catalogs.delete(key)
          sourceCounts.delete(key)
        } else if (action === 'importLocal') {
          if (!options.host.readLocal) throw new Error('Local driver ZIP import is not available')
          const expected = params.id === undefined && params.version === undefined ? undefined : { id: extensionId(params.id), version: versionNumber(params.version) }
          await install(state, await options.host.readLocal(text(params.handleId, 512, 'ZIP handle')), 'local', expected)
        } else if (Object.hasOwn(confirmations, action)) await mutateDriver(state, action as keyof typeof confirmations, extensionId(params.id))
        else throw new Error('Unknown extension market operation')
        assertCurrent()
        return snapshot(loaded ?? state)
      })
    },
    dispose: () => {
      abort.abort(new Error('Extension runtime is disposed'))
      modules.clear()
      versions.clear()
      catalogs.clear()
      sourceCounts.clear()
    }
  }
}

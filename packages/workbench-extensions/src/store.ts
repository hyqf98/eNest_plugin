import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, realpath, rename, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { hash, readBoundedFile } from '#extension-archive'
import { ENTRY, MANIFEST, MAX_FILES, MAX_FILE_BYTES, MAX_MANIFEST_BYTES, MAX_UNPACKED_BYTES, extensionFile, extensionId, packagePath, parseJson, record, repositoryName, sha256Value, validateManifest } from '#extension-contract'
import type { ExtensionDescriptor, ExtensionTarget } from '#extension-contract'

export const MAX_INSTALLED = 48
export const MAX_SOURCES = 6
export const MAX_STORAGE_BYTES = 512 * 1024 * 1024
const MAX_STATE_BYTES = 5 * 1024 * 1024
const objectIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

export interface ExtensionContent {
  manifest: ExtensionDescriptor
  manifestSha256: string
  tree: string
  bytes: number
}
export interface Installation extends ExtensionContent {
  object: string
  source: string
  sha256: string
  approved: string | null
}
export interface DriverRecord {
  active: Installation
  previous?: Installation
  enabled: boolean
}
export interface ExtensionStore {
  schemaVersion: 1
  owner: string
  target: ExtensionTarget
  sources: string[]
  drivers: Record<string, DriverRecord>
}

function validInstall(input: unknown, id: string, target: ExtensionTarget): Installation {
  const item = record(input, 'installation record'), manifest = validateManifest(item.manifest, target)
  const sha256 = sha256Value(item.sha256), manifestSha256 = sha256Value(item.manifestSha256), tree = sha256Value(item.tree)
  if (manifest.id !== id || typeof item.object !== 'string' || !objectIdPattern.test(item.object) || !Number.isSafeInteger(item.bytes) || Number(item.bytes) <= 0 || Number(item.bytes) > MAX_UNPACKED_BYTES || (item.approved !== null && item.approved !== sha256)) throw new Error('Invalid installed extension identity')
  const source = item.source === 'local' ? 'local' : repositoryName(item.source)
  return { object: item.object, manifest, source, sha256, manifestSha256, tree, bytes: Number(item.bytes), approved: item.approved as string | null }
}

export async function ownedDirectory(path: string, create = false): Promise<string> {
  if (!isAbsolute(path)) throw new Error('Extension directory must be host-owned and absolute')
  if (create) {
    try { await mkdir(path, { mode: 0o700 }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  }
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new Error('Unsafe extension directory')
  return path
}

export async function loadStore(root: string, owner: string, target: ExtensionTarget): Promise<ExtensionStore> {
  await ownedDirectory(root)
  let bytes: Buffer
  try { bytes = await readBoundedFile(join(root, 'installed.json'), MAX_STATE_BYTES) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schemaVersion: 1, owner, target, sources: [], drivers: Object.create(null) }
    throw error
  }
  const state = record(parseJson(bytes, MAX_STATE_BYTES, 'installed extension state'), 'installed extension state')
  if (state.schemaVersion !== 1 || state.owner !== owner || state.target !== target || !Array.isArray(state.sources) || state.sources.length > MAX_SOURCES) throw new Error('Extension store belongs to another workbench')
  const sources = state.sources.map(repositoryName)
  if (new Set(sources.map(source => source.toLowerCase())).size !== sources.length) throw new Error('Duplicate extension source')
  const drivers: Record<string, DriverRecord> = Object.create(null), entries = Object.entries(record(state.drivers, 'installed driver records')), objects = new Set<string>()
  if (entries.length > MAX_INSTALLED) throw new Error('Too many installed extensions')
  let total = 0
  for (const [id, inputDriver] of entries) {
    extensionId(id)
    const driver = record(inputDriver, 'driver record')
    if (typeof driver.enabled !== 'boolean') throw new Error('Invalid extension enabled state')
    const active = validInstall(driver.active, id, target), previous = driver.previous === undefined ? undefined : validInstall(driver.previous, id, target)
    if (previous && previous.source.toLowerCase() !== active.source.toLowerCase()) throw new Error('Installed driver origin does not match its prior version')
    for (const item of previous ? [active, previous] : [active]) {
      if (objects.has(item.object)) throw new Error('Conflicting extension object IDs')
      objects.add(item.object); total += item.bytes
    }
    drivers[id] = { active, ...(previous ? { previous } : {}), enabled: driver.enabled }
  }
  if (total > MAX_STORAGE_BYTES) throw new Error('Installed extension quota exceeded')
  return { schemaVersion: 1, owner, target, sources, drivers }
}

export async function saveStore(root: string, state: ExtensionStore, assertCurrent: () => void): Promise<void> {
  await ownedDirectory(root)
  const bytes = Buffer.from(`${JSON.stringify(state)}\n`)
  if (bytes.length > MAX_STATE_BYTES) throw new Error('Extension store metadata quota exceeded')
  const staged = join(root, `.state-${randomUUID()}`)
  try {
    const handle = await open(staged, 'wx', 0o600)
    try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
    assertCurrent()
    await rename(staged, join(root, 'installed.json'))
    await syncDirectory(root)
  } finally { await rm(staged, { force: true }).catch(() => {}) }
}

async function syncDirectory(path: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(path, 'r').catch(() => null)
  if (!handle) return
  try { await handle.sync() } catch {}
  finally { await handle.close().catch(() => {}) }
}

export function fingerprint(entries: [string, string][]): string {
  return createHash('sha256').update(JSON.stringify(entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))).digest('hex')
}

export async function saveObject(root: string, archive: {files: Map<string, Buffer>, manifest: ExtensionDescriptor, sha256: string}, source: string, assertCurrent: () => void): Promise<Installation> {
  const objects = await ownedDirectory(join(root, 'objects'), true)
  const object = randomUUID(), stage = join(objects, `.stage-${object}`), digests: [string, string][] = [], directories = new Set([stage])
  let bytes = 0
  await mkdir(stage, { mode: 0o700 })
  try {
    for (const [relative, content] of archive.files) {
      assertCurrent()
      const parts = relative.split('/'), filename = parts.pop()!
      let directory = stage
      for (const part of parts) {
        directory = join(directory, part)
        if (!directories.has(directory)) { await mkdir(directory, { mode: 0o700 }); directories.add(directory) }
      }
      const handle = await open(join(directory, filename), 'wx', 0o400)
      try { await handle.writeFile(content); await handle.sync() } finally { await handle.close() }
      bytes += content.length; digests.push([relative, hash(content)])
    }
    for (const directory of [...directories].reverse()) await syncDirectory(directory)
    assertCurrent()
    await rename(stage, join(objects, object))
    await syncDirectory(objects)
    return { object, manifest: archive.manifest, source, sha256: archive.sha256, manifestSha256: hash(archive.files.get(MANIFEST)!), tree: fingerprint(digests), bytes, approved: archive.sha256 }
  } finally { await rm(stage, { force: true, recursive: true }).catch(() => {}) }
}

export async function verifyPackageManifest(directory: string, content: ExtensionContent): Promise<ExtensionDescriptor> {
  const contents = await readBoundedFile(join(await ownedDirectory(directory), MANIFEST), MAX_MANIFEST_BYTES)
  if (hash(contents) !== content.manifestSha256) throw new Error('Extension manifest digest changed')
  const manifest = validateManifest(parseJson(contents, MAX_MANIFEST_BYTES, 'extension manifest'), content.manifest.target)
  if (JSON.stringify(manifest) !== JSON.stringify(content.manifest)) throw new Error('Extension manifest changed')
  return manifest
}

export function verifyInstalledManifest(root: string, installation: Installation): Promise<ExtensionDescriptor> {
  return verifyPackageManifest(join(root, 'objects', installation.object), installation)
}

export function verifyObject(root: string, installation: Installation, includeEntry = false) {
  return verifyPackageContent(join(root, 'objects', installation.object), installation, includeEntry)
}

export async function verifyPackageContent(path: string, content: ExtensionContent, includeEntry = false): Promise<{ directory: string, files: Map<string, string>, code?: Buffer }> {
  const object = await ownedDirectory(path)
  const digests: [string, string][] = [], visited = new Set<string>()
  let total = 0, count = 0, code: Buffer | undefined
  const visit = async (directory: string, prefix: string): Promise<void> => {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const rel = prefix + item.name, path = join(directory, item.name), folded = rel.toLowerCase()
      if (++count > MAX_FILES * 4 || !packagePath(rel) || visited.has(folded)) throw new Error('Unexpected installed extension file')
      visited.add(folded)
      if (item.isDirectory() && (rel === 'backend' || rel === 'views' || rel.startsWith('views/'))) { await visit(await ownedDirectory(path), rel + '/'); continue }
      if (!item.isFile() || !extensionFile(rel) || digests.length >= MAX_FILES) throw new Error('Unexpected extension entry')
      const bytes = await readBoundedFile(path, rel === MANIFEST ? MAX_MANIFEST_BYTES : MAX_FILE_BYTES)
      const digest = hash(bytes)
      total += bytes.length
      if (total > content.bytes) throw new Error('Extension exceeds approved content size')
      if (rel === MANIFEST && (digest !== content.manifestSha256 || JSON.stringify(validateManifest(parseJson(bytes, MAX_MANIFEST_BYTES, 'extension manifest'), content.manifest.target)) !== JSON.stringify(content.manifest))) throw new Error('Extension manifest changed')
      if (rel === ENTRY && includeEntry) code = bytes
      digests.push([rel, digest])
    }
  }
  await visit(object, '')
  if (content.bytes !== total || !visited.has(ENTRY) || !visited.has(MANIFEST) || fingerprint(digests) !== content.tree) throw new Error('Extension bytes differ from the approved package')
  return { directory: object, files: new Map(digests), code }
}

export async function collectGarbage(root: string, state: ExtensionStore, assertCurrent: () => void): Promise<void> {
  const objects = join(root, 'objects')
  const used = new Set(Object.values(state.drivers).flatMap(driver => [driver.active.object, driver.previous?.object]))
  const directory = await ownedDirectory(objects).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  })
  if (directory) {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (!objectIdPattern.test(item.name.replace(/^\.stage-/, '')) || used.has(item.name)) continue
      assertCurrent()
      await rm(join(directory, item.name), { recursive: true, force: true })
    }
  }
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (!item.name.startsWith('.state-') || !objectIdPattern.test(item.name.slice(7))) continue
    assertCurrent()
    await rm(join(root, item.name), { force: true })
  }
}

export const targets = ['database', 'middleware'] as const
export type ExtensionTarget = typeof targets[number]
export const ENTRY = 'backend/index.cjs'
export const MANIFEST = 'extension.json'
export const OFFICIAL_REPOSITORY = 'hyqf98/eNest_plugin'
export const MAX_ZIP_BYTES = 32 * 1024 * 1024
export const MAX_UNPACKED_BYTES = 64 * 1024 * 1024
export const MAX_FILE_BYTES = 24 * 1024 * 1024
export const MAX_FILES = 1024
export const MAX_MANIFEST_BYTES = 48 * 1024
export const MAX_INDEX_BYTES = 512 * 1024
export const MAX_INDEX_ENTRIES = 512
const platformPattern = /^(?:darwin|linux|win32)-(?:x64|arm64)$/
export const idPattern = /^[a-z][a-z0-9-]{0,47}$/
export const digestPattern = /^[a-f0-9]{64}$/
const semverPattern = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:-(?:0|[1-9]\d*|[a-zA-Z-][0-9a-zA-Z-]*|[0-9]+[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|[a-zA-Z-][0-9a-zA-Z-]*|[0-9]+[a-zA-Z-][0-9a-zA-Z-]*))*)?$/
const tagPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/
const repositoryPattern = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9._-]{0,99}$/
const fileSegment = /^[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]{0,95}$/
const reservedName = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i
const filePathPattern = /\.(?:html?|css|m?js|json|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|txt|wasm)$/i

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export interface ExtensionView {
  id: string
  title: string
  entry: string
  actions?: string[]
  type?: 'view' | 'settings'
}
export interface ExtensionDescriptor {
  schemaVersion: 1
  target: ExtensionTarget
  id: string
  name: string
  version: string
  apiVersion: 1
  entry: typeof ENTRY
  descriptor: Record<string, JsonValue>
  description?: string
  platforms?: string[]
  completion?: 'completion' | boolean
  views?: ExtensionView[]
}
export interface ExtensionAsset {
  target: ExtensionTarget
  id: string
  name: string
  version: string
  tag: string
  asset: string
  sha256: string
  size: number
  description?: string
  platforms?: string[]
}
export interface ExtensionRegistry {
  schemaVersion: 1
  repository: string
  extensions: ExtensionAsset[]
}

export function record(input: unknown, label: string): Record<string, unknown> {
  if (!input || typeof input !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw new Error(`Invalid ${label}`)
  return input as Record<string, unknown>
}

function only(input: Record<string, unknown>, fields: string[], label: string): void {
  if (Object.keys(input).some(key => !fields.includes(key))) throw new Error(`Unknown ${label} field`)
}

export function text(input: unknown, max: number, label: string): string {
  if (typeof input !== 'string' || !input.trim() || input.length > max || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(input)) throw new Error(`Invalid ${label}`)
  return input
}

export function extensionId(input: unknown): string {
  const id = text(input, 48, 'extension ID')
  if (!idPattern.test(id) || reservedName.test(id)) throw new Error('Invalid extension ID')
  return id
}

export function versionNumber(input: unknown): string {
  const version = text(input, 64, 'extension version')
  if (!semverPattern.test(version)) throw new Error('Invalid extension version')
  return version
}

export function targetName(input: unknown): ExtensionTarget {
  if (input !== 'database' && input !== 'middleware') throw new Error('Invalid extension target')
  return input
}

export function repositoryName(input: unknown): string {
  const repository = text(input, 140, 'GitHub repository')
  if (!repositoryPattern.test(repository) || repository.endsWith('.') || repository.endsWith('.git')) throw new Error('Expected GitHub OWNER/REPO')
  return repository
}

export function tagName(input: unknown): string {
  const tag = text(input, 96, 'GitHub release tag')
  if (!tagPattern.test(tag) || /^(?:latest|head)$/i.test(tag) || tag.endsWith('.') || tag.includes('..')) throw new Error('Expected an immutable named GitHub release tag')
  return tag
}

export function sha256Value(input: unknown): string {
  if (typeof input !== 'string' || !digestPattern.test(input)) throw new Error('Invalid SHA-256 digest')
  return input
}

export function releaseAssetFile(target: ExtensionTarget, id: string, version: string): string {
  return `${target}-${id}-${version}.zip`
}

export function packagePath(input: string): boolean {
  return input.length <= 240 && input.split('/').every(part => fileSegment.test(part) && !part.endsWith('.') && !reservedName.test(part))
}

export function extensionFile(path: string): boolean {
  return packagePath(path) && (path === MANIFEST || path === ENTRY || /^backend\/(?:LICENSE|NOTICE)(?:[./-].+)?$/i.test(path) || (path.startsWith('views/') && filePathPattern.test(path)))
}

export function parseJson(bytes: Uint8Array, limit: number, name: string): unknown {
  if (bytes.byteLength === 0 || bytes.byteLength > limit) throw new Error(`${name} is empty or exceeds its size limit`)
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw new Error(`Invalid ${name} JSON`) }
}

function platforms(input: unknown): string[] | undefined {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length < 1 || input.length > 6 || input.some(item => typeof item !== 'string' || !platformPattern.test(item)) || new Set(input).size !== input.length) throw new Error('Invalid extension platform list')
  return input
}

function validateJson(value: unknown, depth = 0, budget = { left: 3072 }): void {
  if (budget.left-- <= 0 || depth > 12) throw new Error('Extension descriptor is too complex')
  if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return
  if (typeof value === 'string' && value.length <= 8192 && !value.includes('\0')) return
  if (Array.isArray(value)) { for (const child of value) validateJson(child, depth + 1, budget); return }
  for (const [key, child] of Object.entries(record(value, 'extension descriptor value'))) {
    if (!key || key.length > 96 || /[\u0000-\u001f\u007f]/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Invalid extension descriptor key')
    validateJson(child, depth + 1, budget)
  }
}

export function validateManifest(input: unknown, expectedTarget?: ExtensionTarget): ExtensionDescriptor {
  const data = record(input, 'extension manifest')
  only(data, ['schemaVersion', 'target', 'id', 'name', 'version', 'apiVersion', 'entry', 'descriptor', 'description', 'platforms', 'completion', 'views'], 'extension manifest')
  const target = targetName(data.target)
  if (data.schemaVersion !== 1 || data.apiVersion !== 1 || data.entry !== ENTRY || (expectedTarget && target !== expectedTarget)) throw new Error('Incompatible extension manifest v1')
  const id = extensionId(data.id)
  const descriptor = record(data.descriptor, 'extension descriptor') as Record<string, JsonValue>
  validateJson(descriptor)
  const manifest: ExtensionDescriptor = { schemaVersion: 1, target, id, name: text(data.name, 100, 'extension name'), version: versionNumber(data.version), apiVersion: 1, entry: ENTRY, descriptor }
  if (data.description !== undefined) manifest.description = text(data.description, 512, 'extension description')
  if (data.platforms !== undefined) manifest.platforms = platforms(data.platforms)
  if (data.completion !== undefined) {
    if (typeof data.completion !== 'boolean' && data.completion !== 'completion') throw new Error('Invalid extension completion declaration')
    manifest.completion = data.completion
  }
  if (data.views !== undefined) {
    if (!Array.isArray(data.views) || data.views.length > 8) throw new Error('Invalid extension views')
    const ids = new Set<string>()
    manifest.views = data.views.map(inputView => {
      const view = record(inputView, 'extension view')
      only(view, ['id', 'title', 'entry', 'actions', 'type'], 'extension view')
      const viewId = extensionId(view.id), entry = text(view.entry, 240, 'extension view entry')
      if (ids.has(viewId) || !entry.startsWith(`views/${viewId}/`) || !entry.endsWith('.html') || !extensionFile(entry)) throw new Error('Invalid extension view entry')
      ids.add(viewId)
      const result: ExtensionView = { id: viewId, title: text(view.title, 100, 'extension view title'), entry }
      if (view.actions !== undefined) {
        if (!Array.isArray(view.actions) || view.actions.length > 24 || view.actions.some(item => typeof item !== 'string' || !/^[a-z][a-zA-Z0-9.-]{0,63}$/.test(item)) || new Set(view.actions).size !== view.actions.length) throw new Error('Invalid extension view actions')
        result.actions = view.actions
      }
      if (view.type !== undefined) {
        if (view.type !== 'view' && view.type !== 'settings') throw new Error('Invalid extension view type')
        result.type = view.type
      }
      if (result.type === 'settings' && result.actions?.some(action => !['settings.read', 'settings.save'].includes(action))) throw new Error('Settings pages can only read or save their declared fields')
      return result
    })
  }
  return manifest
}

export function validateRegistry(input: unknown, expectedRepository: string): ExtensionRegistry {
  const data = record(input, 'extension index')
  only(data, ['schemaVersion', 'repository', 'extensions'], 'extension index')
  const repository = repositoryName(data.repository)
  if (data.schemaVersion !== 1 || repository.toLowerCase() !== expectedRepository.toLowerCase() || !Array.isArray(data.extensions) || data.extensions.length > MAX_INDEX_ENTRIES) throw new Error('Incompatible extension index or repository identity')
  const seen = new Set<string>()
  const extensions = data.extensions.map(inputAsset => {
    const node = record(inputAsset, 'extension index entry')
    only(node, ['target', 'id', 'name', 'version', 'tag', 'asset', 'sha256', 'size', 'description', 'platforms'], 'extension index entry')
    const target = targetName(node.target), id = extensionId(node.id), version = versionNumber(node.version)
    const asset = releaseAssetFile(target, id, version), key = `${target}/${id}/${version}`
    if (seen.has(key) || node.asset !== asset || !Number.isSafeInteger(node.size) || Number(node.size) <= 0 || Number(node.size) > MAX_ZIP_BYTES) throw new Error('Invalid or duplicate extension index asset')
    seen.add(key)
    const result: ExtensionAsset = { target, id, version, asset, name: text(node.name, 100, 'extension asset name'), size: Number(node.size), sha256: sha256Value(node.sha256), tag: tagName(node.tag) }
    if (node.description !== undefined) result.description = text(node.description, 512, 'extension asset description')
    if (node.platforms !== undefined) result.platforms = platforms(node.platforms)
    return result
  })
  return { schemaVersion: 1, repository, extensions }
}

export function compatible(item: { platforms?: string[] }): boolean {
  return !item.platforms || item.platforms.includes(`${process.platform}-${process.arch}`)
}

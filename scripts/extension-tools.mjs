import { randomUUID } from 'node:crypto'
import { lstat, open, readdir, realpath, rename, rm } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repositoryRoot } from './plugin-contract.mjs'
import { readBoundedFile } from '../packages/workbench-extensions/src/archive.ts'
import { ENTRY, MANIFEST, MAX_FILE_BYTES, MAX_FILES, MAX_MANIFEST_BYTES, MAX_UNPACKED_BYTES, extensionFile, extensionId, packagePath, parseJson, targetName, targets, validateManifest } from '../packages/workbench-extensions/src/contract.ts'

export const defaultOutput = join(repositoryRoot, 'dist', 'extensions')
export function isMain(url) { return process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === url }

export function options(argv, flags = [], values = []) {
  const parsed = Object.create(null)
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index], split = arg.indexOf('='), flag = split === -1 ? arg : arg.slice(0, split), value = split === -1 ? undefined : arg.slice(split + 1)
    if (Object.hasOwn(parsed, flag)) throw new Error(`Duplicate option: ${flag}`)
    if (flags.includes(flag) && value === undefined) parsed[flag] = true
    else if (values.includes(flag)) {
      parsed[flag] = value ?? argv[++index]
      if (!parsed[flag] || parsed[flag].startsWith('--')) throw new Error(`Missing value for ${flag}`)
    } else throw new Error(`Unknown option: ${flag}`)
  }
  return parsed
}

export async function existing(path) {
  try { return await lstat(path) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

export async function regularDirectory(directory) {
  if (!isAbsolute(directory) || !(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw new Error(`Expected a regular directory: ${directory}`)
  return directory
}

export async function extensionSources({ root = repositoryRoot, target, id } = {}) {
  const targetsToRead = target ? [targetName(target)] : targets
  if (id) extensionId(id)
  const sources = []
  const base = join(await realpath(root), 'extensions')
  if (!await existing(base)) return sources
  await regularDirectory(base)
  for (const name of targetsToRead) {
    const directory = join(base, name)
    if (!await existing(directory)) continue
    await regularDirectory(directory)
    for (const item of (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name))) {
      if (!item.isDirectory() || (id && id !== item.name)) continue
      const source = await regularDirectory(join(directory, extensionId(item.name)))
      if (!await existing(join(source, MANIFEST))) continue
      const manifest = await readExtensionManifest(source, name)
      if (manifest.id !== basename(source)) throw new Error(`Extension ID must equal the source directory: ${source}`)
      sources.push({ source, manifest })
    }
  }
  return sources
}

export async function readExtensionManifest(directory, target) {
  return validateManifest(parseJson(await readBoundedFile(join(directory, MANIFEST), MAX_MANIFEST_BYTES), MAX_MANIFEST_BYTES, 'extension manifest'), target)
}

export async function packageFiles(directory, manifest, { viewsOnly = false } = {}) {
  const files = new Map()
  let total = 0, count = 0
  const visit = async (current, prefix) => {
    for (const item of (await readdir(await regularDirectory(current), { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name))) {
      const relative = prefix + item.name, path = join(current, item.name)
      if (++count > MAX_FILES * 4 || !packagePath(relative)) throw new Error(`Unsupported packaged path: ${relative}`)
      if (item.isDirectory() && (relative === 'backend' || relative === 'views' || relative.startsWith('views/'))) { await visit(path, `${relative}/`); continue }
      if (!item.isFile() || !extensionFile(relative)) throw new Error(`Unexpected production extension file: ${relative}`)
      const data = await readBoundedFile(path, relative === MANIFEST ? MAX_MANIFEST_BYTES : MAX_FILE_BYTES)
      total += data.length
      if (total > MAX_UNPACKED_BYTES || files.size >= MAX_FILES) throw new Error('Extension distribution exceeds package limits')
      files.set(relative, data)
    }
  }
  if (viewsOnly) {
    const directoryPath = join(directory, 'views')
    if (await existing(directoryPath)) await visit(directoryPath, 'views/')
  } else {
    await visit(directory, '')
    if (!files.get(ENTRY)?.length || !files.get(MANIFEST)?.length) throw new Error('Extension distribution needs a root manifest and a backend entry')
  }
  for (const view of manifest.views ?? []) if (!files.get(view.entry)?.length) throw new Error(`Declared view asset is missing: ${view.entry}`)
  return files
}

export async function atomicFile(output, content) {
  const stage = `${output}.tmp-${randomUUID()}`
  try {
    const handle = await open(stage, 'wx', 0o644)
    try { await handle.writeFile(content); await handle.sync() } finally { await handle.close() }
    await rename(stage, output)
  } finally { await rm(stage, { force: true }).catch(() => {}) }
}

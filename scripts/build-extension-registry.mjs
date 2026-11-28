#!/usr/bin/env node
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { inspectZip, readBoundedFile } from '../packages/workbench-extensions/src/archive.ts'
import { MAX_INDEX_BYTES, MAX_ZIP_BYTES, parseJson, releaseAssetFile, repositoryName, tagName, validateRegistry } from '../packages/workbench-extensions/src/contract.ts'
import { atomicFile, defaultOutput, isMain, options, regularDirectory } from './extension-tools.mjs'

export async function buildExtensionRegistry({ repository, tag, out = defaultOutput, previous } = {}) {
  repository = repositoryName(repository)
  tag = tagName(tag)
  const prior = previous ? validateRegistry(parseJson(await readBoundedFile(previous, MAX_INDEX_BYTES), MAX_INDEX_BYTES, 'previous extension index'), repository) : null
  const merged = new Map((prior?.extensions ?? []).map(entry => [`${entry.target}/${entry.id}/${entry.version}`, entry]))
  const archives = (await readdir(await regularDirectory(out), { withFileTypes: true })).filter(entry => entry.name.endsWith('.zip'))
  if (!archives.length) throw new Error('No release ZIPs found to index')
  for (const file of archives) {
    if (!file.isFile()) throw new Error(`Non-regular ZIP artifact: ${file.name}`)
    const bytes = await readBoundedFile(join(out, file.name), MAX_ZIP_BYTES)
    const { manifest, sha256 } = inspectZip(bytes)
    const { id, target, version, name, description, platforms } = manifest
    const asset = releaseAssetFile(target, id, version)
    if (file.name !== asset) throw new Error(`ZIP filename does not match manifest: ${file.name}`)
    const key = `${target}/${id}/${version}`, existing = merged.get(key)
    if (existing) {
      if (existing.sha256 !== sha256 || existing.size !== bytes.length) throw new Error(`Immutable extension version was rebuilt with different bytes: ${key}; bump its version`)
      continue
    }
    merged.set(key, { target, id, name, version, tag, asset, sha256, size: bytes.length, ...(description !== undefined ? { description } : {}), ...(platforms !== undefined ? { platforms } : {}) })
  }
  const extensions = [...merged.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, entry]) => entry)
  const index = validateRegistry({ schemaVersion: 1, repository, extensions }, repository)
  const bytes = Buffer.from(`${JSON.stringify(index, null, 2)}\n`)
  if (bytes.length > MAX_INDEX_BYTES) throw new Error('Extension index exceeds the supported size')
  await atomicFile(join(out, 'extensions-registry.json'), bytes)
  return index
}

if (isMain(import.meta.url)) {
  const parsed = options(process.argv.slice(2), [], ['--repository', '--tag', '--out', '--previous'])
  if (!parsed['--repository'] || !parsed['--tag']) throw new Error('Usage: build-extension-registry.mjs --repository OWNER/REPO --tag TAG [--out DIRECTORY] [--previous INDEX]')
  const index = await buildExtensionRegistry({ repository: parsed['--repository'], tag: parsed['--tag'], ...(parsed['--out'] ? { out: resolve(parsed['--out']) } : {}), ...(parsed['--previous'] ? { previous: resolve(parsed['--previous']) } : {}) })
  console.log(`[extensions] indexed ${index.extensions.length} version(s)`)
}

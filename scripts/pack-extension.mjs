#!/usr/bin/env node
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { zipSync } from 'fflate'
import { inspectZip } from '../packages/workbench-extensions/src/archive.ts'
import { releaseAssetFile } from '../packages/workbench-extensions/src/contract.ts'
import { buildExtension } from './build-extension.mjs'
import { atomicFile, defaultOutput, extensionSources, isMain, options, packageFiles, readExtensionManifest } from './extension-tools.mjs'

export async function packExtension(extension, { out = defaultOutput, build = true } = {}) {
  const source = extension.manifest
  const directory = build ? await buildExtension(extension) : join(extension.source, 'dist')
  const manifest = await readExtensionManifest(directory, source.target)
  if (JSON.stringify(manifest) !== JSON.stringify(source)) throw new Error('Extension distribution manifest is stale; rebuild before packing')
  const files = await packageFiles(directory, manifest)
  const bytes = zipSync(Object.fromEntries([...files].map(([name, data]) => [name, [data, { level: 6, mtime: new Date('2000-01-01T00:00:00') }]])))
  const archive = inspectZip(bytes, manifest.target)
  const asset = releaseAssetFile(manifest.target, manifest.id, manifest.version)
  await mkdir(out, { recursive: true })
  await atomicFile(join(out, asset), bytes)
  return { asset, sha256: archive.sha256, size: bytes.length, target: manifest.target, id: manifest.id, version: manifest.version }
}

if (isMain(import.meta.url)) {
  const parsed = options(process.argv.slice(2), ['--all', '--no-build'], ['--target', '--id', '--out'])
  if (!!parsed['--all'] === !!parsed['--id']) throw new Error('Usage: pack-extension.mjs (--all | --id ID) [--target database|middleware] [--no-build] [--out DIRECTORY]')
  const sources = await extensionSources({ target: parsed['--target'], id: parsed['--id'] })
  if (!sources.length) throw new Error('No matching extension sources')
  for (const extension of sources) console.log(JSON.stringify(await packExtension(extension, { ...(parsed['--out'] ? { out: resolve(parsed['--out']) } : {}), build: !parsed['--no-build'] })))
}

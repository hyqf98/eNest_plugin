import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildExtension } from './build-extension.mjs'
import { extensionSources, packageFiles, readExtensionManifest, regularDirectory } from './extension-tools.mjs'
import { hash } from '../packages/workbench-extensions/src/archive.ts'
import { MANIFEST, extensionId, record, targetName } from '../packages/workbench-extensions/src/contract.ts'
import { fingerprint } from '../packages/workbench-extensions/src/store.ts'

async function bundlePlan(input, root) {
  const config = record(input, 'bundled extension configuration')
  const target = targetName(config.target)
  if (Object.keys(config).some(key => !['target', 'ids'].includes(key)) || !Array.isArray(config.ids) || !config.ids.length || config.ids.length > 12) throw new Error('Invalid bundled extension configuration')
  const ids = config.ids.map(extensionId)
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate bundled extension ID')
  return Promise.all(ids.map(async id => {
    const [extension] = await extensionSources({ root, target, id })
    if (!extension || extension.manifest.platforms) throw new Error(`Expected a portable bundled extension: ${target}/${id}`)
    return extension
  }))
}

export async function buildBundledExtensions(input, backend, root) {
  const entries = []
  for (const extension of await bundlePlan(input, root)) {
    const { manifest } = extension
    const directory = await buildExtension(extension, { root, output: join(backend, 'bundled-extensions', manifest.id) })
    const files = await packageFiles(directory, manifest)
    const digests = [...files].map(([name, bytes]) => [name, hash(bytes)])
    entries.push({ manifest, manifestSha256: hash(files.get(MANIFEST)), tree: fingerprint(digests),
      bytes: [...files.values()].reduce((total, file) => total + file.length, 0),
      viewFiles: Object.fromEntries(digests.filter(([name]) => name.startsWith('views/'))) })
  }
  return entries
}

export async function validateBundledExtensions(input, backend, root) {
  const plan = await bundlePlan(input, root), directory = await regularDirectory(join(backend, 'bundled-extensions'))
  const found = await readdir(directory, { withFileTypes: true })
  const ids = new Set(plan.map(({ manifest }) => manifest.id))
  if (found.length !== ids.size || found.some(item => !item.isDirectory() || !ids.has(item.name))) throw new Error('Unexpected bundled extension directories; rebuild the plugin backend')
  for (const { manifest } of plan) {
    const packaged = join(directory, manifest.id)
    if (JSON.stringify(await readExtensionManifest(packaged, manifest.target)) !== JSON.stringify(manifest)) throw new Error(`Bundled extension manifest differs from source: ${manifest.id}; rebuild the plugin backend`)
    await packageFiles(packaged, manifest)
  }
}

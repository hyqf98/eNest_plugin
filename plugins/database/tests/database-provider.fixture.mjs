import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

export async function loadDatabaseDriver(id) {
  const source = fileURLToPath(new URL(`../../../extensions/database/${id}/backend/index.ts`, import.meta.url))
  const alias = { '@backend': fileURLToPath(new URL('../backend/', import.meta.url)) }
  const output = await build({ entryPoints: [source], alias, packages: 'external', platform: 'node', bundle: true, write: false, format: 'cjs' })
  const module = { exports: {} }
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) })
  return module.exports.default
}

export async function loadCompletionProvider(id) { return (await loadDatabaseDriver(id)).complete }

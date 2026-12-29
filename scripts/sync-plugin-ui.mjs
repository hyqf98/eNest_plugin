import { lstat, readFile, readdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const mode = process.argv[2] ?? '--check'
if (!['--check', '--write'].includes(mode)) throw new Error('Usage: sync-plugin-ui.mjs [--check|--write] [--host-root path]')
const root = fileURLToPath(new URL('../', import.meta.url))
const flag = process.argv.indexOf('--host-root')
const host = flag === -1 ? undefined : process.argv[flag + 1]
if (flag !== -1 && !host) throw new Error('Missing --host-root path')
const templates = new Map(await Promise.all(['index.jsx', 'pk-ui.css'].map(async name =>
  [name, await readFile(join(root, 'templates/plugin-ui', name))])))
const differences = []
let count = 0
async function syncFile(target, canonical) {
  const file = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (file && !file.isFile()) throw new Error(`Invalid template target: ${target}`)
  count++
  if (file && canonical.equals(await readFile(target))) return
  differences.push(target.slice(root.length))
  if (mode === '--write') await writeFile(target, canonical)
}

// 宿主维护加载动画。插件仓独立构建时直接使用本仓副本，素描本的独立页面需要包内相对地址。
for (const name of ['loading.css', 'sprout.svg', 'runner.svg']) {
  const kit = join(root, 'packages/plugin-kit', name)
  const source = await readFile(host ? join(host, 'src/renderer/styles', name) : kit)
  if (host) await syncFile(kit, source)
  await syncFile(join(root, 'plugins/sketchbook/lib', name), source)
}

for (const plugin of await readdir(join(root, 'plugins'), { withFileTypes: true })) {
  if (!plugin.isDirectory()) continue
  const ui = join(root, 'plugins', plugin.name, 'src/ui')
  const directory = await lstat(ui).catch(error => { if (error.code === 'ENOENT') return null; throw error })
  if (!directory) continue
  if (!directory.isDirectory()) throw new Error(`Invalid UI directory: ${ui}`)
  const entries = await readdir(ui)
  for (const [name, canonical] of templates) {
    if (name === 'index.jsx' && !entries.includes(name)) continue
    await syncFile(join(ui, name), canonical)
  }
}
if (mode === '--check' && differences.length) throw new Error(`Plugin UI templates differ:\n${differences.join('\n')}`)
console.log(`Plugin UI: ${count} template copies checked, ${differences.length} updated`)

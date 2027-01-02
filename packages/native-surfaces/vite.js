import { cp, mkdir, readdir, lstat, realpath } from 'node:fs/promises'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const assets = fileURLToPath(new URL('./assets/', import.meta.url))
const pluginKit = fileURLToPath(new URL('../plugin-kit/', import.meta.url))

/** Materialize real public files for both Vite and the host's restricted source-preview root. */
export async function prepareNativeSurfaceAssets(root) {
  const base = await realpath(root)
  let destination = base
  for (const part of ['public', 'assets', 'vendor', 'native-surfaces']) {
    destination = join(destination, part)
    const existing = await lstat(destination).catch(error => { if (error.code !== 'ENOENT') throw error; return null })
    if (existing?.isSymbolicLink() || (existing && !existing.isDirectory())) throw new Error('Native surface assets require real directories')
    await mkdir(destination, { recursive: true })
    const path = relative(base, await realpath(destination))
    if (path.startsWith('..') || isAbsolute(path)) throw new Error('Native surface assets escaped plugin root')
  }
  // 辅助窗口只能访问插件自己的资源。开发预览与打包均将加载样式、帧图和错误文案放在贴图页旁。
  const files = new Map()
  for (const entry of await readdir(assets, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(html|js|css)$/.test(entry.name)) throw new Error('Unexpected native surface asset')
    files.set(entry.name, join(assets, entry.name))
  }
  for (const name of ['loading.css', 'runner.svg', 'sprout.svg', 'plugin-error-message.js']) {
    const source = join(pluginKit, name)
    if (!(await lstat(source)).isFile()) throw new Error('Plugin kit asset must be a regular file')
    files.set(name, source)
  }
  for (const [name, source] of files) {
    const target = resolve(destination, name)
    const previous = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; return null })
    if (previous && (!previous.isFile() || previous.isSymbolicLink())) throw new Error('Native surface asset destination must be a regular file')
    await cp(source, target, { force: true, dereference: false })
  }
  return destination
}

export function nativeSurfacesAssets() {
  return { name: 'enest-native-surfaces-assets', async configResolved(config) { await prepareNativeSurfaceAssets(config.root) } }
}

#!/usr/bin/env node
import { lstatSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { resolve, join, dirname, extname, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import { init, parse } from 'es-module-lexer'
import { repositoryRoot as root, pluginIds, readManifest, localFile, validPath, validBackendPath, pluginHtmlEntries } from './plugin-contract.mjs'
import { loadManifestValidator, validateManifest } from './validate-manifests.mjs'
import { resolveMarketAssets, markdownImagePaths } from './market-assets.mjs'
import { loadPluginBuildHooks } from './plugin-build-hooks.mjs'

export async function validateDistribution(directory, { release = true, requireRuntime = false, source, repositoryRoot = root, target = 'universal' } = {}) {
  if (requireRuntime && !source) throw new Error('Runtime-specific validation requires the owning plugin source')
  // 外部工具生成的目录也要先检查清单是包内普通文件，大小沿用宿主安装上限。
  const manifestFile = localFile(directory, 'plugin.json')
  if (lstatSync(manifestFile).size > 256 * 1024) throw new Error('plugin.json exceeds 256 KiB')
  const manifest = readManifest(directory), errors = validateManifest(loadManifestValidator(), manifest, manifest.id)
  if (errors.length) throw new Error(errors.join('\n'))
  if (manifest.development) throw new Error('Published manifest must not contain development')
  resolveMarketAssets(manifest, directory, { release })
  localFile(directory, 'index.html')
  const homeEntries = new Set(pluginHtmlEntries(manifest))
  for (const entry of homeEntries) localFile(directory, entry)
  if (manifest.backend) localFile(directory, manifest.backend.entry)
  const files = []
  async function walk(path, prefix = '') {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const relative = prefix + entry.name, absolute = join(path, entry.name)
      // withFileTypes 已返回目录项类型，遇到符号链接直接中止，避免为每个文件再查一次属性。
      if (entry.isSymbolicLink()) throw new Error(`Symlink forbidden: ${relative}`)
      const runtime = !!manifest.backend && (relative === 'runtime' || relative.startsWith('runtime/'))
      const backend = !!manifest.backend && (relative === 'backend' || relative.startsWith('backend/'))
      const declaredHome = homeEntries.has(relative) || (entry.isDirectory() && [...homeEntries].some(home => home.startsWith(`${relative}/`)))
      const publicAsset = relative === 'assets' || relative.startsWith('assets/')
      if (!runtime && ((!backend && relative.split('/').some(part => ['src', 'test', 'tests', 'node_modules'].includes(part))) || !(backend ? validBackendPath(relative) : validPath(relative)) || (!backend && !declaredHome && !publicAsset && !['plugin.json', 'index.html'].includes(relative)) || /\.(map|tsx?|vue)$/i.test(relative))) throw new Error(`File outside distribution contract: ${relative}`)
      if (entry.isDirectory()) await walk(absolute, relative + '/')
      else if (entry.isFile()) files.push(relative)
      else throw new Error(`Non-regular distribution file: ${relative}`)
    }
  }
  await walk(directory)
  await init
  function reference(from, value) {
    if (!value || value.startsWith('#') || /^(data:|blob:|https?:|enest:)/.test(value)) return
    const url = value.split(/[?#]/)[0]
    const target = posix.normalize(posix.join(posix.dirname(from), url))
    if (url.startsWith('/') || !validPath(target)) throw new Error(`${from}: non-portable reference ${value}`)
    try { localFile(directory, target) } catch { throw new Error(`${from}: missing local resource ${value}`) }
  }
  for (const file of files) {
    if (file.startsWith('backend/') || file.startsWith('runtime/')) continue // Private Node code is not a browser asset graph.
    const extension = extname(file)
    if (!['.html', '.js', '.css'].includes(extension)) continue
    const source = await readFile(join(directory, file), 'utf8')
    if (extension === '.html') for (const match of source.matchAll(/<(?:script|link|img|source)\b[^>]*\b(?:src|href)=["']([^"']+)["']/g)) reference(file, match[1])
    if (extension === '.css') for (const match of source.matchAll(/url\(\s*["']?([^\s)"']+)["']?\s*\)/g)) reference(file, match[1])
    if (extension === '.js' && !file.includes('/vendor/')) {
      const [imports] = parse(source)
      for (const entry of imports) if (entry.n) reference(file, entry.n)
      for (const match of source.matchAll(/new URL\(["'](\.{1,2}\/[^"']+)["'],\s*import.meta.url\)/g)) reference(file, match[1])
    }
  }
  // README media must resolve within its packaged directory.
  const readme = await readFile(join(directory, manifest.market.readme), 'utf8')
  for (const path of markdownImagePaths(readme)) if (release) reference(manifest.market.readme, path)
  if (source) {
    if (readManifest(source).id !== manifest.id) throw new Error('Build extension source must match the distribution')
    if (manifest.backend) {
      const packageData = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
      if (packageData.enestBackend?.bundledExtensions !== undefined) {
        const { validateBundledExtensions } = await import('./bundled-extensions.mjs')
        await validateBundledExtensions(packageData.enestBackend.bundledExtensions, join(directory, 'backend'), repositoryRoot)
      }
    }
    const hooks = await loadPluginBuildHooks(source)
    await hooks.validateDistribution?.({ source, directory, repositoryRoot, target, release, requireRuntime })
  }
  // 打包时用这份已校验的清单与归档内容核对，避免构建工具中途重写文件导致前后不一致。
  return { id: manifest.id, files: files.length, manifest }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const id of pluginIds()) {
    const source = join(root, 'plugins', id)
    const result = await validateDistribution(join(source, 'dist'), { source })
    console.log({ id: result.id, files: result.files })
  }
}

#!/usr/bin/env node
import { builtinModules, createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { build } from 'esbuild'
import { repositoryRoot, localFile } from './plugin-contract.mjs'
import { ENTRY, MANIFEST, MAX_FILE_BYTES, packagePath } from '../packages/workbench-extensions/src/contract.ts'
import { readBoundedFile } from '../packages/workbench-extensions/src/archive.ts'
import { existing, extensionSources, isMain, options, packageFiles, regularDirectory } from './extension-tools.mjs'

const nativeOptionals = new Set(['pg-native', 'kerberos', '@mongodb-js/zstd', 'mongodb-client-encryption', 'snappy', '@aws-sdk/credential-providers', 'gcp-metadata'])
const portableFallbacks = new Set(['bufferutil', 'utf-8-validate'])
const nodeModules = new Set(builtinModules.flatMap(name => [name, `node:${name}`]))
const packagePattern = /^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/

function pathFrom(root, current) {
  const path = relative(root, current).split(sep).join('/')
  if (path === '..' || path.startsWith('../') || path.includes(':/')) throw new Error('Build input is outside the plugin repository')
  return path
}

async function licensedDependencies(result, root) {
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  const names = new Set(), licenses = []
  for (const input of Object.keys(result.metafile.inputs)) {
    if (input.startsWith('unavailable-optional:')) continue
    const diskPath = await realpath(resolve(root, input))
    const parts = pathFrom(root, diskPath).split('/'), index = parts.lastIndexOf('node_modules')
    if (index < 0) continue
    const marker = parts.slice(0, index + (parts[index + 1]?.startsWith('@') ? 3 : 2)).join('/')
    const pkgPath = join(root, marker)
    if (names.has(pkgPath)) continue
    names.add(pkgPath)
    const pkg = JSON.parse(await readFile(join(pkgPath, 'package.json'), 'utf8'))
    if (!lock.packages?.[marker] || lock.packages[marker].version !== pkg.version) throw new Error(`Bundled dependency is not from the repository lockfile: ${marker}`)
    const heading = [`${pkg.name} ${pkg.version}`, `License: ${typeof pkg.license === 'string' ? pkg.license : 'See upstream package metadata'}`]
    for (const file of await readdir(pkgPath, { withFileTypes: true })) {
      if (!file.isFile() || !/^(?:licen[sc]e|copying|notice|copyright)(?:[.-].+)?$/i.test(file.name)) continue
      heading.push(`\n${file.name}\n${(await readBoundedFile(join(pkgPath, file.name), 512 * 1024)).toString('utf8')}`)
    }
    licenses.push(heading.join('\n'))
  }
  return licenses.sort().join('\n\n----------------------------------------\n\n')
}

export async function buildExtension({ source, manifest }, { root = repositoryRoot, output = join(source, 'dist') } = {}) {
  root = await realpath(root)
  const pkg = JSON.parse(await readFile(localFile(source, 'package.json'), 'utf8'))
  if (pkg.version !== manifest.version) throw new Error('Extension package and manifest versions differ')
  const entry = localFile(source, pkg.enestExtension?.entry ?? 'backend/index.ts')
  const mainPackage = name => name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]
  const extraOptionals = pkg.enestExtension?.omitOptional ?? []
  if (!Array.isArray(extraOptionals) || extraOptionals.some(name => typeof name !== 'string' || !packagePattern.test(name) || pkg.dependencies?.[name])) throw new Error('Invalid omitted optional dependency')
  const optional = new Set([...nativeOptionals, ...extraOptionals])
  const replacementSpec = pkg.enestExtension?.replacements ?? {}, replacements = new Map(), usedReplacements = new Set()
  if (Object.getPrototypeOf(replacementSpec) !== Object.prototype || Object.keys(replacementSpec).length > 12) throw new Error('Invalid extension build replacements')
  const sourceRequire = createRequire(join(source, 'package.json'))
  for (const [moduleFile, shim] of Object.entries(replacementSpec)) {
    const name = mainPackage(moduleFile)
    if (!packagePattern.test(name) || !pkg.dependencies?.[name] || name === moduleFile || !packagePath(moduleFile) || !/\.[cm]?js$/.test(moduleFile) || typeof shim !== 'string' || !shim.startsWith('backend/') || !/\.[cm]?js$/.test(shim)) throw new Error('A replacement must identify a JS file of a direct dependency and a local backend JS shim')
    const dependencyRoot = await realpath(dirname(sourceRequire.resolve(`${name}/package.json`)))
    const original = await realpath(sourceRequire.resolve(moduleFile))
    if (original !== join(dependencyRoot, moduleFile.slice(name.length + 1)) || !pathFrom(root, original).split('/').includes('node_modules') || replacements.has(original)) throw new Error(`Replacement target is not inside its locked npm package: ${moduleFile}`)
    replacements.set(original, localFile(source, shim))
  }
  const destination = resolve(output), parent = dirname(destination)
  await mkdir(parent, { recursive: true })
  await regularDirectory(parent)
  const stage = await mkdtemp(join(parent, '.extension-build-'))
  let backup
  try {
    const result = await build({
      absWorkingDir: root, entryPoints: [entry], outfile: join(stage, ENTRY), bundle: true, platform: 'node', format: 'cjs', target: 'node24', sourcemap: false,
      alias: { '@backend': join(root, 'plugins', manifest.target, 'backend') }, write: false, metafile: true, logLevel: 'warning', legalComments: 'inline', supported: { 'dynamic-import': false },
      plugins: [{ name: 'extension-boundary', setup(builder) {
        builder.onResolve({ filter: /^(?:electron(?:\/|$)|@main\/|@preload\/|@renderer\/|@shared\/)|\.node$/ }, args => ({ errors: [{ text: `Unsupported host or native module: ${args.path}` }] }))
        builder.onResolve({ filter: /^[a-z@]/ }, args => {
          const name = mainPackage(args.path)
          if (optional.has(name) && !pkg.dependencies?.[name]) return { path: name, namespace: 'unavailable-optional' }
          if (args.path === name && portableFallbacks.has(name) && args.importer) return { path: createRequire(args.importer).resolve(`${name}/fallback.js`) }
          if (!args.importer.startsWith(`${join(source, 'backend')}${sep}`) || args.path.startsWith('@backend/') || nodeModules.has(args.path) || args.path.startsWith('node:')) return
          if (!pkg.dependencies?.[name]) return { errors: [{ text: `Declare ${name} in ${pkg.name} dependencies` }] }
        })
        builder.onLoad({ filter: /.*/, namespace: 'unavailable-optional' }, args => ({ contents: `throw Object.assign(new Error(${JSON.stringify(`Optional package ${args.path} is not in this portable build`)}), { code: 'MODULE_NOT_FOUND' });` }))
        builder.onLoad({ filter: /\.[cm]?js$/ }, async args => {
          const shim = replacements.get(args.path)
          if (!shim) return
          usedReplacements.add(args.path)
          return { contents: await readBoundedFile(shim, MAX_FILE_BYTES), loader: 'js', resolveDir: dirname(shim) }
        })
      } }]
    })
    if (usedReplacements.size !== replacements.size) throw new Error('A configured replacement was not reached by the extension bundle')
    if (result.outputFiles.length !== 1 || result.outputFiles[0].contents.length > MAX_FILE_BYTES) throw new Error('Extension build must produce a single bounded JS backend bundle')
    for (const output of Object.values(result.metafile.outputs)) {
      for (const item of output.imports) if (item.external && !item.path.startsWith('node:') && !nodeModules.has(item.path)) throw new Error(`Extension dependency is not bundled: ${item.path}`)
    }
    const licenses = await licensedDependencies(result, root)
    await mkdir(join(stage, 'backend'), { recursive: true })
    await writeFile(join(stage, ENTRY), result.outputFiles[0].contents)
    if (licenses) await writeFile(join(stage, 'backend', 'LICENSE-dependencies.txt'), licenses)
    for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'NOTICE', 'NOTICE.txt']) {
      if (await existing(join(source, name))) await writeFile(join(stage, 'backend', name), await readBoundedFile(localFile(source, name), 512 * 1024))
    }
    await writeFile(join(stage, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`)
    const viewFiles = await packageFiles(source, manifest, { viewsOnly: true })
    // 源码预览直接引用共享样式。独立视图只允许访问入口目录内经过登记的文件，
    // 所以仅在产物中改写这条引用，样式与图片一起进入后续文件校验及摘要清单。
    for (const { entry } of manifest.views ?? []) {
      const directory = dirname(entry).split(sep).join('/')
      const relativeStyle = relative(join(source, directory), join(root, 'packages/plugin-kit/loading.css')).split(sep).join('/')
      const reference = `href="${relativeStyle}"`
      const html = viewFiles.get(entry)
      if (!html.includes(reference)) continue
      for (const name of ['loading.css', 'runner.svg', 'sprout.svg']) {
        const path = `${directory}/enest/${name}`
        if ([...viewFiles.keys()].some(file => file.toLowerCase() === path.toLowerCase())) {
          throw new Error(`Extension view asset conflicts with shared loading assets: ${path}`)
        }
        const asset = localFile(root, `packages/plugin-kit/${name}`)
        viewFiles.set(path, await readBoundedFile(asset, MAX_FILE_BYTES))
      }
      viewFiles.set(entry, Buffer.from(html.toString('utf8').replaceAll(reference, 'href="./enest/loading.css"')))
    }
    for (const [path, bytes] of viewFiles) {
      await mkdir(dirname(join(stage, path)), { recursive: true })
      await writeFile(join(stage, path), bytes)
    }
    await packageFiles(stage, manifest)
    if (await existing(destination)) {
      await regularDirectory(destination)
      backup = await mkdtemp(join(parent, '.extension-previous-'))
      await rename(destination, join(backup, 'dist'))
    }
    try { await rename(stage, destination) }
    catch (error) {
      if (backup) {
        await rename(join(backup, 'dist'), destination)
        await rm(backup, { recursive: true, force: true })
      }
      throw error
    }
    if (backup) await rm(backup, { recursive: true, force: true })
    return destination
  } finally { await rm(stage, { recursive: true, force: true }) }
}

if (isMain(import.meta.url)) {
  const parsed = options(process.argv.slice(2), ['--all'], ['--target', '--id'])
  if (!!parsed['--all'] === !!parsed['--id']) throw new Error('Usage: build-extension.mjs (--all | --id ID) [--target database|middleware]')
  const sources = await extensionSources({ target: parsed['--target'], id: parsed['--id'] })
  if (!sources.length) throw new Error('No matching extension sources')
  for (const extension of sources) console.log(await buildExtension(extension))
}

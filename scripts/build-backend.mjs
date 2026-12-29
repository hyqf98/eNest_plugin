import { cp, mkdir, readdir, readFile, lstat, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { basename, dirname, join, resolve, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { repositoryRoot, localFile, resolvePluginSource } from './plugin-contract.mjs'
import { loadPluginBuildHooks } from './plugin-build-hooks.mjs'
import { normalizeTarget, packageMatchesTarget, platformPackagePlan, distributionDirectory } from './distribution-target.mjs'
import { backendPackageFileExclusions, backendRuntimeExclusions, assertPackageFilesCanBeExcluded } from './backend-package-files.mjs'

const packageName = /^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i

export function lockedPackagePath(root, directory) {
  const marker = relative(root, directory).split(sep).join('/')
  if (!marker.startsWith('node_modules/') || marker.split('/').some(part => part === '..' || !part)) throw new Error('External backend dependency must come from locked node_modules')
  return marker
}

export function validateNativeArchive(archive) {
  // Run tar with a relative file name: GNU tar on Windows reads `D:\...` as a remote host spec.
  const cwd = dirname(archive), file = basename(archive)
  const names = execFileSync('tar', ['-tzf', file], { cwd, encoding: 'utf8' }).trim().split('\n')
  if (names.some(name => !name.startsWith('package/') || name.split('/').includes('..') || /[\\\u0000-\u001f\u007f]/.test(name))) throw new Error('Unsafe native package archive path')
  // Check entry types before extraction: name-only listings cannot expose symlink/hardlink targets.
  const entries = execFileSync('tar', ['-tvzf', file], { cwd, encoding: 'utf8' }).trim().split('\n')
  if (entries.some(line => !/^[d-]/.test(line))) throw new Error('Unsafe native package archive entry type')
}

function packageAt(name, from) {
  if (!packageName.test(name)) throw new Error(`Invalid backend dependency ${name}`)
  const require = createRequire(join(from, 'package.json'))
  // Some npm packages deliberately share a name with a Node builtin (e.g. string_decoder).
  for (const directory of require.resolve.paths('__enest_package_lookup__') || []) {
    const candidate = join(directory, name)
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
  }
  throw new Error(`Backend dependency ${name} is not installed; run npm ci in the plugin repository`)
}

/** Copy only the package itself, preserving runtime src/data and licenses; dependencies are resolved separately. */
async function copyPackage(source, target, name, excludedFiles = new Set()) {
  assertPackageFilesCanBeExcluded(source, name, excludedFiles)
  await mkdir(target, { recursive: true })
  async function visit(dir, dest, prefix = '') {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix + entry.name
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || /^(?:tests?|__tests__|examples?|coverage)$/.test(entry.name) || /\.(?:map|tsx?|mts|cts)$/.test(entry.name)) continue
      if (excludedFiles.has(rel)) continue
      const from = join(dir, entry.name), to = join(dest, entry.name)
      if ((await lstat(from)).isSymbolicLink()) throw new Error(`Backend package symlink: ${name}/${rel}`)
      if (entry.isDirectory()) { await mkdir(to, { recursive: true }); await visit(from, to, rel + '/') }
      else if (entry.isFile()) await cp(from, to)
      else throw new Error(`Unsupported backend file ${name}/${rel}`)
    }
  }
  await visit(source, target)
}

export async function buildBackend(source, destination, { root = repositoryRoot, target: distributionTarget = 'universal', development = false } = {}) {
  normalizeTarget(distributionTarget)
  root = realpathSync(root)
  const manifest = JSON.parse(await readFile(join(source, 'plugin.json'), 'utf8'))
  if (!manifest.backend) return
  const pkg = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')), spec = pkg.enestBackend
  if (!spec || !Array.isArray(spec.dependencies)) throw new Error('backend requires enestBackend build config')
  const excludedFiles = backendPackageFileExclusions(spec)
  if (manifest.backend.entry !== 'backend/index.cjs') throw new Error('build backend output must be backend/index.cjs')
  const entry = localFile(source, spec.entry), target = join(destination, 'backend')
  await rm(target, { recursive: true, force: true }); await mkdir(target, { recursive: true })
  for (const name of spec.dependencies) if (!pkg.dependencies?.[name]) throw new Error(`${pkg.name}: backend dependency ${name} must be declared directly`)
  const define = {}
  if (spec.bundledExtensions !== undefined) {
    const { buildBundledExtensions } = await import('./bundled-extensions.mjs')
    define.__ENEST_BUNDLED_EXTENSIONS__ = JSON.stringify(await buildBundledExtensions(spec.bundledExtensions, target, root))
  }
  // 开发调试要等依赖与插件附件都齐全才提交入口。中途取消后，下次打开仍会补建。
  const output = join(target, development ? '.index-building.cjs' : 'index.cjs')
  const { metafile } = await build({ entryPoints: [entry], outfile: output, bundle: true, platform: 'node', format: 'cjs', target: 'node24', sourcemap: false,
    alias: { '@backend': join(source, 'backend') }, external: spec.dependencies, define, logLevel: 'warning', metafile: true,
    plugins: [{ name: 'forbid-host-imports', setup(builder) { builder.onResolve({ filter: /^(?:electron|@main\/|@preload\/|@renderer\/|@shared\/)/ }, args => ({ errors: [{ text: `Plugin backend cannot import host code: ${args.path}` }] })) } }]
  })
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  const runtimeExcluded = backendRuntimeExclusions(spec)
  const excluded = new Set(spec.optionalExcluded || [])
  const resolved = new Map(), edges = new Map()

  // Pass 1: resolve the locked dependency graph without copying. Exclusions apply to the copy pass,
  // so a declared runtime-unused dependency can still be proven reachable before it is omitted.
  async function resolve(name, from, optional = false) {
    if (optional && excluded.has(name)) return undefined
    let directory
    try { directory = packageAt(name, from) } catch (error) { if (optional) return undefined; throw error }
    if (resolved.has(directory)) {
      if (!optional) delete resolved.get(directory).optional
      return directory
    }
    const data = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
    if (!packageMatchesTarget(data, distributionTarget)) {
      if (optional) return undefined
      throw new Error(`Required backend dependency ${name} is incompatible with ${distributionTarget}`)
    }
    // Preserve the lockfile's physical node_modules layout so duplicate versions resolve identically.
    const marker = lockedPackagePath(root, directory)
    if (data.name !== name || lock.packages?.[marker]?.version !== data.version) throw new Error(`Backend dependency does not match lockfile: ${name}`)
    resolved.set(directory, { name, version: data.version, path: marker, ...(optional ? { optional: true } : {}) })
    const children = [], optionalDeps = data.optionalDependencies || {}
    for (const child of Object.keys(data.dependencies || {})) if (!(child in optionalDeps)) { const found = await resolve(child, directory); if (found) children.push(found) }
    for (const child of Object.keys(optionalDeps)) { const found = await resolve(child, directory, true); if (found) children.push(found) }
    for (const child of Object.keys(data.peerDependencies || {})) { const found = await resolve(child, directory, data.peerDependenciesMeta?.[child]?.optional === true); if (found) children.push(found) }
    edges.set(directory, children)
    return directory
  }
  const roots = []
  for (const name of spec.dependencies) { const directory = await resolve(name, source); if (directory) roots.push(directory) }
  // Exact file exclusions may target any package the backend graph actually contains, but nothing else.
  for (const name of excludedFiles.keys()) {
    if (![...resolved.values()].some(pkg => pkg.name === name)) throw new Error(`${pkg.name}: packageFilesExcluded target is not in the locked backend dependency graph: ${name}`)
  }
  // A root dependency is an esbuild external the backend imports directly, so it can never be declared unused.
  const skipped = []
  for (const name of runtimeExcluded) {
    if (spec.dependencies.includes(name)) throw new Error(`Backend runtime exclusion must not name a declared root dependency: ${name}`)
    const matches = [...resolved.values()].filter(pkg => pkg.name === name)
    if (!matches.length) throw new Error(`Backend runtime exclusion is not in the locked dependency graph: ${name}`)
    skipped.push(...matches)
  }

  // Pass 2: copy only packages reachable without passing through a declared runtime-unused dependency.
  const copied = new Map()
  async function copy(directory) {
    if (copied.has(directory)) return
    const record = resolved.get(directory)
    if (runtimeExcluded.has(record.name)) return
    copied.set(directory, { name: record.name, version: record.version, path: record.path, ...(record.optional ? { optional: true } : {}) })
    await copyPackage(directory, join(target, record.path), record.name, excludedFiles.get(record.name))
    for (const child of edges.get(directory) || []) await copy(child)
  }
  for (const directory of roots) await copy(directory)

  // Universal remains the default; explicit targets contain only their locked native variant.
  const platformPlan = platformPackagePlan(source, { root, target: distributionTarget })
  const platformInventory = []
  for (const { name } of platformPlan.packages) {
    if (!packageName.test(name)) throw new Error('Invalid native package name')
    const matches = Object.entries(lock.packages || {}).filter(([key]) => key.endsWith(`node_modules/${name}`))
    if (matches.length !== 1) throw new Error(`Expected one locked native platform package: ${name}`)
    const [location, data] = matches[0]
    if (!data.resolved?.startsWith('https://registry.npmjs.org/') || !data.integrity?.startsWith('sha512-')) throw new Error(`Unverified native package ${name}`)
    const installed = join(root, location)
    if (lockedPackagePath(root, installed) !== location) throw new Error(`Invalid locked native package path: ${name}`)
    platformInventory.push({ name, version: data.version, path: location, integrity: data.integrity })
    if (existsSync(join(installed, 'package.json'))) {
      if ((await lstat(installed)).isSymbolicLink()) throw new Error(`Native package symlink: ${name}`)
      const installedPackage = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'))
      if (installedPackage.name !== name || installedPackage.version !== data.version) throw new Error(`Native package identity mismatch: ${name}`)
      await copyPackage(installed, join(target, location), name, excludedFiles.get(name)); continue
    }
    const cache = join(root, 'dist/backend-cache', name.replaceAll('/', '-'), data.version)
    await mkdir(cache, { recursive: true })
    const archive = join(cache, 'package.tgz')
    if (!existsSync(archive)) {
      // Windows .cmd shims cannot be exec'd without a shell since Node 18.20/20.12;
      // quote every argument so paths with spaces survive the shell round-trip.
      const windows = process.platform === 'win32'
      const packArgs = ['pack', data.resolved, '--ignore-scripts', '--json', '--pack-destination', cache]
      const result = JSON.parse(execFileSync(windows ? 'npm.cmd' : 'npm',
        windows ? packArgs.map(value => `"${value.replaceAll('"', '\\"')}"`) : packArgs,
        { cwd: root, encoding: 'utf8', windowsHide: true, ...(windows ? { shell: true } : {}) }))
      await cp(join(cache, result[0].filename), archive)
    }
    const archiveBytes = await readFile(archive)
    if (`sha512-${createHash('sha512').update(archiveBytes).digest('base64')}` !== data.integrity) throw new Error(`Native package integrity mismatch: ${name}`)
    const unpack = join(cache, 'unpacked'); await rm(unpack, { recursive: true, force: true }); await mkdir(unpack)
    validateNativeArchive(archive)
    execFileSync('tar', ['-xzf', basename(archive), '--no-same-owner', '--no-same-permissions', '-C', 'unpacked'], { cwd: dirname(archive) })
    const unpackedPackage = JSON.parse(await readFile(join(unpack, 'package/package.json'), 'utf8'))
    if (unpackedPackage.name !== name || unpackedPackage.version !== data.version) throw new Error('Native package identity mismatch')
    await copyPackage(join(unpack, 'package'), join(target, location), name, excludedFiles.get(name))
  }
  await writeFile(join(target, 'dependency-inventory.json'), JSON.stringify({ node: '>=24', target: distributionTarget, supportedTargets: platformPlan.supportedTargets, dependencies: [...copied.values()], runtimeExcluded: skipped.map(pkg => ({ name: pkg.name, version: pkg.version, path: pkg.path })), platformPackages: platformPlan.packages.map(pkg => pkg.name), nativePackages: platformInventory }, null, 2) + '\n')
  if (development) {
    const hooks = await loadPluginBuildHooks(source)
    await hooks.afterBuild?.({ source, directory: destination, repositoryRoot: root, target: distributionTarget, runtime: false, release: false })
    await rename(output, join(target, 'index.cjs'))
    await saveBackendInputs(source, target, manifest, metafile)
  }
}

/** 清单只用于加速开发时的过期判断。保存失败时由宿主按源码目录判断。 */
async function saveBackendInputs(source, target, manifest, metafile) {
  try {
    const inputs = Object.keys(metafile.inputs).map(file => relative(source, resolve(file)).split(sep).join('/'))
      .filter(file => file.startsWith('src/'))
    const { mtimeMs } = await stat(join(target, 'index.cjs'))
    const cache = join(source, '.cache')
    await mkdir(cache, { recursive: true })
    await writeFile(join(cache, 'enest-backend-inputs.json'), JSON.stringify({ id: manifest.id, entry: manifest.backend.entry, mtimeMs, inputs }))
  } catch (error) {
    console.warn('后端依赖清单未能缓存，将扫描源码目录', error.message)
  }
}

/**
 * 只构建插件后端（CLI）：`node scripts/build-backend.mjs <pluginId> [--target=…]`
 *
 * 存在的意义是让开发态能在「后端源码变了但产物没变」时只重建后端：
 * 走完整的 build-plugin.mjs 会连前端一起打包，还要过市场素材校验（截图尺寸等），
 * 一处不合规就整条构建失败，与后端改动毫无关系。这里只做后端该做的那部分。
 */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = process.argv.slice(2)
  const target = normalizeTarget(input.find(value => value.startsWith('--target='))?.slice('--target='.length))
  const ids = input.filter(value => !value.startsWith('--target='))
  if (!ids.length) {
    console.error('usage: build-backend.mjs <pluginId> [--target=universal|darwin-arm64|…]')
    process.exit(1)
  }
  for (const id of ids) {
    const { source } = resolvePluginSource(id, repositoryRoot)
    const destination = distributionDirectory(source, target, repositoryRoot)
    const development = ids.length === 1 && id === process.env.ENEST_DEV_BACKEND && target === 'universal'
    await buildBackend(source, destination, { root: repositoryRoot, target, development })
    console.log(`Built backend ${id}: ${destination}`)
  }
}

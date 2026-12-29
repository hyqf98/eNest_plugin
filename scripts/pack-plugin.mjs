#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createReadStream, existsSync, lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { execFileSync } from 'node:child_process'
import { zipSync } from 'fflate'
import { repositoryRoot, pluginIds, pluginSourceIndex, resolvePluginSource, readManifest } from './plugin-contract.mjs'
import { validateDistribution } from './validate-dist.mjs'
import { distributionDirectory, normalizeTarget, platformPackagePlan, projectPlatformDistribution, readDistributionTarget } from './distribution-target.mjs'
import { loadPluginBuildHooks } from './plugin-build-hooks.mjs'

async function createArchive(directory, output) {
  try {
    execFileSync('zip', ['-r', '-q', resolve(output), '.'], { cwd: directory })
    return
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  // Windows development hosts often lack Info-ZIP; use the in-repo pure-JS fallback.
  // Release CI still uses the platform zip binary, which preserves Unix modes.
  const files = {}
  async function walk(current, prefix = '') {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const absolute = join(current, entry.name)
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(absolute, relative)
      else if (entry.isFile()) files[relative] = new Uint8Array(await readFile(absolute))
      else throw new Error(`Non-regular file cannot be archived: ${relative}`)
    }
  }
  await walk(directory)
  await writeFile(output, zipSync(files, { level: 6 }))
}

// 目录可能尚未创建。先解析已有上级的符号链接，避免把输出目录或临时包写进待打包目录。
function canonicalPath(path) {
  const absolute = resolve(path)
  let ancestor = absolute
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor)
    if (parent === ancestor) throw new Error(`Cannot resolve directory: ${path}`)
    ancestor = parent
  }
  return resolve(realpathSync(ancestor), relative(ancestor, absolute))
}

async function prepareOutput(outDir, inputs) {
  const output = canonicalPath(outDir)
  for (const input of new Set(inputs)) {
    const path = relative(canonicalPath(input), output)
    if (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)) throw new Error('Package output must be outside the distribution being archived')
  }
  await mkdir(outDir, { recursive: true })
  if (realpathSync(outDir) !== output) throw new Error('Package output directory changed during creation')
}

async function archiveDistribution(directory, { slug, outDir, target: requestedTarget, expectedManifest }) {
  const target = await readDistributionTarget(directory)
  if (requestedTarget !== undefined && requestedTarget !== target) throw new Error(`Refusing to package a different distribution target as ${requestedTarget}`)
  const manifest = expectedManifest ?? readManifest(directory)
  const suffix = target === 'universal' ? '' : `-${target}`
  const name = `${slug}@${manifest.version}${suffix}.enestplugin`
  const output = join(outDir, name)
  if (resolve(output, '..') !== resolve(outDir)) throw new Error('Invalid package output path')
  // 先校验临时包并计算其摘要，再原子替换旧包。并发打包时每次返回自己的摘要。
  const temporary = `${output}.${randomUUID()}.tmp.zip`
  const hash = createHash('sha256')
  let size = 0
  try {
    await createArchive(directory, temporary)
    if (expectedManifest) {
      const { archiveMetadata } = await import('./build-registry.mjs')
      const bytes = await readFile(temporary)
      const archived = archiveMetadata(bytes, manifest, { target })
      if (!isDeepStrictEqual(archived.manifest, manifest)) throw new Error('Manifest changed while archiving')
      hash.update(bytes)
      size = bytes.length
    } else {
      // 官方批量发布在生成索引时校验归档，这里仍按块读取，避免多份大包同时驻留内存。
      for await (const chunk of createReadStream(temporary, { highWaterMark: 256 * 1024 })) {
        hash.update(chunk)
        size += chunk.length
      }
    }
    await rename(temporary, output)
    return { name, path: output, size, sha256: hash.digest('hex'), target }
  } finally { await rm(temporary, { force: true }) }
}

/** 独立工程只交付发布目录，不枚举官方插件、不加载构建工具或执行源码钩子。 */
export async function packDistribution(directory, { outDir, target } = {}) {
  if (!directory?.trim() || !lstatSync(resolve(directory)).isDirectory()) throw new Error('Expected a regular distribution directory')
  if (target !== undefined) normalizeTarget(target)
  const root = realpathSync(resolve(directory))
  const { manifest } = await validateDistribution(root, { release: true })
  const output = resolve(outDir ?? dirname(root))
  await prepareOutput(output, [root])
  return archiveDistribution(root, { slug: manifest.id.split('.').pop(), outDir: output, target, expectedManifest: manifest })
}

export async function packPlugin(id, { repositoryRoot: root = repositoryRoot, outDir = join(root, 'dist'), build = true, target = 'universal', project = false, sourceIndex } = {}) {
  normalizeTarget(target)
  const { slug, source } = resolvePluginSource(id, root, sourceIndex)
  await prepareOutput(outDir, [distributionDirectory(source, 'universal', root), distributionDirectory(source, target, root)])
  let stage
  try {
    let directory
    if (project) {
      if (target === 'universal') throw new Error('Projection requires a platform target')
      const portable = join(source, 'dist')
      await validateDistribution(portable, { source, repositoryRoot: root })
      stage = await mkdtemp(join(outDir, '.platform-stage-'))
      directory = await projectPlatformDistribution(portable, join(stage, slug), source, { root, target })
    } else if (build) {
      const { buildPlugin } = await import('./build-plugin.mjs')
      directory = await buildPlugin(slug, { repositoryRoot: root, target, sourceIndex })
    } else directory = distributionDirectory(source, target, root)
    // 直接构建时 buildPlugin 在所有钩子结束后已校验同一目录。复用成品及平台投影仍逐包校验。
    if (!build || project) await validateDistribution(directory, { source, repositoryRoot: root, target })
    const archive = await archiveDistribution(directory, { slug, outDir, target })
    const hooks = await loadPluginBuildHooks(source)
    await hooks.afterPack?.({ source, directory, repositoryRoot: root, target, project, outDir })
    return archive
  } finally { if (stage) await rm(stage, { recursive: true, force: true }) }
}

function option(input, name) {
  const matches = input.filter(value => value === name || value.startsWith(`${name}=`))
  if (!matches.length) return undefined
  const value = matches[0].slice(name.length + 1)
  if (matches.length !== 1 || !value.trim()) throw new Error(`Use a single ${name}=VALUE`)
  return value
}

async function main(input) {
  const from = option(input, '--from')
  const output = option(input, '--out')
  const outDir = output ? resolve(output) : undefined
  const requestedTarget = option(input, '--target')
  if (from) {
    if (input.some(value => !/^--(from|out|target)=/.test(value) && value !== '--no-build')) {
      throw new Error('usage: pack-plugin.mjs --from=DIRECTORY [--out=DIRECTORY] [--target=os-arch]')
    }
    console.log(JSON.stringify(await packDistribution(from, { outDir, target: requestedTarget })))
    return
  }
  const ids = input.includes('--all') ? pluginIds() : input.filter(value => !value.startsWith('--'))
  const target = normalizeTarget(requestedTarget)
  const variants = input.includes('--platform-variants')
  if (!ids.length) throw new Error('usage: pack-plugin.mjs <id>|--all|--from=DIRECTORY [--no-build] [--out=DIRECTORY] [--target=os-arch|--platform-variants]')
  if (variants && target !== 'universal') throw new Error('--target and --platform-variants are mutually exclusive')
  const sourceIndex = pluginSourceIndex()
  for (const id of ids) {
    console.log(JSON.stringify(await packPlugin(id, { build: !input.includes('--no-build'), target, outDir, sourceIndex })))
    if (variants) {
      for (const variant of platformPackagePlan(resolvePluginSource(id, repositoryRoot, sourceIndex).source).supportedTargets) {
        console.log(JSON.stringify(await packPlugin(id, { build: false, project: true, target: variant, outDir, sourceIndex })))
      }
    }
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2))

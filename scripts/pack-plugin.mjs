#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createReadStream, existsSync, realpathSync } from 'node:fs'
import { resolve, join, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { zipSync } from 'fflate'
import { buildPlugin } from './build-plugin.mjs'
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

export async function packPlugin(id, { repositoryRoot: root = repositoryRoot, outDir = join(root, 'dist'), build = true, target = 'universal', project = false, sourceIndex } = {}) {
  normalizeTarget(target)
  const { slug, source } = resolvePluginSource(id, root, sourceIndex)
  await mkdir(outDir, { recursive: true })
  const outputRoot = realpathSync(outDir)
  for (const input of new Set([distributionDirectory(source, 'universal', root), distributionDirectory(source, target, root)])) {
    const inputRoot = existsSync(input) ? realpathSync(input) : resolve(input)
    if (outputRoot === inputRoot || outputRoot.startsWith(inputRoot + sep)) throw new Error('Package output must be outside the distribution being archived')
  }
  let stage
  try {
    let directory
    if (project) {
      if (target === 'universal') throw new Error('Projection requires a platform target')
      const portable = join(source, 'dist')
      await validateDistribution(portable, { source, repositoryRoot: root })
      stage = await mkdtemp(join(outDir, '.platform-stage-'))
      directory = await projectPlatformDistribution(portable, join(stage, slug), source, { root, target })
    } else directory = build ? await buildPlugin(slug, { repositoryRoot: root, target, sourceIndex }) : distributionDirectory(source, target, root)
    // 直接构建时 buildPlugin 在所有钩子结束后已校验同一目录。复用成品及平台投影仍逐包校验。
    if (!build || project) await validateDistribution(directory, { source, repositoryRoot: root, target })
    if (await readDistributionTarget(directory) !== target) throw new Error(`Refusing to package a different distribution target as ${target}`)
    const manifest = readManifest(directory)
    const suffix = target === 'universal' ? '' : `-${target}`
    const name = `${slug}@${manifest.version}${suffix}.enestplugin`, output = join(outDir, name)
    if (resolve(output, '..') !== resolve(outDir)) throw new Error('Invalid package output path')
    // Keep the last valid archive if packing fails; only publish complete final bytes.
    const temporary = `${output}.${randomUUID()}.tmp.zip`
    const hash = createHash('sha256')
    let size = 0
    try {
      await createArchive(directory, temporary)
      // 摘要对应本次创建的归档，即使另一个打包进程随后替换同名输出也不会串包。
      for await (const chunk of createReadStream(temporary, { highWaterMark: 256 * 1024 })) {
        hash.update(chunk)
        size += chunk.length
      }
      await rename(temporary, output)
    } finally { await rm(temporary, { force: true }) }
    const hooks = await loadPluginBuildHooks(source)
    await hooks.afterPack?.({ source, directory, repositoryRoot: root, target, project, outDir })
    return { name, path: output, size, sha256: hash.digest('hex'), target }
  } finally { if (stage) await rm(stage, { recursive: true, force: true }) }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const input = process.argv.slice(2), ids = input.includes('--all') ? pluginIds() : input.filter(value => !value.startsWith('--'))
  const target = normalizeTarget(input.find(value => value.startsWith('--target='))?.slice('--target='.length))
  const output = input.find(value => value === '--out' || value.startsWith('--out='))
  if (output && !output.slice('--out='.length).trim()) throw new Error('Use --out=DIRECTORY to select the package output directory')
  const outDir = output ? resolve(output.slice('--out='.length)) : undefined
  const variants = input.includes('--platform-variants')
  if (!ids.length) throw new Error('usage: pack-plugin.mjs <id>|--all [--no-build] [--out=DIRECTORY] [--target=os-arch|--platform-variants]')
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

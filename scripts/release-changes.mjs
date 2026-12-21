#!/usr/bin/env node
/**
 * release-changes.mjs — 判断本次发版哪些插件需要重新打包。
 *
 * 判定依据是版本号：包名带版本（`<id>@<version>.enestplugin`），版本没变就不该
 * 重新打包上传。上一个 Release 里的资产名可以直接反推出它已经发布过的版本。
 *
 * 用法：
 *   node scripts/release-changes.mjs --previous-assets=FILE
 *     FILE 每行一个资产名（gh release view --json assets --jq '.assets[].name'）。
 *   输出 JSON：{ changed: [slug...], unchanged: [slug...], reason: {...} }
 *
 * 没有上一个 Release（首次发版）时传空文件或省略参数，全部算变化。
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { repositoryRoot, pluginIds, readManifest } from './plugin-contract.mjs'

/**
 * 从资产名解析「哪些插件已经发过哪些版本」。平台变体也认（`<id>@<v>-<target>.enestplugin`）。
 * 注意资产名用的是插件目录名（slug），不是 manifest.id：
 * 目录 `clipboard` 的 id 是 `com.github.eNest.clipboard`，而包名是 `clipboard@0.0.2.enestplugin`。
 */
export function publishedVersions(assetNames) {
  const published = new Map()
  for (const raw of assetNames) {
    const name = raw.trim()
    if (!name.endsWith('.enestplugin')) continue
    // 形如 clipboard@0.0.1.enestplugin 或 clipboard@0.0.1-darwin-arm64.enestplugin
    const match = /^(.+)@([^@]+?)(?:-[a-z0-9-]+)?\.enestplugin$/i.exec(name)
    if (!match) continue
    const [, slug, version] = match
    // 同一个插件可能有多个平台变体，版本一致才算已发布；不一致时按「需要重发」处理。
    const existing = published.get(slug)
    published.set(slug, existing === undefined || existing === version ? version : null)
  }
  return published
}

/** 三段版本比较：只比数字段，预发布后缀按「有后缀的更早」处理。 */
export function compareVersions(left, right) {
  const parse = value => String(value).replace(/^v/, '').split('+')[0].split('-')
  const [leftCore, leftPre] = parse(left), [rightCore, rightPre] = parse(right)
  const leftParts = leftCore.split('.').map(part => Number.parseInt(part, 10) || 0)
  const rightParts = rightCore.split('.').map(part => Number.parseInt(part, 10) || 0)
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
    if (diff) return diff
  }
  if (!leftPre || !rightPre) return Number(!leftPre) - Number(!rightPre)
  return leftPre < rightPre ? -1 : leftPre > rightPre ? 1 : 0
}

/**
 * 版本不回头的校验：本次版本低于该插件上次正式发布的版本就报错。
 *
 * 为什么拦在这里：市场索引从 releases/latest 取，latest 认的是最近一次发布，
 * 不看版本号大小。插件版本回头会让最新索引指向旧包，已装新版的用户再也升不回去。
 *
 * 版本相同是正常情况：没改过的插件保持原版本，发版时复用上次的安装包，
 * 所以这里只拦「严格更低」，不拦「相同」。
 * 首次发布的插件没有上次版本，不参与比较。
 * 比较基准是上一个 Release 的资产名，所以前提是该插件上次发版时在清单里。
 * 被移出清单又加回来的插件，这里查不到它更早发过的版本。
 */
export function versionRegressions({ repositoryRoot: root = repositoryRoot, previousAssets }) {
  const published = publishedVersions(previousAssets ?? [])
  const problems = []
  for (const slug of pluginIds(root)) {
    const prior = published.get(slug)
    if (!prior) continue
    const current = readManifest(join(root, 'plugins', slug)).version
    if (compareVersions(current, prior) < 0) problems.push(`${slug}: ${current} 低于上次发布的 ${prior}`)
  }
  return problems
}

export function releaseChanges({ repositoryRoot: root = repositoryRoot, previousAssets }) {
  const published = publishedVersions(previousAssets ?? [])
  const changed = [], unchanged = [], reasons = {}
  for (const slug of pluginIds(root)) {
    const manifest = readManifest(join(root, 'plugins', slug))
    // 按目录名比对：包名由目录名生成。
    const prior = published.get(slug)
    if (prior === manifest.version) { unchanged.push(slug); continue }
    changed.push(slug)
    reasons[slug] = prior === undefined ? '首次发布' : prior === null ? '历史版本不一致，重发' : `${prior} → ${manifest.version}`
  }
  return { changed, unchanged, reasons }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const arg = process.argv.slice(2).find(value => value.startsWith('--previous-assets='))
  const file = arg?.slice('--previous-assets='.length)
  const lines = file && existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
  // 版本回头会让市场最新索引指向旧包，必须在打包上传之前拦住。
  const regressions = versionRegressions({ previousAssets: lines })
  if (regressions.length) {
    console.error('以下插件的版本号低于上次正式发布的版本，拒绝发版：')
    for (const problem of regressions) console.error(`  ${problem}`)
    console.error('版本号只能往前加。要给旧分支出修补版，也把版本号往上加，不回头。')
    process.exit(1)
  }
  const result = releaseChanges({ previousAssets: lines })
  console.log(JSON.stringify(result, null, 2))
  // 供 shell 直接消费的两份清单
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changed.join(' ')}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `changed_count=${result.changed.length}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `unchanged_count=${result.unchanged.length}\n`)
  }
}

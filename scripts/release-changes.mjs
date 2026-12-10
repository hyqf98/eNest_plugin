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
  const result = releaseChanges({ previousAssets: lines })
  console.log(JSON.stringify(result, null, 2))
  // 供 shell 直接消费的两份清单
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changed.join(' ')}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `changed_count=${result.changed.length}\n`)
    appendFileSync(process.env.GITHUB_OUTPUT, `unchanged_count=${result.unchanged.length}\n`)
  }
}

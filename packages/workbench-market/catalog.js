import { releaseHandles } from '@enest/plugin-kit/file-inputs'
import { extensionId, MAX_INDEX_ENTRIES, MAX_ZIP_BYTES, releaseAssetFile, versionNumber } from '@enest/workbench-extensions/contract'

export async function readPackageFolder(target, handleId, files) {
  const { entries, directory } = await files.list({ handleId })
  let kept = new Set()
  try {
    if (!Array.isArray(entries) || directory?.kind !== 'directory' || typeof directory.id !== 'string' || !directory.id || typeof directory.name !== 'string') throw new Error('宿主未返回有效的本地目录。')
    const packages = []
    for (const entry of entries) {
      if (entry?.kind !== 'file' || typeof entry.id !== 'string' || !entry.id || typeof entry.name !== 'string' || !entry.name.startsWith(`${target}-`) || !entry.name.endsWith('.zip') || !Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > MAX_ZIP_BYTES) continue
      const match = /^([a-z][a-z0-9-]*)-(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)$/.exec(entry.name.slice(target.length + 1, -4))
      if (!match) continue
      try {
        const id = extensionId(match[1]), version = versionNumber(match[2])
        if (releaseAssetFile(target, id, version) === entry.name) packages.push({ id, version, size: entry.size, source: 'local', handleId: entry.id })
      } catch { continue }
      if (packages.length > MAX_INDEX_ENTRIES) throw new Error(`此目录超过 ${MAX_INDEX_ENTRIES} 个驱动包，请选择更小的目录。`)
    }
    kept = new Set(packages.map(entry => entry.handleId))
    return { id: handleId, name: directory.name || '已选目录', packages }
  } finally {
    // list 同时给目录副本和所有子项签发句柄。只保留选中的原目录及可安装的包。
    const issued = Array.isArray(entries) ? [...entries, directory] : [directory]
    await releaseHandles(files, issued.filter(item => item?.id !== handleId && !kept.has(item?.id)))
  }
}

export const catalogFailureSource = error => error.split(':', 1)[0].toLowerCase()

export function driverBadge({ installed, releases }, loaded) {
  if (installed?.builtin) return '内置'
  if (installed && !installed.trusted) return '待信任'
  if (installed) return installed.enabled ? '已启用' : '已停用'
  if (!releases.length) return loaded ? '未安装' : ''
  if (releases.every(item => item.handleId)) return '本地包'
  return releases.some(item => item.handleId) ? '可用版本' : '在线'
}

export function catalogEntries(state, packages) {
  const rows = new Map()
  function entry(id, name) {
    if (!rows.has(id)) rows.set(id, { id, name: name || id, installed: null, releases: [] })
    return rows.get(id)
  }
  for (const item of state.installed) {
    const row = entry(item.id, item.name)
    row.installed = item
    row.name = item.name || row.name
  }
  const official = state.sources.find(source => source.official)?.id
  const failedSources = new Set(state.errors.map(catalogFailureSource))
  const verifiedSources = new Set(state.sources.map(source => source.id.toLowerCase()).filter(source => !failedSources.has(source)))
  for (const item of [...state.catalog.filter(item => verifiedSources.has(item.source.toLowerCase())), ...packages]) {
    const row = entry(item.id, item.name), local = row.installed
    if (local?.version === item.version && (local.source === item.source || local.builtin && (item.source === official || item.source === 'local'))) continue
    row.releases.push(item)
  }
  return [...rows.values()].sort((left, right) => Number(!!right.installed) - Number(!!left.installed) || left.name.localeCompare(right.name, 'zh-CN'))
}

/**
 * assets.ts — 资产文件通道：受控目录列举 / 写入 / 删除（Codex pets 等）
 */
import { rmSync, type Dirent } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AgentAdapter, AgentAssetEntry, AgentAssetInput, AgentDeleteAssetsResultPayload, AgentListAssetsResult, AgentWriteAssetsResultPayload } from './contracts'
import { safeRelPath } from './sessions'

/** 单次 writeAssets 文件数上限 */
const ASSETS_WRITE_MAX_FILES = 20
/** 单个资产文件大小上限（8MB，覆盖 ~2MB spritesheet 量级） */
const ASSETS_WRITE_MAX_FILE_BYTES = 8 * 1024 * 1024
/** 单次 writeAssets 总字节上限 */
const ASSETS_WRITE_MAX_TOTAL_BYTES = 32 * 1024 * 1024
/** listAssets 单次返回条目上限 */
const ASSETS_LIST_MAX_ENTRIES = 2000

export interface AssetsFsDeps {
  existsSync(path: string): boolean
  readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  statSync(path: string): { isFile(): boolean; size: number; mtimeMs: number; mode: number }
  mkdirSync(path: string, options: { recursive: true }): void
  readFileSync(path: string): Buffer
  writeFileSync(path: string, data: Buffer): void
  checked(path: string): string
  assertTree(path: string): void
}

export function createAssetsService(fs: AssetsFsDeps) {
  const { existsSync, readdirSync, statSync, mkdirSync, readFileSync, writeFileSync, checked, assertTree } = fs

  function assetRootOf(adapter: AgentAdapter): string {
    return adapter.assetRoot ?? join(adapter.configPaths[0], '..')
  }

  /**
   * 校验并解析资产相对路径 → 绝对路径（纯函数，单测覆盖）。
   * 允许空串（表示 assetRoot 本身，仅 listAssets 可用）；非空时首段必须命中
   * assetSubdirs，且最终路径不得命中 adapter 的任何 configPaths。
   */
  function resolveAssetTarget(adapter: AgentAdapter, rel: string, forList = false): { abs: string; root: string } {
    const root = assetRootOf(adapter)
    if (!adapter.assetSubdirs || adapter.assetSubdirs.length === 0) {
      throw new Error(`app "${adapter.app}" has no asset directories`)
    }
    if (typeof rel !== 'string') throw new Error('path must be a string')
    const clean = rel.trim()
    if (clean === '') {
      if (!forList) throw new Error('path required (empty only allowed for listing)')
      return { abs: root, root }
    }
    if (clean !== rel || !safeRelPath(rel)) {
      throw new Error('path must be a plain relative path')
    }
    const segs = rel.split('/')
    if (segs.length === 0) throw new Error('path required')
    if (segs.some(s => s === '.' || s === '..' || s.startsWith('.'))) {
      throw new Error('path must not contain dot segments or hidden names')
    }
    if (!adapter.assetSubdirs.includes(segs[0])) {
      throw new Error(`path must start with one of: ${adapter.assetSubdirs.join(', ')}`)
    }
    const abs = join(root, ...segs)
    checked(abs)
    if (adapter.configPaths.some(p => p === abs)) {
      throw new Error('config files must go through agent.write (minimal merge)')
    }
    return { abs, root }
  }

  function agentListAssets(_pluginId: string, input: { app: string; path?: string }, findAdapter: (app: string) => AgentAdapter): AgentListAssetsResult {
    const adapter = findAdapter(String(input?.app ?? ''))
    const rel = String(input?.path ?? '')
    const { abs, root } = resolveAssetTarget(adapter, rel, true)
    if (!existsSync(abs)) return { app: adapter.app, root, path: rel, entries: [], truncated: false }
    let dirents: Dirent[]
    try {
      dirents = readdirSync(abs, { withFileTypes: true })
    } catch (err) {
      throw new Error(`cannot list "${rel}": ${(err as Error).message}`)
    }
    const entries: AgentAssetEntry[] = []
    for (const entry of dirents.filter(entry => !entry.isSymbolicLink() && (rel || adapter.assetSubdirs?.includes(entry.name))).slice(0, ASSETS_LIST_MAX_ENTRIES)) {
      const target = join(abs, entry.name)
      let size = 0
      let modifiedAt = 0
      try {
        const st = statSync(target)
        size = st.size
        modifiedAt = Math.round(st.mtimeMs)
      } catch {
        /* 单条 stat 失败按 0 处理 */
      }
      entries.push({ name: entry.name, isDir: entry.isDirectory(), size, modifiedAt })
    }
    return {
      app: adapter.app,
      root,
      path: rel,
      entries,
      truncated: dirents.length > ASSETS_LIST_MAX_ENTRIES
    }
  }

  function writeAssetData(adapter: AgentAdapter, targets: Array<{ abs: string; rel: string; data: Buffer }>, newBackupId: () => string, backupDirOf: (app: string) => string, pruneBackups: (app: string) => void): AgentWriteAssetsResultPayload {
    for (const target of targets) {
      checked(target.abs)
      if (existsSync(target.abs) && !statSync(target.abs).isFile()) throw new Error('Expected a regular asset file')
      if (targets.some(other => other !== target && other.rel.startsWith(`${target.rel}/`))) throw new Error('Asset file/directory collision')
    }
    // Complete all required backups before changing any target file.
    let backupId: string | null = null
    const overwritten = targets.filter(t => existsSync(t.abs))
    if (overwritten.length > 0) {
      backupId = newBackupId()
      const dir = join(backupDirOf(adapter.app), backupId)
      mkdirSync(dir, { recursive: true })
      for (const t of overwritten) {
        writeFileSync(join(dir, t.rel.replace(/\//g, '__')), readFileSync(t.abs))
      }
    }
    for (const t of targets) {
      mkdirSync(dirname(t.abs), { recursive: true })
      writeFileSync(t.abs, t.data)
    }
    if (backupId) pruneBackups(adapter.app)
    return { ok: true, app: adapter.app, written: targets.map(t => t.rel), backupId }
  }

  function agentWriteAssets(_pluginId: string, input: { app: string; assets: AgentAssetInput[]; confirmed?: boolean }, findAdapter: (app: string) => AgentAdapter, backupHooks: { newBackupId: () => string; backupDirOf: (app: string) => string; pruneBackups: (app: string) => void }): AgentWriteAssetsResultPayload {
    const adapter = findAdapter(String(input?.app ?? ''))
    if (input?.confirmed !== true) throw new Error('请先确认写入资产文件')
    const assets = Array.isArray(input.assets) ? input.assets : []
    if (assets.length === 0) throw new Error('assets required')
    if (assets.length > ASSETS_WRITE_MAX_FILES) throw new Error(`too many files (max ${ASSETS_WRITE_MAX_FILES})`)
    const targets: Array<{ abs: string; rel: string; data: Buffer }> = []
    let total = 0
    const seen = new Set<string>()
    for (const asset of assets) {
      const rel = String(asset?.path ?? '')
      const { abs } = resolveAssetTarget(adapter, rel)
      if (seen.has(abs)) throw new Error(`duplicate path "${rel}"`)
      seen.add(abs)
      const hasText = typeof asset.contentText === 'string'
      const hasB64 = typeof asset.contentBase64 === 'string'
      if (hasText === hasB64) throw new Error(`asset "${rel}" needs exactly one of contentText / contentBase64`)
      const data = hasText
        ? Buffer.from(asset.contentText as string, 'utf-8')
        : Buffer.from(asset.contentBase64 as string, 'base64')
      if (data.length === 0) throw new Error(`asset "${rel}" is empty`)
      if (data.length > ASSETS_WRITE_MAX_FILE_BYTES) throw new Error(`asset "${rel}" exceeds 8 MiB`)
      total += data.length
      if (total > ASSETS_WRITE_MAX_TOTAL_BYTES) throw new Error('assets exceed 32 MiB total')
      targets.push({ abs, rel, data })
    }
    return writeAssetData(adapter, targets, backupHooks.newBackupId, backupHooks.backupDirOf, backupHooks.pruneBackups)
  }

  function validateAssetPaths(app: string, paths: string[], findAdapter: (app: string) => AgentAdapter): void {
    const adapter = findAdapter(app)
    for (const path of paths) resolveAssetTarget(adapter, path)
  }

  function writeStagedAssets(app: string, assets: Array<{ path: string; data: Buffer }>, confirmed: boolean, findAdapter: (app: string) => AgentAdapter, backupHooks: { newBackupId: () => string; backupDirOf: (app: string) => string; pruneBackups: (app: string) => void }): AgentWriteAssetsResultPayload {
    if (!confirmed) throw new Error('Asset write requires confirmation')
    const adapter = findAdapter(app), seen = new Set<string>()
    if (!assets.length || assets.length > ASSETS_WRITE_MAX_FILES) throw new Error('Invalid asset file count')
    let total = 0
    const targets = assets.map(asset => {
      const { abs } = resolveAssetTarget(adapter, asset.path)
      if (seen.has(abs)) throw new Error('Duplicate asset path')
      seen.add(abs)
      if (!Buffer.isBuffer(asset.data) || !asset.data.length || asset.data.length > ASSETS_WRITE_MAX_FILE_BYTES) throw new Error('Invalid staged asset size')
      total += asset.data.length
      if (total > ASSETS_WRITE_MAX_TOTAL_BYTES) throw new Error('Assets exceed 32 MiB total')
      return { abs, rel: asset.path, data: asset.data }
    })
    return writeAssetData(adapter, targets, backupHooks.newBackupId, backupHooks.backupDirOf, backupHooks.pruneBackups)
  }

  function agentDeleteAssets(_pluginId: string, input: { app: string; paths: string[]; confirmed?: boolean }, findAdapter: (app: string) => AgentAdapter): AgentDeleteAssetsResultPayload {
    const adapter = findAdapter(String(input?.app ?? ''))
    if (input?.confirmed !== true) throw new Error('请先确认删除资产文件')
    const paths = Array.isArray(input.paths) ? input.paths.map(p => String(p ?? '')) : []
    if (paths.length === 0) throw new Error('paths required')
    if (paths.length > ASSETS_WRITE_MAX_FILES) throw new Error(`too many paths (max ${ASSETS_WRITE_MAX_FILES})`)
    const targets: Array<{ abs: string; rel: string }> = []
    const seen = new Set<string>()
    for (const rel of paths) {
      const { abs } = resolveAssetTarget(adapter, rel)
      if (!rel.includes('/')) throw new Error('Deleting an entire application asset root is not allowed')
      if (seen.has(abs)) continue
      seen.add(abs)
      if (!existsSync(abs)) throw new Error(`path not found: ${rel}`)
      assertTree(abs)
      targets.push({ abs, rel })
    }
    for (const t of targets) {
      rmSync(t.abs, { recursive: true, force: true })
    }
    return { ok: true, app: adapter.app, deleted: targets.map(t => t.rel) }
  }

  return { resolveAssetTarget, agentListAssets, agentWriteAssets, validateAssetPaths, writeStagedAssets, agentDeleteAssets }
}

/**
 * 文件系统操作：目录扫描、移动、真删。
 * 所有入口都从 entryId 反查路径，路径永远不离开后端。
 */

import { lstat, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, sep } from 'node:path'
import { childPath, issueDirectory, parentOf, pathOf, relativePathOf, rootIdOf } from './entries.ts'
import { getRoot, listRoots, resolveInRoot, verifyRoot } from './roots.ts'
import { checkedEntry, describePath, inspect, relocate } from './catalog.ts'
import { logMessage } from './runtime.ts'
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, type DeleteResult, type FolderNode, type MediaItem, type MediaKind, type MoveResult } from '../src/shared/contracts.ts'

/** 当前目录快照供连续分页复用，刷新和文件操作时失效。 */
let pageSnapshot: { id: string; files: DirSnapshot['files'] } | undefined

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })

export function mediaKindOf(name: string): MediaKind | null {
  const ext = extname(name).slice(1).toLowerCase()
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return null
}

/** 隐藏文件与系统伴随文件不展示、不计入统计 */
function ignorable(name: string): boolean {
  return name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini'
}

/** 同目录内按名称排序（数字感知：IMG_2 排在 IMG_10 前面） */
function byName<T extends { name: string }>(a: T, b: T): number {
  return collator.compare(a.name, b.name)
}

interface DirSnapshot {
  folders: { name: string; path: string }[]
  files: { name: string; path: string; kind: MediaKind }[]
}

/**
 * 读一个目录并分类。符号链接与 junction 一律跳过：
 * 跟随它们可能读到关联目录之外的内容。
 */
export async function readDirectory(rootId: string, relativePath: string): Promise<DirSnapshot> {
  const path = resolveInRoot(rootId, relativePath)
  if (await realpath(path) !== path) throw new Error('文件夹已改变，请刷新')
  const dirents = await readdir(path, { withFileTypes: true })
  const snapshot: DirSnapshot = { folders: [], files: [] }
  for (const dirent of dirents) {
    const name = dirent.name
    if (ignorable(name) || dirent.isSymbolicLink()) continue
    const childRelative = childPath(relativePath, name)
    if (dirent.isDirectory()) snapshot.folders.push({ name, path: childRelative })
    else if (dirent.isFile()) {
      const kind = mediaKindOf(name)
      if (kind) snapshot.files.push({ name, path: childRelative, kind })
    }
  }
  return snapshot
}

/** 根目录本身还在不在（U 盘拔出、目录被删） */
async function isLiveDirectory(rootId: string): Promise<boolean> {
  try {
    return (await stat(resolveInRoot(rootId, ''))).isDirectory()
  } catch {
    return false
  }
}

/** 目录读取失败按空快照处理；U 盘拔出、权限变化会让统计静默变 0，留 warn 便于对上「为什么计数是 0」 */
async function readDirectoryOrWarn(rootId: string, relativePath: string): Promise<DirSnapshot | null> {
  try {
    return await readDirectory(rootId, relativePath)
  } catch (error) {
    void logMessage('warn', 'scan', `目录读取失败（按空处理）：${relativePath || '根目录'} — ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

function folderNode(rootId: string, name: string, relativePath: string, depth: number, snapshot?: DirSnapshot): FolderNode {
  return { entryId: issueDirectory(rootId, relativePath), rootId, name, depth,
    hasChildren: !snapshot || snapshot.folders.length > 0, mediaCount: snapshot?.files.length ?? 0 }
}

/** 左侧树：每个根目录 + 它的直接子文件夹；更深的层级展开时再加载 */
export async function loadTree(): Promise<{ node: FolderNode; children: FolderNode[] }[]> {
  const trees: { node: FolderNode; children: FolderNode[] }[] = []
  for (const root of listRoots()) {
    if (!(await isLiveDirectory(root.rootId))) continue
    const snapshot = await readDirectoryOrWarn(root.rootId, '')
    if (!snapshot) continue
    const children: FolderNode[] = []
    for (const folder of snapshot.folders.sort(byName)) {
      children.push(folderNode(root.rootId, folder.name, folder.path, 1))
    }
    trees.push({
      node: folderNode(root.rootId, root.name, '', 0, snapshot),
      children,
    })
  }
  return trees
}

/** 展开某个文件夹：返回它的直接子文件夹 */
export async function listSubfolders(entryId: string): Promise<FolderNode[]> {
  const rootId = rootIdOf(entryId)
  const relativePath = relativePathOf(entryId)
  const snapshot = await readDirectory(rootId, relativePath)
  const depth = relativePath ? relativePath.split('/').length + 1 : 1
  const nodes: FolderNode[] = []
  for (const folder of snapshot.folders.sort(byName)) {
    nodes.push(folderNode(rootId, folder.name, folder.path, depth))
  }
  return nodes
}

/** 右侧网格：某个文件夹内的直接媒体文件，按名称排序后分页 */
export async function listMedia(entryId: string, offset = 0, limit = 200): Promise<{ items: MediaItem[]; total: number }> {
  const rootId = rootIdOf(entryId)
  const relativePath = relativePathOf(entryId)
  await verifyRoot(rootId)
  if (!offset || pageSnapshot?.id !== entryId) {
    const snapshot = await readDirectory(rootId, relativePath)
    pageSnapshot = { id: entryId, files: snapshot.files.sort(byName) }
  }
  const files = pageSnapshot.files
  const items: MediaItem[] = []
  const end = Math.min(offset + limit, files.length)
  for (let i = offset; i < end; i += 4) {
    const batch = files.slice(i, Math.min(end, i + 4))
    const result = await Promise.allSettled(batch.map(file => inspect(rootId, file.path, file.kind, entryId)))
    for (const item of result) if (item.status === 'fulfilled') items.push(item.value)
  }
  return { items, total: files.length }
}

/** 可写凭据只交给宿主回收站入口。永久删除另走原生确认。 */
export async function trashPlan(ids: string[]) {
  if (!ids.length || ids.length > 500) throw new Error('一次最多整理 500 项')
  const targets = []
  for (const id of ids) {
    const { rootId, relativePath, stamp } = await checkedEntry(id)
    if (!relativePath) throw new Error('关联根目录只能取消关联')
    targets.push({ handleId: getRoot(rootId).handleId, relativePath, identity: stamp })
  }
  return targets
}

/** 只移除经磁盘复核确实不存在的索引项，权限异常时保留离线记录。 */
export async function refreshTrashed(ids: string[]) {
  pageSnapshot = undefined
  if (ids.length > 500) throw new Error('一次最多刷新 500 项')
  for (const id of ids) {
    const root = rootIdOf(id)
    const path = relativePathOf(id)
    if (path && !await exists(resolveInRoot(root, path))) {
      await verifyRoot(root)
      await relocate(root, path)
    }
  }
}

interface SourceRecord { rootId: string; relativePath: string; name: string; isDirectory: boolean; stamp: string }

async function describe(entryId: string): Promise<SourceRecord> {
  const { path: absolute, info, stamp } = await checkedEntry(entryId)
  const rootId = rootIdOf(entryId)
  return {
    rootId,
    relativePath: relativePathOf(entryId),
    name: basename(absolute), stamp,
    isDirectory: Boolean(info?.isDirectory()),
  }
}

function safeName(entryId: string): string {
  return basename(pathOf(entryId)) || '条目'
}

/** 真删一个文件或目录（不进回收站）；目录递归 */
async function destroy(absolute: string, isDirectory: boolean): Promise<void> {
  await rm(absolute, { recursive: isDirectory, force: false })
}

/**
 * 移动条目到目标文件夹。逐个校验：
 * - 目标必须是文件夹，且与源同属一个根目录（跨根目录可能是跨磁盘，rename 会失败）
 * - 源不能是目标自身的祖先（把文件夹拖进自己里面）
 * - 目标里已有同名条目时拒绝覆盖
 */
export async function moveItems(sourceIds: string[], targetFolderId: string, pairs: unknown): Promise<MoveResult> {
  if (!sourceIds.length || sourceIds.length > 500) throw new Error('一次可移动 1 至 500 个条目')
  const rootId = rootIdOf(targetFolderId)
  const target = relativePathOf(targetFolderId)
  await verifyRoot(rootId)
  const destination = pathOf(targetFolderId, 'directory')
  await checkedEntry(targetFolderId)
  const failures: MoveResult['failed'] = []
  let moved = 0
  const remaining = new Set(sourceIds)
  const groups: string[][] = []
  if (Array.isArray(pairs)) for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] || !pair.every(id => remaining.has(id))) throw new Error('配对文件已改变，请刷新后重试')
    groups.push(pair)
    for (const id of pair) remaining.delete(id)
  }
  for (const id of remaining) groups.push([id])
  for (const group of groups) {
    const completed: SourceRecord[] = []
    try {
      // 成对文件全部校验通过后才开始移动。任一项移动失败，尝试将同组已移动项恢复到原位置。
      const ready = []
      for (const id of group) {
        const source = await describe(id)
        if (!source.relativePath) throw new Error('不能移动关联的根目录')
        if (source.rootId !== rootId) throw new Error('不能跨关联目录移动')
        if (source.isDirectory && (target === source.relativePath || target.startsWith(source.relativePath + sep))) throw new Error('不能把文件夹移入自身')
        if (parentOf(source.relativePath) === target) continue
        if (await exists(join(destination, source.name))) throw new Error('目标文件夹已有同名条目')
        ready.push({ id, source })
      }
      for (const { id, source } of ready) {
        await checkedEntry(targetFolderId)
        const current = await checkedEntry(id)
        const output = join(destination, source.name)
        if (current.stamp !== source.stamp || await exists(output)) throw new Error('文件或目标位置已改变')
        await rename(current.path, output)
        completed.push(source)
        pageSnapshot = undefined
      }
    } catch (error) {
      for (const source of [...completed].reverse()) {
        try {
          const original = resolveInRoot(rootId, source.relativePath)
          const output = join(destination, source.name)
          if ((await describePath(output)).stamp !== source.stamp || await exists(original) || await realpath(dirname(original)) !== dirname(original)) continue
          await rename(output, original)
          completed.splice(completed.indexOf(source), 1)
        } catch { /* 回退失败时按真实已移动状态更新索引。 */ }
      }
      for (const id of group) {
        const name = await safeNameOf(id)
        if (!completed.some(item => item.name === name)) failures.push({ name, reason: messageOf(error) })
      }
    }
    for (const source of completed) {
      moved++
      await relocate(rootId, source.relativePath, join(target, source.name))
    }
  }
  return { moved, failed: failures }
}

async function safeNameOf(entryId: string): Promise<string> {
  try { return safeName(entryId) } catch { return '条目' }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function exists(path: string): Promise<boolean> {
  try { await lstat(path); return true } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * 真删条目（不进回收站）：文件直接删，文件夹递归删。
 * 调用方（index.ts 的分发）已对所有永久删除做过原生确认。
 */
export async function deleteItems(entryIds: string[]): Promise<DeleteResult> {
  if (!Array.isArray(entryIds) || !entryIds.length) throw new Error('没有选择要删除的条目')
  if (entryIds.length > 500) throw new Error('一次最多删除 500 个条目')
  const failures: { name: string; reason: string }[] = []
  let deleted = 0
  // 先删文件后删目录，避免父目录先被删掉导致子项报「不存在」
  const ordered = await orderForDelete(entryIds)
  for (const entryId of ordered) {
    try {
      // 根目录是用户关联的整个文件夹：删除它等于清空用户的照片库。取消关联不会动磁盘上的文件。
      if (relativePathOf(entryId) === '') throw new Error('不能删除关联的根目录；如需移除请取消关联')
      await verifyRoot(rootIdOf(entryId))
      const { path, info, rootId, relativePath } = await checkedEntry(entryId)
      await destroy(path, info.isDirectory())
      pageSnapshot = undefined
      deleted++
      await relocate(rootId, relativePath)
    } catch (error) {
      failures.push({ name: await safeNameOf(entryId), reason: messageOf(error) })
    }
  }
  // 页面 toast 只显示第一项，真删失败的完整清单进运行日志
  if (failures.length) void logMessage('warn', 'delete', `批量删除 ${failures.length} 个条目失败：${failures.map(f => `${f.name}（${f.reason}）`).join('；')}`)
  return { deleted, failed: failures }
}

/** 同批里既有文件夹又有其中的文件时，先删文件再删文件夹，避免父目录先没了 */
async function orderForDelete(entryIds: string[]): Promise<string[]> {
  const unique = [...new Set(entryIds)]
  const keyed = await Promise.all(unique.map(async entryId => {
    let depth = Number.MAX_SAFE_INTEGER
    try { depth = relativePathOf(entryId).split('/').length } catch { /* 失效条目保留，主循环会报错 */ }
    return { entryId, depth }
  }))
  return keyed.sort((a, b) => b.depth - a.depth).map(item => item.entryId)
}

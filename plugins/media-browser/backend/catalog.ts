/** 插件自己的磁盘索引只存可重建的文件信息、分析结果和缓存键。收藏等人工整理信息由页面单独提交。 */
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { basename, extname, join, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Analysis, MediaItem, MediaKind } from '../src/shared/contracts.ts'
import { identityOf, issueDirectory, issueFile, parentOf, relativePathOf, rootIdOf } from './entries.ts'
import { getRoot, isLinked, resolveInRoot, rootHistory } from './roots.ts'
import { currentScope, isClosing, onShutdown } from './runtime.ts'
import { readCapture } from './metadata.ts'
import { thumbCacheFile, thumbCacheDir } from './thumbCache.ts'

interface RecordRow {
  root: string
  path: string
  stamp: string
  item: string
  cache: string
  digest: string | null
  analysis: string | null
}
let db: DatabaseSync | undefined
function index(): DatabaseSync {
  if (isClosing()) throw new Error('媒体库已关闭')
  if (db) return db
  const dir = join(currentScope().context.appDataPath, 'media-browser')
  mkdirSync(dir, { recursive: true })
  const next = new DatabaseSync(join(dir, 'catalog.sqlite'), { allowExtension: false })
  next.exec(`PRAGMA busy_timeout=2500;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS media (
      root TEXT NOT NULL, path TEXT NOT NULL, stamp TEXT NOT NULL, item TEXT NOT NULL,
      cache TEXT NOT NULL, seen INTEGER NOT NULL, digest TEXT, analysis TEXT, PRIMARY KEY(root,path)
    );`)
  db = next
  return next
}

onShutdown(() => { db?.close(); db = undefined })

/** 时间戳与长度也参与检查，避免预览和整理操作落到被替换的文件。 */
export async function describePath(path: string) {
  const info = await lstat(path, { bigint: true })
  if (info.isSymbolicLink() || !(info.isFile() || info.isDirectory()) || await realpath(path) !== path) throw new Error('文件已更换，请刷新')
  return { info, stamp: [info.dev, info.ino, info.birthtimeNs, info.size, info.mtimeNs].join(':') }
}

export async function checkedEntry(entryId: string) {
  const rootId = rootIdOf(entryId)
  const relativePath = relativePathOf(entryId)
  const path = resolveInRoot(rootId, relativePath)
  const root = getRoot(rootId)
  const rootInfo = await lstat(root.path, { bigint: true })
  if (!rootInfo.isDirectory() || [rootInfo.dev, rootInfo.ino, rootInfo.birthtimeNs].join(':') !== root.identity) throw new Error('目录已变更，请重新关联')
  const { info, stamp } = await describePath(path)
  const expected = identityOf(entryId)
  if (expected && stamp !== expected) throw new Error('文件已更换，请刷新')
  if (!expected && !info.isDirectory()) throw new Error('目录已失效，请刷新')
  getRoot(rootId)
  return { rootId, relativePath, path, info, stamp }
}

const cachedFiles = new Map<string, { name: string; root: string }>()
export function offlineThumb(entryId: string): string | undefined {
  const record = cachedFiles.get(entryId)
  if (!record || !/^[0-9a-f]{32}\.jpg$/.test(record.name)) return
  const dir = thumbCacheDir()
  return dir ? join(dir, record.name) : undefined
}

function hydrate(row: RecordRow, parent?: string): MediaItem {
  const item = JSON.parse(row.item) as MediaItem
  item.entryId = issueFile(row.root, row.path, row.stamp)
  item.parentEntryId = parent ?? issueDirectory(row.root, parentOf(row.path))
  item.folder = parentOf(row.path)
  item.name = basename(row.path)
  item.offline = !isLinked(row.root)
  item.digest = row.digest ?? undefined
  item.analysis = row.analysis ? JSON.parse(row.analysis) : undefined
  if (item.offline) {
    if (cachedFiles.size >= 120_000) cachedFiles.delete(cachedFiles.keys().next().value!)
    cachedFiles.set(item.entryId, { name: row.cache, root: row.root })
  }
  else cachedFiles.delete(item.entryId)
  return item
}

export async function inspect(root: string, path: string, kind: MediaKind, parent?: string): Promise<MediaItem> {
  const absolute = resolveInRoot(root, path)
  const { info, stamp } = await describePath(absolute)
  if (!info.isFile()) throw new Error('文件已移走')
  const previous = index().prepare('SELECT * FROM media WHERE root=? AND path=?').get(root, path) as unknown as RecordRow | undefined
  if (previous?.stamp === stamp) {
    index().prepare('UPDATE media SET seen=? WHERE root=? AND path=?').run(Date.now(), root, path)
    return hydrate(previous, parent)
  }
  const ext = extname(path).slice(1).toLowerCase()
  const size = Number(info.size)
  const mtime = Number(info.mtimeMs)
  const capture = kind === 'image' ? await readCapture(absolute, ext, size) : {}
  if (resolveInRoot(root, path) !== absolute) throw new Error('关联已失效')
  const key = [root, info.dev, info.ino, info.birthtimeNs]
  if (info.nlink > 1n || !info.ino) key.push(path)
  const libraryId = createHash('sha256').update(key.join(':')).digest('hex').slice(0, 32)
  const data = { libraryId, rootId: root, added: Date.now(), ext, size, mtime, kind, capture }
  const item = JSON.stringify(data)
  const cache = basename(thumbCacheFile(absolute, size, mtime, ext))
  index().prepare(`INSERT INTO media(root,path,stamp,item,cache,seen) VALUES(?,?,?,?,?,?)
    ON CONFLICT(root,path) DO UPDATE SET stamp=excluded.stamp,item=excluded.item,cache=excluded.cache,
    seen=excluded.seen,analysis=NULL,digest=NULL`).run(root, path, stamp, item, cache, Date.now())
  return hydrate({ root, path, stamp, item, cache, analysis: null, digest: null }, parent)
}

export async function libraryPage(offset: number, limit: number, selectedRoot?: string) {
  const roots = (await rootHistory()).map(root => root.rootId).filter(id => !selectedRoot || id === selectedRoot)
  if (!roots.length) return { items: [], total: 0 }
  const scope = ' FROM media WHERE root IN (' + roots.map(() => '?').join(',') + ')'
  const total = Number(index().prepare('SELECT count(*) AS n' + scope).get(...roots)?.n)
  const rows = index().prepare('SELECT *' + scope + ' ORDER BY root,path LIMIT ? OFFSET ?').all(...roots, limit, offset) as unknown as RecordRow[]
  return { items: rows.map(row => hydrate(row)), total }
}

export function saveAnalysis(entryId: string, value: unknown) {
  const analysis = value as Analysis
  if (!analysis || typeof analysis !== 'object' || JSON.stringify(value).length > 16000) throw new Error('分析结果过大')
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
  const list = (v: unknown) => Array.isArray(v) && v.length <= 32 && v.every(i => text(i, 100))
  const data: Analysis = {}
  if (typeof analysis.fingerprint === 'string' && /^[0-9a-f]{22}$/.test(analysis.fingerprint)) data.fingerprint = analysis.fingerprint
  if (typeof analysis.embedding === 'string' && /^[A-Za-z0-9+/]{683}=$/.test(analysis.embedding)) data.embedding = analysis.embedding
  if (list(analysis.people)) data.people = analysis.people
  if (list(analysis.labels)) data.labels = analysis.labels
  const result = index().prepare(`UPDATE media SET analysis=json_patch(COALESCE(analysis,'{}'),?)
    WHERE root=? AND path=? AND stamp=?`).run(JSON.stringify(data), rootIdOf(entryId), relativePathOf(entryId), identityOf(entryId) ?? '')
  if (!result.changes) throw new Error('文件已变化，请刷新照片')
}

export function prune(root: string, before: number): void {
  index().prepare('DELETE FROM media WHERE root=? AND seen<?').run(root, before)
}

export function setDigest(root: string, path: string, stamp: string, digest: string) {
  index().prepare('UPDATE media SET digest=? WHERE root=? AND path=? AND stamp=?').run(digest, root, path, stamp)
}

/** 移动整个目录时保留索引中的加入时间和模型分析。 */
export function relocate(root: string, path: string, destination?: string) {
  const prefix = path + sep
  const where = ' WHERE root=? AND (path=? OR substr(path,1,length(?))=?)'
  if (!destination) {
    index().prepare('DELETE FROM media' + where).run(root, path, prefix, prefix)
    return
  }
  index().prepare('UPDATE OR REPLACE media SET path=? || substr(path,length(?)+1)' + where).run(destination, path, root, path, prefix, prefix)
}

export function forgetIndex(root: string) {
  for (const [id, item] of cachedFiles) if (item.root === root) cachedFiles.delete(id)
  index().prepare('DELETE FROM media WHERE root=?').run(root)
}

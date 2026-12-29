/** 插件自己的磁盘索引只存可重建的文件信息、分析结果和缓存键。收藏等人工整理信息由页面单独提交。 */
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { basename, extname, join, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import type { Analysis, MediaItem, MediaKind } from '../src/shared/contracts.ts'
import { forgetRootEntries, identityOf, issueDirectory, issueFile, parentOf, relativePathOf, rootIdOf } from './entries.ts'
import { getRoot, isLinked, resolveInRoot, rootHistory } from './roots.ts'
import { isClosing, mediaDataDirectory, onShutdown } from './runtime.ts'
import { readCapture } from './metadata.ts'
import { namedThumb, removeThumb, thumbCacheName } from './thumbCache.ts'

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
const revisions = new WeakMap<ReturnType<typeof getRoot>, number>()
function index(): DatabaseSync {
  if (isClosing()) throw new Error('媒体库已关闭')
  if (db) return db
  const file = join(mediaDataDirectory(), 'catalog.sqlite')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const entry = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (entry && (!entry.isFile() || entry.nlink > 1)) throw new Error('媒体索引文件不安全，请检查存储位置')
  }
  const next = new DatabaseSync(file, { allowExtension: false })
  next.exec(`PRAGMA busy_timeout=2500;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;
    CREATE TABLE IF NOT EXISTS media (
      root TEXT NOT NULL, path TEXT NOT NULL, stamp TEXT NOT NULL, item TEXT NOT NULL,
      cache TEXT NOT NULL, seen INTEGER NOT NULL, digest TEXT, analysis TEXT, PRIMARY KEY(root,path)
    );
    CREATE INDEX IF NOT EXISTS media_cache ON media(cache);`)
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
  if (getRoot(rootId) !== root) throw new Error('文件夹已重新关联，请刷新')
  return { rootId, relativePath, path, info, stamp }
}

/** 离线和在线共用同一条索引，移除后旧地址立即失效。移动文件时沿用原缓存键。 */
export function thumbnailFor(entryId: string) {
  const root = rootIdOf(entryId)
  const row = index().prepare('SELECT cache FROM media WHERE root=? AND path=? AND stamp=?')
    .get(root, relativePathOf(entryId), identityOf(entryId) ?? '')
  if (typeof row?.cache !== 'string') throw new Error('媒体索引已更新，请刷新')
  return { file: namedThumb(row.cache), offline: !isLinked(root) }
}

/** 用户可能同时关联父目录和子目录。只删除已无在线或离线引用的缩略图。 */
async function cleanupThumbnails(names: Set<string>): Promise<void> {
  if (!names.size) return
  const referenced = index().prepare('SELECT 1 FROM media WHERE cache=? LIMIT 1')
  let count = 0
  for (const name of names) {
    if (isClosing()) return
    if (!referenced.get(name)) removeThumb(name)
    if (++count % 128 === 0) await setImmediate()
  }
}

function removeRows(where: string, root: string, ...values: (string | number)[]): Set<string> {
  const rows = index().prepare('DELETE FROM media WHERE ' + where + ' RETURNING cache').all(root, ...values)
  if (isLinked(root)) {
    const owner = getRoot(root)
    revisions.set(owner, (revisions.get(owner) ?? 0) + 1)
  }
  return new Set(rows.map(row => String(row.cache)))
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
  return item
}

export async function inspect(root: string, path: string, kind: MediaKind, parent?: string): Promise<MediaItem> {
  const owner = getRoot(root)
  const revision = revisions.get(owner)
  const absolute = resolveInRoot(root, path)
  const { info, stamp } = await describePath(absolute)
  if (getRoot(root) !== owner || revision !== revisions.get(owner)) throw new Error('媒体库已变更，请刷新')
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
  // 读取照片信息期间可能已经删除文件或取消关联，不能把旧记录写回索引。
  if (getRoot(root) !== owner || revision !== revisions.get(owner)) throw new Error('媒体库已变更，请刷新')
  const key = [root, info.dev, info.ino, info.birthtimeNs]
  if (info.nlink > 1n || !info.ino) key.push(path)
  const libraryId = createHash('sha256').update(key.join(':')).digest('hex').slice(0, 32)
  const data = { libraryId, rootId: root, added: Date.now(), ext, size, mtime, kind, capture }
  const item = JSON.stringify(data)
  const cache = thumbCacheName(absolute, stamp, ext)
  index().prepare(`INSERT INTO media(root,path,stamp,item,cache,seen) VALUES(?,?,?,?,?,?)
    ON CONFLICT(root,path) DO UPDATE SET stamp=excluded.stamp,item=excluded.item,cache=excluded.cache,
    seen=excluded.seen,analysis=NULL,digest=NULL`).run(root, path, stamp, item, cache, Date.now())
  if (previous?.cache && previous.cache !== cache) await cleanupThumbnails(new Set([previous.cache]))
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

export function prune(root: string, before: number): Promise<void> {
  return cleanupThumbnails(removeRows('root=? AND seen<?', root, before))
}

export function setDigest(root: string, path: string, stamp: string, digest: string) {
  index().prepare('UPDATE media SET digest=? WHERE root=? AND path=? AND stamp=?').run(digest, root, path, stamp)
}

/** 移动整个目录时保留索引中的加入时间和模型分析。 */
export function relocate(root: string, path: string, destination?: string): Promise<void> {
  const prefix = path + sep
  const where = 'root=? AND (path=? OR substr(path,1,length(?))=?)'
  if (!destination) return cleanupThumbnails(removeRows(where, root, path, prefix, prefix))
  const database = index()
  database.exec('BEGIN IMMEDIATE')
  try {
    const stale = removeRows(where, root, destination, destination + sep, destination + sep)
    database.prepare('UPDATE media SET path=? || substr(path,length(?)+1) WHERE ' + where).run(destination, path, root, path, prefix, prefix)
    database.exec('COMMIT')
    return cleanupThumbnails(stale)
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function forgetIndex(root: string) {
  forgetRootEntries(root)
  return cleanupThumbnails(removeRows('root=?', root))
}

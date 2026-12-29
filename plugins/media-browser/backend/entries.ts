/**
 * 条目表：entryId ↔ (rootId, 根内相对路径)。
 *
 * 页面只持有 entryId，后端每次用它反查路径，页面无法伪造或遍历出根目录之外的文件。
 * 表只存在进程内存里，随运行代次失效；容量有上限，超出后最旧的条目失效，
 * 页面需要时重新拉取目录即可重新签发。
 */

import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { resolveInRoot } from './roots.ts'

interface EntryRecord {
  rootId: string
  relativePath: string
  kind: 'file' | 'directory'
  identity?: string
}

const MAX_ENTRIES = 150_000
const entries = new Map<string, EntryRecord>()

const references = new Map<string, string>()

function issue(rootId: string, relativePath: string, kind: 'file' | 'directory', identity?: string): string {
  const key = JSON.stringify([rootId, relativePath, kind, identity])
  const existing = references.get(key)
  if (existing) return existing
  if (entries.size >= MAX_ENTRIES) {
    // Map 保持插入顺序：删掉最早签发的一批，给新条目腾位置
    let dropped = 0
    for (const key of entries.keys()) {
      const entry = entries.get(key)!
      if (entry.kind === 'directory') continue
      references.delete(JSON.stringify([entry.rootId, entry.relativePath, entry.kind, entry.identity]))
      entries.delete(key)
      if (++dropped >= 2_000) break
    }
  }
  const entryId = randomUUID()
  entries.set(entryId, { rootId, relativePath, kind, identity })
  references.set(key, entryId)
  return entryId
}

/** 为文件夹签发 ID。空 relativePath 表示根目录本身。 */
export function issueDirectory(rootId: string, relativePath: string): string {
  return issue(rootId, relativePath, 'directory')
}

export function issueFile(rootId: string, relativePath: string, identity: string): string {
  return issue(rootId, relativePath, 'file', identity)
}

/** 取消关联时收回已签发条目，重新选择同一目录也无法使用此前的预览地址。 */
export function forgetRootEntries(rootId: string): void {
  for (const [id, entry] of entries) {
    if (entry.rootId !== rootId) continue
    references.delete(JSON.stringify([rootId, entry.relativePath, entry.kind, entry.identity]))
    entries.delete(id)
  }
}

function lookup(entryId: string): EntryRecord {
  const record = entries.get(entryId)
  if (!record) throw new Error('条目已失效，请刷新后重试')
  return record
}

/** 取条目的绝对路径（已经过根目录边界校验）；传 expected 可同时校验类型 */
export function pathOf(entryId: string, expected?: 'file' | 'directory'): string {
  const record = lookup(entryId)
  if (expected && record.kind !== expected) throw new Error(expected === 'directory' ? '目标不是文件夹' : '目标不是文件')
  return resolveInRoot(record.rootId, record.relativePath)
}

export function identityOf(entryId: string): string | undefined { return lookup(entryId).identity }

export function rootIdOf(entryId: string): string {
  return lookup(entryId).rootId
}

export function relativePathOf(entryId: string): string {
  return lookup(entryId).relativePath
}

/** 根内相对路径的父级（根目录返回空串） */
export function parentOf(relativePath: string): string {
  const parent = dirname(relativePath)
  return parent === '.' ? '' : parent
}

export function childPath(parentRelativePath: string, name: string): string {
  return parentRelativePath ? join(parentRelativePath, name) : name
}

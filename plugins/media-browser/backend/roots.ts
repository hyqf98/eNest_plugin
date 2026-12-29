/**
 * 授权根目录：登记、边界校验与持久化。
 *
 * 安全模型：
 * - 根目录只能来自宿主目录选择器签发的句柄（files.resolve），路径字符串不能充当授权。
 * - 只记展示信息和命名授权槽。临时目录需重新选择，长期关联由宿主在每次运行时复核。
 * - 一旦登记，该根目录内的所有子路径操作都由 assertInside 做边界校验。
 */

import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { realpath, stat, lstat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolveFileHandle, storageGet, storageSet } from './runtime.ts'
import type { RootEntry } from '../src/shared/contracts.ts'

const STORAGE_KEY = 'roots.v1'

/** 持久化形态：只有展示信息，没有任何可作为授权的东西 */
interface StoredRoots {
  /** 上次关联过的目录展示路径，用于「上次浏览过」提示与重新授权 */
  hints: RootEntry[]
}

interface RootRecord {
  handleId: string
  identity: string
  grantKey?: string
  rootId: string
  /** realpath 之后的规范绝对路径，所有边界校验以它为准 */
  path: string
  displayPath: string
  name: string
}

const roots = new Map<string, RootRecord>()
const history = new Map<string, RootEntry>()
let initialized: Promise<void> | undefined

export async function rootHistory(): Promise<RootEntry[]> {
  initialized ??= loadHints().then(hints => {
    for (const hint of hints) history.set(hint.displayPath, hint)
  })
  await initialized
  return [...history.values()]
}

/** 盘符消失或授权失效后只允许查看曾经生成的缩略图。 */
export async function refreshRoots() {
  await rootHistory()
  for (const record of roots.values()) {
    try { await verifyRoot(record.rootId) } catch {
      if (roots.get(record.rootId) !== record) continue
      roots.delete(record.rootId)
      history.set(record.displayPath, toEntry(record, true))
    }
  }
  return rootHistory()
}

export function isLinked(rootId: string): boolean { return roots.has(rootId) }

export async function verifyRoot(rootId: string): Promise<RootRecord> {
  const root = getRoot(rootId)
  const actual = await resolveFileHandle(root.handleId, 'write')
  const info = await lstat(actual, { bigint: true })
  if (actual !== root.path || !info.isDirectory() || root.identity !== [info.dev, info.ino, info.birthtimeNs].join(':') || roots.get(rootId) !== root) {
    throw new Error('文件夹已更换，请重新关联')
  }
  return root
}

/** target 是否在 root 目录之内（含 root 自身） */
export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function toEntry(record: RootRecord, missing = false): RootEntry {
  return {
    rootId: record.rootId,
    displayPath: record.displayPath,
    name: record.name,
    grantKey: record.grantKey,
    ...(missing ? { missing: true } : {}),
  }
}

export function listRoots(): RootEntry[] {
  return [...roots.values()].map(record => toEntry(record))
}

export function getRoot(rootId: string): RootRecord {
  const record = roots.get(rootId)
  if (!record) throw new Error('关联目录已失效，请重新添加')
  return record
}

/**
 * 登记一个根目录。句柄必须带写权限：本插件要在所选目录内移动和删除文件。
 * 同一目录重复关联按幂等处理，返回已有条目。
 */
export async function addRoot(handleId: string): Promise<{ entry: RootEntry; added: boolean }> {
  if (typeof handleId !== 'string' || !handleId || handleId.length > 512) throw new Error('无效的目录句柄')
  await rootHistory()
  const path = await resolveFileHandle(handleId, 'write')
  const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new Error('目录不存在')
    throw error
  })
  if (!info.isDirectory()) throw new Error('请选择一个文件夹')
  const canonical = await realpath(path)
  const details = await lstat(canonical, { bigint: true })
  const identity = [details.dev, details.ino, details.birthtimeNs].join(':')
  const rootId = createHash('sha256').update(canonical + '\0' + identity).digest('hex')
  const grantKey = handleId.startsWith('directory-grant:') ? handleId.slice('directory-grant:'.length) : undefined
  if (grantKey) for (const [previous, entry] of history) {
    if (entry.grantKey === grantKey && previous !== path) {
      roots.delete(entry.rootId)
      history.set(previous, { ...entry, grantKey: undefined, missing: true })
    }
  }
  for (const record of roots.values()) {
    if (record.path !== canonical) continue
    if (record.rootId === rootId && (!grantKey || record.grantKey === grantKey)) return { entry: toEntry(record), added: false }
    roots.delete(record.rootId)
  }
  if (roots.size >= 32) throw new Error('最多关联 32 个文件夹')
  const record: RootRecord = {
    rootId, identity, handleId, grantKey,
    path: canonical,
    displayPath: path,
    name: basename(canonical) || canonical,
  }
  roots.set(record.rootId, record)
  history.set(path, toEntry(record))
  if (history.size > 32) {
    const expired = [...history.values()].find(item => item.missing && !item.grantKey)
    if (expired) history.delete(expired.displayPath)
  }
  await persistHints()
  return { entry: toEntry(record), added: true }
}

export async function removeRoot(rootId: string, offline = false): Promise<RootEntry[]> {
  await rootHistory()
  roots.delete(rootId)
  const removed: RootEntry[] = []
  for (const [path, item] of history) {
    if (item.rootId !== rootId) continue
    if (offline) history.set(path, { ...item, missing: true })
    else {
      removed.push(item)
      history.delete(path)
    }
  }
  try { await persistHints(!offline) } catch {
    // 宿主可能已经撤销长期授权。保留可重试的离线提示，不能再恢复原有访问能力。
    for (const item of removed) history.set(item.displayPath, { ...item, missing: true })
    throw new Error('关联记录未能保存，请刷新文件夹列表后重新移除')
  }
  return rootHistory()
}

/**
 * 启动时把上次关联过的目录标成 missing：不自动恢复访问，只是告诉页面
 * 「这些目录上次关联过」，由用户点一下重新授权。
 */
export async function loadHints(): Promise<RootEntry[]> {
  const stored = await storageGet<StoredRoots>(STORAGE_KEY).catch(() => null)
  const hints = Array.isArray(stored?.hints) ? stored.hints.filter(h => h && typeof h.displayPath === 'string') : []
  const entries: RootEntry[] = []
  for (const hint of hints.slice(0, 32)) {
    entries.push({ rootId: hint.rootId || createHash('sha256').update(hint.displayPath).digest('hex'), grantKey: hint.grantKey, displayPath: hint.displayPath, name: hint.name || basename(hint.displayPath) || hint.displayPath, missing: true })
  }
  return entries
}

async function persistHints(required = false): Promise<void> {
  const hints = [...history.values()].slice(-32)
  try {
    await storageSet(STORAGE_KEY, { hints } satisfies StoredRoots)
  } catch (error) {
    if (required) throw error
    // 临时关联的提示写入失败不影响本次会话。
  }
}

/**
 * 由根目录 + 根内相对路径得到条目的绝对路径。
 * relativePath 为空表示根目录本身。拒绝绝对路径、.. 逃逸与越界。
 */
export function resolveInRoot(rootId: string, relativePath: string): string {
  const root = getRoot(rootId)
  if (typeof relativePath !== 'string') throw new Error('无效的相对路径')
  if (relativePath === '') return root.path
  if (isAbsolute(relativePath) || relativePath.includes('\0')) throw new Error('无效的相对路径')
  const target = resolve(root.path, relativePath)
  if (!isInside(root.path, target)) throw new Error('路径超出关联目录范围')
  return target
}

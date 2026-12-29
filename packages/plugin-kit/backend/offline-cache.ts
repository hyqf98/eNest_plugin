/** 阅读器的离线文件按来源和作品分目录，网络返回的标识不直接用作文件名。 */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

interface BackendPaths { appDataPath: string; pluginDataPath?: string }
interface CacheJob { source: string; item: string; cancelled: boolean }
export function fileKey(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export class OfflineCache {
  private readonly base: string
  private readonly legacy: string
  private readonly jobs = new Set<CacheJob>()
  private queue = Promise.resolve()

  constructor(context: BackendPaths, legacyName: string) {
    if (!isAbsolute(context.appDataPath)) throw new Error('缺少宿主数据目录')
    this.legacy = join(context.appDataPath, legacyName, 'cache')
    this.base = context.pluginDataPath ?? join(context.appDataPath, legacyName)
    if (!isAbsolute(this.base)) throw new Error('缓存目录不可用')
  }

  /** 缓存写入串行更新索引。删除先取消匹配的批量下载，在当前章节收尾后回收文件。 */
  run<T>(method: string, args: unknown[], action: () => Promise<T>): Promise<T> {
    if (method === 'cache.remove') {
      // 设置页明确传两个空字符串才是清空。缺少作品标识时绝不能扩大删除范围。
      const [source, item] = args
      if (args.length !== 2 || typeof source !== 'string' || typeof item !== 'string' || Boolean(source) !== Boolean(item)) {
        throw new Error('请指定需要删除的作品')
      }
    }
    const job = { source: String(args[0] ?? ''), item: String(args[1] ?? ''), cancelled: false }
    const remove = method === 'cache.remove' || method === 'sources.remove'
    if (remove) {
      for (const pending of this.jobs) {
        const match = method === 'sources.remove'
          ? pending.source === job.source
          : !job.item || pending.source === job.source && pending.item === job.item
        if (match) pending.cancelled = true
      }
    } else this.jobs.add(job)
    const result = this.queue.then(async () => {
      if (job.cancelled) throw new Error('缓存已取消')
      return action()
    }).finally(() => this.jobs.delete(job))
    this.queue = result.then(() => {}, () => {})
    return result
  }

  check(source: string, item: string) {
    for (const job of this.jobs) if (job.source === source && job.item === item && job.cancelled) throw new Error('缓存已取消')
  }

  private async directory(source?: string, item?: string, create = false) {
    let dir = this.base
    const parts = ['offline']
    if (source !== undefined) parts.push(fileKey(source).slice(0, 32))
    if (item !== undefined) parts.push(fileKey(item).slice(0, 32))
    if (create) await mkdir(dir, { recursive: true, mode: 0o700 })
    for (const name of parts) {
      dir = join(dir, name)
      if (create) await mkdir(dir, { recursive: true, mode: 0o700 })
      const info = await lstat(dir).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (info && !info.isDirectory()) throw new Error('缓存目录已被替换，请检查数据目录')
    }
    return dir
  }

  async write(source: string, item: string, file: string, data: string | Uint8Array) {
    const dir = await this.directory(source, item, true)
    const temp = join(dir, randomUUID() + '.part')
    try {
      await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
      await rename(temp, join(dir, file))
    } finally { await rm(temp, { force: true }) }
  }

  async read(source: string, item: string, file: string) {
    const path = join(await this.directory(source, item), file)
    try {
      if (!(await lstat(path)).isFile()) return null
      return await readFile(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  /** 旧目录仅供仍持有原索引的作品读取。拒绝链接，清理操作只遍历新目录。 */
  async readLegacy(kind: 'meta' | 'texts' | 'images', source: string, file: string) {
    if (!source || source === '.' || source === '..' || /[\\/:\0]/.test(source + file)) return null
    const path = join(this.legacy, kind, source, file)
    try {
      if (await realpath(path) !== path || !(await lstat(path)).isFile()) return null
      return await readFile(path)
    } catch { return null }
  }

  async remove(source?: string, item?: string) {
    const dir = await this.directory(source, item)
    await rm(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}

/** 容量未达上限时不淘汰。超限只移除足以回到目标容量的最旧作品。 */
export function cacheVictims<T extends { bytes: number; at: number }>(entries: T[], limit: number): T[] {
  let total = entries.reduce((sum, entry) => sum + (entry.bytes || 0), 0)
  const victims: T[] = []
  if (total > limit) {
    for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
      victims.push(entry)
      total -= entry.bytes || 0
      if (total <= limit * .9) break
    }
  }
  return victims
}

type HostRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>
type Operation = { op: 'remove'; key: string } | { op: 'set'; key: string; value: unknown }

/** 只在旧宿主明确缺少提交接口时回落，写入失败必须传回调用方。 */
export async function commitRecords(host: HostRequest, operations: Operation[]) {
  try { await host('storage.commit', { operations }) }
  catch (error) {
    if (!String(error).includes('Unsupported backend host control')) throw error
    for (const entry of operations) await host('storage.set', { key: entry.key, value: entry.op === 'set' ? entry.value : '' })
  }
}

/** 卸载来源后同时提交目录、离线索引、阅读记录和私有键，防止留下无法再移除的条目。 */
export async function removeSourceRecords(host: HostRequest, key: string, sources: unknown[], index: { sourceKey: string }[], cookies: unknown, privateKeys: string[] = []) {
  const cleaned = { sourceData: privateKeys.length, history: 0, favorites: 0, progress: 0, cache: 0 }
  const remaining = index.filter(entry => entry.sourceKey !== key)
  cleaned.cache = index.length - remaining.length
  const operations: Operation[] = [
    { op: 'remove', key: 'source.' + key },
    { op: 'set', key: 'cache.index', value: remaining },
    { op: 'set', key: 'cookies.jar', value: cookies }
  ]
  for (const name of ['history', 'favorites'] as const) {
    const rows = await host('storage.get', { key: name })
    if (!Array.isArray(rows)) continue
    const kept = rows.filter(row => row?.sourceKey !== key)
    cleaned[name] = rows.length - kept.length
    if (cleaned[name]) operations.push({ op: 'set', key: name, value: kept })
  }
  const progress = await host('storage.get', { key: 'reading.progress' })
  if (progress && typeof progress === 'object') {
    const entries = Object.entries(progress)
    const kept = entries.filter(([id]) => !id.startsWith(key + '::'))
    cleaned.progress = entries.length - kept.length
    if (cleaned.progress) operations.push({ op: 'set', key: 'reading.progress', value: Object.fromEntries(kept) })
  }
  const deletes: Operation[] = privateKeys.map(name => ({ op: 'remove', key: name }))
  operations.push({ op: 'set', key: 'sources.index', value: sources })
  // 超过单次提交上限时，先分批回收私有键，末批才移除来源入口，失败可重试。
  while (deletes.length + operations.length > 100) await commitRecords(host, deletes.splice(0, 100))
  await commitRecords(host, [...deletes, ...operations])
  return cleaned
}

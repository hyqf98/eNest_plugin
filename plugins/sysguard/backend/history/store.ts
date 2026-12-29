/**
 * 历史记录的存储层：按天分文件、每帧追加一行 JSON。
 * 内存与磁盘的约束：
 * 1. 只追加，不把历史攒在内存里；查询时按需读涉及的几个文件，逐行过滤。
 * 2. 按天分文件，过期清理就是删文件。
 * 3. 总量有上限，超了从最旧的文件删起。
 * 文件名是本地日期（YYYY-MM-DD），一行一帧，字段顺序固定，便于流式解析。
 */
import { appendFile, copyFile, lstat, mkdir, readdir, realpath, stat, unlink } from 'node:fs/promises'
import { constants, createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import type { HistoryConfig } from './recorder'

export interface HistoryFrame {
  /** 帧的时间戳，毫秒 */
  at: number
  cpu: number | null
  /** 已用内存字节 */
  memUsed: number | null
  memTotal: number | null
  diskR: number | null
  diskW: number | null
  netRx: number | null
  netTx: number | null
  gpu: number | null
  /** 当时最忙的若干进程，按占用降序 */
  top: { pid: number; name: string; cpu: number; mem: number }[]
}

export interface HistoryRange {
  /** 有数据的最早一帧 */
  firstAt: number | null
  lastAt: number | null
  frameCount: number
  totalBytes: number
}

const DAY_MS = 24 * 60 * 60 * 1000

export class HistoryStore {
  constructor(private readonly directory: string, private readonly legacy?: string) {}

  /** 旧目录只在设置页检查，必须手动确认后复制。不覆盖已记录的日期。 */
  private async legacyFiles(config: HistoryConfig) {
    if (!this.legacy || await realpath(this.legacy).catch(() => '') !== this.legacy) return []
    const current = new Set(await this.list())
    const files: string[] = []
    const now = Date.now()
    const entries = await readdir(this.legacy, { withFileTypes: true })
    let remaining = config.maxBytes
    for (const name of current) remaining -= (await lstat(join(this.directory, name))).size
    for (const entry of entries.sort((a, b) => b.name.localeCompare(a.name))) {
      if (remaining <= 0) break
      if (!entry.isFile() || !/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(entry.name) || current.has(entry.name)) continue
      const day = Date.parse(entry.name.slice(0, 10) + 'T00:00:00')
      if (!Number.isFinite(day) || day < now - config.keepDays * DAY_MS || day > now) continue
      const source = join(this.legacy, entry.name)
      const info = await lstat(source)
      if (!info.isFile() || !info.size || info.size > remaining || await realpath(source) !== source) continue
      files.push(entry.name)
      remaining -= info.size
    }
    return files
  }

  async legacyAvailable(config: HistoryConfig) {
    return this.legacy && (await this.legacyFiles(config)).length ? this.legacy : ''
  }

  async importHistory(config: HistoryConfig) {
    if (!this.legacy) return false
    const files = await this.legacyFiles(config)
    if (!files.length) return false
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    let copied = false
    for (const name of files) {
      const source = join(this.legacy, name)
      if (!(await lstat(source)).isFile() || await realpath(source) !== source) continue
      try {
        await copyFile(source, join(this.directory, name), constants.COPYFILE_EXCL)
        copied = true
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    }
    await this.prune(config.keepDays, config.maxBytes)
    return copied
  }

  /** 文件名用本地日期，和用户看到的「哪一天」一致 */
  private fileFor(at: number): string {
    const date = new Date(at)
    const name = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}.jsonl`
    return join(this.directory, name)
  }

  async append(frame: HistoryFrame): Promise<void> {
    const file = this.fileFor(frame.at)
    try {
      await mkdir(this.directory, { recursive: true })
      // 追加写不经过读改写，文件再大也只写一行
      await appendFile(file, `${JSON.stringify(frame)}\n`, 'utf8')
    } catch {
      // 磁盘满或没有权限时放弃这一帧，不影响实时显示
    }
  }

  /** 读一段时间内的帧。两端都按当天文件取，宁可多读不漏 */
  async read(from: number, to: number, onFrame: (frame: HistoryFrame) => void): Promise<void> {
    const files = await this.filesBetween(from, to)
    for (const file of files) {
      await eachLine(join(this.directory, file), line => {
        // 时间戳在每行最前面，先用它筛掉范围外的行，省掉整行解析
        const at = parseFrameAt(line)
        if (at == null || at < from || at > to) return
        let frame: HistoryFrame | null = null
        try {
          frame = JSON.parse(line) as HistoryFrame
        } catch {
          return
        }
        if (frame) onFrame(frame)
      })
    }
  }

  async clear(): Promise<void> {
    for (const file of await this.list()) {
      try { await unlink(join(this.directory, file)) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    }
  }

  /** 按保留天数和总字节数清理，返回删掉的文件数 */
  async prune(keepDays: number, maxBytes: number): Promise<number> {
    const files = await this.list()
    if (!files.length) return 0
    const deadline = Date.now() - keepDays * DAY_MS
    const sized = await Promise.all(files.map(async name => ({
      name,
      bytes: await stat(join(this.directory, name)).then(info => info.size, () => 0),
    })))
    let removed = 0
    let total = sized.reduce((sum, item) => sum + item.bytes, 0)
    // 文件名是日期，字典序就是时间序，从最旧的开始判断
    for (const item of sized) {
      const day = Date.parse(`${item.name.slice(0, 10)}T00:00:00`)
      const tooOld = Number.isFinite(day) && day < deadline
      if (tooOld || total > maxBytes) {
        try { await unlink(join(this.directory, item.name)) }
        catch { continue }
        total -= item.bytes
        removed++
      }
    }
    return removed
  }

  async range(): Promise<HistoryRange> {
    const files = await this.list()
    if (!files.length) return { firstAt: null, lastAt: null, frameCount: 0, totalBytes: 0 }
    let totalBytes = 0
    let frameCount = 0
    let firstAt: number | null = null
    let lastAt: number | null = null
    for (const name of files) {
      const file = join(this.directory, name)
      const info = await stat(file).catch(() => null)
      if (!info) continue
      totalBytes += info.size
      await eachLine(file, line => {
        frameCount++
        const at = parseFrameAt(line)
        if (at == null) return
        if (firstAt == null || at < firstAt) firstAt = at
        if (lastAt == null || at > lastAt) lastAt = at
      })
    }
    return { firstAt, lastAt, frameCount, totalBytes }
  }

  private async list(): Promise<string[]> {
    try {
      const names = await readdir(this.directory)
      return names.filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort()
    } catch {
      return []
    }
  }

  /** 覆盖 [from, to] 的日期对应的文件名 */
  private async filesBetween(from: number, to: number): Promise<string[]> {
    const all = await this.list()
    if (!all.length) return []
    const wanted = new Set<string>()
    // 一天一天往前推，用日期对象累加，跨月跨年都对；上限 400 天防止异常区间死循环
    const day = new Date(from)
    day.setHours(0, 0, 0, 0)
    for (let step = 0; step < 400 && day.getTime() <= to; step++) {
      wanted.add(`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.jsonl`)
      day.setDate(day.getDate() + 1)
    }
    return all.filter(name => wanted.has(name))
  }
}

/**
 * 逐行读一个文件，每行回调一次。用系统自带的按行读取接口，文件再大内存里也只有当前这一行。
 * 文件读不了时静默结束，历史查询不该因为一个损坏的文件整体失败。
 */
function eachLine(file: string, onLine: (line: string) => void): Promise<void> {
  return new Promise(resolve => {
    const stream = createReadStream(file, { encoding: 'utf8' })
    const lines = createInterface({ input: stream, crlfDelay: Infinity })
    lines.on('line', onLine)
    lines.on('close', () => resolve())
    stream.on('error', () => resolve())
  })
}

/** 从一行里取帧的时间戳。时间戳写在每行最前面，不必整行解析 */
function parseFrameAt(line: string): number | null {
  const matched = /^{"at":(\d+)/.exec(line)
  if (!matched) return null
  const at = Number(matched[1])
  return Number.isFinite(at) ? at : null
}

export type HistorySeries = Pick<HistoryFrame, 'cpu' | 'memUsed' | 'diskR' | 'diskW' | 'netRx' | 'netTx' | 'gpu'> & { at: number }

const METRICS = ['cpu', 'memUsed', 'diskR', 'diskW', 'netRx', 'netTx', 'gpu'] as const

/** 把一段时间内的帧压成固定数量的桶（每桶取平均），给页面画粗粒度曲线用。
 *  桶的时间取该桶覆盖区间的中点，和帧归桶用同一套等分，桶时间和桶里数据的实际时间对得上。
 *  没有数据的桶各指标保持 null，页面据此把曲线断开，而不是把空白两头的点连成直线。 */
export function bucketize(frames: HistoryFrame[], buckets: number): HistorySeries[] {
  if (!frames.length || buckets <= 0) return []
  // 帧要按时间升序才分得对桶；调用方通常已排好，这里排一次开销很小
  const ordered = frames[0].at <= frames[frames.length - 1].at ? frames : [...frames].sort((a, b) => a.at - b.at)
  const first = ordered[0].at
  const last = ordered[ordered.length - 1].at
  const width = Math.max(1, last - first) / buckets
  const sums: (number | null)[][] = Array.from({ length: buckets }, () => METRICS.map(() => null))
  const counts: number[][] = Array.from({ length: buckets }, () => METRICS.map(() => 0))
  for (const frame of ordered) {
    const index = Math.min(buckets - 1, Math.floor((frame.at - first) / width))
    METRICS.forEach((metric, column) => {
      const value = frame[metric]
      if (value == null) return
      sums[index][column] = (sums[index][column] ?? 0) + value
      counts[index][column]++
    })
  }
  return sums.map((sum, index) => {
    // 所有帧落在同一时刻时没有区间宽度，桶时间就取那一时刻
    const at = last === first ? first : Math.round(first + width * (index + 0.5))
    const point = { at } as HistorySeries
    METRICS.forEach((metric, column) => {
      point[metric] = counts[index][column] ? (sum[column] ?? 0) / counts[index][column] : null
    })
    return point
  })
}

/** 用户打开媒体库时按目录增量建索引，重复检测只为同大小的候选读文件。 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import type { ScanStatus } from '../src/shared/contracts.ts'
import { checkedEntry, inspect, prune, setDigest } from './catalog.ts'
import { readDirectory } from './fs.ts'
import { listRoots, verifyRoot } from './roots.ts'
import { acquireActivity, onShutdown } from './runtime.ts'

let task: AbortController | undefined
let pending: Promise<void> = Promise.resolve()
let status: ScanStatus = { running: false, done: 0, skipped: 0, hashing: false }
export function scanStatus(): ScanStatus { return { ...status } }
export function stopScan() { task?.abort() }
onShutdown(stopScan)

export async function startScan(hashing: boolean): Promise<ScanStatus> {
  if (task && (task.signal.aborted || (hashing && !status.hashing))) {
    task.abort()
    await pending
  }
  if (task) return scanStatus()
  status = { running: true, done: 0, skipped: 0, hashing }
  task = new AbortController()
  const signal = task.signal
  pending = walk(signal, hashing).catch(() => {
    if (!signal.aborted) status.error = '读取媒体库失败，请检查文件夹是否可用'
  }).finally(() => {
    status.running = false
    status.cancelled = signal.aborted
    task = undefined
  })
  return scanStatus()
}

async function digestFile(entryId: string, signal: AbortSignal) {
  const source = await checkedEntry(entryId)
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(source.path, { signal })) hash.update(bytes)
  const after = await checkedEntry(entryId)
  if (after.stamp === source.stamp) setDigest(source.rootId, source.relativePath, source.stamp, hash.digest('hex'))
}

async function walk(signal: AbortSignal, hashing: boolean) {
  const release = await acquireActivity('整理本地媒体索引')
  const first = new Map<number, string | null>()
  try {
    for (const root of listRoots()) {
      const started = Date.now()
      const skipped = status.skipped
      const folders = ['']
      for (const dir of folders) {
        signal.throwIfAborted()
        const snapshot = await verifyRoot(root.rootId).then(() => readDirectory(root.rootId, dir)).catch(() => null)
        if (!snapshot) { status.skipped++; continue }
        for (const sub of snapshot.folders) folders.push(sub.path)
        for (const file of snapshot.files) {
          signal.throwIfAborted()
          try {
            const item = await inspect(root.rootId, file.path, file.kind)
            status.done++
            if (status.done % 50 === 0) await setImmediate()
            if (!hashing || !item.size) continue
            const previous = first.get(item.size)
            if (previous === undefined) { first.set(item.size, item.digest ? null : item.entryId); continue }
            if (previous) {
              first.set(item.size, null)
              await digestFile(previous, signal)
            }
            if (!item.digest) await digestFile(item.entryId, signal)
          } catch { status.skipped++ }
        }
      }
      if (!signal.aborted && skipped === status.skipped) await prune(root.rootId, started)
    }
  } finally { await release() }
}

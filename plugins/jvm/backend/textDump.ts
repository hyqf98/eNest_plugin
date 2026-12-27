/** 解析 jstack、jcmd Thread.print、Java 21 JSON 转储和类直方图。只取诊断结构，不发送原始日志。 */
import type { Thread, Dump, Histogram, Heap } from '../src/shared/contracts'

function linkLocks(threads: Thread[]) {
  const owners = new Map<string, string>()
  for (const thread of threads)
    for (const lock of thread.locks) if (lock !== thread.wait) owners.set(lock, thread.id)
  const index = new Map(threads.map((t) => [t.id, t]))
  for (const t of threads) if (t.wait) t.owner = owners.get(t.wait)
  const complete = new Set<string>()
  for (const t of threads) {
    const path = new Set<string>()
    let at: Thread | undefined = t
    while (at && !complete.has(at.id) && !path.has(at.id)) {
      path.add(at.id)
      at = at.owner ? index.get(at.owner) : undefined
    }
    if (at && path.has(at.id)) {
      const start = at.id
      for (const id of Array.from(path).slice(Array.from(path).indexOf(start))) index.get(id)!.dead = true
    }
    for (const id of path) complete.add(id)
  }
}
function thread(id: string, name: string): Thread {
  return { id, name: name.slice(0, 200), frames: [], locks: [], state: 'UNKNOWN' }
}
function parsePart(text: string, at: number, name: string): Dump {
  const threads: Thread[] = []
  let current: Thread | undefined
  let budget = 800000
  if (text.trimStart().startsWith('{')) {
    const data = JSON.parse(text).threadDump
    if (data?.time && Number.isFinite(Date.parse(data.time))) at = Date.parse(data.time)
    for (const group of data?.threadContainers ?? [])
      for (const entry of group.threads ?? []) {
        const t = thread(
          String(entry.tid ?? threads.length + 1),
          String(entry.name || group.container || '未命名线程'),
        )
        t.state = typeof entry.state === 'string' ? entry.state : 'UNKNOWN'
        if (Array.isArray(entry.stack))
          for (const line of entry.stack.slice(0, 180)) {
            if (budget <= 0) break
            t.frames.push(String(line).slice(0, 400))
            budget -= t.frames.at(-1)!.length
          }
        threads.push(t)
      }
  } else {
    const stamp = /^(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d)/m.exec(text)
    if (stamp && Number.isFinite(Date.parse(stamp[1]))) at = Date.parse(stamp[1])
    for (const line of text.split(/\r?\n/)) {
      if (/^(JNI global|Found (?:one|\d+) Java-level deadlock|Heap\s*$)/.test(line)) break
      const head = /^(?:#(\d+)\s+)?"(.*?)"(.*)$/.exec(line)
      if (head && !head[3].startsWith(':')) {
        const id =
          head[1] ||
          /#(\d+)/.exec(head[3])?.[1] ||
          /\btid=([^\s]+)/.exec(head[3])?.[1] ||
          String(threads.length + 1)
        current = thread(id, head[2] || '未命名线程')
        threads.push(current)
        continue
      }
      if (!current) continue
      const state = /Thread.State:\s+(\w+)/.exec(line)
      if (state) current.state = state[1]
      const frame = /^\s+(?:at\s+)?([^\s]+\(.*\))\s*$/.exec(line)
      if (frame && budget > 0 && current.frames.length < 180) {
        current.frames.push(frame[1].slice(0, 400))
        budget -= frame[1].length
      }
      const lock = /^\s*-\s*(.*?)<(0x[\da-f]+)>/i.exec(line)
      if (lock && /waiting to (?:lock|re-lock)|parking to wait/.test(lock[1])) current.wait = lock[2]
      else if (lock && (!lock[1].trim() || lock[1].startsWith('locked')) && current.locks.length < 48)
        current.locks.push(lock[2])
    }
  }
  if (!threads.length) throw new Error('没有找到线程记录，请选择 jstack、Thread.print 或 Java 线程转储文件。')
  linkLocks(threads)
  return { at, name, threads: threads.slice(0, 3000), total: threads.length }
}
export function parseThreads(text: string, name = '线程快照', at = Date.now()): Dump[] {
  const parts = text.split(/(?=^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d.*\r?\nFull thread dump)/m)
  const snapshots =
    parts.length > 1 || (text.match(/^Full thread dump /gm)?.length ?? 0) < 2
      ? parts
      : text.split(/(?=^Full thread dump )/m)
  const actual = snapshots.filter((s) => /^(?:#\d+\s+)?"/m.test(s) || s.trimStart().startsWith('{'))
  if (!actual.length)
    throw new Error('未识别到 Java 线程转储。可导入 jstack 文本、Java 21 线程文件、堆转储或飞行记录。')
  return actual.slice(-12).map((part, i) => parsePart(part, at + i, name))
}
export function histogram(text: string, at = Date.now()): Heap {
  const rows: Histogram[] = []
  let count = 0,
    bytes = 0
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*\d+:\s+(\d+)\s+(\d+)\s+([^\s]+)/.exec(line)
    if (!match) continue
    count += +match[1]
    bytes += +match[2]
    rows.push({ name: match[3].slice(0, 240), count: +match[1], bytes: +match[2] })
  }
  if (!rows.length) throw new Error('无法读取对象统计，请检查 Java 诊断命令权限。')
  const total = /^\s*Total\s+(\d+)\s+(\d+)/m.exec(text)
  return {
    at,
    rows: rows.sort((a, b) => b.bytes - a.bytes).slice(0, 3000),
    count: total ? +total[1] : count,
    bytes: total ? +total[2] : bytes,
    classes: rows.length,
    note: '按类汇总，含尚未回收的对象。保留前 3000 项，单个对象及其引用请导入堆转储。',
  }
}

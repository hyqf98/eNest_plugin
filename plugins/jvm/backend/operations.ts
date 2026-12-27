/** 长任务的输入只接受当前宿主文件句柄。文本可合并多份快照，二进制转储在有内存上限的独立进程流式解析。 */
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Collector, basicDiagnostic } from './collector'
import { histogram, parseThreads } from './textDump'
import type { Candidate } from './discover'
import type { Host, Route } from './channel'
import type { Analysis, Dump, Job, Session } from '../src/shared/contracts'

export interface Current {
  session: Session
  candidate: Candidate
  controller: AbortController
  collector?: Collector
  replay?: number
  release: () => void
}
type Progress = (label: string) => void

export async function analyseFiles(route: Route, handles: unknown, progress: Progress): Promise<Analysis> {
  if (!Array.isArray(handles) || !handles.length || handles.length > 12)
    throw new Error('一次请选择 1 到 12 份线程文件，或者单个堆转储、录制文件。')
  const dumps: Dump[] = []
  let size = 0
  for (const handleId of handles) {
    route.signal.throwIfAborted()
    if (typeof handleId !== 'string') throw new Error('请重新选择文件。')
    const path = await route.host<string>('files.resolve', { handleId, access: 'read' })
    const file = await open(path, 'r')
    try {
      const info = await file.stat()
      if (!info.isFile() || !info.size) throw new Error('请选择有内容的诊断文件。')
      const header = Buffer.alloc(16)
      await file.read(header, 0, header.length, 0)
      if (/^(JAVA PROFILE|FLR)/.test(header.toString('ascii'))) {
        if (handles.length !== 1) throw new Error('请单独导入一份堆转储或飞行记录。')
        const result = await Collector.file(route, path, progress)
        const after = await stat(path)
        if (info.ino !== after.ino || info.size !== after.size || info.mtimeMs !== after.mtimeMs)
          throw new Error('分析期间文件发生变化，请在写入结束后重新导入。')
        return result
      }
      if (header[0] === 31 && header[1] === 139) throw new Error('请先解压文件，再打开里面的堆转储或线程文件。')
      size += info.size
      if (size > 32 * 1024 * 1024) throw new Error('本次线程文本超过 32 MB，请分批导入。')
      progress('正在解析 ' + basename(path))
      const text = await file.readFile({ encoding: 'utf8', signal: route.signal })
      if (/^\s*\d+:\s+\d+\s+\d+\s+\S+/m.test(text) && /#instances|#bytes|^\s*Total\s+\d+/m.test(text)) {
        if (handles.length !== 1) throw new Error('对象直方图请单独导入。')
        return { heap: histogram(text, info.mtimeMs) }
      }
      dumps.push(...parseThreads(text, basename(path), Math.round(info.mtimeMs)))
    } finally {
      await file.close()
    }
  }
  const kept = dumps.sort((a, b) => a.at - b.at).slice(-12)
  const frames = kept.map((d) => ({
    at: d.at,
    threads: d.total,
    blocked: d.threads.some((t) => t.state !== 'UNKNOWN')
      ? d.threads.filter((t) => t.state === 'BLOCKED').length
      : undefined,
    waiting: d.threads.some((t) => t.state !== 'UNKNOWN')
      ? d.threads.filter((t) => t.state.endsWith('WAITING')).length
      : undefined,
    depth: Math.max(0, ...d.threads.map((t) => t.frames.length)),
  }))
  return { dumps: kept, frames, note: '已导入 ' + kept.length + ' 份快照，按转储时间或文件修改时间排序。' }
}

export async function collect(
  job: Job,
  current: Current,
  signal: AbortSignal,
  progress: Progress,
): Promise<Analysis> {
  const { collector, candidate } = current
  const target = { ...candidate, route: { ...candidate.route, signal } }
  if (job.type === 'threads') {
    const dumps: Dump[] = []
    const count = job.seconds === 3 ? 3 : 1
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      progress('读取线程栈 ' + (i + 1) + ' / ' + count)
      if (collector) dumps.push(await collector.request<Dump>('threads'))
      else dumps.push(...parseThreads(await basicDiagnostic(target, 'threads')))
      if (i + 1 < count) await delay(2000, undefined, { signal })
    }
    return { dumps }
  }
  if (job.type === 'histogram') {
    const ok = await candidate.route.host('dialog.confirm', {
      title: '读取对象统计',
      message: '遍历 ' + candidate.target.name + ' 的堆可能造成明显停顿。',
      detail: '本次包含尚未回收的对象。建议在业务低峰期执行。是否继续？',
    })
    signal.throwIfAborted()
    if (!ok) throw new Error('已取消对象统计。')
    progress('正在按类型统计对象数量和大小')
    const text = collector
      ? await collector.request<string>('histogram', 120000)
      : await basicDiagnostic(target, 'histogram')
    return { heap: histogram(text, current.session.frames?.at(-1)?.at) }
  }
  if (!collector) throw new Error('请连接支持深入分析的 Java 应用。')
  if (job.type === 'native' || job.type === 'loaders') {
    const text = await collector.request<string>(job.type)
    return { note: text }
  }
  if (job.type === 'replay') {
    if (!current.replay) throw new Error('请先开启回看，等服务运行一段时间再读取。')
    return collector.request<Analysis>('snapshot', 90000)
  }
  if (job.type !== 'record' || current.replay) throw new Error('请先停止滚动回看再单独录制。')
  const seconds = job.seconds!
  try {
    await collector.request('record ' + seconds)
    for (let left = seconds; left > 0; left--) {
      signal.throwIfAborted()
      progress('正在录制，还剩 ' + left + ' 秒')
      await delay(1000, undefined, { signal })
    }
    progress('正在分析录制片段')
    return await collector.request<Analysis>('snapshot', 90000)
  } finally {
    await collector.request('stop').catch(() => {})
  }
}

/** 按宿主写入协议分块提交，取消或中途失败时清理未提交的输出。 */
export async function save(host: Host, handleId: string, html: string) {
  if (typeof handleId !== 'string' || typeof html !== 'string' || Buffer.byteLength(html) > 3000000)
    throw new Error('报告过大，请缩小时间范围。')
  const { token } = await host<{ token: string }>('files.openWrite', { handleId, maxBytes: 3000000 })
  try {
    const bytes = Buffer.from(html)
    let sequence = 0
    for (let offset = 0; offset < bytes.length; offset += 131072) {
      await host('files.write', {
        token,
        sequence: sequence++,
        bytes: new Uint8Array(bytes.subarray(offset, offset + 131072)),
      })
    }
    await host('files.commit', { token })
  } catch (error) {
    await host('files.abort', { token }).catch(() => {})
    throw error
  }
}

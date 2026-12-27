/** 诊断只引用选区里实际存在的数据。采样热度、回收周期、应用暂停分别统计。 */
import type { Frame, Span, EventRow, Session, Dump } from './shared/contracts'
import { average, bytes, contains, decimal, elapsed, mb, percent, quantile } from './format'

export const tabs = [
  '洞察',
  '堆内存',
  '大对象',
  '回收',
  '线程栈',
  '代码热点',
  '文件与网络',
  '启动配置',
  '对比',
] as const
export type Tab = (typeof tabs)[number]
export interface Finding {
  title: string
  detail: string
  next: string
  tab: Tab
  high?: boolean
  at?: number
}
export function findings(frames: Frame[], events: EventRow[], dump: Dump | undefined, session: Session) {
  const items: Finding[] = []
  const first = frames[0],
    end = frames.at(-1)
  const latest = frames.slice(-5)
  const dead = dump?.threads.filter((t) => t.dead) || []
  const busy = dump?.threads.find((t) => Number(t.cpu) > 85)
  if (dead.length)
    items.push({
      title: dead.length + ' 个线程陷入死锁',
      detail: '多个线程互相等待对方持有的锁，无法自己恢复。',
      next: '查看锁的等待关系',
      tab: '线程栈',
      high: true,
      at: dump?.at,
    })
  const blocked = frames.reduce<Frame | undefined>(
    (peak, f) => ((f.blocked ?? 0) > (peak?.blocked ?? 0) ? f : peak),
    undefined,
  )
  if (blocked && Number(blocked.blocked) >= 3)
    items.push({
      title: '最多有 ' + blocked.blocked + ' 个线程同时排队',
      detail: '它们在等其他线程离开受保护的代码。查看多份快照，找出反复出现的锁。',
      next: '检查线程栈',
      tab: '线程栈',
      at: blocked.at,
    })
  if (busy)
    items.push({
      title: '一个线程接近占满单核',
      detail: busy.name + ' 在两次采样之间占用单核 ' + percent(busy.cpu) + '，可连续抓取快照确认。',
      next: '定位繁忙线程',
      tab: '线程栈',
      at: dump?.at,
    })
  if (latest.length >= 3 && latest.every((f) => (f.cpu ?? 0) >= 80))
    items.push({
      title: '处理器持续繁忙',
      detail:
        '最近 ' +
        latest.length +
        ' 次平均占用 ' +
        percent(average(latest.map((f) => f.cpu))) +
        '，请在高峰时录制一段。',
      next: '查看热点方法',
      tab: '代码热点',
      at: end?.at,
    })
  if (end && first) {
    const seconds = (end.at - first.at) / 1000
    if (seconds >= 30 && (end.threads ?? 0) - (first.threads ?? Infinity) > 50)
      items.push({
        title: '线程数量明显增长',
        detail: '从 ' + first.threads + ' 增加到 ' + end.threads + ' 个，检查线程池是否持续扩张。',
        next: '按线程池分组',
        tab: '线程栈',
      })
    if (seconds >= 60 && (end.nonHeap ?? 0) - (first.nonHeap ?? Infinity) > 64 * mb)
      items.push({
        title: '非堆内存增长较快',
        detail: '增加 ' + bytes(end.nonHeap! - first.nonHeap!) + '，请核对元空间和类加载趋势。',
        next: '查看内存区域',
        tab: '堆内存',
      })
    if (seconds >= 30 && (end.classes ?? 0) - (first.classes ?? Infinity) > 1000)
      items.push({
        title: '加载了大量新类',
        detail: '已加载类总量净增 ' + decimal(end.classes! - first.classes!) + '，启动预热也可能产生这种变化。',
        next: '查看类加载器',
        tab: '启动配置',
      })
    if (seconds >= 10 && (end.gcCount ?? 0) - (first.gcCount ?? Infinity) > seconds * 2)
      items.push({
        title: '内存回收较频繁',
        detail: '平均每秒 ' + decimal((end.gcCount! - first.gcCount!) / seconds) + ' 次，请对照分配速度。',
        next: '分析回收效果',
        tab: '回收',
      })
    if (end.containerUsed && session.env?.limit && end.containerUsed > session.env.limit * 0.9)
      items.push({
        title: '容器内存即将用满',
        detail: '当前使用 ' + bytes(end.containerUsed) + '，容器上限 ' + bytes(session.env.limit) + '。',
        next: '核对内存设置',
        tab: '启动配置',
        high: true,
      })
    if (Number(end.throttled) > Number(first.throttled))
      items.push({
        title: '容器处理器受到限流',
        detail: '选区内有 ' + (end.throttled! - first.throttled!) + ' 个调度周期触及配额。',
        next: '查看资源配额',
        tab: '启动配置',
      })
    if (end.max && end.max > 0 && Number(average(latest.map((f) => f.allocation))) > end.max * 0.25)
      items.push({
        title: '对象创建速度较快',
        detail: '每秒分配量超过堆上限的四分之一，请检查短期对象的来源。',
        next: '查看分配来源',
        tab: '代码热点',
      })
  }
  const collected = events.filter((e) => e.kind === 'gc' && e.after != null)
  if (collected.length >= 5) {
    const a = average(collected.slice(0, 2).map((e) => e.after))!,
      b = average(collected.slice(-2).map((e) => e.after))!
    if (b > a * 1.2 && b - a > 32 * mb)
      items.push({
        title: '回收后留下的内存越来越多',
        detail: '前后两次均值从 ' + bytes(a) + ' 增到 ' + bytes(b) + '。可能是缓存增长，也可能有对象一直被引用。',
        next: '对比对象统计',
        tab: '大对象',
        at: collected.at(-1)?.at,
      })
  }
  for (const kind of ['pause', 'io', 'lock', 'pin'] as const) {
    const sample = events.filter((e) => e.kind === kind).sort((a, b) => Number(b.ms) - Number(a.ms))[0]
    if (!sample || Number(sample.ms) < (kind === 'pause' ? 100 : 300)) continue
    const name = {
      pause: '回收暂停偏长',
      io: '文件或网络等待较久',
      lock: '线程出现长时间等待',
      pin: '虚拟线程长时间占用载体',
    }[kind]
    items.push({
      title: name,
      detail: '最长 ' + elapsed(sample.ms) + '，请结合调用位置判断是否影响请求。',
      next: '查看记录',
      tab: kind === 'pause' ? '回收' : kind === 'io' ? '文件与网络' : '线程栈',
      at: sample.at,
    })
  }
  return items
}

export function scope(session: Session, span: Span) {
  const frames = (session.frames || []).filter((f) => contains(span, f.at))
  const events = (session.events || []).filter((e) => contains(span, e.at))
  const pauses = events.filter((e) => e.kind === 'pause' && e.ms != null).map((e) => e.ms!)
  const dump = session.dumps?.filter((d) => contains(span, d.at)).at(-1)
  const cpu = events.filter((e) => e.kind === 'cpu' && e.stack?.length)
  const findingsList = findings(frames, events, dump, session)
  return {
    span,
    frames,
    events,
    pauses,
    dump,
    cpu,
    findings: findingsList,
    frame: frames.at(-1),
    avgCpu: average(frames.map((f) => f.cpu)),
    avgHeap: average(frames.map((f) => f.heap)),
    avgThreads: average(frames.map((f) => f.threads)),
    p95: quantile(pauses, 0.95),
  }
}
export type Scope = ReturnType<typeof scope>
export function methods(events: EventRow[]) {
  const values = new Map<string, number>()
  for (const row of events) {
    const key = row.stack?.[0]
    if (key) values.set(key, (values.get(key) ?? 0) + 1)
  }
  return Array.from(values).sort((a, b) => b[1] - a[1])
}
export function bounds(s: Session): Span {
  const entries = [
    s.frames?.[0]?.at,
    s.frames?.at(-1)?.at,
    s.from,
    s.to,
    s.dumps?.[0]?.at,
    s.dumps?.at(-1)?.at,
    s.heap?.at,
    s.events?.[0]?.at,
    s.events?.at(-1)?.at,
  ].filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  if (!entries.length) return { from: 0, to: 0 }
  return { from: Math.min(...entries), to: Math.max(...entries) }
}

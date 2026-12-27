/** 四条轨道共用绝对时间坐标。悬停只读数，拖选锁定区间，采样在后台继续。 */
import { useMemo, useRef, useState, type PointerEvent } from 'react'
import type { Session, Span } from './shared/contracts'
import { bytes, clock, decimal, elapsed, percent, duration, contains } from './format'
import { Button, Choice, Help, Icon } from './controls'
import type { Tab } from './analysis'

interface Row {
  name: string
  tab: Tab
  data: [number, number][]
  label: (v?: number) => string
  max?: number
  bars?: boolean
}
function tracks(session: Session, view: Span): Row[] {
  const f = (session.frames || []).filter((x) => contains(view, x.at))
  const events = (session.events || []).filter((e) => contains(view, e.at))
  const pauses = events.filter((e) => e.kind === 'pause')
  const gc = pauses.length ? pauses : events.filter((e) => e.kind === 'gc')
  const points = (key: 'cpu' | 'heap' | 'blocked' | 'rss' | 'threads' | 'waiting' | 'depth'): [number, number][] =>
    f.flatMap((x) => (x[key] != null ? [[x.at, x[key]]] : []))
  if (session.mode === 'file' && session.dumps?.length)
    return [
      { name: '线程总数', tab: '线程栈', label: decimal, data: points('threads') },
      { name: '最深调用', tab: '线程栈', label: decimal, data: points('depth') },
      { name: '等待线程', tab: '线程栈', label: decimal, data: points('waiting') },
      { name: '线程阻塞', tab: '线程栈', label: decimal, data: points('blocked') },
    ]
  const rows: Row[] = [
    { name: '处理器', tab: '代码热点', label: percent, data: points('cpu'), max: 100 },
    { name: '堆内存', tab: '堆内存', label: bytes, data: points('heap'), max: f.at(-1)?.max },
    {
      name: pauses.length ? '回收暂停' : '回收耗时',
      tab: '回收',
      label: elapsed,
      data: gc.map((e) => [e.at, e.ms ?? 0]),
      bars: true,
    },
    { name: '线程阻塞', tab: '线程栈', label: decimal, data: points('blocked') },
  ]
  if (!rows[1].data.length && f.some((x) => x.rss))
    rows[1] = { name: '进程内存', tab: '堆内存', label: bytes, data: points('rss') }
  if (!rows[3].data.length && f.some((x) => x.threads))
    rows[3] = { name: '线程总数', tab: '线程栈', label: decimal, data: points('threads') }
  if (session.mode === 'file' && !rows[0].data.length) {
    const sums = new Map<number, number>()
    for (const e of events)
      if (e.kind === 'cpu') {
        const at = Math.floor(e.at / 1000) * 1000
        sums.set(at, (sums.get(at) || 0) + 1)
      }
    rows[0] = { name: '方法样本', tab: '代码热点', label: decimal, data: Array.from(sums) }
  }
  return rows
}
function geometry(rows: Row[], span: Span, gap: number) {
  return rows.map((row) => {
    const max = Math.max(1, row.max || 0, ...row.data.map((x) => x[1]))
    const segments: string[][] = []
    let last = -Infinity,
      stroke = ''
    for (const [at, value] of row.data) {
      const x = (((at - span.from) / Math.max(1, span.to - span.from)) * 1000).toFixed(2)
      const y = (55 - (49 * value) / max).toFixed(2)
      if (row.bars) stroke += 'M' + x + ' 56V' + y
      else {
        if (at - last > gap) segments.push([])
        segments.at(-1)!.push(x + ',' + y)
      }
      last = at
    }
    const line = segments.map((seg) => 'M' + seg.join(' L') + (seg.length === 1 ? 'h1' : '')).join('')
    const area = segments.map((seg) => 'M' + seg.join(' L') + ' V56 H' + seg[0].split(',')[0] + 'Z').join('')
    return { ...row, stroke: stroke || line, area, max }
  })
}
export function Timeline({
  session,
  view,
  selection,
  select,
  minutes,
  setMinutes,
  tab,
  interval,
}: {
  session: Session
  view: Span
  selection?: Span
  select: (s?: Span) => void
  minutes: number
  setMinutes: (v: number) => void
  tab: (v: Tab) => void
  interval: number
}) {
  const [hover, hoverAt] = useState<number>()
  const [drag, setDrag] = useState<Span>()
  const start = useRef<number>()
  const span = drag || selection
  const rows = useMemo(
    () =>
      geometry(tracks(session, view), view, session.mode === 'file' ? Infinity : Math.max(5000, interval * 2400)),
    [session, view.from, view.to, interval],
  )
  const width = Math.max(1, view.to - view.from)
  const ratio = (at: number) => Math.max(0, Math.min(100, ((at - view.from) / width) * 100)) + '%'
  const timestamp = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return Math.round(view.from + Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * width)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const at = timestamp(e)
    hoverAt(at)
    if (start.current != null) setDrag({ from: Math.min(start.current, at), to: Math.max(start.current, at) })
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    if (start.current == null) return
    const at = timestamp(e)
    const delta = Math.max(1000, interval * 1000)
    const region =
      Math.abs(start.current - at) < width * 0.006
        ? { from: Math.max(view.from, at - delta), to: Math.min(view.to, at + delta) }
        : { from: Math.min(start.current, at), to: Math.max(start.current, at) }
    select(region)
    setDrag(undefined)
    start.current = undefined
  }
  const point = hover ?? span?.to
  return (
    <section className="timeline">
      <div className="bar chart-head">
        <div className="inline">
          <strong>性能时间轴</strong>
          {span ? (
            <span className="tone">
              {clock(span.from)} 至 {clock(span.to)} · {duration(span.to - span.from)}
            </span>
          ) : (
            <small>拖选时间段，联动下方分析</small>
          )}
        </div>
        <div className="inline">
          {selection && (
            <Button size="sm" onClick={() => select()}>
              返回{session.mode === 'file' ? '全段' : '实时'}
            </Button>
          )}
          <Choice
            label="查看范围"
            value={minutes ? minutes + ' 分钟' : '全部'}
            options={['1 分钟', '5 分钟', '15 分钟', '30 分钟', '60 分钟', '全部']}
            change={(v) => {
              setMinutes(parseInt(v) || 0)
              select()
            }}
          />
        </div>
      </div>
      <div className="tracks">
        <div className="track-values">
          {rows.map((r, i) => {
            const nearest =
              point == null
                ? r.data.at(-1)
                : r.data.reduce<[number, number] | undefined>(
                    (p, x) => (!p || Math.abs(x[0] - point) < Math.abs(p[0] - point) ? x : p),
                    undefined,
                  )
            const available =
              nearest && (point == null || Math.abs(nearest[0] - point) < Math.max(interval * 1500, width / 100))
            return (
              <div className={'metric row' + i} key={r.name}>
                <div className="inline">
                  <i />
                  {r.name}
                  {!['线程总数', '进程内存', '方法样本', '最深调用', '等待线程'].includes(r.name) && (
                    <Help term={r.name} />
                  )}
                </div>
                <Button className="value" title={'查看' + r.tab} onClick={() => tab(r.tab)}>
                  {r.label(available ? nearest?.[1] : undefined)}
                  <Icon name="chevronRight" size={12} />
                </Button>
              </div>
            )
          })}
        </div>
        <div
          className="wave"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            const at = timestamp(e)
            const threshold = (width * 8) / e.currentTarget.clientWidth
            const moving =
              selection && Math.abs(selection.from - at) < threshold
                ? 'from'
                : selection && Math.abs(selection.to - at) < threshold
                  ? 'to'
                  : 'new'
            if (selection && moving !== 'new') start.current = moving === 'from' ? selection.to : selection.from
            else start.current = at
          }}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={() => {
            start.current = undefined
            setDrag(undefined)
          }}
          onPointerLeave={() => hoverAt(undefined)}
        >
          {rows.map((r, i) => (
            <div className={'trace row' + i} key={r.name}>
              <svg viewBox="0 0 1000 60" preserveAspectRatio="none" aria-label={r.name}>
                <defs>
                  <linearGradient id={'shade' + i} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity=".32" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity=".035" />
                  </linearGradient>
                </defs>
                <path d={r.area} fill={'url(#shade' + i + ')'} />
                <path
                  d={r.stroke}
                  stroke="currentColor"
                  fill="none"
                  strokeWidth={r.bars ? 3 : 1.9}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
              {!r.data.length && <small>{r.bars ? '此时段暂无回收事件' : '尚无数据'}</small>}
              {r.data.length > 0 && (
                <i
                  className="dot"
                  style={{
                    left: ratio(r.data.at(-1)![0]),
                    top: ((55 - (49 * r.data.at(-1)![1]) / r.max) / 60) * 100 + '%',
                  }}
                />
              )}
            </div>
          ))}
          {span && (
            <div
              className="selection"
              style={{ left: ratio(span.from), right: 'calc(100% - ' + ratio(span.to) + ')' }}
            />
          )}
          {hover != null && (
            <div className="cursor" style={{ left: ratio(hover) }}>
              <span>{clock(hover)}</span>
            </div>
          )}
        </div>
        <div className="ticks">
          {[0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => (
            <span key={v}>{clock(view.from + width * v)}</span>
          ))}
        </div>
      </div>
    </section>
  )
}

/** 曲线只在样本到达时更新路径。两次采样之间由合成器平移图层，坐标轴与网格保持静止。 */
import { createContext, memo, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DisplayOptions } from './display'
import { formatClock, formatPercent, formatRate } from './format'

interface Trace {
  name: string
  color: string
  values: (number | null)[]
}
interface ChartProps {
  at: number[]
  lines: Trace[]
  max: number
  rate?: boolean
  detailed?: boolean
}

const WINDOW_MS = 60_000
const WIDTH = 600
/** 视图隐藏、暂停或减少动效时，全部图表统一停在最后一帧。 */
export const ChartMotion = createContext<DisplayOptions | null>(null)

/** 一段采样移动一段时间。新样本提前到达时，未走完的距离加到下一段，交接点保持连续。 */
function useFlow(end: number, empty: boolean) {
  const layer = useRef<HTMLDivElement>(null)
  const previous = useRef(end)
  const motion = useContext(ChartMotion)
  const remaining = useRef(0)
  useLayoutEffect(() => {
    const delta = end - previous.current
    previous.current = end
    const carry = remaining.current
    remaining.current = 0
    if (!motion || !layer.current || empty || delta <= 0 || delta > Math.min(6500, motion.intervalMs * 1.6)) return
    const duration = motion.intervalMs
    const distance = (delta + Math.min(carry, duration)) / WINDOW_MS * 100
    const flow = layer.current.animate([
      { transform: 'translateX(' + distance + '%)' }, { transform: 'translateX(0%)' },
    ], {
      duration,
      easing: motion.fps ? 'steps(' + Math.round(motion.fps * duration / 1000) + ', end)' : 'linear',
    })
    return () => {
      const progress = flow.effect?.getComputedTiming().progress ?? 1
      remaining.current = distance * WINDOW_MS / 100 * (1 - progress)
      flow.cancel()
    }
  }, [end, empty, motion])
  return layer
}

/** 控制点只沿横轴延伸，避免平滑处理产生超过真实峰值的波峰。缺采样处断开。 */
function paths(at: number[], line: Trace, max: number, end: number) {
  let stroke = ''
  let fill = ''
  let segment = ''
  let first = 0
  let last = 0
  let top = 0
  function close() {
    if (!segment) return
    stroke += segment
    fill += segment + ' L' + last + ' 100 H' + first + 'Z'
    segment = ''
  }
  line.values.forEach((value, index) => {
    // 后台采样的正常周期为 5 秒，切回前台后这段历史仍然连贯。停采更久才留出断点。
    if (index && at[index] - at[index - 1] > 6500) close()
    if (value == null) return close()
    const x = WIDTH * (1 - (end - at[index]) / WINDOW_MS)
    const y = 100 - 100 * Math.min(1, Math.max(0, value / max))
    if (!segment) {
      first = x
      segment = 'M' + x + ' ' + y + 'h0'
    } else {
      const mid = (last + x) / 2
      segment += 'C' + mid + ' ' + top + ' ' + mid + ' ' + y + ' ' + x + ' ' + y
    }
    top = y
    last = x
  })
  close()
  return { stroke, fill, color: line.color }
}

export const LiveChart = memo(function LiveChart({ at, lines, max, rate, detailed }: ChartProps) {
  const id = useId().replaceAll(':', '')
  const end = at.at(-1) ?? 0
  const [pointer, setPointer] = useState<number | null>(null)
  const format = rate ? formatRate : formatPercent
  const curves = useMemo(() => lines.map(line => paths(at, line, max, end)), [lines, at, max, end])
  const empty = !curves.some(curve => curve.stroke)
  const layer = useFlow(end, empty)
  const index = pointer == null ? -1 : at.indexOf(pointer)
  const hover = index >= 0
  return (
    <div className={'tm-chart' + (detailed ? ' detailed' : '')}>
      {detailed && <div className="tm-y-axis">
        {[1, .75, .5, .25, 0].map(factor => <span key={factor}>{format(max * factor)}</span>)}
      </div>}
      <div className="tm-plot" onPointerLeave={() => setPointer(null)} onPointerMove={event => {
        if (!layer.current || !at.length) return
        const rect = layer.current.getBoundingClientRect()
        const target = end - (1 - (event.clientX - rect.left) / rect.width) * WINDOW_MS
        const nearest = at.reduce((best, t) => Math.abs(t - target) < Math.abs(best - target) ? t : best)
        setPointer(Math.abs(nearest - target) < 3250 ? nearest : null)
      }}>
        {empty && detailed && (at.length < 2
          ? <span className="pk-loading-state tm-no-chart" role="status">正在采样…</span>
          : <span className="pk-empty-state is-compact tm-no-chart"><span>暂无数据</span></span>)}
        <div ref={layer} className="tm-stream">
          <svg viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor={lines[0].color} stopOpacity=".24" />
              <stop offset="1" stopColor={lines[0].color} stopOpacity=".025" />
            </linearGradient></defs>
            <path d={curves[0].fill} fill={'url(#' + id + ')'} />
            {curves.map(({ stroke, color }, n) => <path key={n} d={stroke} fill="none" vectorEffect="non-scaling-stroke"
              stroke={color} strokeWidth={detailed ? 2 : 1.6} strokeLinecap="round" strokeDasharray={n ? '5 4' : undefined} />)}
          </svg>
          {hover && <span className="tm-cursor" style={{ left: (1 - (end - at[index]) / WINDOW_MS) * 100 + '%' }}>
            <span className={'tm-tooltip' + (at[index] > end - WINDOW_MS / 2 ? ' left' : '')}>
              {formatClock(at[index])}
              {lines.map(line => <span key={line.name}>{line.name} {format(line.values[index])}</span>)}
            </span>
          </span>}
        </div>
      </div>
      {detailed && <div className="tm-x-axis"><span>60 秒前</span><span>45 秒</span><span>30 秒</span><span>15 秒</span><span>当前</span></div>}
    </div>
  )
})

/**
 * 历史页：选时间范围看整机曲线，点曲线上任意时刻看当时最忙的进程。
 * 数据从后端的按天文件里读，前端不缓存，只留当前视图的曲线点。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { MetricChart } from '../chart'
import { backendMethods, call } from '../backend'
import { formatBytes, formatDateTime, formatPercent } from '../format'
import { metricColors } from '../format'
import { useThemeMode } from '../useThemeMode'

interface HistorySeriesPoint {
  at: number
  cpu: number | null
  memUsed: number | null
  diskR: number | null
  diskW: number | null
  netRx: number | null
  netTx: number | null
  gpu: number | null
}

interface Moment {
  at: number
  top: { pid: number; name: string; cpu: number; mem: number }[]
  distanceMs: number
}

const RANGES = [
  { label: '5 分钟', ms: 5 * 60_000 },
  { label: '1 小时', ms: 60 * 60_000 },
  { label: '6 小时', ms: 6 * 60 * 60_000 },
  { label: '1 天', ms: 24 * 60 * 60_000 },
  { label: '7 天', ms: 7 * 24 * 60 * 60_000 },
  { label: '30 天', ms: 30 * 24 * 60 * 60_000 },
]

export function HistoryPage() {
  const [rangeIndex, setRangeIndex] = useState(1)
  const [series, setSeries] = useState<HistorySeriesPoint[]>([])
  const [frameCount, setFrameCount] = useState(0)
  const [moment, setMoment] = useState<Moment | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const chartRef = useRef<HTMLDivElement>(null)
  const instance = useRef<MetricChart | null>(null)
  const colors = metricColors()
  const dark = useThemeMode()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const range = RANGES[rangeIndex]
    const to = Date.now()
    const from = to - range.ms
    try {
      const result = await call<{ series: HistorySeriesPoint[]; frameCount: number }>(backendMethods.historySeries, [from, to, 180])
      setSeries(result.series)
      setFrameCount(result.frameCount)
      if (!result.frameCount) setError('这段时间还没有记录')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [rangeIndex])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const chart = new MetricChart(element)
    instance.current = chart
    return () => { chart.dispose(); instance.current = null }
  }, [])

  useEffect(() => {
    const chart = instance.current
    if (!chart) return
    const points = series.map(point => ({ at: point.at, value: point.cpu }))
    const from = points[0]?.at
    const to = points.at(-1)?.at
    void chart.render([{ name: 'CPU', color: colors.cpu, points, area: true }], { max: 100, unit: '%', windowFrom: from, windowTo: to, splitNumber: 4, axis: true })
  }, [series, colors.cpu, dark])

  const pickMoment = useCallback(async (event: React.MouseEvent<HTMLDivElement>) => {
    if (!series.length) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    const at = series[0].at + (series[series.length - 1].at - series[0].at) * ratio
    try {
      const result = await call<Moment | null>(backendMethods.historyMoment, [Math.round(at)])
      setMoment(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [series])

  return (
    <div className="tm-page" style={{ gridTemplateRows: 'auto auto minmax(0, 1fr)' }}>
      <div className="tm-toolbar">
        <span className="tm-history-ranges">
          {RANGES.map((range, index) => (
            <button key={range.label} type="button" className={`tm-btn${index === rangeIndex ? ' ' : ''}`} style={index === rangeIndex ? { borderColor: 'var(--accent, #bd542b)', color: 'var(--accent, #bd542b)' } : undefined} onClick={() => setRangeIndex(index)}>
              {range.label}
            </button>
          ))}
        </span>
        <span className="tm-card-meta">{loading ? '读取中…' : `${frameCount} 帧`}</span>
        {error ? <span className="tm-card-meta">{error}</span> : null}
      </div>
      <div className="tm-card">
        <div className="tm-card-head"><span className="tm-card-title">CPU 占用</span><span className="tm-card-meta">点曲线看当时最忙的进程</span></div>
        <div className="tm-history-chart" ref={chartRef} onClick={pickMoment} />
      </div>
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-head">
          <span className="tm-card-title">{moment ? `${formatDateTime(moment.at)} 的进程` : '选择一个时刻'}</span>
          {moment ? <span className="tm-card-meta">距所选 {Math.round(moment.distanceMs / 1000)} 秒</span> : null}
        </div>
        <div className="tm-card-body tm-scroll">
          {moment ? (
            <table className="tm-table">
              <colgroup><col style={{ width: '50%' }} /><col style={{ width: '16%' }} /><col style={{ width: '17%' }} /><col style={{ width: '17%' }} /></colgroup>
              <thead><tr><th>进程</th><th className="num">PID</th><th className="num">CPU</th><th className="num">内存</th></tr></thead>
              <tbody>
                {moment.top.map(item => (
                  <tr key={item.pid}>
                    <td>{item.name}</td>
                    <td className="num mono">{item.pid}</td>
                    <td className="num">{formatPercent(item.cpu, 1)}</td>
                    <td className="num">{formatBytes(item.mem)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="tm-empty"><span className="tm-empty-title">在上方曲线上点一下</span><span className="tm-empty-hint">会显示那一刻占用最高的进程</span></div>
          )}
        </div>
      </div>
    </div>
  )
}

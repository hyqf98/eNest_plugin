/**
 * 历史页：选时间范围看整机曲线，点曲线上任意时刻看当时最忙的进程。
 * 数据从后端的按天文件里读，前端不缓存，只留当前视图的曲线点。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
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
  const [loading, setLoading] = useState(true)
  const requestId = useRef(0)
  const hasSamples = frameCount > 0 && series.length > 0
  const chartRef = useRef<HTMLDivElement>(null)
  const instance = useRef<MetricChart | null>(null)
  const colors = metricColors()
  const dark = useThemeMode()

  const load = useCallback(async () => {
    // 切换时间范围后，旧曲线和旧时刻的返回值都失效。
    const id = ++requestId.current
    setLoading(true)
    setMoment(null)
    setFrameCount(0)
    setError(null)
    const range = RANGES[rangeIndex]
    const to = Date.now()
    const from = to - range.ms
    try {
      const result = await call<{ series: HistorySeriesPoint[]; frameCount: number }>(backendMethods.historySeries, [from, to, 180])
      if (id !== requestId.current) return
      setSeries(result.series)
      setFrameCount(result.frameCount)
    } catch (err) {
      if (id === requestId.current) setError(pluginErrorMessage(err, '无法读取历史记录，请重新选择时间范围。'))
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [rangeIndex])

  useEffect(() => {
    void load()
    return () => { requestId.current++ }
  }, [load])

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const chart = new MetricChart(element)
    instance.current = chart
    return () => { chart.dispose(); instance.current = null }
  }, [hasSamples])

  useEffect(() => {
    const chart = instance.current
    if (!chart) return
    const points = series.map(point => ({ at: point.at, value: point.cpu }))
    const from = points[0]?.at
    const to = points.at(-1)?.at
    void chart.render([{ name: 'CPU', color: colors.cpu, points, area: true }], { max: 100, unit: '%', windowFrom: from, windowTo: to, splitNumber: 4, axis: true })
  }, [hasSamples, series, colors.cpu, dark])

  const pickMoment = useCallback(async (event: React.MouseEvent<HTMLDivElement>) => {
    if (!series.length) return
    const id = ++requestId.current
    setError(null)
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    const at = series[0].at + (series[series.length - 1].at - series[0].at) * ratio
    try {
      const result = await call<Moment | null>(backendMethods.historyMoment, [Math.round(at)])
      if (id === requestId.current) setMoment(result)
    } catch (err) {
      if (id === requestId.current) setError(pluginErrorMessage(err, '无法读取进程记录，请重新选择时间点。'))
    }
  }, [series])

  return (
    <div className="tm-page tm-history">
      <div className="tm-toolbar">
        <span className="tm-history-ranges">
          {RANGES.map((range, index) => (
            <button
              key={range.label}
              type="button"
              className="tm-btn"
              aria-pressed={index === rangeIndex}
              onClick={() => setRangeIndex(index)}
            >
              {range.label}
            </button>
          ))}
        </span>
        {hasSamples && <span className="tm-card-meta">{frameCount} 帧</span>}
        {hasSamples && error && <span className="tm-card-meta" role="alert">{error}</span>}
      </div>
      {!hasSamples && loading && <div className="pk-loading-state" role="status">正在读取历史记录…</div>}
      {!hasSamples && !loading && (
        <div className="pk-empty-state" role="status">
          <span>{error || '这段时间还没有记录'}</span>
        </div>
      )}
      {hasSamples && <div className="tm-card">
        <div className="tm-card-head"><span className="tm-card-title">CPU 占用</span></div>
        <div className="tm-history-chart" ref={chartRef} onClick={pickMoment} />
      </div>}
      {hasSamples && <div className="tm-card" style={{ minHeight: 0 }}>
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
            <div className="pk-empty-state is-compact">
              <span>点击曲线，查看当时占用最高的进程</span>
            </div>
          )}
        </div>
      </div>}
    </div>
  )
}

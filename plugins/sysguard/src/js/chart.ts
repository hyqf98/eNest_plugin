/**
 * ECharts 封装：只按需引入折线图与必要组件，动态加载，首屏不背这个包。
 * 两个实测过的坑：
 * 1. 裸监听窗口尺寸会在零尺寸容器上形成 resize 循环风暴，所以去抖 120ms 且尺寸没变就跳过。
 * 2. 主题切换要按新的配色重设 option，不能只改容器。
 */
import { isDark } from './format'

type Chart = {
  setOption(option: unknown, notMerge?: boolean): void
  resize(): void
  dispose(): void
}

type EchartsModule = {
  init(element: HTMLElement, theme?: string | null, options?: { renderer?: 'canvas' | 'svg' }): Chart
}

let modulePromise: Promise<EchartsModule> | null = null

/** 动态加载 echarts，只引入用得到的部分 */
async function loadEcharts(): Promise<EchartsModule> {
  if (!modulePromise) {
    modulePromise = (async () => {
      const [core, charts, components, renderers] = await Promise.all([
        import('echarts/core'),
        import('echarts/charts'),
        import('echarts/components'),
        import('echarts/renderers'),
      ])
      core.use([
        charts.LineChart,
        components.GridComponent,
        components.TooltipComponent,
        components.LegendComponent,
        components.MarkLineComponent,
        renderers.CanvasRenderer,
      ])
      return core as unknown as EchartsModule
    })()
  }
  return modulePromise
}

export interface SeriesPoint {
  at: number
  value: number | null
}

export interface LineSeries {
  name: string
  color: string
  points: SeriesPoint[]
  /** 是否画面积填充 */
  area?: boolean
  /** 虚线（如写入、发送这类次要序列） */
  dashed?: boolean
}

export interface LineChartOptions {
  /** 纵轴满刻度；不传则按数据自适应 */
  max?: number | null
  /** 纵轴单位后缀 */
  unit?: string
  /** 时间窗口起点与终点，用于固定横轴 */
  windowFrom?: number
  windowTo?: number
  /** 是否画横向网格 */
  grid?: boolean
  /** 纵轴刻度数量，卡片小图一般 0（不画刻度） */
  splitNumber?: number
  /** 大图显示纵轴文字与横向网格线；卡片小图关掉省空间 */
  axis?: boolean
}

/** 一个图表实例的完整生命周期：创建、更新数据、尺寸变化、主题变化、销毁 */
export class MetricChart {
  private chart: Chart | null = null
  private disposed = false
  private lastWidth = 0
  private lastHeight = 0
  private resizeTimer: ReturnType<typeof setTimeout> | null = null
  private observer: ResizeObserver | null = null
  private latest: { series: LineSeries[]; options: LineChartOptions } | null = null

  constructor(private readonly element: HTMLElement) {
    this.observer = new ResizeObserver(() => this.scheduleResize())
    this.observer.observe(element)
  }

  async render(series: LineSeries[], options: LineChartOptions = {}): Promise<void> {
    this.latest = { series, options }
    if (this.disposed) return
    if (!this.chart) {
      const echarts = await loadEcharts()
      if (this.disposed) return
      // echarts.init 会写容器 style，所以容器必须已经有尺寸
      this.chart = echarts.init(this.element, null, { renderer: 'canvas' })
      this.lastWidth = this.element.clientWidth
      this.lastHeight = this.element.clientHeight
    } else {
      // 两次渲染之间布局变过（例如弹性高度撑开）时先对齐尺寸，
      // 否则画布仍是旧大小，绘制会溢出压到下方区块
      this.syncSize()
    }
    this.chart.setOption(this.buildOption(series, options), true)
  }

  /** 容器尺寸与上次记录不一致时立即对齐，不走去抖 */
  private syncSize(): void {
    if (!this.chart || this.disposed) return
    const width = this.element.clientWidth
    const height = this.element.clientHeight
    if (width <= 0 || height <= 0) return
    if (width === this.lastWidth && height === this.lastHeight) return
    this.lastWidth = width
    this.lastHeight = height
    this.chart.resize()
  }

  /** 主题切换后按新配色重画 */
  async rerender(): Promise<void> {
    if (this.latest) await this.render(this.latest.series, this.latest.options)
  }

  private scheduleResize(): void {
    if (this.resizeTimer || this.disposed) return
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null
      if (!this.chart || this.disposed) return
      const width = this.element.clientWidth
      const height = this.element.clientHeight
      // 尺寸没变或容器还没布局好时不动，否则会在零尺寸容器上反复触发
      if ((width === this.lastWidth && height === this.lastHeight) || width <= 0 || height <= 0) return
      this.lastWidth = width
      this.lastHeight = height
      this.chart.resize()
    }, 120)
  }

  private buildOption(series: LineSeries[], options: LineChartOptions): unknown {
    const text = colorsForText()
    const from = options.windowFrom
    const to = options.windowTo
    // 大图带纵轴刻度与横向网格，小图铺满容器只留一条趋势线
    const detailed = options.axis === true
    const unit = options.unit ?? ''
    return {
      animation: false,
      backgroundColor: 'transparent',
      grid: detailed
        ? { left: 44, right: 10, top: 10, bottom: 22, containLabel: false }
        : { left: 0, right: 0, top: 2, bottom: 0, containLabel: false },
      tooltip: {
        trigger: 'axis',
        // 富文本渲染避免依赖 DOM 浮层
        renderMode: 'richText',
        backgroundColor: isDark() ? 'rgb(44 45 52 / 0.96)' : 'rgb(252 252 253 / 0.96)',
        borderColor: text.border,
        borderWidth: 1,
        textStyle: { color: text.primary, fontSize: 12 },
        axisPointer: { type: 'line', lineStyle: { color: text.border, width: 1 } },
        formatter: (items: { seriesName?: string; value?: [number, number | null] }[]) => {
          if (!items?.length) return ''
          const time = items[0].value?.[0]
          const head = time ? new Date(time).toLocaleTimeString('zh-CN', { hour12: false }) : ''
          const rows = items.map(item => {
            const value = item.value?.[1]
            return `${item.seriesName}：${formatValue(value, options.unit)}`
          })
          return [head, ...rows].join('\n')
        },
      },
      xAxis: {
        type: 'time',
        show: detailed,
        min: from,
        max: to,
        axisLine: { show: true, lineStyle: { color: text.border } },
        axisTick: { show: false },
        axisLabel: {
          color: text.secondary,
          fontSize: 11,
          hideOverlap: true,
          formatter: (value: number) => formatAxisTime(value, from, to),
        },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        show: detailed,
        min: 0,
        max: options.max ?? undefined,
        splitNumber: options.splitNumber ?? 4,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: text.secondary,
          fontSize: 11,
          formatter: (value: number) => `${Math.round(value)}${unit}`,
        },
        splitLine: { show: detailed, lineStyle: { color: text.grid, width: 1 } },
      },
      series: series.map(item => ({
        name: item.name,
        type: 'line',
        showSymbol: false,
        smooth: 0.35,
        connectNulls: false,
        lineStyle: { width: 1.5, color: item.color, type: item.dashed ? 'dashed' : 'solid' },
        itemStyle: { color: item.color },
        areaStyle: item.area ? { color: withAlpha(item.color, 0.16) } : undefined,
        data: item.points.map(point => [point.at, point.value]),
      })),
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.resizeTimer) { clearTimeout(this.resizeTimer); this.resizeTimer = null }
    this.observer?.disconnect()
    this.observer = null
    this.chart?.dispose()
    this.chart = null
  }
}

function colorsForText(): { primary: string; secondary: string; border: string; grid: string } {
  return {
    primary: isDark() ? '#f1f2f6' : '#1b1c22',
    secondary: isDark() ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.45)',
    border: isDark() ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.14)',
    grid: isDark() ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)',
  }
}

function withAlpha(color: string, alpha: number): string {
  // 支持 #rrggbb 和 rgb() 两种来源
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    const r = parseInt(color.slice(1, 3), 16)
    const g = parseInt(color.slice(3, 5), 16)
    const b = parseInt(color.slice(5, 7), 16)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  return color
}

/**
 * 横轴时间标签精度跟着跨度走：60 秒窗口显示到秒，几分钟显示到分，
 * 超过一小时到小时和分钟。否则短窗口会反复显示同一个分钟值。
 */
function formatAxisTime(value: number, from?: number, to?: number): string {
  const span = from != null && to != null ? to - from : 0
  const date = new Date(value)
  if (span > 0 && span <= 3 * 60_000) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  }
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatValue(value: number | null | undefined, unit?: string): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return unit ? `${value.toFixed(1)} ${unit}` : value.toFixed(1)
}

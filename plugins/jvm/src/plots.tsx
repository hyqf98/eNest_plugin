/** 图表模块由分析页按需加载。格式化只返回画布文本，转储中的类名不参与网页拼接。 */
import { useEffect, useRef } from 'react'
import { init, use, type EChartsCoreOption } from 'echarts/core'
import { GraphChart, TreemapChart, ScatterChart, BarChart, LineChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { bytes, simple } from './format'
use([GraphChart, TreemapChart, ScatterChart, BarChart, LineChart, GridComponent, TooltipComponent, CanvasRenderer])

export default function Plot({
  option,
  choose,
  label,
}: {
  option: EChartsCoreOption
  choose?: (i: number) => void
  label: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const click = useRef(choose)
  click.current = choose
  const instance = useRef<ReturnType<typeof init>>()
  const latest = useRef(option)
  latest.current = option
  useEffect(() => {
    const element = root.current!
    const chart = (instance.current = init(element))
    const paint = () => {
      const style = getComputedStyle(element)
      const colors = ['--cpu', '--heap', '--gc', '--thread', '--warn', '--violet'].map((v) =>
        style.getPropertyValue(v).trim(),
      )
      const fg = style.color
      const dark = getComputedStyle(document.documentElement).colorScheme === 'dark'
      chart.setOption(
        {
          animation: false,
          darkMode: dark,
          tooltip: { renderMode: 'richText', confine: true },
          color: colors,
          textStyle: { fontFamily: style.fontFamily, color: fg },
          ...latest.current,
        },
        true,
      )
    }
    chart.on('click', (item) => {
      const data = item.data as { index?: number } | undefined
      // 矩形树图在数据前插入了虚拟根，按业务节点原始下标选中。
      if (item.dataType !== 'edge') click.current?.(data?.index ?? item.dataIndex)
    })
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(element)
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-scheme', 'style'],
    })
    paint()
    return () => {
      theme.disconnect()
      observer.disconnect()
      chart.dispose()
      instance.current = undefined
    }
  }, [])
  useEffect(() => {
    instance.current?.setOption(option, { replaceMerge: ['series'] })
  }, [option])
  return <div className="plot" ref={root} role="img" aria-label={label} />
}
export function AreaMap({
  items,
  choose,
}: {
  items: { name: string; value: number }[]
  choose: (i: number) => void
}) {
  return (
    <Plot
      label="按占用大小排列的矩形树图"
      choose={choose}
      option={{
        series: [
          {
            type: 'treemap',
            data: items.map((item, i) => ({ ...item, index: i })),
            roam: false,
            nodeClick: false,
            breadcrumb: { show: false },
            width: '100%',
            height: '100%',
            top: 0,
            left: 0,
            sort: false,
            visibleMin: 2,
            itemStyle: { borderWidth: 0, gapWidth: 3, borderRadius: 5 },
            label: {
              show: true,
              overflow: 'truncate',
              color: '#fff',
              fontWeight: 600,
              lineHeight: 18,
              formatter: (p: { name: string; value: number }) => simple(p.name) + '\n' + bytes(p.value),
            },
            tooltip: { valueFormatter: bytes },
          },
        ],
      }}
    />
  )
}

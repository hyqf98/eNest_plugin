/**
 * 时序结果图表配置：把当前展示点与指标转换为纯 ECharts option。
 * 只描述图线、坐标轴和提示层，不创建实例或读取页面状态。
 */
export function buildTimeSeriesChartOption({ columns, metricIndices, points, palette }) {
  const multiple = metricIndices.length > 1
  const colors = [palette.accent, palette.ok, palette.warn, palette.danger]
  return {
    animation: !palette.reducedMotion,
    animationDuration: 240,
    animationEasing: 'cubicOut',
    color: colors,
    textStyle: { fontFamily: palette.font, color: palette.text },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: palette.surface,
      borderColor: palette.grid,
      textStyle: { color: palette.text, fontFamily: palette.font }
    },
    legend: multiple ? {
      top: 2,
      left: 4,
      type: 'scroll',
      textStyle: { color: palette.muted, fontFamily: palette.font },
      inactiveColor: palette.grid
    } : undefined,
    grid: { top: multiple ? 38 : 18, right: 18, bottom: 8, left: 12, containLabel: true },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: points.map(point => point.label),
      axisLine: { lineStyle: { color: palette.grid } },
      axisTick: { show: false },
      axisLabel: { color: palette.muted, fontFamily: palette.font, hideOverlap: true }
    },
    yAxis: {
      type: 'value',
      scale: true,
      axisLabel: { color: palette.muted, fontFamily: palette.font },
      splitLine: { lineStyle: { color: palette.grid } }
    },
    series: metricIndices.map(index => ({
      name: columns[index]?.name ?? String(columns[index]),
      type: 'line',
      data: points.map(point => point.numeric[index]),
      connectNulls: false,
      showSymbol: points.length <= 40,
      symbolSize: 6,
      lineStyle: { width: 2 },
      emphasis: { focus: 'series' },
      areaStyle: multiple ? undefined : { opacity: 0.08 }
    }))
  }
}

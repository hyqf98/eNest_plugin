/**
 * charts.mjs — A2UI 组件内的图表引擎（由旧围栏渲染层迁移）
 * Mermaid：动态 import + svgCache（code+dark 键，上限 24）；主题变量跟随插件深浅色。
 * ECharts：按需 core + Bar/Line/Pie/Scatter + Grid/Tooltip/Legend + CanvasRenderer；
 * option 为纯 JSON 对象（A2UI 数据绑定天然不带函数）；实例池上限 12（LRU dispose）。
 * 对外仍导出 isDarkTheme/watchThemeChanges 供面板与空态使用。
 */

import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

const SVG_CACHE_MAX = 24
const CHART_POOL_MAX = 12

const svgCache = new Map()
let mermaidSeq = 0

const chartPool = new Map() // container -> instance

export function isDarkTheme() {
  const root = document.documentElement
  return root.dataset.theme === 'dark' || root.dataset.scheme === 'dark'
}

function esc(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/* ── Mermaid ── */

function mermaidConfig(dark) {
  const lightVars = {
    background: '#ffffff',
    primaryColor: '#f5f2ec',
    primaryTextColor: '#2f3437',
    primaryBorderColor: '#b8b2a6',
    lineColor: '#8a8578',
    secondaryColor: '#eee9df',
    tertiaryColor: '#f7f6f3',
    fontFamily: 'inherit'
  }
  const darkVars = {
    background: '#1e2126',
    primaryColor: '#2a2f36',
    primaryTextColor: '#e6e3dc',
    primaryBorderColor: '#5c6672',
    lineColor: '#8a94a0',
    secondaryColor: '#313842',
    tertiaryColor: '#262b31',
    fontFamily: 'inherit'
  }
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    fontFamily: 'inherit',
    theme: 'base',
    themeVariables: dark ? darkVars : lightVars
  }
}

/** 渲染 mermaid 到 holder；失败降级源码 + 错误提示（不白屏） */
export async function renderMermaid(code, holder) {
  const dark = isDarkTheme()
  const cacheKey = `${dark ? 1 : 0}|${code}`
  try {
    let svg = svgCache.get(cacheKey)
    if (!svg) {
      const { default: mermaid } = await import('./mermaidEngine.mjs')
      const id = `dbai-mermaid-svg-${++mermaidSeq}`
      mermaid.initialize(mermaidConfig(dark))
      const rendered = await mermaid.render(id, code)
      svg = rendered.svg
      if (svgCache.size >= SVG_CACHE_MAX) svgCache.delete(svgCache.keys().next().value)
      svgCache.set(cacheKey, svg)
    }
    if (!holder.isConnected) return
    holder.innerHTML = svg
    holder.classList.add('dbai-mermaid-done')
    const svgEl = holder.querySelector('svg')
    if (svgEl) {
      svgEl.removeAttribute('height')
      svgEl.style.maxWidth = '100%'
    }
  } catch (error) {
    if (!holder.isConnected) return
    holder.classList.add('dbai-chart-error')
    const message = pluginErrorMessage(error, '请检查下方图形源码的语法，或让助手重新生成。')
    holder.innerHTML = `<div class="dbai-chart-error-card"><span class="dbai-chart-error-title">Mermaid 图形渲染失败</span><pre>${esc(message)}</pre><pre class="dbai-chart-source">${esc(code)}</pre></div>`
  }
}

/* ── ECharts ── */

function darkChartOption(option) {
  // 深色底：透明背景 + 浅色文字；只覆盖顶层 textStyle/legend/tooltip 的颜色
  return {
    backgroundColor: 'transparent',
    textStyle: { color: '#e6e3dc', ...(option.textStyle || {}) },
    legend: option.legend ? (Array.isArray(option.legend) ? option.legend.map((l) => ({ textStyle: { color: '#e6e3dc' }, ...l })) : { textStyle: { color: '#e6e3dc' }, ...option.legend }) : undefined,
    tooltip: { ...option.tooltip },
    ...option
  }
}

function safeChartOption(option) {
  const tooltip = option?.tooltip
  const paintTooltip = (item) => ({ ...item, renderMode: 'richText' })
  return tooltip ? { ...option, tooltip: Array.isArray(tooltip) ? tooltip.map(paintTooltip) : paintTooltip(tooltip) } : option
}

/** 渲染 echarts option 到容器；import 失败降级错误卡 */
export async function renderEChartOption(option, container) {
  try {
    const echarts = await import('./chartEngine.mjs')
    if (!container.isConnected) return
    disposeChart(container)
    // 缓存 option：主题切换 refreshCharts dispose 后能按内容重画（A2UI 组件的 option
    // 是对象，不像旧围栏有 data-code 可取）
    container.__echartsOption = option
    const dark = isDarkTheme()
    const instance = echarts.init(container, null, { renderer: 'canvas' })
    const reduceMotion = document.documentElement.dataset.anim === 'low' || matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const appearance = dark ? darkChartOption(option) : { backgroundColor: 'transparent', ...option }
    if (reduceMotion) appearance.animation = false
    instance.setOption({
      ...safeChartOption(appearance),
      ...(option.baseOption ? { baseOption: safeChartOption(option.baseOption) } : {}),
      ...(Array.isArray(option.options) ? { options: option.options.map(safeChartOption) } : {}),
      ...(Array.isArray(option.media) ? { media: option.media.map((entry) => ({ ...entry, option: safeChartOption(entry?.option) })) } : {})
    })
    chartPool.set(container, instance)
    if (chartPool.size > CHART_POOL_MAX) {
      const oldest = chartPool.keys().next().value
      if (oldest && oldest !== container) {
        chartPool.get(oldest)?.dispose()
        chartPool.delete(oldest)
        if (oldest.isConnected) oldest.classList.add('dbai-chart-evicted')
      }
    }
  } catch (error) {
    if (!container.isConnected) return
    container.classList.add('dbai-chart-error')
    const message = pluginErrorMessage(error, '请检查下方图表配置，或让助手重新生成。')
    const source = JSON.stringify(option, null, 2) ?? ''
    container.innerHTML = `<div class="dbai-chart-error-card"><header><span class="dbai-chart-error-title">ECharts 渲染失败</span><button type="button" data-copy-chart-source>复制源码</button></header><pre>${esc(message)}</pre><pre class="dbai-chart-source">${esc(source)}</pre></div>`
    container.querySelector('[data-copy-chart-source]')?.addEventListener('click', async (event) => {
      const { clipboardWrite } = await import('../assistant.mjs')
      await clipboardWrite(source)
      event.currentTarget.textContent = '已复制'
    })
  }
}

export function disposeChart(container) {
  const instance = chartPool.get(container)
  if (instance) {
    instance.dispose()
    chartPool.delete(container)
  }
}

export function resizeChart(container) {
  chartPool.get(container)?.resize()
}

/** 主题切换后重画：echarts 按缓存的 option 重画（深浅色不同 option 包装），mermaid 按源码重画 */
export function refreshCharts(root = document) {
  for (const [container, instance] of chartPool) {
    if (!container.isConnected) { instance.dispose(); chartPool.delete(container); continue }
    instance.dispose()
    chartPool.delete(container)
    const option = container.__echartsOption
    if (option) void renderEChartOption(option, container)
  }
  root.querySelectorAll('.dbai-mermaid[data-code]').forEach((holder) => {
    holder.classList.remove('dbai-mermaid-done')
    void renderMermaid(holder.dataset.code, holder)
  })
}

/** 主题变化监听（panel 初始化时挂一次） */
export function watchThemeChanges(onChange) {
  const observer = new MutationObserver(() => onChange?.())
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme'] })
  return () => observer.disconnect()
}

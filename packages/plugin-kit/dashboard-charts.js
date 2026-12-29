/** 共用首页图形。纯展示结构可放大重排，读数和横轴始终来自同一组采样。 */
import { escapeHtml as esc } from './workbench.js'

const themeInk = 'var(--dash-accent)'
const DAY = 86400000
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const scaleNumber = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumSignificantDigits: 4 })
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const calendar = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })

function ink(value) {
  return /^(#[0-9a-f]{3,8}|var[(]--[a-z0-9_-]+[)]|[a-z]+)$/i.test(value || '') ? value : themeInk
}

function timeText(value, long) {
  if (!Number.isFinite(value)) return value || ''
  return (long ? calendar : clock).format(value)
}

function cursor(label, count) {
  return `role="slider" tabindex="0" aria-label="${esc(label)}" aria-valuemin="1" aria-valuemax="${count}" aria-valuenow="${count}"`
}

// 线在空值处分段，孤立点保留，基线包含零。不同指标由调用方按单位拆图。
function seriesPaths(values, xs, yFor, base, color) {
  const lines = [], fills = [], dots = []
  let start = 0, segment = ''
  function finish(end) {
    if (!segment) return
    if (start === end) dots.push(segment + 'h0.1')
    else {
      lines.push(segment)
      fills.push(`${segment}V${base}H${xs[start]}Z`)
    }
    segment = ''
  }
  values.forEach((value, i) => {
    if (!Number.isFinite(value)) { finish(i - 1); return }
    if (!segment) start = i
    segment += `${segment ? 'L' : 'M'}${xs[i]},${yFor(value)}`
  })
  finish(values.length - 1)
  // 最后一个点和孤立样本在窄卡与放大图里保持相同的可见大小。
  const last = values.length - 1
  if (Number.isFinite(values[last]) && Number.isFinite(values[last - 1])) {
    dots.push(`M${xs[last]},${yFor(values[last])}h0.1`)
  }
  return `<path class="dash-area" fill="${color}" d="${fills.join('')}"/>
    <g fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">
      <path stroke-width="2" vector-effect="non-scaling-stroke" d="${lines.join('')}"/>
      <path stroke-width="11" stroke-opacity=".16" vector-effect="non-scaling-stroke" d="${dots.join('')}"/>
      <path stroke-width="5" vector-effect="non-scaling-stroke" d="${dots.join('')}"/>
    </g>`
}

// 采样可能不等间距。刻度与数据点共用坐标，断档附近没有读数就略过刻度。
function timeAxis(xs, times, long) {
  if (!times.length) return ''
  const ticks = []
  for (const target of [0, 150, 300, 450, 600]) {
    const index = xs.reduce((best, x, i) => Math.abs(x - target) < Math.abs(xs[best] - target) ? i : best, 0)
    if (Math.abs(xs[index] - target) > 48) continue
    const label = timeText(times[index], long)
    const position = target === 0 ? 'start' : target === 600 ? 'end' : 'middle'
    ticks.push(`<span data-edge="${position}" class="${target % 300 ? 'dash-extra-tick' : ''}" style="left:${xs[index] / 6}%">${esc(label)}</span>`)
  }
  return `<div class="dash-axis" aria-hidden="true">${ticks.join('')}</div>`
}

export function trendChart(series, { times = [], height = 124, label = '趋势' } = {}) {
  const raw = series.flatMap(line => line.values).filter(Number.isFinite)
  if (!raw.length) return '<div class="dash-no-samples">暂无采样</div>'
  const count = Math.max(...series.map(line => line.values.length))
  const low = Math.min(0, ...raw), high = Math.max(0, ...raw)
  const yFor = value => Math.round((5 + (height - 10) * (1 - (value - low) / (high - low || 1))) * 100) / 100
  const span = times[count - 1] - times[0]
  const temporal = span > 0 && times.length === count && times.every((time, i) => Number.isFinite(time) && (!i || time >= times[i - 1]))
  const xs = Array.from({ length: count }, (_, i) => {
    if (count === 1) return 300
    const fraction = temporal ? (times[i] - times[0]) / span : i / (count - 1)
    return Math.round(fraction * 6000) / 10
  })
  const paths = series.map(line => seriesPaths(line.values, xs, yFor, yFor(0), ink(line.color)))
  const ticks = high === low ? [low] : [0, 1, 2, 3, 4].map(i => low + (high - low) * i / 4)
  const grid = ticks.map(n => 'M0 ' + yFor(n) + 'H600').join('')
  const scale = ticks.map(n => `<span style="top:${100 * yFor(n) / height}%">${scaleNumber.format(n)}</span>`).join('')
  const readings = xs.map((_, i) => {
    const values = series.map(({ values, label, unit }) => {
      const text = Number.isFinite(values[i]) ? [number.format(values[i]), unit?.trim()].filter(Boolean).join(' ') : '暂无数据'
      return [label, text].filter(Boolean).join(' ')
    })
    return [timeText(times[i], span >= DAY), ...values].filter(Boolean).join(' · ')
  })
  return `<div class="dash-trend" style="--dash-plot-height:${Number(height)}px" ${cursor(label, count)}
    data-dash-readings="${esc(JSON.stringify(readings))}" data-dash-x="${xs.join(',')}" aria-valuetext="${esc(readings.at(-1))}">
    <svg aria-hidden="true" viewBox="0 0 600 ${Number(height)}" preserveAspectRatio="none">
      <path stroke="var(--dash-line)" stroke-width="1" vector-effect="non-scaling-stroke" d="${grid}"/>
      ${paths.join('')}
    </svg>
    <div class="dash-scale" aria-hidden="true">${scale}</div>
    ${timeAxis(xs, times, span >= DAY)}
    <span class="dash-cursor" hidden></span><output class="dash-readout" hidden></output>
  </div>`
}

export function heatmap(cells, { columns = 24, label = '活跃度' } = {}) {
  if (!cells.length) return '<div class="dash-no-samples">暂无记录</div>'
  const max = Math.max(1, ...cells.map(cell => cell.value).filter(Number.isFinite))
  const blocks = cells.map(cell => {
    const intensity = Number.isFinite(cell.value) ? Math.round(8 + 92 * Math.sqrt(Math.max(0, cell.value) / max)) : 0
    return `<i data-dash-cell="${esc(cell.label)}" ${intensity ? '' : 'data-missing'} style="--dash-density:${intensity}%"></i>`
  })
  return `<div class="dash-heatmap" style="--dash-columns:${Number(columns)}" ${cursor(label, cells.length)}
    aria-valuetext="${esc(cells.at(-1).label)}">${blocks.join('')}<output class="dash-readout" hidden></output></div>`
}

export function gauge(value, { label = '', size = 76, color = themeInk, text } = {}) {
  const valid = Number.isFinite(value)
  const pct = valid ? Math.min(100, Math.max(0, value)) : 0
  const title = text ?? (valid ? Math.round(value) + '%' : '—')
  return `<div class="dash-gauge" style="--dash-size:${Number(size)}px;--dash-ink:${ink(color)}">
    <div><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34"/>
      <circle cx="40" cy="40" r="34" pathLength="100" stroke-dasharray="${pct} 100" transform="rotate(-90 40 40)"/></svg>
      <strong>${esc(title)}</strong></div>${label ? `<span>${esc(label)}</span>` : ''}
  </div>`
}

function reveal(node, position) {
  const i = Math.min(Number(node.getAttribute('aria-valuemax')), Math.max(1, position)) - 1
  const cursor = node.querySelector('.dash-cursor')
  let text, fraction
  if (cursor) {
    text = JSON.parse(node.dataset.dashReadings)[i]
    fraction = Number(node.dataset.dashX.split(',')[i]) / 600
    cursor.style.left = fraction * 100 + '%'
    cursor.hidden = false
  } else {
    const cell = node.children[i]
    text = cell.dataset.dashCell
    node.querySelector('.is-reading')?.classList.remove('is-reading')
    cell.classList.add('is-reading')
    fraction = (cell.offsetLeft + cell.offsetWidth / 2) / node.clientWidth
  }
  node.setAttribute('aria-valuenow', i + 1)
  node.setAttribute('aria-valuetext', text)
  const tip = node.querySelector('.dash-readout')
  tip.textContent = text
  tip.hidden = false
  tip.style.left = Math.max(0, Math.min(node.clientWidth - tip.offsetWidth, fraction * node.clientWidth - tip.offsetWidth / 2)) + 'px'
}

/** 只在稳定的卡片容器上监听。鼠标和键盘均可取到同一条真实记录。 */
export function bindReadings(root, signal) {
  const find = event => event.target.closest?.('.dash-trend, .dash-heatmap')
  function point(event) {
    const node = find(event)
    if (!node) return
    if (node.dataset.dashX) {
      const rect = node.getBoundingClientRect()
      const x = (event.clientX - rect.left) / rect.width * 600
      const xs = node.dataset.dashX.split(',')
      const i = xs.reduce((best, point, index) => Math.abs(point - x) < Math.abs(xs[best] - x) ? index : best, 0)
      if (node.querySelector('.dash-readout').hidden || node.getAttribute('aria-valuenow') !== String(i + 1)) reveal(node, i + 1)
    } else if (event.target.hasAttribute('data-dash-cell')) {
      reveal(node, Array.prototype.indexOf.call(node.children, event.target) + 1)
    }
  }
  root.addEventListener('pointermove', point, { signal })
  root.addEventListener('pointerover', point, { signal })
  root.addEventListener('focusin', event => {
    const node = find(event)
    if (node) reveal(node, Number(node.getAttribute('aria-valuenow')))
  }, { signal })
  root.addEventListener('keydown', event => {
    const node = find(event)
    if (!node) return
    const i = Number(node.getAttribute('aria-valuenow'))
    const step = Number(node.style.getPropertyValue('--dash-columns')) || 1
    const target = { Home: 1, End: Infinity, ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - step, ArrowDown: i + step }[event.key]
    if (typeof target !== 'number') return
    event.preventDefault()
    event.stopPropagation()
    reveal(node, target)
  }, { signal })
  function hide(event) {
    const node = find(event)
    if (!node || node.contains(event.relatedTarget)) return
    if (event.type === 'pointerout' && node.matches(':focus-visible')) return
    node.querySelector('.dash-readout').hidden = true
    const cursor = node.querySelector('.dash-cursor')
    if (cursor) cursor.hidden = true
    node.querySelector('.is-reading')?.classList.remove('is-reading')
  }
  root.addEventListener('pointerout', hide, { signal })
  root.addEventListener('focusout', hide, { signal })
}

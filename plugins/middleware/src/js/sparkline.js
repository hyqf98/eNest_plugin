/**
 * sparkline.js — 指标卡的流体折线图：纯 SVG、无依赖。
 * Catmull-Rom 样条转三次贝塞尔，折线变成平滑曲线且严格经过每个采样点；
 * 曲线下方铺渐变填充，末点静态标记最新采样。
 * 只负责把一组数值画成 SVG 片段，不管采样和 DOM：
 * 没有有效点不出图；只有 1 个点时只画末点（两点才能连线）；2 个点起画线。
 * 做法与数据库插件性能面板的 sparkline 同源，这里是中间件自己的一份。
 */

let chartId = 0
const TENSION = 0.18
const WIDTH = 160
const HEIGHT = 40
const PAD = { top: 6, right: 6, bottom: 4, left: 4 }
const f = n => n.toFixed(2)

/** 柱图以零为基准，按采样顺序排列，单个采样仍有可辨识的宽度。 */
export function sampleBars(values) {
  const points = values.map(Number).filter(Number.isFinite)
  if (!points.length) return ''
  const min = Math.min(0, ...points)
  const max = Math.max(0, ...points)
  const scale = (HEIGHT - PAD.top - PAD.bottom) / (max - min || 1)
  const zero = HEIGHT - PAD.bottom + min * scale
  const step = (WIDTH - PAD.left - PAD.right) / Math.max(8, points.length)
  const bars = points.map((value, index) => {
    const x = WIDTH - PAD.right - step * (points.length - index)
    const y = zero - Math.max(0, value * scale)
    const height = Math.max(1, Math.abs(value * scale))
    return `<rect x="${f(x)}" y="${f(y)}" width="${f(step * .74)}" height="${f(height)}" rx="1"/>`
  })
  return `<svg class="mw-spark mw-sample-bars" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" aria-hidden="true">${bars.join('')}</svg>`
}

/** Catmull-Rom 转三次贝塞尔 */
function smoothPath(points) {
  if (points.length < 2) return ''
  if (points.length === 2) return `M${f(points[0].x)},${f(points[0].y)} L${f(points[1].x)},${f(points[1].y)}`
  let d = `M${f(points[0].x)},${f(points[0].y)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)]
    const c1x = p1.x + (p2.x - p0.x) * TENSION, c1y = p1.y + (p2.y - p0.y) * TENSION
    const c2x = p2.x - (p3.x - p1.x) * TENSION, c2y = p2.y - (p3.y - p1.y) * TENSION
    d += ` C${f(c1x)},${f(c1y)} ${f(c2x)},${f(c2y)} ${f(p2.x)},${f(p2.y)}`
  }
  return d
}

/**
 * 画一条曲线。
 * @param {number[]} values 采样值（旧的在前）；非数字会被跳过
 * @param {{ color?: string, id?: string }} [options] color 是线与填充的颜色；id 用来给渐变起唯一名字（同页多张图不能重名）
 * @returns {string} SVG 片段；没有有效点返回空串
 */
export function sparkline(values, { color = 'var(--mw-accent)', id = 'spark-' + ++chartId } = {}) {
  const pts = (values ?? []).map(Number).filter(Number.isFinite)
  if (!pts.length) return ''
  const w = WIDTH - PAD.left - PAD.right, h = HEIGHT - PAD.top - PAD.bottom
  const min = Math.min(0, ...pts)
  const max = Math.max(0, ...pts)
  const yAt = v => PAD.top + h - (v - min) / (max - min || 1) * h
  const n = Math.max(2, pts.length)
  const xAt = i => PAD.left + i / (n - 1) * w
  const points = pts.map((v, i) => ({ x: xAt(i), y: yAt(v) }))
  const first = points[0], last = points[points.length - 1]
  const base = yAt(0)
  const dot = `<circle class="mw-spark-pulse" cx="${f(last.x)}" cy="${f(last.y)}" r="3.5" fill="${color}" opacity=".4"/>` +
    `<circle class="mw-spark-dot" cx="${f(last.x)}" cy="${f(last.y)}" r="2.6" fill="${color}" stroke="#fff" stroke-width="1.2"/>`
  if (pts.length === 1) {
    // 只有一个点时画在右端
    const single = { x: PAD.left + w, y: yAt(pts[0]) }
    const dot = `<circle class="mw-spark-pulse" cx="${f(single.x)}" cy="${f(single.y)}" r="3.5" fill="${color}" opacity=".4"/>` +
      `<circle class="mw-spark-dot" cx="${f(single.x)}" cy="${f(single.y)}" r="2.6" fill="${color}" stroke="#fff" stroke-width="1.2"/>`
    return `<svg class="mw-spark is-single" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" aria-hidden="true">${dot}</svg>`
  }
  const d = smoothPath(points)
  // 渐变的 id 不能以数字开头，也不能带空格；颜色里的 # 换掉后只留字母数字
  const gid = `mw-${id}-fill`.replace(/[^a-zA-Z0-9_-]/g, '')
  return `<svg class="mw-spark" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="none" aria-hidden="true">` +
    `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".26"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>` +
    `<path class="mw-spark-fill" d="${d} L${f(last.x)},${f(base)} L${f(first.x)},${f(base)} Z" fill="url(#${gid})"/>` +
    `<path class="mw-spark-soft" d="${d}" fill="none" stroke="${color}" stroke-width="4.5" stroke-opacity=".18" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
    `<path class="mw-spark-line" d="${d}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
    `${dot}</svg>`
}

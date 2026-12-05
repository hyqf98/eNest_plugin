/**
 * color.js —— 颜色表示的纯函数层，不依赖宿主、不读写存储。
 * 界面、导出、MCP 处理器共用同一套换算，避免三处各写一份在不同精度下算出不同结果。
 */

/** 解析 #rgb / #rrggbb / #rrggbbaa，失败返回 null。 */
export function parseHex(value) {
  const text = String(value ?? '').trim().toLowerCase()
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)
  if (!match) return null
  let hex = match[1]
  if (hex.length === 3) hex = [...hex].map(char => char + char).join('')
  const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
    a: alpha
  }
}

/** 接受 hex、rgb()/rgba()、hsl()/hsla()，统一转成 { r, g, b, a }。 */
export function parseColor(value) {
  const text = String(value ?? '').trim()
  const fromHex = parseHex(text)
  if (fromHex) return fromHex
  const rgb = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i.exec(text)
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : parseAlpha(rgb[4])
    return { r: clampByte(Number(rgb[1])), g: clampByte(Number(rgb[2])), b: clampByte(Number(rgb[3])), a: alpha }
  }
  const hsl = /^hsla?\(\s*([-\d.]+)(?:deg)?\s*[, ]\s*([\d.]+)%\s*[, ]\s*([\d.]+)%\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i.exec(text)
  if (hsl) {
    const { r, g, b } = hslToRgb(Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100)
    return { r, g, b, a: hsl[4] === undefined ? 1 : parseAlpha(hsl[4]) }
  }
  return null
}

function parseAlpha(raw) {
  const text = String(raw)
  const value = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text)
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1
}

const clampByte = value => Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 0)))

export function toHex({ r, g, b }, { withAlpha = false, alpha } = {}) {
  const hex = [r, g, b].map(channel => clampByte(channel).toString(16).padStart(2, '0')).join('')
  const a = alpha ?? undefined
  return withAlpha && a !== undefined && a < 1 ? `#${hex}${clampByte(a * 255).toString(16).padStart(2, '0')}` : `#${hex}`
}

export function rgbToHsl({ r, g, b }) {
  const rn = r / 255, gn = g / 255, bn = b / 255
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return { h: 0, s: 0, l }
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
  else if (max === gn) h = ((bn - rn) / d + 2) / 6
  else h = ((rn - gn) / d + 4) / 6
  return { h: h * 360, s, l }
}

export function hslToRgb(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360
  const sat = Math.max(0, Math.min(1, s))
  const light = Math.max(0, Math.min(1, l))
  if (sat === 0) {
    const value = clampByte(light * 255)
    return { r: value, g: value, b: value }
  }
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat
  const p = 2 * light - q
  const channel = t => {
    let temp = t
    if (temp < 0) temp += 1
    if (temp > 1) temp -= 1
    if (temp < 1 / 6) return p + (q - p) * 6 * temp
    if (temp < 1 / 2) return q
    if (temp < 2 / 3) return p + (q - p) * (2 / 3 - temp) * 6
    return p
  }
  return { r: clampByte(channel(hue + 1 / 3) * 255), g: clampByte(channel(hue) * 255), b: clampByte(channel(hue - 1 / 3) * 255) }
}

export function toHslString(rgb, withAlpha = false) {
  const { h, s, l } = rgbToHsl(rgb)
  const part = `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`
  return withAlpha && rgb.a < 1 ? `hsl(${part} / ${Number(rgb.a.toFixed(3))})` : `hsl(${part})`
}

export function toRgbString(rgb, withAlpha = false) {
  return withAlpha && rgb.a < 1
    ? `rgb(${rgb.r} ${rgb.g} ${rgb.b} / ${Number(rgb.a.toFixed(3))})`
    : `rgb(${rgb.r} ${rgb.g} ${rgb.b})`
}

/** OKLCH（CSS Color 4）：用极简实现给出可直接黏贴的数值，不追求感知色域映射。 */
export function toOklch(rgb) {
  const linear = channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const r = linear(rgb.r), g = linear(rgb.g), b = linear(rgb.b)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const okL = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const okA = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const okB = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const chroma = Math.sqrt(okA * okA + okB * okB)
  const hue = (Math.atan2(okB, okA) * 180) / Math.PI
  return {
    l: Number(okL.toFixed(4)),
    c: Number(chroma.toFixed(4)),
    h: Number((hue < 0 ? hue + 360 : hue).toFixed(2))
  }
}

export function toOklchString(rgb) {
  const { l, c, h } = toOklch(rgb)
  return `oklch(${(l * 100).toFixed(2)}% ${c.toFixed(4)} ${h.toFixed(2)})`
}

/** WCAG 2.1 相对亮度。 */
export function relativeLuminance(rgb) {
  const channel = value => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b)
}

/** WCAG 对比度：分母加 0.05 避免零亮度的极端值。 */
export function contrastRatio(foreground, background) {
  const front = parseColor(foreground), back = parseColor(background)
  if (!front || !back) return null
  const a = relativeLuminance(front), b = relativeLuminance(back)
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  return {
    ratio: Number(ratio.toFixed(2)),
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaaNormal: ratio >= 7,
    aaaLarge: ratio >= 4.5
  }
}

/** 与给定底色的最佳前景色（黑白中选对比度更高的那个）。 */
export function readableTextColor(background) {
  const back = parseColor(background)
  if (!back) return '#000000'
  const white = contrastRatio('#ffffff', background)
  const black = contrastRatio('#000000', background)
  return (white?.ratio ?? 0) >= (black?.ratio ?? 0) ? '#ffffff' : '#000000'
}

/**
 * 和谐色：互补、分裂互补、三角、类似、明度阶。
 *
 * 无彩色（白、黑、灰）没有色相，旋转色相只会得到同一个灰，结果毫无用处。
 * 这类颜色改用一个固定的暖色相并补上中等饱和度，让它也能得到可用的搭配；
 * 有彩色保持原色相与饱和度，只按和谐规则旋转。
 */
export function harmony(value) {
  const rgb = parseColor(value)
  if (!rgb) return null
  const { h, s, l } = rgbToHsl(rgb)
  const achromatic = s < 0.05
  // 无彩色取 30°（暖橙）作基准：与任何灰阶搭配都不突兀，也和壳的铜橙强调色同向。
  const baseHue = achromatic ? 30 : h
  const baseSat = achromatic ? 0.55 : s
  /*
   * 纯白与纯黑的明度处在 HSL 两端，直接加饱和度会被通道截断，转一圈又回到白或黑。
   * 无彩色一律把明度拉回中间档再生成，基准色块才真的带颜色；有彩色保留原明度。
   */
  const baseLight = achromatic ? Math.min(0.7, Math.max(0.3, l)) : l
  const spin = (offset, sat = baseSat, light = baseLight) => toHex(hslToRgb(baseHue + offset, sat, light))
  const base = achromatic ? spin(0) : toHex(rgb)
  /*
   * 明度阶：固定色相与饱和度，只改明度，五档从浅到深。
   * 以基准明度为中心、每档 0.16 的等差展开；整段超出 0.08–0.92 时整体平移进来，
   * 而不是逐档钳制——逐档钳制会让很暗或很亮的颜色两端出现重复档。
   */
  const steps = [2, 1, 0, -1, -2]
  const span = 0.16
  let lights = steps.map(step => baseLight + step * span)
  const high = Math.max(...lights), low = Math.min(...lights)
  if (high > 0.92) lights = lights.map(light => light - (high - 0.92))
  else if (low < 0.08) lights = lights.map(light => light + (0.08 - low))
  const scale = lights.map(light => toHex(hslToRgb(baseHue, baseSat, light)))
  return {
    base,
    achromatic,
    complementary: [base, spin(180)],
    splitComplementary: [base, spin(150), spin(210)],
    triadic: [base, spin(120), spin(240)],
    analogous: [spin(-30), base, spin(30)],
    scale
  }
}

/** 色彩和谐程度的粗略判断，用于在详情里提示“这组配色偏类似/偏对比”。 */
export function describePalette(colors) {
  const parsed = colors.map(parseColor).filter(Boolean)
  if (parsed.length < 2) return { label: '单色', hueSpread: 0 }
  const hues = parsed.map(rgb => rgbToHsl(rgb).h)
  const gaps = hues
    .flatMap((hue, index) => hues.slice(index + 1).map(other => Math.abs(hue - other)))
    .map(gap => Math.min(gap, 360 - gap))
  const spread = Math.round(Math.max(...gaps))
  const label = spread < 30 ? '类似色' : spread < 90 ? '邻近对比' : spread < 150 ? '对比色' : '互补色'
  return { label, hueSpread: spread }
}

/** 色盲模拟：LMS 空间近似矩阵，覆盖三种常见类型，用于检查配色可读性。 */
const BLIND_MATRIX = {
  protanopia: [[0.567, 0.433, 0], [0.558, 0.442, 0], [0, 0.242, 0.758]],
  deuteranopia: [[0.625, 0.375, 0], [0.7, 0.3, 0], [0, 0.3, 0.7]],
  tritanopia: [[0.95, 0.05, 0], [0, 0.433, 0.567], [0, 0.475, 0.525]]
}

export function simulateColorBlindness(value, type) {
  const matrix = BLIND_MATRIX[type]
  const rgb = parseColor(value)
  if (!matrix || !rgb) return null
  const channels = [rgb.r, rgb.g, rgb.b]
  const out = matrix.map(row => row.reduce((sum, factor, index) => sum + factor * channels[index], 0))
  return toHex({ r: out[0], g: out[1], b: out[2] })
}

export const COLOR_BLIND_TYPES = [
  { value: 'protanopia', label: '红色盲' },
  { value: 'deuteranopia', label: '绿色盲' },
  { value: 'tritanopia', label: '蓝色盲' }
]

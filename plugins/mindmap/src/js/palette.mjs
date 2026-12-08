/**
 * palette.mjs —— 分支配色：从壳的强调色派生八个分支色
 * 一级分支的颜色不是固定色板，而是把壳当前的强调色当第 0 个，其余七个在色环上
 * 转不同角度得到。这样换主题、换强调色时导图跟着变，不会出现壳是铜橙、导图是蓝色。
 * 转完色相后把明度与饱和度拉回统一区间：直接旋转色相会让黄色显亮、蓝色显暗，
 * 连线在背景上轻重不一。明度用 OKLCH（感知均匀的色空间），拉平后八个颜色一样重。
 */

/* ---------- 颜色解析与格式化 ---------- */

export function parseHex(input) {
  const text = String(input ?? '').trim().replace(/^#/, '')
  const full = text.length === 3 ? text.split('').map(ch => ch + ch).join('') : text
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null
  const value = parseInt(full, 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

export const toHex = ({ r, g, b }) => '#' + [r, g, b].map(channel => Math.round(Math.max(0, Math.min(255, channel))).toString(16).padStart(2, '0')).join('')

/**
 * 从 CSS 颜色字符串解析出 RGB：支持 #hex、rgb()、rgba()、hsl()、hsla()。
 * 函数式写法里空格与逗号分隔都认，分量可以带百分号（rgb 的百分数按 255 换算，
 * hsl 的饱和度与明度本来就是百分数）。解析不了返回 null。
 */
export function parseColor(input) {
  const text = String(input ?? '').trim()
  const hex = parseHex(text)
  if (hex) return hex
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/i.exec(text)
  if (!fn) return null
  const tokens = fn[2].split(/[\s,\/]+/).filter(Boolean)
  const value = (token, percentScale) => {
    if (!token) return NaN
    if (token.endsWith('%')) return (parseFloat(token) / 100) * percentScale
    return Number(token)
  }
  if (fn[1].toLowerCase().startsWith('rgb')) {
    const [r, g, b] = tokens.slice(0, 3).map(token => value(token, 255))
    if ([r, g, b].some(Number.isNaN)) return null
    return { r, g, b }
  }
  // hsl：色相是角度（可带 deg），饱和度与明度是 0–100。
  const h = parseFloat(tokens[0])
  const s = value(tokens[1], 100)
  const l = value(tokens[2], 100)
  if ([h, s, l].some(Number.isNaN)) return null
  return hslToRgb(((h % 360) + 360) % 360, Math.max(0, Math.min(100, s)) / 100, Math.max(0, Math.min(100, l)) / 100)
}

export function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 }
}

/* ---------- sRGB ↔ OKLCH（Björn Ottosson 的公开公式） ---------- */

const srgbToLinear = channel => {
  const v = channel / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const linearToSrgb = channel => {
  const v = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055
  return v * 255
}

export function rgbToOklch({ r, g, b }) {
  const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b)
  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s)
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  const C = Math.hypot(A, B)
  let H = (Math.atan2(B, A) * 180) / Math.PI
  if (H < 0) H += 360
  return { L, C, H }
}

export function oklchToRgb({ L, C, H }) {
  const a = C * Math.cos((H * Math.PI) / 180)
  const b = C * Math.sin((H * Math.PI) / 180)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3
  const linear = {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  }
  return { r: linearToSrgb(linear.r), g: linearToSrgb(linear.g), b: linearToSrgb(linear.b) }
}

/* ---------- 分支色派生 ---------- */

export const BRANCH_COUNT = 8

/* 明度落点：浅色背景上分支色要够深才看得清，深色背景上要够亮。
   饱和度上限随明度给：明度越极端，能到的饱和度越低，超出会变成脏色。 */
const LIGHT_TARGET = { L: 0.52, C: 0.15 }
const DARK_TARGET = { L: 0.72, C: 0.13 }

/** 把一个 OKLCH 颜色夹回 sRGB 可表示的范围内：超界就先降饱和度，仍超界再调明度。 */
function intoGamut(L, C, H) {
  const inside = (l, c) => {
    const { r, g, b } = oklchToRgb({ L: l, C: c, H })
    // 留一点余量，避免四舍五入后越界。
    return [r, g, b].every(channel => channel >= -0.5 && channel <= 255.5)
  }
  if (inside(L, C)) return { L, C, H }
  let lo = 0, hi = C
  // 二分求该明度下不越界的最大饱和度。
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2
    if (inside(L, mid)) lo = mid
    else hi = mid
  }
  return { L, C: lo, H }
}

/**
 * 由强调色派生分支色。
 * 色相按黄金角（约 137.5°）递进：相邻分支色相隔得开，前几个也不会撞在一起，
 * 比平均分 45° 更容易分清。第 0 个尽量贴近强调色本身的色相。
 * @param accent  任意可解析的 CSS 颜色；解析不了时用 fallback。
 * @param dark    是否深色模式。
 */
export function deriveBranchColors(accent, { dark = false, fallback = dark ? '#e98654' : '#bd542b', count = BRANCH_COUNT } = {}) {
  const rgb = parseColor(accent) || parseColor(fallback) || parseHex('#bd542b')
  const base = rgbToOklch(rgb)
  const target = dark ? DARK_TARGET : LIGHT_TARGET
  const out = []
  for (let i = 0; i < count; i += 1) {
    const H = (base.H + i * 137.508) % 360
    out.push(toHex(oklchToRgb(intoGamut(target.L, target.C, H))))
  }
  return out
}

/**
 * 根节点实心色块用的颜色：沿用第 0 个分支色的色相与饱和度，但明度单独定。
 * 深色模式下分支色偏亮（0.72），白字在上面只有 2.4–2.6 的对比度，只能配黑字，
 * 而深色主题里一块纯黑文字很突兀。把根色块的明度沉到 0.52，白字对比度是 5.1–5.9，
 * 根节点成了整张图里最沉的一块锚点，层次也更清楚。
 * 明度取值依据：扫描 0.44–0.72 四个典型色相，0.56 时青色只有 4.4，0.52 全部达标。
 */
export const ROOT_LIGHTNESS = { light: 0.46, dark: 0.52 }

export function deriveRootColor(accent, { dark = false, fallback = dark ? '#e98654' : '#bd542b' } = {}) {
  const rgb = parseColor(accent) || parseColor(fallback) || parseHex('#bd542b')
  const base = rgbToOklch(rgb)
  return toHex(oklchToRgb(intoGamut(ROOT_LIGHTNESS[dark ? 'dark' : 'light'], Math.min(base.C, 0.15), base.H)))
}

/* ---------- 与背景混合、透明度 ---------- */

/** 两个 RGB 颜色按比例混合，t 为 0 取 a、为 1 取 b。 */
export function mixRgb(a, b, t) {
  const k = Math.max(0, Math.min(1, t))
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k }
}

/** 相对亮度（WCAG 定义），用于判断对比度。 */
export function relativeLuminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map(srgbToLinear)
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

export function contrastRatio(a, b) {
  const la = relativeLuminance(a), lb = relativeLuminance(b)
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

const INK_LIGHT = { r: 255, g: 255, b: 255 }
const INK_DARK = { r: 0, g: 0, b: 0 }

/**
 * 给定底色上该用深色字还是浅色字：两种墨色各算一次对比度，取大的那个。
 * 不用「亮度超过某个阈值」的固定分界：中等亮度的底色上深字浅字都别扭，
 * 固定阈值的最差对比度只有 2.0–3.0；按对比度取大的最差是 4.61:1（灰阶 117 处），
 * 这已经是黑白两种墨色能做到的极限。墨色只用在实心色块的文字上，不铺大面积。
 */
export function inkOn(background) {
  return contrastRatio(INK_DARK, background) >= contrastRatio(INK_LIGHT, background) ? INK_DARK : INK_LIGHT
}

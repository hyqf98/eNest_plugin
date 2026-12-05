/**
 * services/color.js — 连接颜色的纯计算：#hex 规范化、HSV ↔ hex、预设色卡
 *
 * 无 DOM。色轮用 HSV 圆盘（色相=角度，饱和度=半径）+ 明度滑杆，这里是它的数学部分。
 */

/** 连接表单颜色面板的预设色卡 */
export const COLOR_SWATCHES = [
  '#5b8cff', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7',
  '#ec4899', '#f43f5e', '#ef4444', '#f97316', '#f59e0b',
  '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4',
  '#64748b',
]

/** 接受 #rgb / #rrggbb，规整为小写 #rrggbb；其他一律返回空串 */
export function normalizeHexColor(hex) {
  const v = String(hex || '').trim()
  if (!v) return ''
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(v)) {
    return ('#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase()
  }
  return ''
}

/** HSV (h: 0-360, s/v: 0-1) → #rrggbb */
export function hsvToHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
    return Math.round(value * 255).toString(16).padStart(2, '0')
  }
  return '#' + f(5) + f(3) + f(1)
}

/** #rrggbb → { h, s, v }；非法输入返回 null */
export function hexToHsv(hex) {
  const norm = normalizeHexColor(hex)
  if (!norm) return null
  const r = parseInt(norm.slice(1, 3), 16) / 255, g = parseInt(norm.slice(3, 5), 16) / 255, b = parseInt(norm.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let h = 0
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6)
    else if (max === g) h = 60 * ((b - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  return { h: (h + 360) % 360, s: max ? d / max : 0, v: max }
}

/**
 * exporter.js —— 把一张色卡导成可在项目里直接用的文本与图片。
 *
 * 文本导出走宿主保存对话框（shell.saveTextFile）；PNG 由页面内 canvas 画出色条后
 * 转成 dataURL，交给 shell.saveFile。两条路径都需要用户经原生确认选择目标，
 * 这里不拼路径，也不写插件私有目录以外的位置。
 * 导出内容不依赖任何外部站点：Markdown 的色块用行内 HTML 自带背景色，离线打开也完整。
 */
import { toHex, parseColor, readableTextColor } from './color.js'
import { cardFileName, cardTitle } from './title.js'

/**
 * CSS 变量名的前缀：只保留 ASCII 字母数字，中文名会得到空串。
 * 只有编号的卡（如 No.17949）用编号做前缀没有意义，改成「分类 ID-编号」，
 * 例如 classic-17949，比回退成 palette 更能说明来源；非法字符开头时补前缀，保证是合法的自定义属性名。
 */
function cssPrefix(card) {
  const fromName = /^No\.\d+$/.test(String(card.name ?? '')) ? '' : String(card.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const fallback = [card.category, card.no].filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9-]/g, '')
  const prefix = fromName || fallback || 'palette'
  return /^[a-z]/.test(prefix) ? prefix : `c-${prefix}`
}

/** CSS 变量块：多色按位置编号，单色与渐变不加后缀。色值用小写，是样式表的通行写法。 */
export function toCss(card) {
  const prefix = cssPrefix(card)
  const head = `/* ${cardTitle(card)} · 来自 eNest 配色卡 */`
  if (card.kind === 'gradient') {
    return [
      head,
      `--${prefix}-gradient: ${card.gradient.replace(/^background:\s*/, '')};`,
      ...card.colors.slice(0, 2).map((color, index) => `--${prefix}-${index + 1}: ${color.toLowerCase()};`)
    ].join('\n')
  }
  const lines = card.colors.map((color, index) => {
    const suffix = card.colors.length > 1 ? `-${index + 1}` : ''
    return `  --${prefix}${suffix}: ${color.toLowerCase()};`
  })
  return [head, ':root {', ...lines, '}'].join('\n')
}

export function toJson(card) {
  return JSON.stringify({
    title: cardTitle(card),
    id: card.id,
    category: card.category,
    kind: card.kind,
    colors: card.colors,
    ...(card.gradient ? { gradient: card.gradient.replace(/^background:\s*/, '') } : {})
  }, null, 2)
}

/** Markdown：表格列出每个色值，再用行内 HTML 画一条真实色带，离线可读、不请求外部图片。 */
export function toMarkdown(card) {
  const rows = card.colors.map((color, index) => `| ${index + 1} | \`${color.toUpperCase()}\` | <span style="display:inline-block;width:44px;height:16px;border-radius:3px;border:1px solid rgba(0,0,0,.12);background:${color}"></span> |`)
  const bands = card.colors
    .map(color => `<span style="display:inline-block;width:36px;height:36px;background:${color}"></span>`)
    .join('')
  return [
    `## ${cardTitle(card)}`,
    '',
    `<div style="display:inline-flex;overflow:hidden;border-radius:6px;border:1px solid rgba(0,0,0,.12)">${bands}</div>`,
    '',
    '| # | 色值 | 色块 |',
    '| --- | --- | --- |',
    ...rows,
    ''
  ].join('\n')
}

/**
 * 画一张 1200×420 的色条图：每色等宽竖条，色值写在条内，按对比度自动选黑或白文字。
 * 色数很多时（品牌卡可达 20 色）色值会挤，此时只在能放下的条里写，其余留空。
 * 返回 PNG dataURL；调用方负责把它交给保存对话框。
 */
export function renderPalettePng(card, { width = 1200, height = 420 } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('当前环境无法绘制图片')
  const count = Math.max(1, card.colors.length)
  const bandWidth = width / count
  const fontSize = Math.max(12, Math.min(34, Math.floor(bandWidth / 5.2)))
  card.colors.forEach((color, index) => {
    const x = Math.round(index * bandWidth)
    const w = Math.round((index + 1) * bandWidth) - x
    const parsed = parseColor(color) ?? { r: 255, g: 255, b: 255 }
    ctx.fillStyle = toHex(parsed)
    ctx.fillRect(x, 0, w, height)
    ctx.fillStyle = readableTextColor(color)
    ctx.font = `600 ${fontSize}px -apple-system, "PingFang SC", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const label = color.toUpperCase()
    // 条宽放不下完整色值就不写，避免字被相邻色条切断。
    if (ctx.measureText(label).width <= w - 8) ctx.fillText(label, x + w / 2, height * 0.62)
  })
  const title = cardTitle(card)
  ctx.font = '600 28px -apple-system, "PingFang SC", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  const metrics = ctx.measureText(title)
  // 浅色底托配深色字：色条颜色不可预知，底托必须自己保证标题可读。
  // 宽度多留 8px：measureText 与实际绘制之间有亚像素偏差，贴着量会切掉末笔。
  ctx.fillStyle = 'rgba(255,255,255,0.92)'
  ctx.fillRect(24, height - 66, metrics.width + 40, 42)
  ctx.fillStyle = '#1b1b1b'
  ctx.fillText(title, 40, height - 54)
  return canvas.toDataURL('image/png')
}

/** 导出文件名的主干：由卡片标题派生，去掉文件系统不允许的字符。 */
export function exportBaseName(card) {
  return cardFileName(card)
}

/** 统一的保存入口：文本走 saveTextFile，图片走 saveFile。取消返回 null。 */
export async function saveText(host, { filename, content }) {
  return host?.shell?.saveTextFile?.({ defaultName: filename, content }) ?? null
}

export async function saveImage(host, { filename, dataUrl }) {
  return host?.shell?.saveFile?.({ defaultName: filename, dataUrl }) ?? null
}

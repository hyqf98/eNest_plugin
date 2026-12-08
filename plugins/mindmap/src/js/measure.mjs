/**
 * measure.mjs —— 节点尺寸：把文字量成布局需要的 { w, h }
 * 用离屏 canvas 的 measureText 同步量宽，不依赖 requestAnimationFrame：
 * MCP 冷启动的页面是隐藏的，帧回调不会触发，布局与导出都必须能同步完成。
 * 各深度的字号、字重、内边距集中写在 STYLE 里，界面与导出图片共用这一份，
 * 保证「屏幕上看到的」和「导出的」是同一套几何。
 */

/* 每个深度的样式。折叠标记、备注标记、优先级标记在文字右侧占固定宽度。 */
export const STYLE = {
  /* 节点文字超过这个宽度就折行（世界坐标） */
  maxTextWidth: [320, 260, 240, 220, 220, 220],
  /* 字号倍数：相对壳的基础字号 */
  scale: [1.5, 1.17, 1.08, 1, 1, 1],
  /* 字重：根与一级分支更重，往下回到常规 */
  weight: [650, 600, 550, 450, 450, 450],
  /* 横向内边距 */
  padX: [18, 14, 10, 6, 6, 6],
  /* 纵向内边距 */
  padY: [12, 8, 6, 4, 4, 4],
  /* 行高倍数 */
  lineHeight: 1.35,
  /* 右侧标记：优先级、标签、链接、备注各占一格，从右往左排。 */
  markSize: 11,
  markGap: 3,
  /* 纯文字节点右侧的余量，有标记时由标记区代替 */
  tail: 4,
}

const atDepth = (list, depth) => list[Math.min(depth, list.length - 1)]

let context = null
let overrides = null
function ctx() {
  if (overrides?.context) return overrides.context
  if (!context) {
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
    context = canvas.getContext('2d')
    // 拿不到 2D 上下文时给出说得清的错误，而不是让调用方在设 font 时撞上一个「null」。
    if (!context) throw new Error('无法创建文字测量用的画布（getContext("2d") 返回空）')
  }
  return context
}

/* ---------- 字体 ---------- */

let fontCache = null
/** 读壳注入的字体栈与基础字号。读不到时用与 kit 兜底一致的值。 */
export function readFont() {
  if (fontCache) return fontCache
  const root = overrides?.root || (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null)
  const family = root?.getPropertyValue('--font')?.trim() || '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
  const base = Number.parseFloat(root?.getPropertyValue('--font-size-base')) || 13
  fontCache = { family, base }
  return fontCache
}

/**
 * 壳的外观变了（换主题、调字号）之后要重新读字体，缓存作废。
 * deps 仅供 Node 测试注入 { context, root }：那里没有 DOM 与 Canvas。
 * 页面里调用时不传参，永远读真实的样式与画布。
 */
export function resetFontCache(deps = null) {
  fontCache = null
  context = null
  overrides = deps
}

const fontStyle = depth => `${atDepth(STYLE.weight, depth)} ${atDepth(STYLE.scale, depth) * readFont().base}px ${readFont().family}`

/* ---------- 折行 ---------- */

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/

/**
 * 把一段文字切成「不可再分的小块」：一个 CJK 字符一块，一个连续空格一块，
 * 其余连续字符（英文单词、数字、标点）一块。之后按块装箱，就不用在循环里
 * 同时维护「正在累积的单词」和「当前行」两个状态。
 */
function tokenize(paragraph) {
  const kindOf = ch => (ch === ' ' ? 'space' : CJK.test(ch) ? 'cjk' : 'word')
  const tokens = []
  for (const ch of [...paragraph]) {
    const kind = kindOf(ch)
    const last = tokens[tokens.length - 1]
    // 空格与空格合并；word 与 word 合并；CJK 每个字符单独成块。
    if (last && last.kind === kind && kind !== 'cjk') last.text += ch
    else tokens.push({ kind, text: ch })
  }
  return tokens
}

/**
 * 按宽度把文字拆成若干行。中文逐字断行，英文按单词断行，没有空格的超长单词硬切。
 * 换行符强制断行。measure 是「给一段文字返回宽度」的函数，便于测试时替换。
 * 返回行数组，每行都保证不超 maxWidth（单个字符就超宽的除外）。
 */
export function wrapText(text, maxWidth, measure) {
  const lines = []
  for (const paragraph of String(text ?? '').split('\n')) {
    let line = ''
    const startLine = () => { lines.push(line.trimEnd()); line = '' }
    for (const token of tokenize(paragraph)) {
      // 空格块：只有它前面有内容、且放得下时才留在行尾，行首的空格丢掉。
      if (token.kind === 'space') {
        if (line && measure(line + ' ') <= maxWidth) line += ' '
        continue
      }
      // 整块放得下：直接接上。
      // 这里不用「行是空的就放行」来防死循环——那会把超宽的整块也放过去；
      // 防死循环靠的是下面硬切时每行至少落一个字符。
      if (measure(line + token.text) <= maxWidth) { line += token.text; continue }
      // 放不下：当前行有内容就先收掉，块从新行开始。
      if (line) startLine()
      // 新行还是放不下，说明块本身超宽，逐字符硬切。
      if (measure(token.text) > maxWidth) {
        for (const ch of [...token.text]) {
          if (line && measure(line + ch) > maxWidth) startLine()
          line += ch
        }
      } else {
        line = token.text
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}

/** 节点右侧要画的标记，按固定顺序。量宽与渲染都从这里取，两边才对得上。 */
export function marksOf(node) {
  const marks = []
  if (node.priority && node.priority !== 'none') marks.push('priority')
  if (Array.isArray(node.tags) && node.tags.length) marks.push('tags')
  if (node.link) marks.push('link')
  if (node.note) marks.push('note')
  return marks
}

/** 标记区的宽度：有标记时是「图标 + 间距」的总和再加一点右侧留白。 */
export const marksWidth = marks => (marks.length ? marks.length * (STYLE.markSize + STYLE.markGap) + 2 : 0)

/* ---------- 节点尺寸 ---------- */

/**
 * 量出一个节点的行与尺寸。
 * @returns {{ lines: string[], w: number, h: number, fontSize: number, padX: number, padY: number }}
 */
export function measureNode(node, depth) {
  const font = readFont()
  const c = ctx()
  const fontSize = atDepth(STYLE.scale, depth) * font.base
  c.font = fontStyle(depth)
  const measure = text => c.measureText(text).width
  const maxText = atDepth(STYLE.maxTextWidth, depth)
  const padX = atDepth(STYLE.padX, depth)
  const padY = atDepth(STYLE.padY, depth)
  const lines = wrapText(node.text, maxText, measure)
  const textWidth = Math.max(1, ...lines.map(measure))
  // 右侧标记按实际个数占位；折叠标记画在节点边缘外侧，不占这里的宽度。
  const marks = marksOf(node)
  const markerWidth = marksWidth(marks)
  // 根与一级分支有底色，文字离边缘已有内边距；纯文字节点右侧再留一点，不让连线贴着字。
  const tail = depth <= 1 || markerWidth ? 0 : STYLE.tail
  const lineHeight = fontSize * STYLE.lineHeight
  return {
    lines,
    w: Math.ceil(textWidth + padX * 2 + markerWidth + tail),
    h: Math.ceil(lines.length * lineHeight + padY * 2),
    fontSize, padX, padY, lineHeight, markerWidth, markList: marks,
  }
}

/** 布局用的尺寸函数：layout.mjs 的 measure 参数。 */
export const sizeOf = (node, depth) => {
  const { w, h } = measureNode(node, depth)
  return { w, h }
}

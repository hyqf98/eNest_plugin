/**
 * icons.js — 漫画屋补充图标。
 * 共享图标表（@enest/plugin-kit/icons）没有的语义名在这里补，输出与共享表同一规格：
 * 24×24 视图框、圆头圆角描边、currentColor，因此可以和 pkIcon 混用。
 */
const HEART = '<path d="M12 20.2s-7.6-4.6-7.6-10A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.6 3c0 5.4-7.6 10-7.6 10Z"/>'
const HEART_FILL = '<path fill="currentColor" stroke="none" d="M12 20.6s-8-4.9-8-10.6a4.7 4.7 0 0 1 8-3.3 4.7 4.7 0 0 1 8 3.3c0 5.7-8 10.6-8 10.6Z"/>'

const EXTRA = { heart: HEART, heartFill: HEART_FILL }

/** 与共享 pkIcon 同签名：未知名字回落到共享表。 */
export function chIcon(name, size = 16, className = '') {
  const content = EXTRA[name]
  if (!content) return ''
  const cls = className ? ` class="${className}"` : ''
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls}>${content}</svg>`
}

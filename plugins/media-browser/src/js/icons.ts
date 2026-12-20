/**
 * 媒体浏览补充图标。
 * 共享图标表（@enest/plugin-kit/icons）里没有的语义名在这里补，输出与共享表同一规格：
 * 24×24 视图框、圆头圆角描边、currentColor，因此可以和 pkIcon 混用。
 */

/** 实心播放三角：视频缩略图上的播放钮要实心，共享表的 play 是描边版 */
const PLAY_FILL = '<path fill="currentColor" stroke="none" d="M8.5 5.4v13.2a.8.8 0 0 0 1.22.68l10.3-6.6a.8.8 0 0 0 0-1.36L9.72 4.72a.8.8 0 0 0-1.22.68Z"/>'

const EXTRA: Record<string, string> = { playFill: PLAY_FILL }

/** 与共享 pkIcon 同签名：未知名字回落到共享表。 */
export function mbIcon(name: string, size = 16, className = ''): string {
  const content = EXTRA[name]
  if (!content) return ''
  const cls = className ? ` class="${className}"` : ''
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls}>${content}</svg>`
}

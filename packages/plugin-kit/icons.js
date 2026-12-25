/**
 * icons.js — 插件共享图标表。全部 24×24 viewBox、stroke 描边、1.8 宽度、round 端点与拐角；
 * 只有三点省略号用 fill 圆点。路径数据是唯一来源，各插件不要另画一套。
 * pkIcon 生成 SVG 字符串，pkIconNode 走 createElementNS 直接产出 DOM 节点。
 */

/** 路径数据表：键是语义名，值是 SVG 内的子元素字符串（不含 <svg> 外壳）。 */
export const pkIconPaths = {
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
  trash: '<path d="M5 7h14M9 7V4.5h6V7M7 7l.8 12.5h8.4L17 7"/><path d="M10 11v5M14 11v5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5h-8a2 2 0 0 0-2 2v8"/>',
  pin: '<path d="M9.2 3.8h5.6l-.7 6.4 3.4 3.2v1.8H6.5v-1.8l3.4-3.2-.7-6.4Z"/><path d="M12 15.2V21"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronLeft: '<path d="m14.5 6-6 6 6 6"/>',
  chevronRight: '<path d="m9.5 6 6 6-6 6"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.55"/><circle cx="12" cy="12" r="1.55"/><circle cx="19" cy="12" r="1.55"/></g>',
  download: '<path d="M12 4v10m0 0-3.5-3.5M12 14l3.5-3.5"/><path d="M5 17v3h14v-3"/>',
  upload: '<path d="M12 20V10m0 0-3.5 3.5M12 10l3.5 3.5"/><path d="M5 7V4h14v3"/>',
  edit: '<path d="m5 19 3.5-.8L19 7.7a2 2 0 0 0-2.8-2.8L5.8 15.4 5 19Z"/><path d="m14.5 6.5 3 3"/>',
  play: '<path d="M8 5.5v13l10-6.5-10-6.5Z"/>',
  pause: '<rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m5 18 5-5 3.5 3.5L16 13l3 3"/>',
  file: '<path d="M6 3h8l4 4v14H6V3Z"/><path d="M14 3v4h4"/>',
  folder: '<path d="M3.5 6.5h6l2 2.5h9v10.5h-17V6.5Z"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  settings: '<path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51-1Z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  filter: '<path d="M4 5h16l-6 7.5V19l-4 2v-8.5L4 5Z"/>',
  sort: '<path d="M7 20V4m0 0-3 3m3-3 3 3"/><path d="M14 7h6M14 12h4M14 17h2"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  collapse: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  external: '<path d="M14 4h6v6M20 4l-8 8"/><path d="M18 14v5H5V6h5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  save: '<path d="M4.5 4.5h12l3 3v12h-15v-15Z"/><path d="M8 4.5v5h7v-5M8 19.5v-6h8v6"/>',
  folderOpen: '<path d="M4 19V6.5h5.5l2 2.5H18"/><path d="M4 19l2.6-7.5h15L19 19H4Z"/>',
  link: '<path d="M9.5 14.5 14.5 9.5"/><path d="M8 12 5.5 14.5a3.5 3.5 0 0 0 5 5L13 17"/><path d="M16 12l2.5-2.5a3.5 3.5 0 0 0-5-5L11 7"/>',
  code: '<path d="m8 6-5 6 5 6m8-12 5 6-5 6"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.6l5.8-.8L12 3.5Z"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4" rx="1"/><path d="M5 8.5V19h14V8.5"/><path d="M10 12h4"/>',
  back: '<path d="M19 12H5m0 0 6 6m-6-6 6-6"/>',
  forward: '<path d="M5 12h14m0 0-6-6m6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8v.2"/>',
  warn: '<path d="M12 3.5 2.8 19.5h18.4L12 3.5Z"/><path d="M12 10v4M12 17v.2"/>',
  error: '<circle cx="12" cy="12" r="8.5"/><path d="m9 9 6 6M15 9l-6 6"/>',
  success: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12 2.8 3 5.2-5.5"/>',
  spinner: '<path d="M21 12a9 9 0 1 1-9-9"/>',

  /* —— 以下为 screen-assistant 复用路径（同为 24×24 stroke 规格） —— */
  capture: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4V8Z"/><circle cx="12" cy="13" r="3.2"/>',
  frame: '<path d="M3 8V5a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-4m-8 0H4a1 1 0 0 1-1-1v-3M9 12h6m-3-3v6"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  longshot: '<rect x="7.5" y="3" width="9" height="18" rx="2"/><path d="M12 7v7m0 0-2.2-2.2M12 14l2.2-2.2"/>',
  record: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  recordFull: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/><circle cx="12" cy="10.5" r="2.5" fill="currentColor" stroke="none"/>',
  library: '<rect x="3.5" y="4.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="4.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="14.5" width="7" height="5" rx="1.5"/><rect x="13.5" y="14.5" width="7" height="5" rx="1.5"/>',
  tools: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  zoomIn: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4M11 8.5v5M8.5 11h5"/>',
  zoomOut: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4M8.5 11h5"/>',
  speaker: '<path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  gif: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M8 10.5H6.5v3H8M11 10.5v3M14 13.5v-3h3"/>',
  film: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M8 4.5v15M16 4.5v15M3.5 9h4.5M3.5 15h4.5M16 9h4.5M16 15h4.5"/>',
  compress: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  convert: '<path d="M4 8h11l-3-3M20 16H9l3 3"/>',
  resize: '<path d="M4 9V4h5M20 15v5h-5"/><rect x="4" y="12" width="8" height="8" rx="1"/>',
  transform: '<path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2"/><path d="M20 4v4h-4M4 20v-4h4"/>',
  watermark: '<path d="M12 3.5s5 5 5 8.5a5 5 0 0 1-10 0c0-3.5 5-8.5 5-8.5Z"/><path d="M9.5 13.5h5"/>',
  exif: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.6v.2"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-1 2-2s-.8-2-.8-2.8c0-1 .8-1.7 1.8-1.7h2a4 4 0 0 0 4-4c0-3.6-4-6.5-9-6.5Z"/><circle cx="8" cy="9" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="16" cy="9.5" r="1" fill="currentColor" stroke="none"/>',
  crop: '<path d="M7 3v11a2 2 0 0 0 2 2h11"/><path d="M3 7h11a2 2 0 0 1 2 2v11"/>',
  arrow: '<path d="M5 19 19 5m0 0h-7m7 0v7"/>',
  rect: '<rect x="4.5" y="6.5" width="15" height="11" rx="1"/>',
  text: '<path d="M5 6h14M12 6v12M9 18h6"/>',
  mosaic: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16"/>',
  clipboard: '<rect x="5.5" y="5" width="13" height="15" rx="2"/><path d="M9 5V3.5h6V5"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>',
  scroll: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v4"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  columns: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M12 4.5v15"/>',
  translate: '<path d="M4 5h9M8.5 3v2M6.5 5c0 4-1.5 7-4 9M7.5 9c1 2.5 3 4.5 5 5.5"/><path d="m12 21 4.5-11L21 21M13.7 17.2h5.6"/>'
}

function escapeAttr(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

/** 生成图标元素字符串；size 默认 16。 */
export function pkIcon(name, size = 16, className = '') {
  const content = pkIconPaths[name]
  if (!content) return ''
  const cls = className ? ` class="${escapeAttr(className)}"` : ''
  return `<svg viewBox="0 0 24 24" width="${escapeAttr(size)}" height="${escapeAttr(size)}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls}>${content}</svg>`
}

/** 生成可直接 innerHTML 的完整字符串 */
export function pkIconHtml(name, size = 16) {
  return pkIcon(name, size)
}

/** createElementNS 帮手：直接产出 SVG DOM 节点，避免拼字符串。 */
export function pkIconNode(name, size = 16, className = '') {
  const content = pkIconPaths[name]
  if (!content) return null
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.setAttribute('class', className)
  svg.innerHTML = content
  return svg
}

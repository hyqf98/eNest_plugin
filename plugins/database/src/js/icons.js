/**
 * icons.js — 全插件唯一的 SVG 图标路径表（20×20）与包装器：svg() 树图标 18×18、svgIcon() 壳子图标（尺寸/描边/实心可选）、iconPath() 只取路径。
 * 业务文件不得再内联 <svg>/<path>；包装器三种形态为像素级不变逐字节保留。
 */

/** 图标路径表：名字 → SVG 内部片段（不带 <svg> 外壳） */
export const ICON = {
  home: '<path d="M3 9.5 10 3l7 6.5"/><path d="M5 8.5V17h10V8.5"/><path d="M8.2 17v-4.5h3.6V17"/>',
  sparkles: '<path d="m10 2.5 1.1 3.1L14.2 6.7l-3.1 1.1L10 10.9 8.9 7.8 5.8 6.7l3.1-1.1L10 2.5Z"/><path d="m15.4 12 .7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/><path d="m4.8 11.2.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/>',
  layers: '<path d="m10 2.5 7.5 4.1L10 10.7 2.5 6.6 10 2.5Z"/><path d="m2.8 10 7.2 4 7.2-4"/><path d="m2.8 13.7 7.2 4 7.2-4"/>',
  connection: '<ellipse cx="10" cy="4.5" rx="6" ry="2.5"/><path d="M4 4.5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-10M4 9.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5"/>',
  table: '<rect x="3" y="3" width="14" height="14" rx="2"/><path d="M3 8h14M8 8v9"/>',
  view: '<path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z"/><circle cx="10" cy="10" r="2.5"/>',
  procedure: '<rect x="3" y="3" width="14" height="14" rx="2"/><path d="m7 7 4 3-4 3m6-6v6"/>',
  function: '<path d="M13 3c-3-1-5 1-5 4l-1 7c0 3-2 4-4 3M5 8h8m0 4 4 5m0-5-4 5"/>',
  trigger: '<path d="m11 2-7 9h5l-1 7 8-10h-5z"/>',
  event: '<circle cx="10" cy="10" r="7"/><path d="M10 5v5l3 2M5 2 2 5m13-3 3 3"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h3l2 2h5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  key: '<circle cx="7" cy="7" r="4"/><path d="m10 10 7 7m-3-3 2-2m-4 0 2-2"/>',
  column: '<rect x="6" y="3" width="8" height="14" rx="1.5"/><path d="M6 8h8M6 12h8"/>',
  documents: '<path d="M6 3h6l4 4v10H6zM12 3v4h4M3 6v11a2 2 0 0 0 2 2M9 10h4M9 13h4"/>',
  console: '<path d="M3 5h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="m6 8.5 2 2-2 2M10 12.5h4"/>',
  history: '<path d="M3 7a7 7 0 1 1 0 6M3 3v4h4M10 6v4l3 2"/>',
  running: '<circle cx="10" cy="10" r="7" stroke-dasharray="32 12"/><path d="M10 7v3l2 2"/>',
  resources: '<path d="M3 16h14M5 12V8M10 12V3M15 12V6"/>',
  compare: '<rect x="2" y="4" width="6" height="12" rx="1.5"/><rect x="12" y="4" width="6" height="12" rx="1.5"/>',
  settings: '<path d="M3 5h14M3 10h14M3 15h14"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="10" r="2"/><circle cx="8" cy="15" r="2"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  chevron: '<path d="m7 4 6 6-6 6"/>',
  more: '<circle cx="4" cy="10" r=".8"/><circle cx="10" cy="10" r=".8"/><circle cx="16" cy="10" r=".8"/>',
  /* 工具条与行内动作：原先只有文字按钮的地方改用这些形状 */
  copy: '<rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/>',
  trash: '<path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6"/><path d="M9 9v5M11 9v5"/>',
  filter: '<path d="M3 5h14l-5.5 6.5V16l-3 1.5v-6L3 5z"/>',
  search: '<circle cx="8.5" cy="8.5" r="4.8"/><path d="m12.2 12.2 4 4"/>',
  edit: '<path d="m5 15 .8-3.2L14.2 3.4a1.6 1.6 0 0 1 2.3 2.3L8.1 14.2 5 15z"/><path d="m13 5 2 2"/>',
  undo: '<path d="M8 6 4 10l4 4"/><path d="M4 10h7.5a4.5 4.5 0 0 1 0 9H9"/>',
  list: '<path d="M7 5h10M7 10h10M7 15h10"/><circle cx="4" cy="5" r=".9"/><circle cx="4" cy="10" r=".9"/><circle cx="4" cy="15" r=".9"/>',
  back: '<path d="M16 10H4m0 0 5-5m-5 5 5 5"/>',
  chevronUp: '<path d="m5 12 5-5 5 5"/>',
  chevronDown: '<path d="m5 8 5 5 5-5"/>',
  swap: '<path d="M4 7h11m0 0-3-3m3 3-3 3"/><path d="M16 13H5m0 0 3-3m-3 3 3 3"/>',
  /* 壳子专用形状（原 main.js / statusBar.js 内联） */
  play: '<path d="M6 4.5v11l9-5.5z"/>',
  refresh: '<path d="M16 10a6 6 0 1 1-1.8-4.3M16 3v4h-4"/>',
  maximize: '<path d="M7 3H3v4m10-4h4v4M7 17H3v-4m10 4h4v-4"/>',
  minimize: '<path d="M3 7h4V3m10 4h-4V3M3 13h4v4m10-4h-4v4"/>',
  close: '<path d="m5 5 10 10M15 5 5 15"/>',
  gear: '<path d="M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/><path d="M10 2v2m0 12v2M2 10h2m12 0h2M4.3 4.3l1.4 1.4m8.6 8.6 1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4"/>',
  pinRight: '<path d="M3 4h14M3 12h14M13 8v8"/>'
}

/** 树 / 竖条图标：18×18，缺省回落到表图标 */
export const svg = (name) => `<svg class="nav-icon" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name] || ICON.table}</svg>`

/** 壳子复用同一套图标路径（右竖条 / 主操作钮 / 状态栏），避免各处各画一份 */
export const iconPath = (name) => ICON[name] || ICON.table

/**
 * 壳子图标包装器。
 * @param {string} name ICON 表键名
 * @param {{ size?: number, strokeWidth?: number, fill?: boolean }} [options] size 写入 width/height；fill 为 true 时用实心填充且不描边
 */
export function svgIcon(name, { size, strokeWidth = 1.5, fill = false } = {}) {
  const dimension = size ? ` width="${size}" height="${size}"` : ''
  const path = iconPath(name)
  if (fill) return `<svg class="nav-icon"${dimension} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">${path}</svg>`
  return `<svg class="nav-icon"${dimension} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}

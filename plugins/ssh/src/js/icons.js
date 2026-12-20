/**
 * icons.js — 插件内唯一的线性图标路径表（24×24，stroke 1.7，currentColor）。
 *
 * 原来 server-overview-view.js 与 workspaceNavigation.js 各存一份路径表，工具条按钮改造又需要
 * copy/trash/refresh 这些形状；三处各写一套会互相漂移，所以合并到这里，业务文件只调 icon()。
 * 只画描边、不混填充，和现有两处的观感保持一致。
 */

/** 路径表：键是语义名，值是 <svg> 内的子元素字符串 */
export const ICON = {
  /* —— 工作区导航 —— */
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
  connections: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6"/>',
  terminal: '<path d="m5 7 5 5-5 5M12 17h7"/>',
  files: '<path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  resources: '<path d="M4 19V9m8 10V4m8 15v-7"/>',
  history: '<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v5l3 2"/>',
  snippets: '<path d="m8 5-5 7 5 7m8-14 5 7-5 7m-3-16-2 20"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',

  /* —— 资源指标（服务器总览） —— */
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  memory: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 7v10M12 7v10M17 7v10M6 17v3M12 17v3M18 17v3"/>',
  disk: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M5.6 5.6a9 9 0 0 1 4-2.3"/>',
  gpu: '<path d="M4 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z"/><path d="M2 9v6M8 18v3M16 18v3M9 10h6M9 13h4"/>',
  net: '<path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>',

  /* —— 工具条与行内动作 —— */
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l.8 13h10.4L18 7"/><path d="M10 11v5M14 11v5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  back: '<path d="M20 12H4m0 0 6-6m-6 6 6 6"/>',
  edit: '<path d="m4 20 1-4.2L15.6 5.2a2 2 0 0 1 2.8 2.8L7.8 18.6 4 20Z"/><path d="m14 6.8 3.2 3.2"/>',
  more: '<circle cx="6" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18" cy="12" r="1"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".9"/><circle cx="4.5" cy="12" r=".9"/><circle cx="4.5" cy="18" r=".9"/>',
  expand: '<path d="M15 4h5v5M20 4l-6 6"/><path d="M9 20H4v-5M4 20l6-6"/>',
  chevronLeft: '<path d="m15 5-7 7 7 7"/>',
  chevronRight: '<path d="m9 5 7 7-7 7"/>',
  chevronUp: '<path d="m5 15 7-7 7 7"/>',
  chevronDown: '<path d="m5 9 7 7 7-7"/>',
  splitHorizontal: '<rect x="3" y="4" width="8" height="16" rx="1.5"/><rect x="13" y="4" width="8" height="16" rx="1.5"/>',
  splitVertical: '<rect x="3" y="3" width="18" height="8" rx="1.5"/><rect x="3" y="13" width="18" height="8" rx="1.5"/>',
  merge: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/>',
}

/**
 * 生成图标字符串。
 * @param {string} name ICON 表键名
 * @param {{ size?: number, className?: string }} [options] size 写入宽高；className 挂到 <svg>
 */
export function icon(name, { size = 17, className = '' } = {}) {
  const path = ICON[name] || ICON.terminal
  const cls = className ? ` class="${className}"` : ''
  return `<svg${cls} viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}

/**
 * icons.js — 插件内唯一的图标路径表与包装器。
 *
 * 两张表：ICON 是线性描边版（24×24，stroke 1.7，currentColor），工具条按钮、文件列表、服务器总览在用；
 * ICON_FILLED 是实心填充版（20×20），只给左竖条和标签图标块用（竖条图标渲染尺寸固定 20px，描边版会发虚）。
 * 原来 server-overview-view.js 与 workspaceNavigation.js 各存一份路径表，三处各写一套会互相漂移，
 * 所以合并到这里，业务文件只调 icon() / iconFilled()。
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
  upload: '<path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/>',
  download: '<path d="M12 4v12m0 0-5-5m5 5 5-5"/><path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/>',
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
 * 竖条专用的实心图标表（20×20，单色填充，SF Symbols 风格）。
 * 竖条按钮渲染尺寸固定 20px：描边版在 20px 下三条弧挤在一起必然出锯齿，实心形状抗锯齿好得多，
 * 在强调色高亮块上也更清楚。只给竖条和标签图标块用，工具条、文件列表、总览仍用上面的描边版。
 */
export const ICON_FILLED = {
  home: '<path d="M9 2.5a1.6 1.6 0 0 1 2 0l6.4 5.4c.9.8.3 2.2-.8 2.2h-.5v5.7c0 .9-.7 1.5-1.5 1.5h-3v-5.2H8.4v5.2h-3c-.8 0-1.5-.6-1.5-1.5v-5.7h-.5c-1.1 0-1.7-1.4-.8-2.2z"/>',
  server: '<path fill-rule="evenodd" d="M4 3h12a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm1.6 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM4 11h12a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2zm1.6 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>',
  sparkles: '<path d="M10.5 2.2c.2 0 .37.12.44.3l1.1 2.86a.9.9 0 0 0 .5.5l2.86 1.1a.47.47 0 0 1 0 .88l-2.86 1.1a.9.9 0 0 0-.5.5l-1.1 2.86a.47.47 0 0 1-.88 0l-1.1-2.86a.9.9 0 0 0-.5-.5L6.1 7.84a.47.47 0 0 1 0-.88l2.86-1.1a.9.9 0 0 0 .5-.5l1.1-2.86a.47.47 0 0 1 .44-.3Zm-5.3 9.3c.14 0 .27.08.32.21l.6 1.5a.5.5 0 0 0 .27.27l1.5.6a.34.34 0 0 1 0 .64l-1.5.6a.5.5 0 0 0-.27.27l-.6 1.5a.34.34 0 0 1-.64 0l-.6-1.5a.5.5 0 0 0-.27-.27l-1.5-.6a.34.34 0 0 1 0-.64l1.5-.6a.5.5 0 0 0 .27-.27l.6-1.5a.34.34 0 0 1 .32-.21Zm9.4 2.2c.12 0 .23.07.28.18l.46 1.15a.4.4 0 0 0 .22.22l1.15.46a.3.3 0 0 1 0 .56l-1.15.46a.4.4 0 0 0-.22.22l-.46 1.15a.3.3 0 0 1-.56 0l-.46-1.15a.4.4 0 0 0-.22-.22l-1.15-.46a.3.3 0 0 1 0-.56l1.15-.46a.4.4 0 0 0 .22-.22l.46-1.15a.3.3 0 0 1 .28-.18Z"/>',
  sidebar: '<path d="M4.4 3h11.2A1.9 1.9 0 0 1 17.5 4.9v10.2a1.9 1.9 0 0 1-1.9 1.9H4.4a1.9 1.9 0 0 1-1.9-1.9V4.9A1.9 1.9 0 0 1 4.4 3Zm0 1.6a.3.3 0 0 0-.3.3v10.2a.3.3 0 0 0 .3.3h3.2V4.6H4.4Zm4.8 11.1h6.4a.3.3 0 0 0 .3-.3V4.9a.3.3 0 0 0-.3-.3H9.2v11.1Z"/>',
  connections: '<path d="M10 2.2c-3.7 0-6.6 1.15-6.6 2.6v10.4c0 1.45 2.9 2.6 6.6 2.6s6.6-1.15 6.6-2.6V4.8c0-1.45-2.9-2.6-6.6-2.6Zm0 1.5c3.1 0 5 .86 5.1 1.1-.1.24-2 1.1-5.1 1.1s-5-.86-5.1-1.1C5 4.56 6.9 3.7 10 3.7Zm5.1 3.4v3.1c0 .24-1.9 1.1-5.1 1.1s-5.1-.86-5.1-1.1V7.1c1.2.62 3.1.94 5.1.94s3.9-.32 5.1-.94Zm0 5.2v3.1c0 .24-1.9 1.1-5.1 1.1s-5.1-.86-5.1-1.1v-3.1c1.2.62 3.1.94 5.1.94s3.9-.32 5.1-.94Z"/>',
  terminal: '<path d="M3.9 3.4h12.2A1.9 1.9 0 0 1 18 5.3v9.4a1.9 1.9 0 0 1-1.9 1.9H3.9A1.9 1.9 0 0 1 2 14.7V5.3a1.9 1.9 0 0 1 1.9-1.9Zm1.9 3.5a.75.75 0 0 0-1.06 1.06L6.5 9.7 4.74 11.44a.75.75 0 1 0 1.06 1.06l2.5-2.5a.75.75 0 0 0 0-1.06l-2.5-2.5Zm4.5 4.5a.75.75 0 1 0 0 1.5h3.6a.75.75 0 1 0 0-1.5H10.3Z"/>',
  files: '<path d="M2.5 5.6A1.9 1.9 0 0 1 4.4 3.7h3.5l1.9 1.9h5.8a1.9 1.9 0 0 1 1.9 1.9v7.1a1.9 1.9 0 0 1-1.9 1.9H4.4a1.9 1.9 0 0 1-1.9-1.9V5.6Z"/>',
  resources: '<rect x="2.8" y="10.6" width="3.2" height="6.6" rx=".9"/><rect x="8.4" y="2.8" width="3.2" height="14.4" rx=".9"/><rect x="14" y="6.8" width="3.2" height="10.4" rx=".9"/>',
  snippets: '<path d="M3.6 4.2A1.6 1.6 0 0 1 5.2 2.6h6.1l4.1 4.1v9.1a1.6 1.6 0 0 1-1.6 1.6H5.2a1.6 1.6 0 0 1-1.6-1.6V4.2Zm8.3.9v2.3a.6.6 0 0 0 .6.6h2.3l-2.9-2.9ZM6.3 10.1a.7.7 0 0 0 0 1.4h7.4a.7.7 0 1 0 0-1.4H6.3Zm0 3.2a.7.7 0 0 0 0 1.4h4.6a.7.7 0 1 0 0-1.4H6.3Z"/>',
  history: '<path d="M10 2.6a7.4 7.4 0 1 1-6.55 3.93L2.3 5.4a.8.8 0 1 1 1.3-.94l1.9 2.62a.8.8 0 0 1-.1 1.07L2.9 10.6a.8.8 0 0 1-1.1-1.16l.83-.8A7.4 7.4 0 0 1 10 2.6Zm-.2 3.1a.75.75 0 0 1 .75.75v3.5l2.5 1.45a.75.75 0 1 1-.76 1.3l-2.88-1.67a.75.75 0 0 1-.36-.64V6.45A.75.75 0 0 1 9.8 5.7Z"/>',
  settings: '<path d="M3.3 4.1h3.2a2.6 2.6 0 0 1 5 0h5.2a.9.9 0 1 1 0 1.8h-5.2a2.6 2.6 0 0 1-5 0H3.3a.9.9 0 1 1 0-1.8Zm5.7 1.7a.85.85 0 1 0 0-1.7.85.85 0 0 0 0 1.7ZM3.3 9.1h5.2a2.6 2.6 0 0 1 5 0h3.2a.9.9 0 1 1 0 1.8h-3.2a2.6 2.6 0 0 1-5 0H3.3a.9.9 0 1 1 0-1.8Zm7.7 1.7a.85.85 0 1 0 0-1.7.85.85 0 0 0 0 1.7ZM3.3 14.1h3.2a2.6 2.6 0 0 1 5 0h5.2a.9.9 0 1 1 0 1.8h-5.2a2.6 2.6 0 0 1-5 0H3.3a.9.9 0 1 1 0-1.8Zm5.7 1.7a.85.85 0 1 0 0-1.7.85.85 0 0 0 0 1.7Z"/>',
  search: '<path d="M8.7 2.6a6.1 6.1 0 1 0 3.75 10.92l3.44 3.43a.9.9 0 0 0 1.27-1.27l-3.43-3.44A6.1 6.1 0 0 0 8.7 2.6Zm0 1.8a4.3 4.3 0 1 1 0 8.6 4.3 4.3 0 0 1 0-8.6Z"/>',
  plus: '<path d="M10 3.2a1 1 0 0 1 1 1v4.8h4.8a1 1 0 1 1 0 2H11v4.8a1 1 0 1 1-2 0V11H4.2a1 1 0 1 1 0-2H9V4.2a1 1 0 0 1 1-1Z"/>',
  more: '<circle cx="4.4" cy="10" r="1.7"/><circle cx="10" cy="10" r="1.7"/><circle cx="15.6" cy="10" r="1.7"/>',
  chevronRight: '<path d="M7.3 4.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 1 1-1.4-1.4L11.6 10 7.3 5.7a1 1 0 0 1 0-1.4Z"/>',
}

/**
 * 生成竖条用的实心图标：默认 20×20 渲染（1:1 对齐 viewBox），不带描边。
 * 表里没有的名字回落到同名的描边版，仍按同一尺寸渲染，保证竖条里所有图标尺寸一致。
 * @param {string} name ICON_FILLED 表键名
 * @param {{ size?: number }} [options] size 改写宽高属性；竖条用默认 20，标签图标块里用 12
 */
export function iconFilled(name, { size = 20 } = {}) {
  const path = ICON_FILLED[name]
  if (!path) return icon(name, { size, className: 'nav-icon-filled-fallback' })
  return `<svg class="nav-icon nav-icon-filled" width="${size}" height="${size}" viewBox="0 0 20 20" fill="currentColor" stroke="none" aria-hidden="true">${path}</svg>`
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

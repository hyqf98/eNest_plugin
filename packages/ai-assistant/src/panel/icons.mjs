/** AI panel and model menu SVG assets, kept byte-for-byte from their original markup. */

export const CHEVRON = '<svg class="dbai-model-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5L6 7.5L9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'

export const CHECK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.5 3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'

export const SESSIONS_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 4h10.5m-10.5 4h10.5m-10.5 4h7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'

export const CONNECTION_ICON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" aria-hidden="true"><ellipse cx="8" cy="4" rx="4.5" ry="2"/><path d="M3.5 4v8c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V4m-9 4c0 1.1 2 2 4.5 2s4.5-.9 4.5-2"/></svg>'

export const STOP_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor"/></svg>'

/* 以下两个图标与 svgIcon 取自数据库插件的 icons.js，输出逐字节一致；MarkdownBlock 的代码块按钮在用。 */
export const COPY_ICON_PATH = '<rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/>'
export const EDIT_ICON_PATH = '<path d="m5 15 .8-3.2L14.2 3.4a1.6 1.6 0 0 1 2.3 2.3L8.1 14.2 5 15z"/><path d="m13 5 2 2"/>'

export function svgIcon(name) {
  const path = name === 'edit' ? EDIT_ICON_PATH : COPY_ICON_PATH
  return `<svg class="nav-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}

export const SEND_ICON = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3.2v9.6M8 3.2L4.4 6.8M8 3.2l3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`

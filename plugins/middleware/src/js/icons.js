/**
 * icons.js — 只读锁及导航图标的静态 SVG 表，所有片段均为本地受控常量。
 * 与 SSH 插件同规格：24×24 视图框、1.7 描边、圆头圆角，视觉重量一致。
 */
export const ICON = {
  lock: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
  connections: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2.5" width="10" height="6" rx="2"/><rect x="2.5" y="15.5" width="10" height="6" rx="2"/><rect x="11.5" y="15.5" width="10" height="6" rx="2"/><path d="M12 8.5v3M7.5 15.5v-4h9v4"/></svg>',
  settings: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h6m4 0h8"/><circle cx="10" cy="6" r="2.5"/><circle cx="16" cy="12" r="2.5"/><circle cx="12" cy="18" r="2.5"/></svg>',
  navigation: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3.5" width="18" height="17" rx="3"/><path d="M9 3.5v17"/></svg>'
}

export const svg = name => ICON[name] ?? ''

/**
 * display.js — 纯展示格式化：时间、连接名称、状态标签与 HTML 转义
 */
function fmtTime(ts) {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return String(ts)
  }
}

export function fmtRelTime(ts) {
  if (!ts) return ''
  const diff = Date.now() - ts
  if (diff < 60e3) return '刚刚'
  if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前'
  if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前'
  if (diff < 7 * 86400e3) return Math.floor(diff / 86400e3) + ' 天前'
  return fmtTime(ts)
}

export function envClass(env) {
  if (env === 'prod') return 'badge env-prod'
  if (env === 'staging') return 'badge env-staging'
  if (env === 'dev') return 'badge env-dev'
  return 'badge'
}

export function statusLabel(st) {
  return (
    {
      connecting: '连接中',
      connected: '已连接',
      disconnected: '已断开',
      exited: '已退出',
    }[st] || st || ''
  )
}

export function profileTitle(p) {
  return p.name || p.username + '@' + p.host
}

export function sessionTitle(session, profile) {
  if (session.title) return session.title
  const name = profile ? profileTitle(profile) : session.profileId || '终端'
  return session.ordinal > 1 ? `${name} · ${session.ordinal}` : name
}

export function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

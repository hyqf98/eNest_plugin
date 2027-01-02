/**
 * sftp.js — render-sftp 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { escapeHtml } from '../services/display.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { fmtBytes } from '../services/metrics.js'

function fmtMtime(m) {
  if (m == null || m === '' || m === 0) return ''
  if (typeof m === 'number' && isFinite(m)) {
    const ts = m > 1e12 ? m : m * 1000
    try {
      return new Date(ts).toLocaleString()
    } catch {
      return String(m)
    }
  }
  return String(m)
}

/** 工作台和独立传输列表都用已传字节计算进度。远端未报告总量时保留活动提示。 */
export function transferProgressHtml(transferred, total) {
  const percent = total > 0 && Number.isFinite(transferred)
    ? Math.min(100, Math.max(0, Math.round(transferred / total * 100)))
    : undefined
  const value = percent === undefined
    ? 'data-indeterminate="true"'
    : `aria-valuenow="${percent}" style="--enest-progress:${percent}%"`
  return `<div class="enest-progress" role="progressbar" aria-label="文件传输进度" ${value}></div>`
}

export function transferListHtml(items) {
  return (
    items
        .map((t) => {
          const pct = t.total > 0 ? Math.min(100, Math.round((t.transferred / t.total) * 100)) : 0
          const arrow = t.direction === 'up' ? '↑' : '↓'
          const state = t.error
            ? '<span class="xfer-state error">失败</span>'
            : t.done
              ? '<span class="xfer-state ok">完成</span>'
              : '<span class="xfer-state">' + (t.total > 0 ? pct + '%' : '传输中') + '</span>'
          return (
            '<div class="xfer-item' +
            (t.done || t.error ? ' done' : '') +
            '" data-xfer="' +
            escapeHtml(t.id) +
            '">' +
            '<div class="xfer-row"><span class="xfer-dir">' +
            arrow +
            '</span><span class="xfer-name" title="' +
            escapeHtml(t.name) +
            '">' +
            escapeHtml(t.name) +
            '</span>' +
            state +
            '<span class="xfer-bytes">' +
            fmtBytes(t.transferred) +
            (t.total > 0 ? ' / ' + fmtBytes(t.total) : '') +
            '</span></div>' +
            (t.done || t.error ? '' : transferProgressHtml(t.transferred, t.total)) +
            (t.error ? '<div class="xfer-error">' + escapeHtml(pluginErrorMessage(t.error, '文件传输失败，请重试。')) + '</div>' : '') +
            '</div>'
          )
        })
        .join('')
  )
}

export function directoryTableHtml(entries, selectedName) {
  return (
    '<table><thead><tr><th>名称</th><th>大小</th><th>时间</th></tr></thead><tbody>' +
    entries
      .map((e, idx) => {
        const isDir = e.isDir || e.isDirectory || e.type === 'dir' || e.type === 'd'
        const selected = selectedName === e.name
        return (
          '<tr data-idx="' +
          idx +
          '"' +
          (selected ? ' class="selected"' : '') +
          '><td class="name ' +
          (isDir ? 'dir' : '') +
          '"><span class="f-icon">' +
          (isDir ? '▸' : '·') +
          '</span><span>' +
          escapeHtml(e.name) +
          '</span></td><td class="size">' +
          (isDir ? '—' : fmtBytes(e.size)) +
          '</td><td class="mtime">' +
          escapeHtml(fmtMtime(e.mtime ?? e.modifiedAt)) +
          '</td></tr>'
        )
      })
      .join('') +
    '</tbody></table>'
  )
}

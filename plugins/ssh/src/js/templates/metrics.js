/**
 * metrics.js — render-metrics 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { escapeHtml } from '../services/display.js'
import { fmtBytes, levelClass, netTotals } from '../services/metrics.js'

export function metricsPanelHtml(last, warn, danger) {
  const cpuLvl = levelClass(last.cpu, warn, danger)
  const memLvl = levelClass(last.memPercent, warn, danger)

  let disksHtml = ''
  if (last.disks && last.disks.length) {
    disksHtml =
      '<div class="disk-row"><h3>磁盘</h3>' +
      last.disks
        .map((d) => {
          const pct = Number(d.usedPercent ?? d.percent ?? 0)
          const lvl = levelClass(pct, warn, danger)
          return (
            '<div class="disk-item"><div class="lbl"><span>' +
            escapeHtml(d.mount || d.name || '/') +
            '</span><span>' +
            pct.toFixed(1) +
            '%</span></div><div class="bar"><i class="' +
            lvl +
            '" style="width:' +
            Math.min(100, pct) +
            '%"></i></div></div>'
          )
        })
        .join('') +
      '</div>'
  }

  let procHtml = ''
  if (last.top && last.top.length) {
    procHtml =
      '<div class="proc-table"><h3>Top</h3><table><thead><tr>' +
      '<th>PID</th><th>USER</th><th>CPU%</th><th>MEM%</th><th>CMD</th>' +
      '</tr></thead><tbody>' +
      last.top
        .slice(0, 10)
        .map(
          (p) =>
            '<tr><td>' +
            escapeHtml(p.pid) +
            '</td><td>' +
            escapeHtml(p.user || p.username || '') +
            '</td><td>' +
            escapeHtml(p.cpu ?? '') +
            '</td><td>' +
            escapeHtml(p.mem ?? p.memPercent ?? '') +
            '</td><td>' +
            escapeHtml(p.command || p.cmd || '') +
            '</td></tr>'
        )
        .join('') +
      '</tbody></table></div>'
  }

  const { rx: netRx, tx: netTx } = netTotals(last.net)

  return (
    '<div class="metric-grid">' +
    '<div class="metric-card"><h3>CPU</h3><div class="val ' +
    cpuLvl +
    '">' +
    (last.cpu != null ? Number(last.cpu).toFixed(1) : '—') +
    '%</div><canvas id="spark-cpu"></canvas></div>' +
    '<div class="metric-card"><h3>内存</h3><div class="val ' +
    memLvl +
    '">' +
    (last.memPercent != null ? Number(last.memPercent).toFixed(1) : '—') +
    '%</div><div class="metric-memory-detail">' +
    fmtBytes(last.memUsed) +
    ' / ' +
    fmtBytes(last.memTotal) +
    '</div><canvas id="spark-mem"></canvas></div>' +
    '<div class="metric-card"><h3>Load</h3><div class="val">' +
    (last.load1 != null ? Number(last.load1).toFixed(2) : '—') +
    '</div></div>' +
    '<div class="metric-card"><h3>Net</h3><div class="val metric-compact-value">↓' +
    netRx +
    ' ↑' +
    netTx +
    '</div></div>' +
    '<div class="metric-card"><h3>Uptime</h3><div class="val metric-compact-value">' +
    escapeHtml(String(last.uptime ?? '—')) +
    '</div></div>' +
    '</div>' +
    disksHtml +
    procHtml
  )
}

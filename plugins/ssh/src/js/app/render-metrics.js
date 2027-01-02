/**
 * app/render-metrics.js — 旧监控面板渲染：CPU / 内存 / 负载 / 网络 / 运行时长卡片、磁盘与 Top 表、迷你走势图
 *
 * 工作台模式下该面板被 .wb-legacy-hidden 隐藏，quick 小窗与「开启监控」菜单项仍走这里。
 * 采样数据形状由 services/metrics.normalizeMetrics 收敛；阈值回退值取 constants。
 */
import { $, store, statusLabel, escapeHtml, activeSession } from './core.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { WARN_THRESHOLD, DANGER_THRESHOLD } from '../constants.js'
import { sparkSeries } from '../services/metrics.js'
import { metricsPanelHtml } from '../templates/metrics.js'

/* ========== metrics（旧监控面板） ========== */
function cssGet(name, fb) {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb
  } catch {
    return fb
  }
}

function drawSpark(canvas, values, color, warn, danger, last) {
  if (!canvas) return
  const dpr = window.devicePixelRatio || 1
  const w = canvas.clientWidth || 200
  const h = canvas.clientHeight || 36
  canvas.width = Math.floor(w * dpr)
  canvas.height = Math.floor(h * dpr)
  const ctx = canvas.getContext('2d')
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, w, h)
  if (!values.length) return
  const max = Math.max(100, ...values)
  const min = 0
  const n = values.length
  ctx.beginPath()
  values.forEach((v, i) => {
    const x = n === 1 ? 0 : (i / (n - 1)) * w
    const y = h - ((v - min) / (max - min || 1)) * (h - 4) - 2
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  let stroke = color
  if (last >= danger) stroke = cssGet('--danger')
  else if (last >= warn) stroke = cssGet('--warn')
  ctx.strokeStyle = stroke
  ctx.lineWidth = 1.6
  ctx.stroke()
}

export function renderMetrics() {
  const body = $('metrics-body')
  const status = $('metrics-status')
  const toggle = $('metrics-toggle')
  const s = activeSession()
  if (!body) return
  if (!s) {
    body.innerHTML = '<div class="empty">无会话</div>'
    if (status) status.textContent = ''
    if (toggle) toggle.textContent = '开启'
    return
  }
  if (status) {
    status.textContent =
      statusLabel(s.status) +
      (s.metricsOn ? ' · 采集中' : '') +
      (s.metrics.length ? ' · ' + s.metrics.length : '')
  }
  if (toggle) toggle.textContent = s.metricsOn ? '停止' : '开启'

  const last = s.metrics[s.metrics.length - 1]
  if (!last) {
    body.innerHTML = s.metricsOn
      ? '<div class="pk-loading-state" role="status">采样中…</div>'
      : '<div class="empty">未开启监控</div>'
    return
  }
  if (last.error) {
    body.innerHTML = '<div class="empty">' + escapeHtml(pluginErrorMessage(last.error, '资源采集失败，请重新开启监控。')) + '</div>'
    return
  }

  const warn = Number(store.state.ui.warnThreshold) || WARN_THRESHOLD
  const danger = Number(store.state.ui.dangerThreshold) || DANGER_THRESHOLD
  const { cpus, mems } = sparkSeries(s.metrics)
  body.innerHTML = metricsPanelHtml(last, warn, danger)

  const accent = cssGet('--accent', '#5b8cff')
  drawSpark($('spark-cpu'), cpus, accent, warn, danger, last.cpu)
  drawSpark($('spark-mem'), mems, accent, warn, danger, last.memPercent)
}


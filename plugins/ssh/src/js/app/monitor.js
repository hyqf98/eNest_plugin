/**
 * app/monitor.js — 旧监控面板的资源采样：启停、间隔同步、宿主 ssh.metrics 事件入列
 *
 * 工作台模式下该面板被 .wb-legacy-hidden 隐藏，但 quick 小窗与"开启监控"菜单项仍用它。
 * 间隔唯一读取源是 store.state.ui.monitorIntervalMs。
 */
import { $, api, store, sessions, state, toast, err, activeSession } from './core.js'
import { renderMetrics } from './render-metrics.js'
import { normalizeMetrics } from '../services/metrics.js'
import { MONITOR_INTERVAL_DEFAULT, SESSION_METRICS_MAX } from '../constants.js'

/** 采集间隔唯一读取源：store.state.ui.monitorIntervalMs */
export function monitorIntervalMs() {
  return Number(store.state.ui.monitorIntervalMs) || MONITOR_INTERVAL_DEFAULT
}

/** 把输入框当前值同步进 store（用户改值未触发 change 时兜底） */
export function syncMetricsInterval() {
  const input = $('metrics-interval')
  if (!input) return
  const v = Number(input.value)
  if (v && v !== store.state.ui.monitorIntervalMs) store.setUi({ monitorIntervalMs: v })
}

export async function startMetrics(s) {
  if (!s || s.kind === 'local' || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  try {
    await api.metricsStart(s.sessionId, monitorIntervalMs())
    s.metricsOn = true
    store.setUi({ monitorOn: true })
  } catch (e) {
    s.metricsOn = false
    const msg = err(e)
    toast(
      msg.includes('功能未就绪') || !api.hasHostSsh()
        ? '功能未就绪'
        : '监控启动失败：' + msg,
      'error'
    )
  }
  renderMetrics()
}

export async function stopMetrics(s) {
  if (!s) return
  try {
    if (s.sessionId) await api.metricsStop(s.sessionId)
  } catch {
    /* ignore */
  }
  s.metricsOn = false
  renderMetrics()
}

/** 宿主 ssh.metrics 推送 → 对应会话的采样队列（保留最近 SESSION_METRICS_MAX 条） */
export function onMetricsPayload(payload) {
  const d = payload || {}
  const sid = d.sessionId || d.id
  const metrics = d.metrics || d.sample || d.data || d
  for (const s of sessions.values()) {
    if (s.sessionId === sid) {
      s.metrics.push({ ts: d.ts || Date.now(), ...normalizeMetrics(metrics) })
      if (s.metrics.length > SESSION_METRICS_MAX) s.metrics = s.metrics.slice(-SESSION_METRICS_MAX)
      if (state.activeSessionId === s.tabId) renderMetrics()
      // The server overview shows the same reading without opening a second connection.
      window.dispatchEvent(new CustomEvent('ssh-session-sample', { detail: { profileId: s.profileId, sessionId: sid, sample: metrics } }))
    }
  }
}

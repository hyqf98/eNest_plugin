/**
 * monitoring.js — 会话采样和服务器总览监控接口
 */
import { has, missing } from './common.js'

export function createMonitoringApi(api, global) {
  async function metricsStart(sessionId, intervalMs) {
    const m = api?.ssh?.metrics
    if (!has(m?.start)) throw missing('ssh.metrics.start')
    // 间隔统一来自 store.ui.monitorIntervalMs；入参缺失时兜底读取
    const ms =
      Number(intervalMs) ||
      Number(global.SshStore?.state?.ui?.monitorIntervalMs) ||
      5000
    return m.start({ sessionId, intervalMs: ms })
  }

  async function metricsStop(sessionId) {
    const m = api?.ssh?.metrics
    if (!has(m?.stop)) return false
    try {
      return await m.stop({ sessionId })
    } catch {
      return m.stop(sessionId)
    }
  }

  async function monitorSync(targets) {
    const m = api?.ssh?.monitor
    if (!has(m?.sync)) throw missing('ssh.monitor.sync')
    return m.sync(targets)
  }

  async function monitorStop() {
    const m = api?.ssh?.monitor
    if (!has(m?.stop)) return false
    return m.stop()
  }

  async function monitorRefresh(profileIds) {
    const m = api?.ssh?.monitor
    if (!has(m?.refresh)) return false
    return m.refresh(profileIds)
  }

  async function monitorSetInterval(intervalMs) {
    const m = api?.ssh?.monitor
    if (!has(m?.setInterval)) return false
    return m.setInterval(intervalMs)
  }

  return { metricsStart, metricsStop, monitorSync, monitorStop, monitorRefresh, monitorSetInterval }
}

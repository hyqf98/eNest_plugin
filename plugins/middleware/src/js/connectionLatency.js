/**
 * connectionLatency.js — 按会话键记录并展示最近一次请求延迟的内存表（setLatency / forgetLatency / 渲染节点）
 */
import { el, fmt } from './components.js'

const latencyBySession = new Map()

function renderLatency(indicator, latency) {
  indicator.hidden = !Number.isFinite(latency)
  indicator.textContent = indicator.hidden ? '' : fmt.ms(latency)
}

export function connectionLatency(sessionKey) {
  const indicator = el('span', {
    id: 'connection-latency', class: 'connection-latency', title: '最近一次概览请求耗时',
    dataset: { sessionKey }
  })
  renderLatency(indicator, latencyBySession.get(sessionKey))
  return indicator
}

export function setLatency(sessionKey, latency) {
  if (!Number.isFinite(latency)) return
  latencyBySession.set(sessionKey, latency)
  const indicator = document.getElementById('connection-latency')
  if (indicator?.dataset.sessionKey === sessionKey) renderLatency(indicator, latency)
}

export function forgetLatency(sessionKey) {
  latencyBySession.delete(sessionKey)
  const indicator = document.getElementById('connection-latency')
  if (indicator?.dataset.sessionKey === sessionKey) renderLatency(indicator)
}

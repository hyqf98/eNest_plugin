/**
 * connectionLatency.js — 按会话键记录并展示最近一次请求延迟的内存表（setLatency / forgetLatency / 渲染节点）
 * 状态栏按会话显示最近一次请求耗时：渲染节点带 data-session-key，
 * 更新时按会话键刷新全部匹配的节点。
 */
import { el, fmt } from './components.js'

const latencyBySession = new Map()

function renderLatency(indicator, latency) {
  indicator.hidden = !Number.isFinite(latency)
  indicator.textContent = indicator.hidden ? '' : fmt.ms(latency)
}

function indicatorsOf(sessionKey) {
  return document.querySelectorAll(`.connection-latency[data-session-key="${CSS.escape(sessionKey)}"]`)
}

export function connectionLatency(sessionKey) {
  const indicator = el('span', {
    class: 'connection-latency', title: '最近一次概览请求耗时',
    dataset: { sessionKey }
  })
  renderLatency(indicator, latencyBySession.get(sessionKey))
  return indicator
}

export function setLatency(sessionKey, latency) {
  if (!Number.isFinite(latency)) return
  latencyBySession.set(sessionKey, latency)
  for (const indicator of indicatorsOf(sessionKey)) renderLatency(indicator, latency)
}

export function forgetLatency(sessionKey) {
  latencyBySession.delete(sessionKey)
  for (const indicator of indicatorsOf(sessionKey)) renderLatency(indicator)
}

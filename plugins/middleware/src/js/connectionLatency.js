/**
 * connectionLatency.js — 按会话键记录并展示最近一次请求延迟的内存表（setLatency / forgetLatency / 渲染节点）
 * 同一会话的指示器可以有多个（子导航右侧一个、状态栏右侧一个）：渲染节点带 data-session-key，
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
  let changed = false
  for (const indicator of indicatorsOf(sessionKey)) {
    if (indicator.hidden) changed = true // 从无到有：节点从 display:none 变成有宽度，会让标签条里的分段组变宽
    renderLatency(indicator, latency)
  }
  if (changed) document.dispatchEvent(new CustomEvent('mw-latency-shown'))
}

export function forgetLatency(sessionKey) {
  latencyBySession.delete(sessionKey)
  for (const indicator of indicatorsOf(sessionKey)) renderLatency(indicator)
}

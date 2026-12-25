/**
 * tail.js — 实时监听：startTail / onTailMessage / togglePause / stopTail + LIVE 条
 * 订阅必须先于 tail.start 建立，否则早期事件丢失；暂停 = 只停渲染不清流；缓冲上限 MAX_ROWS。
 * liveBar 在未监听时隐藏；stopTail(true) 会额外调 tail.stop（会话已关时静默）。
 */
import { MAX_ROWS } from './state.js'
import { createLiveElements, liveInfoTemplate } from './templates.js'

/** 创建监听控制器；grid = simpleGrid 实例，requestState = .request-status，tailBtn = 筛选条里的「开始监听」按钮 */
export function createTail(s, { grid, viewer, requestState, queryButton, tailBtn, topicInput, textIn, locateRef }) {
  const { api } = s.ctx

  const { liveBar, liveInfo, pauseBtn, clearBtn, stopBtn } = createLiveElements()
  pauseBtn.addEventListener('click', togglePause)
  clearBtn.addEventListener('click', () => {
    s.rows = []
    grid.update([])
    viewer.renderEmptyDetail()
    requestState.hidden = true
  })
  stopBtn.addEventListener('click', () => stopTail(true))

  /* —— 实时监听 —— */
  async function startTail() {
    if (s.tail || s.queryPending || s.destroyed) return
    const topic = topicInput.value.trim()
    if (!topic) { api.toast(`请先填写 ${s.label}`, 'warn'); return }
    const tailId = `tail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    // 订阅必须先于 tail.start 建立，否则早期事件丢失
    const unsub = api.onMwData((data) => {
      if (!s.tail || data?.sessionKey !== s.ctx.sessionKey || data?.tailId !== tailId) return
      onTailMessage(data.message)
    })
    s.tail = { tailId, unsub, paused: false, count: 0, topic }
    const currentTail = s.tail
    tailBtn.disabled = true
    queryButton.disabled = true
    try {
      const filter = (locateRef() === 'key' && textIn.value.trim()) ? textIn.value.trim() : undefined
      await api.mw('tail.start', { sessionKey: s.ctx.sessionKey, tailId, topic, filter })
      if (s.destroyed || s.tail !== currentTail) { await api.mw('tail.stop', { tailId }).catch(() => {}); return }
      liveBar.classList.remove('mw-hidden')
      requestState.hidden = true
      tailBtn.disabled = true
      updateLiveInfo(topic)
    } catch (e) {
      if (s.tail !== currentTail) return
      await stopTail(false)
      if (!s.destroyed) { requestState.hidden = false; requestState.textContent = `监听失败：${e.message}`; requestState.dataset.state = 'error' }
    }
  }
  function onTailMessage(m) {
    if (!m) return
    s.tail.count++
    s.rows.unshift({ ...m, __rid: `${s.tail.tailId}:${s.tail.count}` })
    if (s.rows.length > MAX_ROWS) s.rows.length = MAX_ROWS
    const tail = s.tail
    if (!tail.frame) tail.frame = requestAnimationFrame(() => {
      if (s.tail !== tail || s.destroyed) return
      tail.frame = 0
      if (!tail.paused) grid.updateLive(s.rows)
      updateLiveInfo(tail.topic)
    })
  }
  function updateLiveInfo(topic) {
    liveInfo.innerHTML = liveInfoTemplate(topic, s.tail.count)
  }
  function togglePause() {
    if (!s.tail) return
    s.tail.paused = !s.tail.paused
    pauseBtn.textContent = s.tail.paused ? '继续' : '暂停'
    if (!s.tail.paused) grid.updateLive(s.rows)
  }
  async function stopTail(callStop) {
    if (!s.tail) return
    const { tailId, unsub, frame } = s.tail
    if (frame) cancelAnimationFrame(frame)
    if (!s.destroyed && frame && !s.tail.paused) grid.updateLive(s.rows)
    s.tail = null
    unsub()
    liveBar.classList.add('mw-hidden')
    tailBtn.disabled = false
    queryButton.disabled = false
    pauseBtn.textContent = '暂停'
    if (callStop) {
      try { await api.mw('tail.stop', { sessionKey: s.ctx.sessionKey, tailId }) } catch { /* 会话可能已关闭 */ }
    }
  }

  return { liveBar, liveInfo, pauseBtn, tailBtn, startTail, stopTail }
}

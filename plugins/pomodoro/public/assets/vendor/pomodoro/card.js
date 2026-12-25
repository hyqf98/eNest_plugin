// 番茄钟托盘卡片。只展示 src/tray.mjs 提供的快照，点击或键盘激活整张卡片时打开插件。
(() => {
  'use strict'
  const tray = window.enestTray
  const card = document.querySelector('button')
  const field = id => document.getElementById(id)

  function clock(ms) {
    const seconds = Math.ceil(ms / 1000)
    return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
  }

  function stateLabel(data) {
    if (data.status === 'idle') return '待开始'
    if (data.status === 'running') return `${data.phaseLabel}进行中`
    return `${data.phaseLabel}已暂停`
  }

  // 对齐宿主给的截止时间，每秒只更新数字和圆环。关闭面板后连同卡片一起停止。
  let tick
  function updateClock(data) {
    const running = data.status === 'running' && Number.isFinite(data.deadline)
    const remaining = running ? Math.max(0, data.deadline - Date.now()) : data.remainingMs
    // 与插件表盘一致，彩色弧线表示本阶段还剩多少时间。
    const fraction = data.totalMs > 0 ? Math.min(1, remaining / data.totalMs) : 1 - data.progress
    field('time').textContent = clock(remaining)
    field('arc').setAttribute('stroke-dasharray', `${fraction * 100} 100`)
    field('arc').setAttribute('opacity', fraction > 0 ? '1' : '0')
    if (!running) return
    if (remaining === 0) {
      field('state').textContent = `${data.phaseLabel}已结束`
      card.dataset.status = 'ended'
    } else {
      tick = setTimeout(() => updateClock(data), remaining % 1000 || 1000)
    }
  }
  window.addEventListener('pagehide', () => clearTimeout(tick), { once: true })

  function render(data) {
    const idle = data.status === 'idle'
    card.dataset.phase = data.phase
    card.dataset.status = data.status
    field('state').textContent = stateLabel(data)
    field('cycle').textContent = idle ? '' : `第 ${data.cycle} 轮`
    updateClock(data)
    field('count').textContent = data.todayCount
    field('minutes').textContent = data.todayMinutes
  }

  // 旧宿主只派发主题事件，新宿主在回调前已注入颜色和字体。
  tray.onTheme(({ mode, tokens }) => {
    const root = document.documentElement
    if (root.style.getPropertyValue('--font-scale')) return
    root.dataset.enestTheme = mode
    for (const [name, value] of Object.entries(tokens ?? {})) {
      if (name.startsWith('--') && typeof value === 'string') root.style.setProperty(name, value)
    }
  })

  // 收到快照后再报自然高度，避免把加载提示的高度记作卡片高度。字体和换行变化也会重新测量。
  const observer = new ResizeObserver(() => tray.setHeight(Math.ceil(card.getBoundingClientRect().height)))
  tray.onData((_reqId, data) => {
    clearTimeout(tick)
    const available = ['idle', 'running', 'paused'].includes(data?.status)
    field('status').hidden = available
    field('details').hidden = !available
    if (available) render(data)
    else {
      field('state').textContent = ''
      field('status').textContent = '暂无计时数据，打开番茄钟'
    }
    observer.observe(card)
  })

  card.addEventListener('click', async () => {
    if (card.getAttribute('aria-busy') === 'true') return
    card.setAttribute('aria-busy', 'true')
    field('error').textContent = ''
    try {
      const result = await tray.open({ code: 'tray.card' })
      if (!result.ok) throw new Error(result.error)
    } catch {
      field('error').textContent = '打开失败，点击重试'
    } finally {
      card.removeAttribute('aria-busy')
    }
  })
  tray.ready()
})()

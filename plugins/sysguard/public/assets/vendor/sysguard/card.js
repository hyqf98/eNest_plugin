/** 只读取面板下发的整机快照。仪表和趋势均以实际读数为准。 */
(() => {
  'use strict'
  const tray = window.enestTray
  const card = document.querySelector('button')
  const field = id => document.getElementById(id)
  const observer = new ResizeObserver(() => tray.setHeight(Math.ceil(card.getBoundingClientRect().height)))
  const history = []
  const cells = Array.from({ length: 16 }, (_, index) => {
    const cell = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    cell.setAttribute('x', String(11 + index % 4 * 6))
    cell.setAttribute('y', String(29 - Math.floor(index / 4) * 6))
    cell.setAttribute('width', '4')
    cell.setAttribute('height', '4')
    cell.setAttribute('rx', '1.2')
    field('cells').append(cell)
    return cell
  })

  function percent(id, input) {
    const value = Number.isFinite(input) ? Math.max(0, Math.min(100, input)) : null
    field(id).textContent = value == null ? '—' : Math.round(value) + '%'
    return value
  }

  // 首次读数用芯片格子表示占用。收到连续采样后绘制最多十二点的真实趋势，缺值和长间隔断开。
  function drawGpu(value, now) {
    const last = history.at(-1)
    if (last && last.at === now) return
    if (value == null || (last && (now < last.at || now - last.at > 9000))) history.length = 0
    if (value != null) history.push({ at: now, value })
    if (history.length > 12) history.shift()
    const chart = history.length >= 2
    field('chip').setAttribute('visibility', chart ? 'hidden' : 'visible')
    field('history').setAttribute('visibility', chart ? 'visible' : 'hidden')
    if (!chart) {
      const lit = Math.round((value ?? 0) * cells.length / 100)
      cells.forEach((cell, index) => cell.setAttribute('opacity', index < lit ? '1' : '.17'))
      return
    }
    const first = history[0].at
    const duration = Math.max(now - first, 1)
    const points = history.map(point => {
      const x = 4 + 36 * (point.at - first) / duration
      const y = 37 - point.value * .3
      return x + ' ' + y
    })
    const path = 'M' + points.join('L')
    field('trend').setAttribute('d', path)
    field('area').setAttribute('d', path + 'V37H4Z')
    field('latest').setAttribute('cy', String(37 - value * .3))
  }

  let animated = false
  let visible = false
  function syncMotion() {
    card.dataset.motion = animated && visible && !document.hidden ? 'on' : 'off'
  }
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    syncMotion()
  })
  visibility.observe(card)
  document.addEventListener('visibilitychange', syncMotion)

  const offData = tray.onData((_reqId, data) => {
    field('metrics').removeAttribute('aria-busy')
    field('metrics').hidden = !data
    field('status').textContent = data?.time ? '更新于 ' + data.time : '暂时无法读取'
    animated = Boolean(data?.animate)
    syncMotion()
    if (!data) {
      history.length = 0
    } else {
      const easing = seconds => 'steps(' + Math.max(2, Math.round(data.fps * seconds)) + ', end)'
      card.style.setProperty('--easing', data.fps ? easing(.42) : 'ease-out')
      card.style.setProperty('--tm-wave-easing', data.fps ? easing(3.4) : 'linear')
      const cpu = percent('cpu', data.cpu)
      field('needle').style.visibility = cpu == null ? 'hidden' : 'visible'
      field('needle').style.transform = 'rotate(' + ((cpu ?? 0) * 2.7 - 135) + 'deg)'
      field('gauge').style.strokeDashoffset = String(100 - (cpu ?? 0))
      field('gauge').style.visibility = cpu ? 'visible' : 'hidden'
      percent('memory', data.memory)
      field('level').style.transform = 'translateY(' + data.memorySurface + ')'
      drawGpu(percent('gpu', data.gpu), data.at)
      for (const id of ['read', 'write', 'receive', 'send']) {
        field(id).textContent = data[id] === '0' ? '0 B/s' : data[id] ?? '—'
      }
    }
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
  window.addEventListener('pagehide', () => {
    offData()
    observer.disconnect()
    visibility.disconnect()
    document.removeEventListener('visibilitychange', syncMotion)
  }, { once: true })
  // 先排好仪表和读写行，再填入两帧计数器算出的真值。主题改变时继续同步高度。
  observer.observe(card)
  tray.ready()
})()

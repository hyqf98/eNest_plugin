// 中国日历托盘卡片。只展示 src/tray.mjs 提供的快照，点击或键盘激活整张卡片时打开插件。
(() => {
  'use strict'
  const tray = window.enestTray
  const card = document.querySelector('button')
  const field = id => document.getElementById(id)

  function daysUntil(item) {
    if (item.today) return '假期中'
    if (item.daysUntil === 1) return '明天'
    return `还有 ${item.daysUntil} 天`
  }

  function render(data) {
    field('day').textContent = data.day
    field('weekday').textContent = `星期${data.weekday}`
    field('lunar').textContent = `${data.lunarMonth}${data.lunarDay}`
    field('meta').textContent = `${data.yearGanzhi}${data.zodiac}年 · ${data.dayGanzhi}日`

    const [next, after] = data.holidays ?? []
    const festivals = field('festivals')
    festivals.replaceChildren()
    for (const festival of data.festivals ?? []) {
      if (next?.today && festival.name === next.name) continue
      const label = document.createElement('span')
      label.dataset.type = festival.type
      label.textContent = festival.name
      festivals.append(label)
    }

    field('holidays').hidden = !next
    if (!next) return
    field('next').textContent = next.name
    field('until').textContent = daysUntil(next)
    field('schedule').textContent = `${next.start} 起 · 连休 ${next.days} 天`
    field('holidays').title = after ? `再下一个假期为${after.name}，还有 ${after.daysUntil} 天` : ''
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
    const available = Number.isInteger(data?.day)
    field('status').hidden = available
    field('details').hidden = !available
    if (available) render(data)
    else field('status').textContent = '暂无日历数据，打开中国日历'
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

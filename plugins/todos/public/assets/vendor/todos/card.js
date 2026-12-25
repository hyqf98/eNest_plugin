// 待办清单托盘卡片。只展示 src/tray.mjs 提供的快照，点击或键盘激活整张卡片时打开插件。
(() => {
  'use strict'
  const tray = window.enestTray
  const card = document.querySelector('button')
  const field = id => document.getElementById(id)

  function taskRow(task) {
    const row = field('item').content.firstElementChild.cloneNode(true)
    row.dataset.state = task.state
    const name = row.querySelector('.name')
    name.textContent = task.text.trim() || '未命名任务'
    name.title = name.textContent
    if (!task.high) row.querySelector('.flag').remove()
    if (task.due) {
      const date = task.due.slice(5).replace('-', '/')
      row.querySelector('.date').textContent = task.state === 'due-today' ? '今天' : date
      row.querySelector('.due').title = task.state === 'overdue' ? `逾期 ${task.due}` : task.due
    } else {
      row.querySelector('.due').remove()
    }
    return row
  }

  function render(data) {
    field('overdue').textContent = data.overdue > 0 ? `逾期 ${data.overdue}` : ''
    field('total').textContent = data.remaining || ''
    field('progress').hidden = !data.totalToday
    card.dataset.complete = String(data.totalToday > 0 && data.doneToday === data.totalToday)
    field('count').textContent = `${data.doneToday} / ${data.totalToday}`

    const upcoming = data.upcoming ?? []
    field('items').replaceChildren(...upcoming.map(taskRow))
    field('empty').hidden = data.remaining > 0
    field('summary').textContent = data.doneToday ? '全部完成' : '暂无待办'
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
    const available = Number.isInteger(data?.totalToday)
    field('status').hidden = available
    field('details').hidden = !available
    if (available) render(data)
    else {
      field('total').textContent = ''
      field('overdue').textContent = ''
      field('status').textContent = '暂无待办数据，打开待办清单'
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

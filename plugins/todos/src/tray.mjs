/**
 * tray.mjs —— 待办清单托盘卡片的内容计算
 * 只做纯计算，不读存储：输入是界面已加载并归一化过的任务列表，输出是卡片页面要画的纯数据。
 * 由 App 在数据就绪后把计算结果交给宿主（见 App.jsx 里的 tray 登记）。
 */
const CARD_LIMIT = 3

const todayKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const sameDay = (ts) => {
  const d = new Date(ts), n = new Date()
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
}

/** 与界面 dueState 同一套判断：逾期优先于今天到期。 */
const dueState = (task, day) => {
  if (!task.due || task.done) return ''
  if (task.due < day) return 'overdue'
  if (task.due === day) return 'due-today'
  return ''
}

/**
 * 算卡片内容。
 * 今日完成度与界面顶部的进度环同一口径，统计截至今天仍未完成的到期任务与今天完成的任务。
 */
export function todoCard(tasks) {
  const day = todayKey()
  const open = tasks.filter((task) => !task.done && !task.archived)
  const doneToday = tasks.filter((task) => task.done && !task.archived && task.updatedAt && sameDay(task.updatedAt)).length
  const pendingToday = open.filter((task) => task.due && task.due <= day).length
  const overdue = open.filter((task) => dueState(task, day) === 'overdue').length
  const totalToday = doneToday + pendingToday

  const upcoming = open
    .map((task) => ({ task, state: dueState(task, day) }))
    .sort((a, b) => {
      // 日期从近到远，余下位置补上没有截止日的任务，避免新建待办只显示数量。
      const dueA = a.task.due || '9999-12-31'
      const dueB = b.task.due || '9999-12-31'
      if (dueA !== dueB) return dueA < dueB ? -1 : 1
      return Number(b.task.priority === 'high') - Number(a.task.priority === 'high') || Number(b.task.pinned) - Number(a.task.pinned)
    })
    .slice(0, CARD_LIMIT)
    .map(({ task, state }) => ({ text: task.text, due: task.due, state, high: task.priority === 'high' }))

  return {
    doneToday,
    totalToday,
    percent: totalToday ? Math.round((doneToday / totalToday) * 100) : 0,
    overdue,
    remaining: open.length,
    upcoming,
  }
}

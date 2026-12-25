/**
 * tray.mjs —— 番茄钟托盘卡片的内容计算
 * 只做纯计算：输入是计时控制器给出的快照（timer/pomodoro.js 的 get()），输出是卡片页面要画的纯数据。
 * 今日完成数与界面统计条同一口径（见 jsx/App.jsx 的统计摘要）：记录 counted 为真且结束于今天。
 */
const PHASE_LABELS = { focus: '专注', break: '短休息', longBreak: '长休息' }

const sameDay = (a, b) => {
  const x = new Date(a), y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/**
 * 算卡片内容。
 * remainingMs 是「算的那一刻」还剩多少：运行中要用截止时刻减当前时刻，快照里的值是上次保存的、会过时；
 * 暂停时快照里的值就是准的。运行中卡片用同一个截止时刻更新本阶段的剩余秒数。
 */
export function pomodoroCard(snapshot, now = Date.now(), idleMinutes) {
  if (!snapshot?.state) return null
  const state = snapshot.state
  const counted = (snapshot.records ?? []).filter((record) => record.counted)
  const today = counted.filter((record) => sameDay(record.endedAt, now))
  const running = state.status === 'running' && Number.isFinite(state.deadline)
  const idle = state.status === 'idle'
  const minutes = {
    focus: idle ? idleMinutes ?? state.options.focusMin : state.options.focusMin,
    break: state.options.breakMin,
    longBreak: state.options.longBreakMin,
  }
  const totalMs = minutes[state.phase] * 60000
  const remainingMs = idle ? totalMs : Math.max(0, running ? state.deadline - now : state.remainingMs)
  return {
    status: state.status,
    phase: state.phase,
    phaseLabel: PHASE_LABELS[state.phase] ?? state.phase,
    cycle: state.cycle,
    remainingMs,
    deadline: running ? state.deadline : null,
    totalMs,
    // 本阶段的进度，0 到 1；用于画进度条。待开始时是 0。
    progress: idle || totalMs <= 0 ? 0 : Math.min(1, Math.max(0, 1 - remainingMs / totalMs)),
    todayCount: today.length,
    todayMinutes: Math.round(today.reduce((sum, record) => sum + record.durationMs, 0) / 60000),
  }
}

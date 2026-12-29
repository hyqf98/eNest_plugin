/** 卡片只接收插件筛选后的在运行会话，时间来自开始事件或最近一次会话活动。 */
const tray = window.enestTray
const card = document.querySelector('button')
const field = id => document.getElementById(id)
const sources = { quick: '快速对话', web: '网页会话', subagent: '子任务' }

function taskTime(task) {
  if (task.startedAt) {
    const seconds = Math.max(0, Math.floor((Date.now() - task.startedAt) / 1000))
    if (seconds < 60) return '已运行 ' + seconds + ' 秒'
    const minutes = Math.floor(seconds / 60)
    return '已运行 ' + (minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' : '') + minutes % 60 + ' 分钟'
  }
  if (!task.updatedAt) return ''
  return '最近提问 ' + new Date(task.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function row(task) {
  const item = field('item').content.firstElementChild.cloneNode(true)
  const title = item.querySelector('.title')
  title.textContent = title.title = task.title
  item.querySelector('.source').textContent = [sources[task.source], task.phase].filter(Boolean).join(' · ')
  item.querySelector('.time').textContent = taskTime(task)
  return item
}

const observer = new ResizeObserver(() => tray.setHeight(Math.ceil(card.getBoundingClientRect().height)))
tray.onData((_reqId, data) => {
  const tasks = Array.isArray(data?.tasks) ? data.tasks : []
  const warning = !data ? '暂时无法读取任务' : data.web === 'unavailable' ? '网页任务状态暂不可用' : data.web === 'starting' ? '网页服务启动中' : ''
  const notes = []
  if (data?.total > tasks.length) {
    notes.push('另有 ' + (data.total - tasks.length) + ' 个运行任务')
    if (data.quick && data.quick < data.total) notes.push('共 ' + data.quick + ' 个快速对话')
  }
  if (tasks.length && warning) notes.push(warning)
  card.dataset.running = String(tasks.length > 0)
  field('summary').textContent = tasks.length ? data.total + ' 个任务运行中' : warning || '暂无运行任务'
  field('tasks').replaceChildren(...tasks.map(row))
  field('note').textContent = notes.join(' · ')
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
  } finally { card.removeAttribute('aria-busy') }
})
tray.ready()

const field = id => document.getElementById(id)
const actions = [...document.querySelectorAll('[data-action]')], pending = new Map()
let port, sequence = 0, generation = 0, listening = false, busy = false, cursor = '0', previousPattern = '', timer
let messages = []

function theme(value) {
  document.documentElement.dataset.runner = value?.runner === 'courier' ? 'courier' : 'sprout'
  for (const [name, token] of Object.entries(value?.tokens || {})) if (/^--[\w-]+$/.test(name)) document.documentElement.style.setProperty(name, token)
  document.documentElement.style.colorScheme = value?.dark ? 'dark' : 'light'
}
function refresh() {
  // 连接和用户发起的请求显示等待，后台监听消息时保持普通状态文字。
  field('status').classList.toggle('pk-loading-state', !port || busy)
  field('status').classList.toggle('is-compact', !port || busy)
  const mode = field('mode').value
  document.querySelectorAll('[data-mode]').forEach(item => { item.hidden = item.dataset.mode !== mode })
  actions.forEach(button => { const action = button.dataset.action; button.disabled = !port || busy || (action === 'listen.stop' ? !listening : action === 'listen.start' && listening) })
  field('mode').disabled = listening || busy; field('name').disabled = listening || busy
}
function request(action, input = {}) {
  if (!port) return Promise.reject(new Error('工作台连接不可用，请重开页面'))
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const handle = setTimeout(() => { pending.delete(id); reject(new Error('请求超时，请确认操作结果后再试')) }, 300000)
    pending.set(id, { resolve, reject, handle }); port.postMessage({ id, action, input })
  })
}
window.addEventListener('message', event => {
  if (port || event.source !== parent || event.data?.type !== 'enest.extension.view.v1' || !event.ports[0]) return
  theme(event.data.theme); port = event.ports[0]
  port.onmessage = ({ data }) => {
    if (data?.type === 'theme') { theme(data.theme); return }
    const call = pending.get(data?.id); if (!call) return
    pending.delete(data.id); clearTimeout(call.handle)
    if (data.error) call.reject(new Error(data.error)); else call.resolve(data.value)
  }
  field('status').textContent = '已连接。监听仅在此页打开时运行。'; refresh()
})
function render(value) { field('output').textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2) }
async function poll(ticket) {
  if (!listening || ticket !== generation) return
  try {
    const result = await request('listen.poll')
    if (!listening || ticket !== generation) return
    messages.push(...result.messages); messages = messages.slice(-80)
    if (result.messages.length) render(messages.map(item => `${item.at ? new Date(item.at).toLocaleTimeString() : item.id}  ${item.body}`).join('\n'))
    if (result.dropped) field('status').textContent = `消息过快，已略过 ${result.dropped} 条；显示最近 80 条。`
    timer = setTimeout(() => { void poll(ticket) }, field('mode').value === 'pubsub' ? 700 : 100)
  } catch (error) {
    if (ticket !== generation) return
    listening = false; field('status').textContent = error.message; refresh(); await request('listen.stop').catch(() => {})
  }
}
async function run(action) {
  if (busy) return
  busy = true
  field('status').textContent = '正在处理请求…'
  refresh()
  try {
    const name = field('name').value.trim(), pattern = name ? `${name}*` : '*'
    if (pattern !== previousPattern) { cursor = '0'; previousPattern = pattern }
    const result = await request(action, { name, pattern, cursor, mode: field('mode').value, group: field('group').value.trim(), position: field('position').value.trim(), field: field('field').value.trim(), payload: field('payload').value })
    if (action === 'listen.start') { listening = true; messages = []; render('等待新消息…'); field('status').textContent = `正在监听 ${name}`; void poll(++generation) }
    else if (action === 'listen.stop') { generation++; clearTimeout(timer); listening = false; field('status').textContent = '监听已停止。' }
    else {
      if (action === 'streams') cursor = String(result.cursor)
      field('status').textContent = action === 'streams' && cursor !== '0' ? '已返回一页，再点「浏览 Streams」继续。' : '操作已完成。'
      render(action === 'streams' ? result.streams : result)
    }
  } catch (error) { field('status').textContent = error.message }
  finally { busy = false; refresh() }
}
field('mode').addEventListener('change', refresh)
actions.forEach(button => button.addEventListener('click', () => { void run(button.dataset.action) }))
window.addEventListener('pagehide', () => { generation++; listening = false; clearTimeout(timer); port?.close(); for (const item of pending.values()) clearTimeout(item.handle); pending.clear() }, { once: true })
refresh()

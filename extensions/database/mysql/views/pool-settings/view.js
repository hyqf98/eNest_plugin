const fields = document.querySelector('fieldset'), save = document.getElementById('save')
const pool = document.getElementById('pool-size'), status = document.getElementById('status')
let port, sequence = 0, deadline, sizing

function applyTheme(theme) {
  for (const [name, value] of Object.entries(theme?.tokens ?? {})) document.documentElement.style.setProperty(name, value)
  document.documentElement.style.colorScheme = theme?.dark ? 'dark' : 'light'
}

function request(action, input = {}) {
  fields.disabled = true
  port.postMessage({ id: ++sequence, action, input })
  deadline = setTimeout(() => { port.close(); status.textContent = '工作台响应超时，请重新打开设置。' }, 30000)
}

window.addEventListener('message', event => {
  if (port || event.source !== parent || event.data?.type !== 'enest.extension.view.v1' || !event.ports[0]) return
  applyTheme(event.data.theme); port = event.ports[0]
  port.onmessage = ({ data }) => {
    if (data?.type === 'theme') { applyTheme(data.theme); return }
    if (data?.id !== sequence) return
    clearTimeout(deadline)
    if (data.error) { status.textContent = data.error; fields.disabled = sequence === 1; return }
    pool.value = String(data.value.poolSize); fields.disabled = false
    status.textContent = sequence === 1 ? '' : '已保存，下次连接时生效。'
  }
  sizing = new ResizeObserver(([entry]) => port.postMessage({ type: 'layout', contentHeight: Math.ceil(entry.borderBoxSize[0].blockSize) }))
  sizing.observe(document.querySelector('main'), { box: 'border-box' })
  request('settings.read')
})
function saveSettings() {
  if (port && !fields.disabled && pool.reportValidity()) request('settings.save', { values: { poolSize: pool.valueAsNumber } })
}
save.addEventListener('click', saveSettings)
pool.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); saveSettings() }
})
window.addEventListener('pagehide', () => { clearTimeout(deadline); sizing?.disconnect(); port?.close() }, { once: true })

const fields = document.querySelector('fieldset'), save = document.getElementById('save')
const pool = document.getElementById('pool-size'), status = document.getElementById('status')
let port, sequence = 0, sizing
// 等待工作台发来通信端口的阶段也计入首读超时。
let deadline = setTimeout(onTimeout, 30000)

function applyTheme(theme) {
  document.documentElement.dataset.runner = theme?.runner === 'courier' ? 'courier' : 'sprout'
  for (const [name, value] of Object.entries(theme?.tokens ?? {})) document.documentElement.style.setProperty(name, value)
  document.documentElement.style.colorScheme = theme?.dark ? 'dark' : 'light'
}

function finishLoading() {
  status.removeAttribute('aria-busy')
  status.classList.remove('pk-loading-state', 'is-compact')
}

function onTimeout() {
  // 忽略已排队的迟到回复，避免超时提示被旧请求覆盖。
  sequence++
  port?.close()
  finishLoading()
  status.textContent = '工作台响应超时，请重新打开设置。'
}

function request(action, input = {}) {
  fields.disabled = true
  if (!fields.hidden) {
    status.classList.add('pk-loading-state', 'is-compact')
    status.setAttribute('aria-busy', 'true')
    status.textContent = '正在保存设置…'
    deadline = setTimeout(onTimeout, 30000)
  }
  port.postMessage({ id: ++sequence, action, input })
}

window.addEventListener('message', event => {
  if (sequence || event.source !== parent || event.data?.type !== 'enest.extension.view.v1' || !event.ports[0]) return
  applyTheme(event.data.theme); port = event.ports[0]
  port.onmessage = ({ data }) => {
    if (data?.type === 'theme') { applyTheme(data.theme); return }
    if (data?.id !== sequence) return
    clearTimeout(deadline)
    finishLoading()
    if (data.error || data.value?.poolSize == null) {
      status.textContent = data.error || '工作台未返回连接池设置，请重新打开设置。'
      fields.disabled = fields.hidden
      return
    }
    pool.value = String(data.value.poolSize)
    fields.disabled = false
    fields.hidden = false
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

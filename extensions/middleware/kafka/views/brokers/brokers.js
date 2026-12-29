const refresh = document.querySelector('#refresh')
const cluster = document.querySelector('#cluster')
const status = document.querySelector('#status')
const table = document.querySelector('table')
const rows = document.querySelector('tbody')
let port, request = 0

function theme(value) {
  document.documentElement.dataset.runner = value?.runner === 'courier' ? 'courier' : 'sprout'
  document.documentElement.style.colorScheme = value?.dark ? 'dark' : 'light'
  for (const [key, token] of Object.entries(value?.tokens ?? {})) if (/^--[a-z][a-z0-9-]*$/.test(key) && typeof token === 'string') document.documentElement.style.setProperty(key, token)
}

function load() {
  if (!port) return
  refresh.disabled = true
  status.classList.add('pk-loading-state')
  status.classList.toggle('is-compact', !table.hidden)
  status.textContent = '正在读取集群…'
  port.postMessage({ id: ++request, action: 'overview', input: {} })
}

window.addEventListener('message', event => {
  if (port || event.source !== parent || event.data?.type !== 'enest.extension.view.v1' || !event.ports[0]) return
  port = event.ports[0]
  theme(event.data.theme)
  port.onmessage = ({ data }) => {
    if (data?.type === 'theme') { theme(data.theme); return }
    if (data?.id !== request) return
    refresh.disabled = false
    status.classList.remove('pk-loading-state', 'is-compact')
    if (data.error) { status.textContent = data.error; return }
    const { value } = data
    const brokers = Array.isArray(value?.brokers) ? value.brokers : []
    cluster.textContent = value?.clusterName ? `集群 ${value.clusterName}` : '当前连接'
    status.textContent = brokers.length ? `${brokers.length} 个 Broker` : '未返回 Broker 节点'
    rows.replaceChildren(...brokers.map(broker => {
      const row = document.createElement('tr')
      row.dataset.offline = String(broker.alive === false)
      for (const item of [broker.id, broker.host, broker.roles === 'controller' ? 'Controller' : broker.roles, broker.alive === false ? '离线' : '在线']) {
        const cell = document.createElement('td'); cell.textContent = item ?? '—'; row.append(cell)
      }
      return row
    }))
    table.hidden = !brokers.length
  }
  load()
})

refresh.addEventListener('click', load)

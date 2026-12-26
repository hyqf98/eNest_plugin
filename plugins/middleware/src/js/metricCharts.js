/** 每个页面独立保留图表选择，切换只使用本页已经采集的数据。 */
import { el } from './components.js'
import { sparkline, sampleBars } from './sparkline.js'

export function createMetricCharts() {
  let type = 'line'
  const samples = new Map()
  const controls = el('div', { class: 'seg metric-types', role: 'group', 'aria-label': '指标图表', hidden: true })
  for (const [value, label] of [['line', '折线'], ['bars', '柱状']]) {
    const button = el('button', { type: 'button', 'aria-pressed': String(type === value), class: type === value ? 'on' : '' }, label)
    button.addEventListener('click', () => {
      if (type === value) return
      type = value
      for (const item of controls.children) {
        item.classList.toggle('on', item === button)
        item.setAttribute('aria-pressed', String(item === button))
      }
      for (const [node, values] of samples) draw(node, values)
    })
    controls.append(button)
  }
  function draw(node, values) {
    // 单个采样值没有趋势，释放卡片宽度给读数与单位。
    const html = values.length < 2 ? '' : type === 'line' ? sparkline(values) : sampleBars(values)
    node.hidden = !html
    node.innerHTML = html
    if (!html) {
      samples.delete(node)
      controls.hidden = !samples.size
      return
    }
    controls.hidden = false
    if (!samples.has(node)) {
      node.addEventListener('pointerenter', () => {
        const points = samples.get(node)
        if (points) node.title = '最近 ' + points.length + ' 次采样 · 最低 ' + Math.min(...points) + ' · 最高 ' + Math.max(...points)
      })
    }
    samples.set(node, values)
  }
  function reset() {
    samples.clear()
    controls.hidden = true
  }
  return { controls, draw, reset, get type() { return type } }
}

/** 没有上报健康状态的节点单独计数，避免误判为离线。 */
export function brokerHealth(brokers) {
  const online = brokers.filter(item => item.alive === true).length
  const offline = brokers.filter(item => item.alive === false).length
  const groups = [[online, '在线', 'online'], [offline, '离线', 'offline'], [brokers.length - online - offline, '未知', 'unknown']]
  const bar = el('span', { class: 'broker-bar', 'aria-hidden': 'true' })
  const status = el('span', { class: 'broker-health' }, [bar])
  for (const [count, label, state] of groups) {
    if (!count) continue
    const segment = el('span', { class: state })
    segment.style.flexGrow = String(count)
    bar.append(segment)
    status.append(el('span', { class: state }, label + ' ' + count))
  }
  return status
}

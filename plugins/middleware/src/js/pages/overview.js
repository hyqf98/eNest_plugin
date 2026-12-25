/**
 * 概览页：overview action → 指标卡（metricsSpec 描述符，带流体折线）+ broker 列表 + 能力说明。
 * 指标每 5 秒静默采样一次，节点状态变化时同步刷新列表，每项保留最近 60 个点；
 * 页面 destroy 时清掉定时器。quick 模式下不自动采样，只读一次。
 */
import { fmt, chip, el, emptyState, simpleGrid, escapeHtml, fmtMetricValue, overviewNotes } from '@mw/components.js'
import { brokerHealth, createMetricCharts } from '@mw/metricCharts.js'
import { metricsSpecOf } from '@mw/kinds.js'

const SAMPLE_MS = 5_000
const MAX_SAMPLES = 60

function fmtMetric(specMap, key, value) {
  const spec = specMap.get(key)
  if (value == null || value === '') return '—'
  if (spec) return fmtMetricValue(spec, value)
  // 兜底：动态键（$SYS 等）猜单位
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string') return escapeHtml(value)
  const n = Number(value)
  if (!Number.isFinite(n)) return escapeHtml(String(value ?? '—'))
  if (/(bytes|size|disk|storage)/i.test(key) && !/rate/i.test(key)) return fmt.bytes(n)
  if (/(latency|duration|ms|time)\b/i.test(key)) return fmt.ms(n)
  return fmt.compact(n)
}

export default {
  id: 'overview',
  render(root, ctx) {
    const { api, conn, mode } = ctx
    root.innerHTML = ''

    let destroyed = false
    let timer = null
    let pending = false
    let rendered = false // 首次成功后置真：之后采样只更新指标卡，不整页重画
    let series = new Map() // 指标键 → number[]（最近 MAX_SAMPLES 个采样）
    let specMap = new Map()
    let brokerSnapshot = ''
    let cards = new Map() // 指标键 → { value, spark }

    const charts = createMetricCharts()
    const loading = el('div', { class: 'loading-bar' })
    const sampleTime = el('span', { class: 'overview-sample' })
    const refresh = el('button', { class: 'btn', onclick: () => load(true) }, '刷新')
    const toolbar = el('div', { class: 'toolbar mw-toolbar-end' }, [sampleTime, charts.controls, refresh])

    const body = el('div', { class: 'mw-scroll-body' })

    root.append(toolbar, body)

    function renderError(message) {
      body.replaceChildren(emptyState('获取概览失败', {
        hint: message, role: 'alert', action: el('button', { class: 'btn', onclick: () => load(true) }, '重试')
      }))
    }

    /** 把一次采样的数值推进各条序列，只更新指标卡的数字和折线 */
    function applyMetrics(ov) {
      const metrics = ov?.metrics && typeof ov.metrics === 'object' ? ov.metrics : {}
      for (const [key, card] of cards) {
        if (metrics[key] == null || metrics[key] === '') continue
        const n = Number(metrics[key])
        if (!Number.isFinite(n)) continue
        pushSample(key, n)
        const value = fmtMetric(specMap, key, metrics[key])
        if (card.value.textContent !== value) card.value.textContent = value
      }
      applySparklines()
    }

    function pushSample(key, n) {
      const list = series.get(key) ?? []
      list.push(n)
      if (list.length > MAX_SAMPLES) list.shift()
      series.set(key, list)
    }

    /** 数值相同的连续采样只画一条水平线，跳过相同图形的重复绘制。 */
    function applySparklines() {
      for (const [key, card] of cards) {
        const list = series.get(key) ?? []
        if (charts.type === 'line' && list.length > 2 && card.flat && list.at(-1) === list.at(-2)) continue
        card.flat = list.length >= 2 && list.every(value => value === list[0])
        charts.draw(card.spark, list)
      }
    }

    /**
     * 首次拿到数据时把整页（指标卡 + broker 列表 + 说明）画出来。
     * kept 是手动刷新前已有的采样序列：沿用并追加本次采样，曲线不断；首次渲染传 null，从第一个点起。
     */
    function renderOverview(ov, kept = null) {
      const disclosure = body.querySelector('.mw-disclosure')
      const expanded = disclosure?.open
      body.innerHTML = ''
      charts.reset()
      cards = new Map()
      series = kept ? new Map(kept) : new Map()
      const metrics = ov?.metrics && typeof ov.metrics === 'object' ? ov.metrics : {}
      // 指标卡按描述符顺序；未声明回落 metrics 原始键序
      const specList = ov?.metricSpecs?.length ? ov.metricSpecs : (metricsSpecOf(conn?.kind) ?? [])
      specMap = new Map(specList.map(s => [s.key, s]))
      const entries = specList.length
        ? specList.map(s => [s.key, metrics[s.key]]).filter(([, v]) => v !== undefined)
        : Object.entries(metrics)
      if (entries.length) {
        const grid = el('div', { class: 'metric-grid' })
        for (const [key, value] of entries) {
          const n = Number(value)
          // 本次采样推进序列：首次就是第一个点，手动刷新则接在旧序列后面
          if (value != null && value !== '' && Number.isFinite(n)) pushSample(key, n)
          const valueNode = el('div', { class: 'v' }, fmtMetric(specMap, key, value))
          const spark = el('div', { class: 'spark', 'aria-hidden': 'true' })
          spark.hidden = true
          const card = el('div', { class: 'metric-card' }, [
            el('div', { class: 'k', title: key }, specMap.get(key)?.label ?? key),
            valueNode,
            spark
          ])
          cards.set(key, { value: valueNode, spark })
          grid.appendChild(card)
        }
        body.appendChild(grid)
        applySparklines()
      }

      // —— broker 列表 ——
      const brokers = Array.isArray(ov?.brokers) ? ov.brokers : []
      if (brokers.length) {
        const section = el('div', { class: 'broker-list' }, [
          el('div', { class: 'broker-title' },
            ['Broker（' + brokers.length + '）', brokerHealth(brokers)])
        ])
        const grid = simpleGrid({
          columns: [
            { key: 'id', title: 'ID', num: true, width: '90px', render: (r) => escapeHtml(String(r.id ?? '—')) },
            { key: 'host', title: '地址', mono: true, render: (r) => escapeHtml(String(r.host ?? '—')) },
            { key: 'roles', title: '角色', render: (r) => r.roles ? escapeHtml(String(r.roles)) : '<span class="mw-muted">—</span>' },
            {
              key: 'alive', title: '状态', width: '110px',
              render: (r) => {
                if (r.alive === undefined || r.alive === null) return '<span class="mw-muted">—</span>'
                return r.alive
                  ? chip('在线', 'ok')
                  : chip('离线', 'bad')
              }
            }
          ],
          rowKey: (r) => `${r.id ?? ''}@${r.host ?? ''}`,
          emptyText: '无 broker 信息'
        })
        grid.update(brokers)
        section.appendChild(grid.root)
        body.appendChild(section)
      }

      // —— notes 能力/降级说明 ——
      if (!entries.length && !brokers.length) body.append(emptyState('暂无概览数据'))
      const notes = overviewNotes(ov)
      if (notes) {
        const next = notes.querySelector('.mw-disclosure')
        if (next) next.open = Boolean(expanded)
        body.append(notes)
      }
    }

    async function load(manual) {
      if (destroyed || pending) return
      pending = true
      if (manual || !rendered) refresh.disabled = true
      // 自动采样不盖住页面：只有第一次或手动刷新才显示加载条
      if ((!rendered || manual) && loading.parentNode !== root) {
        if (!rendered) body.innerHTML = ''
        root.insertBefore(loading, body)
      }
      try {
        const started = performance.now()
        const ov = await api.mw('overview', { sessionKey: ctx.sessionKey })
        if (destroyed) return
        ctx.reportLatency(performance.now() - started)
        const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
        sampleTime.textContent = '最近采样 ' + time + (mode === 'quick' ? '' : ' · 每 ' + SAMPLE_MS / 1000 + ' 秒采样')
        // 只比较列表展示的字段，节点有变化时才重新绘制分布和表格。
        const brokers = Array.isArray(ov?.brokers) ? ov.brokers : []
        const snapshot = JSON.stringify(brokers.map(({ id, host, roles, alive }) => [id, host, roles, alive]))
        if (rendered && !manual && brokerSnapshot === snapshot) { applyMetrics(ov); return }
        brokerSnapshot = snapshot
        const kept = rendered ? series : null
        rendered = true
        renderOverview(ov, kept)
        if (manual) api.toast('已刷新', 'success')
      } catch (err) {
        if (destroyed) return
        // 自动采样失败不把整页替换成错误态，只在已有内容时静默跳过；首次失败才整页报错
        if (rendered) {
          if (manual) api.toast(err?.message || '刷新失败', 'error')
          return
        }
        renderError(err?.message || String(err))
      } finally {
        pending = false
        refresh.disabled = false
        loading.remove()
      }
    }

    load(false)
    // 概览在 shell 模式下每 5 秒静默采样；quick 模式只读一次。
    // 只在页面真的看得见时才采样：插件窗口被切到后台（document.hidden），或者用户切到了别的工作标签
    // 且本页已被隐藏时，这一轮就跳过，不发请求；定时器本身保留，回来后自然续上。
    if (mode !== 'quick') timer = setInterval(() => {
      if (destroyed || document.hidden || !root.isConnected) return
      if (!ctx.isVisible()) return
      void load(false)
    }, SAMPLE_MS)
    this.__cleanup = () => {
      destroyed = true
      if (timer) { clearInterval(timer); timer = null }
    }
  },
  destroy() { this.__cleanup?.(); this.__cleanup = null }
}

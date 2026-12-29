/** 监控页：30s 轮询 overview（自动刷新默认关，用户开了才跑），指标卡从 metricsSpec 描述符渲染并带流体折线（最近 12 个采样）；采样存 api.session；quick 模式禁自动轮询 */
import { chip, el, loadingBar, emptyState, escapeHtml, simpleGrid, overviewNotes } from '@mw/components.js'
import { brokerHealth, createMetricCharts } from '@mw/metricCharts.js'
import { metricsSpecOf } from '@mw/kinds.js'
import { metricCard, metricSpecs } from '@mw/components/metrics.js'

const POLL_MS = 30_000
const MAX_SAMPLES = 12
export default {
  id: 'monitor',
  render(root, ctx) {
    const { api, mode, conn } = ctx
    root.innerHTML = ''

    let timer = null
    let destroyed = false
    let pending = false
    let deferred = false
    let autoOn = false // quick 模式默认关
    let series = {} // key → number[]（最近 MAX_SAMPLES 个采样）

    const loading = loadingBar('采集监控数据')
    const statusText = el('span', { class: 'request-status', role: 'status' })

    /* —— 自动刷新开关 + 手动刷新 —— */
    const autoSwitch = el('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': '自动刷新', 'aria-checked': 'false', title: '每 30 秒自动采样一次', onclick: () => setAuto(!autoOn) })
    const autoWrap = el('div', { class: 'switch-row switch-row-flush' }, [autoSwitch, el('span', { class: 'sl' }, '自动刷新')])

    const charts = createMetricCharts()
    const refresh = el('button', { class: 'btn', onclick: () => sample(true) }, '立即刷新')
    const toolbar = el('div', { class: 'toolbar' }, [
      mode !== 'quick' ? autoWrap : null,
      refresh, charts.controls,
      statusText
    ])
    const body = el('div', { class: 'mw-scroll-body' })
    root.append(toolbar, body)

    function setAuto(on) {
      if (destroyed) return
      autoOn = on
      autoSwitch.classList.toggle('on', on)
      autoSwitch.setAttribute('aria-checked', String(on))
      if (timer) { clearInterval(timer); timer = null }
      if (on) {
        timer = setInterval(() => {
          if (!document.hidden && ctx.isVisible()) void sample(false)
        }, POLL_MS)
        sample(false)
      }
      persist()
    }

    async function persist() {
      try { await api.session.set('monitor.auto', autoOn) } catch { /* 忽略 */ }
    }

    async function restore() {
      try {
        series = (await api.session.get('monitor.series')) ?? {}
        if (series && typeof series === 'object' && !Array.isArray(series)) {
          for (const k of Object.keys(series)) {
            series[k] = Array.isArray(series[k]) ? series[k].filter(Number.isFinite).slice(-MAX_SAMPLES) : []
          }
        } else series = {}
        const saved = await api.session.get('monitor.auto')
        if (destroyed) return
        // 自动刷新默认关：只有用户存过 true 才开；quick 模式一律不自动轮询
        if (saved === true && mode !== 'quick') setAuto(true)
        else renderData(null) // 先画空态
      } catch {
        series = {}
        renderData(null)
      }
    }

    async function sample(manual) {
      if (destroyed || pending) return
      deferred = false
      pending = true
      refresh.disabled = true
      if ((manual || !body.childElementCount) && loading.parentNode !== root) root.insertBefore(loading, body)
      try {
        const started = performance.now()
        const ov = await (ctx.readOverview?.() ?? api.mw('overview', { sessionKey: ctx.sessionKey }))
        if (destroyed) return
        if (!ov) { deferred = true; return }
        ctx.reportLatency(performance.now() - started)
        pushSample(ov)
        renderData(ov)
        if (manual) api.toast('已采样', 'success')
      } catch (err) {
        if (destroyed) return
        statusText.textContent = `采样失败：${err?.message || err}`
        statusText.dataset.state = 'error'
        if (!body.childElementCount) {
          body.append(emptyState('监控数据获取失败', {
            action: el('button', { class: 'btn', onclick: () => sample(true) }, '重试')
          }))
        } else api.toast(err?.message || String(err), 'error')
      } finally {
        pending = false
        if (deferred && ctx.isVisible()) queueMicrotask(() => sample(false))
        refresh.disabled = false
        loading.remove()
      }
    }

    function pushSample(ov) {
      const metrics = ov?.metrics && typeof ov.metrics === 'object' ? ov.metrics : {}
      const numeric = {}
      for (const [k, v] of Object.entries(metrics)) {
        if (v == null || v === '') continue
        const n = Number(v)
        if (Number.isFinite(n)) numeric[k] = n
      }
      const keys = new Set([...Object.keys(series), ...Object.keys(numeric)])
      for (const k of keys) {
        if (!Array.isArray(series[k])) series[k] = []
        if (numeric[k] !== undefined) {
          series[k].push(numeric[k])
          if (series[k].length > MAX_SAMPLES) series[k].shift()
        }
      }
      // 只保留最近 MAX_SAMPLES 个采样点（缺失轮次也截断）
      for (const k of Object.keys(series)) if (series[k].length > MAX_SAMPLES) series[k] = series[k].slice(-MAX_SAMPLES)
      try { api.session.set('monitor.series', series) } catch { /* 忽略 */ }
      const first = Object.keys(series)[0]
      statusText.textContent = first ? `采样 ${series[first].length}/${MAX_SAMPLES}` : ''
      statusText.dataset.state = 'complete'
    }

    function renderData(ov) {
      if (destroyed) return
      const previousDisclosure = body.querySelector('.mw-disclosure')
      const restoreDisclosureFocus = previousDisclosure?.contains(document.activeElement)
      body.innerHTML = ''
      charts.reset()
      const metrics = ov?.metrics && typeof ov.metrics === 'object' ? ov.metrics : {}
      // 指标描述：运行时 metricSpecs 优先（EMQX 探测后），缺省用 kinds 描述符 metricsSpec
      const specList = ov?.metricSpecs?.length ? ov.metricSpecs : (metricsSpecOf(conn?.kind) ?? [])
      // 切换标签时，可从当前会话最近一次有效采样恢复读数。
      const values = Object.keys(metrics).length ? metrics : Object.fromEntries(
        Object.entries(series).filter(([, samples]) => samples.length).map(([key, samples]) => [key, samples.at(-1)])
      )
      const specs = metricSpecs(conn?.kind, values, specList)
      if (specs.size) {
        const grid = el('div', { class: 'metric-grid' })
        for (const [key, spec] of specs) {
          const { card, spark } = metricCard(spec, values[key])
          if (spec.warnThreshold !== undefined && Number(values[key]) > spec.warnThreshold) card.classList.add('metric-warn')
          charts.draw(spark, series[key] ?? [])
          grid.appendChild(card)
        }
        body.appendChild(grid)
      }

      const brokers = Array.isArray(ov?.brokers) ? ov.brokers : []
      if (brokers.length) {
        const section = el('div', { class: 'broker-list' }, [
          el('div', { class: 'broker-title' }, ['Broker 状态（' + brokers.length + '）', brokerHealth(brokers)])
        ])
        const g = simpleGrid({
          columns: [
            { key: 'id', title: 'ID', num: true, width: '90px', render: (r) => escapeHtml(String(r.id ?? '—')) },
            { key: 'host', title: '地址', mono: true, render: (r) => escapeHtml(String(r.host ?? '—')) },
            { key: 'roles', title: '角色', render: (r) => (r.roles ? escapeHtml(String(r.roles)) : '<span class="mw-muted">—</span>') },
            {
              key: 'alive', title: '状态', width: '110px',
              render: (r) => r.alive === undefined || r.alive === null
                ? '<span class="mw-muted">—</span>'
                : r.alive ? chip('在线', 'ok') : chip('离线', 'bad')
            }
          ],
          rowKey: (r) => `${r.id ?? ''}@${r.host ?? ''}`,
          emptyText: '无 broker 信息'
        })
        g.update(brokers)
        section.appendChild(g.root)
        body.appendChild(section)
      }

      if (!body.childElementCount) body.append(emptyState('暂无监控采样'))
      const notes = overviewNotes(ov)
      if (notes) {
        body.append(notes)
        const disclosure = notes.querySelector('.mw-disclosure')
        if (disclosure) {
          disclosure.open = previousDisclosure?.open ?? false
          if (restoreDisclosureFocus) disclosure.querySelector('summary').focus({ preventScroll: true })
        }
      }
    }

    restore().then(() => { if (!autoOn && !Object.values(series).some(values => values.length)) sample(false) })
    this.resume = () => { if (deferred && ctx.isVisible()) void sample(false) }
    this.__cleanup = () => {
      destroyed = true
      if (timer) { clearInterval(timer); timer = null }
    }
  },
  destroy() { this.__cleanup?.(); this.__cleanup = null }
}

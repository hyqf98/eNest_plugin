/** 首页只观察显式建立的会话。工作页、首页及放大框共用同一组读数，隐藏期间停止调度。 */
import { bindDashboard } from '@enest/plugin-kit/dashboard'
import { createDashboardHistory } from '@enest/plugin-kit/dashboard-history'
import { host } from '@mw/api/bridge.js'
import api from '@mw/api.js'
import { el } from '@mw/components.js'
import { descriptorOf } from '@mw/kinds.js'
import store from '@mw/store.js'
import { renderHome } from './view.js'
import { SAMPLE, DETAIL, failure, readOverview, readDetails, savePoint } from './metrics.js'

export function createHome(actions) {
  const root = el('section', {
    id: 'mw-home', class: 'mw-connection-home dash dash-mw', role: 'tabpanel', 'aria-label': '中间件首页', hidden: true
  })
  document.getElementById('page-host').append(root)
  let unbind
  const sessions = new Map()
  let targets = new Map()
  let foreground = true
  let exitCount = 0
  const runtime = host()
  const pinned = { shell: null, quick: null }
  const history = createDashboardHistory({ storage: runtime?.storage, namespace: 'mw', onError() {
    historyIssue = true
    schedulePaint()
  } })
  let historyIssue = false
  let timer, frame, active = 0, revision = 0, generation = 0, destroyed = false
  let visibleMode, selected, returnTo, historyId
  const current = connection => sessions.get(actions.sessionKeyFor(connection.id))
  const isForeground = () => !destroyed && foreground && !document.hidden
  const visible = () => isForeground() && !root.hidden

  function connected() {
    return store.connections.map(current).filter(live => live?.status === 'connected' && descriptorOf(live.connection.kind))
  }

  function choose() {
    const mode = actions.currentMode()
    const list = connected()
    if (!list.includes(pinned[mode])) pinned[mode] = null
    selected = pinned[mode] || list.sort((a, b) => b.used - a.used)[0]
    if (selected) historyId = null
  }

  function paint() {
    if (!visible()) return
    choose()
    const services = store.connections.map(connection => ({ connection, live: current(connection), ...history.get(connection.id) }))
    renderHome(root, { services, selected, historyId, historyIssue, quick: visibleMode === 'quick' })
    if (returnTo) {
      const target = [...root.querySelectorAll('[data-mw-id]')].find(node => node.dataset.mwId === returnTo)
      target?.querySelector('[data-dash-action]')?.focus({ preventScroll: true })
      returnTo = null
    }
  }

  function schedulePaint() {
    if (!visible() || frame) return
    frame = requestAnimationFrame(() => { frame = null; paint() })
  }

  function observe(key, status, connection, result) {
    if (destroyed) return
    const previous = sessions.get(key)
    if (status === 'closed') {
      sessions.delete(key)
      if (pinned.shell === previous) pinned.shell = null
      if (pinned.quick === previous) pinned.quick = null
      if (selected === previous) selected = null
    } else if (status === 'connecting') {
      sessions.set(key, { key, connection, status, used: ++revision, token: revision, points: [] })
    } else if (previous?.connection === connection) {
      previous.status = status
      if (status === 'failed') previous.error = failure(result)
      else {
        const at = Number.isFinite(result?.connectedAt) ? result.connectedAt : Date.now()
        previous.connectedAt = at
        const snapshot = history.get(connection.id).snapshot
        history.update(connection.id, {
          snapshot: { ...snapshot, sourceAt: connection.updatedAt ?? null, connectedAt: Math.max(at, snapshot?.connectedAt || 0) }
        }, at)
      }
    }
    schedulePaint()
    if (visible() && (status === 'connected' || status === 'closed')) tick()
  }

  // 同一服务分屏展示概览和监控时，共享正在读取的概览。旧会话失效后丢弃响应。
  async function read(key, mode) {
    const live = sessions.get(key)
    const stamp = generation
    const allowed = () => isForeground() && generation === stamp && mode === actions.currentMode()
    if (!allowed()) return null
    if (live?.status !== 'connected') throw new Error('会话已关闭，请重新连接')
    // 同一键重新进入前台时等旧请求结束；旧回执只结束原请求，不作为本次采样。
    if (live.reading && live.readingGeneration !== stamp) await live.reading.catch(() => {})
    if (!allowed() || sessions.get(key) !== live) return null
    if (!live.reading) {
      live.readingGeneration = stamp
      live.reading = api.mw('overview', { sessionKey: key, surface: mode }).then(overview => {
        if (!allowed() || current(live.connection) !== live || live.connection !== store.getConnection(live.connection.id)) return null
        if (!overview || typeof overview !== 'object') throw new Error('概览数据不可用')
        const now = Date.now()
        live.lastSample = live.lastRead = now
        live.error = null
        savePoint(history, live, readOverview(live, overview, now))
        return overview
      }).catch(error => {
        if (!allowed() || sessions.get(key) !== live) return null
        throw error
      }).finally(() => { live.reading = null })
    }
    return live.reading
  }

  async function sample(live, details) {
    const { key, connection } = live
    const mode = visibleMode
    const stamp = generation
    const valid = () => visible() && generation === stamp && current(connection) === live &&
      store.getConnection(connection.id) === connection && (!details || selected === live)
    async function request(action, options) {
      if (!valid()) throw new Error('采样已过期')
      const answer = await api.mw(action, { ...options, sessionKey: key, surface: mode })
      if (!valid()) throw new Error('采样已过期')
      return answer
    }
    active++
    live.pending = true
    const previousError = live.error
    const clock = details ? 'lastDetails' : 'lastRead'
    try {
      if (details) {
        const result = await readDetails(live, request)
        if (!valid()) return
        live.details = result
        live.detailError = null
      } else {
        await read(key, mode)
      }
    } catch (error) {
      if (!valid()) return
      if (/mw session not found or closed/.test(error?.message)) {
        actions.expire(connection.id, key, mode)
        sessions.set(key, { key, connection, status: 'failed', error: '会话已断开' })
      } else if (details) {
        live.detailError = failure(error)
        live.details = null
      } else {
        live.error = failure(error)
        live.points.push({ at: Date.now() })
        live.points = live.points.slice(-60)
      }
    } finally {
      active--
      live.pending = false
      if (valid()) live[clock] = Date.now()
      if (live === selected || previousError !== live.error) schedulePaint()
      if (visible()) tick()
    }
  }

  function tick() {
    if (!visible() || active >= 2) return
    choose()
    const now = Date.now()
    const quick = visibleMode === 'quick'
    const list = connected().sort((a, b) => (a.lastRead || 0) - (b.lastRead || 0))
    if (!list.length) {
      clearInterval(timer)
      timer = null
      return
    }
    if (!quick) timer ??= setInterval(tick, 1000)
    if (selected) list.unshift(selected)
    for (const live of list) {
      if (active >= 2) break
      if (live.pending || live.connection !== store.getConnection(live.connection.id)) continue
      const heavy = live.connection.kind === 'pulsar'
      const lightDue = !live.lastRead || (!quick && now - live.lastRead >= (heavy ? DETAIL : SAMPLE))
      const detailDue = !live.lastDetails || (!quick && now - live.lastDetails >= DETAIL)
      if (live === selected && detailDue && live.lastRead && !live.error && ['rabbitmq', 'kafka', 'rocketmq', 'activemq'].includes(live.connection.kind)) {
        void sample(live, true)
      } else if (lightDue) void sample(live, false)
    }
  }

  function reschedule() {
    generation++
    clearInterval(timer)
    timer = null
    unbind?.()
    unbind = null
    if (root.hidden && isForeground()) actions.resumeVisible()
    if (!visible()) return
    unbind = bindDashboard(root)
    paint()
    tick()
  }

  function render(show, connection) {
    // 只在内存比较服务地址和实例范围，避免同一个连接 ID 指向新实例后沿用旧历史。
    const keep = []
    const next = new Map()
    for (const item of store.connections) {
      const target = JSON.stringify([item.kind, item.bootstrapServers, item.managementUrl, item.vhost,
        item.serviceUrl, item.tenant, item.options?.tenant, item.dashboardUrl, item.jolokiaUrl, item.brokerName,
        item.brokerUrl, item.emqx?.enabled, item.emqx?.apiUrl])
      const snapshot = history.get(item.id).snapshot
      const known = targets.has(item.id)
      const same = known ? targets.get(item.id) === target : snapshot?.sourceAt == null || snapshot.sourceAt === item.updatedAt
      if (same) {
        keep.push(item.id)
        if (snapshot && snapshot.sourceAt !== (item.updatedAt ?? null)) {
          history.update(item.id, { snapshot: { ...snapshot, sourceAt: item.updatedAt ?? null } })
        }
      }
      next.set(item.id, target)
    }
    history.retain(keep)
    targets = next
    if (returnTo && !keep.includes(returnTo)) returnTo = null
    if (historyId && !keep.includes(historyId)) historyId = null
    if (connection && current(connection)) current(connection).used = ++revision
    const mode = actions.currentMode()
    const changed = root.hidden === show || visibleMode !== mode
    visibleMode = mode
    root.hidden = !show
    if (changed) reschedule()
    else if (show) { paint(); tick() }
  }

  async function click(event) {
    const command = event.target.closest('[data-dash-action], [data-mw-route]')
    const card = event.target.closest('[data-mw-id]')
    const connection = card && store.getConnection(card.dataset.mwId)
    const action = command?.dataset.dashAction || command?.dataset.mwRoute
    if (action === 'expand' || command?.disabled) return
    if (connection && !action && !selected && history.get(connection.id).snapshot?.at) {
      historyId = connection.id
      paint()
      return
    }
    if (connection && descriptorOf(connection.kind)) {
      const live = current(connection)
      if (live?.status === 'connecting') return
      if (!action && live?.status === 'connected') {
        pinned[visibleMode] = live
        paint()
        tick()
      } else if (action === 'open' && live?.status === 'connected') {
        returnTo = connection.id
        actions.open(connection)
      } else if (['connect', 'retry'].includes(action) && live?.status !== 'connected') {
        actions.connect(connection)
        paint()
      }
      return
    }
    if (!action) return
    try {
      command.disabled = true
      if (action === 'add') await actions.create()
      if (action === 'market') await actions.market()
      if (action === 'import') await actions.importLocal(command)
      if (action === 'retry') await actions.refresh()
      if (action === 'drivers' || action === 'legacy') actions.settings(action)
    } catch (error) {
      void api.toast(failure(error), 'error')
    } finally { command.disabled = false }
  }

  root.addEventListener('click', click)
  document.addEventListener('visibilitychange', reschedule)
  // 宿主暂时移除插件视图时，浏览器可能仍报告可见。两种信号同时允许才启动读取。
  function pause() {
    foreground = false
    exitCount++
    reschedule()
    return history.flush()
  }
  const offOut = runtime?.onOut?.(pause)
  const offSuspend = runtime?.onBeforeSuspend?.(pause)
  const offEnter = runtime?.onEnter?.(() => {
    // 先让工作台接收本次进入对应的表面，再恢复当前页面。
    const count = exitCount
    queueMicrotask(() => {
      if (destroyed || foreground || exitCount !== count) return
      foreground = true
      reschedule()
    })
  })
  return {
    load: history.load, pause, isForeground, render, observe, read,
    destroy() {
      destroyed = true
      offOut?.()
      offSuspend?.()
      offEnter?.()
      clearInterval(timer)
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', reschedule)
      root.removeEventListener('click', click)
      unbind?.()
      root.remove()
      sessions.clear()
      void history.flush()
    }
  }
}

/** SSH 主文档拥有小组件和采样资格；辅助页只收到显示名、局部选择键与数值。 */
import { MONITOR_INTERVAL_DEFAULT, MONITOR_INTERVAL_MIN } from './constants.js'
import { readSessionResources } from './resource-state.js'

const ENTRY = 'assets/vendor/resource-widget/index.html'
const TITLE = '服务器资源小组件'
const PLACEMENT_CODE = 'resource-widget'
const SEARCH_CODE = 'open-resource-widget'
const WINDOW_MS = 120_000
const DEFAULT_BOUNDS = { width: 336, height: 204 }

function hasFields(record, ...fields) {
  return !!record && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).length === fields.length && fields.every(field => Object.hasOwn(record, field))
}

function placementOf(payload) {
  const placement = payload?.widgetPlacement
  const bounds = placement?.bounds
  if (!hasFields(payload, 'widgetPlacement') || !hasFields(placement, 'displayId', 'bounds')
    || !Number.isSafeInteger(placement.displayId) || !hasFields(bounds, 'x', 'y', 'width', 'height')
    || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) || bounds.width < 80 || bounds.height < 60) {
    throw new Error('桌面小组件的放置范围无效')
  }
  return { displayId: placement.displayId, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } }
}

const percent = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null
const nonnegative = value => Number.isFinite(value) && value >= 0 ? value : null

function pointOf(sample, now) {
  if (!Number.isFinite(sample?.ts) || sample.ts < now - WINDOW_MS || sample.ts > now) return null
  const disks = Array.isArray(sample.disks) ? sample.disks : []
  const disk = disks.find(item => item?.mount === '/') ?? disks[0]
  const network = Array.isArray(sample.net) ? sample.net : []
  const hasRates = network.length && network.every(item => nonnegative(item?.rxKbps) != null && nonnegative(item?.txKbps) != null)
  const totalRate = hasRates ? network.reduce((sum, item) => sum + item.rxKbps + item.txKbps, 0) : null
  return [sample.ts, percent(sample.cpuPercent), percent(sample.memPercent), percent(disk?.usedPercent), nonnegative(totalRate)]
}

function failureOf(error, fallback = 'unavailable') {
  const detail = typeof error === 'string' ? error : error?.message || ''
  if (/暂不支持|unsupported/i.test(detail)) return 'unsupported'
  if (/权限|授权|认证|信任|指纹|permission|denied|authentication|fingerprint|private.?key|invalid.*handle/i.test(detail)) return 'manual'
  return fallback
}

const profileConfiguration = profile => JSON.stringify([profile.host, profile.port, profile.username, profile.authType, profile.secretRef,
  profile.privateKeyHandleId, profile.privateKeyHint, profile.fingerprintPolicy, profile.jumps, profile.jump, profile.proxy])

export function createResourceWidget(host, readProfiles) {
  let surface, opening, workbench, disposed = false
  let leaseOperations = Promise.resolve()

  const backend = (method, args) => {
    if (!host?.backend?.call) throw new Error('当前 eNest 不支持服务器采集')
    return host.backend.call(`ssh.widget.${method}`, args, { timeoutMs: 180_000 })
  }

  function changeLease(run) {
    const task = leaseOperations.then(run)
    leaseOperations = task.catch(() => {})
    return task
  }

  function releaseLease(owner) {
    const id = owner.lease
    owner.lease = null
    return id ? changeLease(() => backend('release', [id])).catch(() => {}) : Promise.resolve()
  }

  function forget(owner) {
    if (surface !== owner) return
    surface = undefined
    clearTimeout(owner.timer)
    owner.choices.clear()
    owner.points = []
    return releaseLease(owner)
  }

  function publish(owner) {
    if (surface !== owner || !owner.ready) return
    owner.dirty = true
    if (owner.sending) return
    owner.sending = true
    void (async () => {
      try {
        while (surface === owner && owner.dirty) {
          owner.dirty = false
          const choices = [...owner.choices.values()].map(({ key, name }) => ({ key, name }))
          const view = { type: 'state', choices, key: owner.choices.get(owner.profileId)?.key ?? '', revision: owner.selectionRevision,
            stream: owner.streamRevision, status: owner.status, interval: owner.interval, points: owner.points }
          const encoded = JSON.stringify(view)
          if (encoded === owner.sent) continue
          await host.auxiliary.send(owner.id, view)
          owner.sent = encoded
        }
      } catch {
        if (surface !== owner) return
        try {
          const windows = await host.auxiliary.list()
          if (!windows.some(item => item.windowId === owner.id && item.entry === ENTRY)) forget(owner)
        } catch { forget(owner) }
      } finally {
        owner.sending = false
        if (owner.dirty) publish(owner)
      }
    })()
  }

  function setStream(owner, stream) {
    if (owner.stream === stream) return
    owner.stream = stream
    owner.streamRevision++
    owner.points = []
  }

  function keepPoint(owner, sample) {
    const now = Date.now(), point = pointOf(sample, now)
    owner.points = owner.points.filter(item => item[0] >= now - WINDOW_MS)
    const previous = owner.points.at(-1)
    if (point && (!previous || point[0] > previous[0])) owner.points = [...owner.points.slice(-95), point]
    owner.status = !point || point[0] < now - Math.min(WINDOW_MS, owner.interval * 2 + 1000) ? 'stale'
      : point.slice(1).some(value => value != null) ? 'live' : 'waiting'
  }

  function reconcileProfiles(owner, records) {
    const choices = new Map()
    for (const profile of records) {
      if (typeof profile?.id !== 'string' || !profile.id || choices.has(profile.id)) continue
      const key = owner.choices.get(profile.id)?.key ?? String(++owner.sequence)
      const name = typeof profile.name === 'string' ? profile.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 96) : ''
      choices.set(profile.id, { key, name: name || '未命名服务器' })
      if (choices.size >= 2048) break
    }
    owner.choices = choices
    if (!choices.has(owner.profileId) && owner.profileId) {
      void releaseLease(owner)
      owner.profileId = null
      owner.status = 'removed'
      setStream(owner, '')
    }
  }

  async function readLease(owner, profileId, current) {
    if (owner.lease) return backend('read', [owner.lease])
    if (owner.fallbackStatus) return { state: owner.fallbackStatus }
    const id = crypto.randomUUID()
    owner.lease = id
    return changeLease(async () => {
      if (!current() || owner.lease !== id) {
        if (owner.lease === id) owner.lease = null
        return null
      }
      try {
        const result = await backend('acquire', [id, profileId])
        if (current() && owner.lease === id && ['removed', 'manual', 'route', 'limit', 'changed'].includes(result?.state)) {
          owner.lease = null
          owner.fallbackStatus = result.state
        }
        return result
      } catch (error) {
        if (current() && owner.lease === id) { owner.fallbackStatus = failureOf(error); void releaseLease(owner) }
        return { state: failureOf(error) }
      }
    })
  }

  async function useSelectedServer(owner, profileId, current) {
    let destination
    try { destination = await readLease(owner, profileId, current) }
    catch (error) { destination = { state: failureOf(error) } }
    if (!current() || !destination) return
    if (destination.state === 'session' && typeof destination.sessionId === 'string') {
      const { sessionId } = destination
      const lease = owner.lease
      setStream(owner, `session:${sessionId}`)
      try {
        const sample = await readSessionResources(sessionId, () => backend('snapshot', [lease, sessionId]))
        if (current() && owner.lease === lease) keepPoint(owner, sample)
      } catch (error) { if (current() && owner.lease === lease) owner.status = failureOf(error) }
      return
    }
    setStream(owner, ['connecting', 'live', 'failed', 'stale'].includes(destination.state) ? `monitor:${profileId}` : '')
    if (destination.state === 'live') keepPoint(owner, destination.sample)
    else {
      const explicit = ['manual', 'route', 'offline', 'removed', 'limit', 'changed', 'unsupported'].includes(destination.state)
      owner.status = destination.state === 'connecting' ? 'waiting' : explicit ? destination.state : failureOf(destination.error)
      owner.points = []
    }
  }

  function schedule(owner, delay) {
    if (surface !== owner || !owner.ready) return
    clearTimeout(owner.timer)
    if (owner.polling) { owner.queued = true; return }
    owner.timer = setTimeout(() => { void poll(owner) }, delay)
  }

  async function poll(owner) {
    if (surface !== owner || owner.polling) return
    owner.polling = true
    const sources = workbench
    try {
      let records
      try { records = sources ? sources.profiles() : await (owner.saved ??= readProfiles()) }
      catch {
        owner.saved = null
        if (surface === owner && workbench === sources) { owner.status = 'profiles-error'; publish(owner) }
        return
      }
      if (surface !== owner || workbench !== sources) return
      reconcileProfiles(owner, records)
      const profileId = owner.profileId
      const revision = owner.selectionRevision
      owner.interval = Math.max(MONITOR_INTERVAL_MIN, Math.min(60_000, Number(sources?.monitorInterval()) || MONITOR_INTERVAL_DEFAULT))
      if (!profileId) {
        if (!['removed', 'changed'].includes(owner.status)) owner.status = owner.choices.size ? 'choose' : 'empty'
        return
      }
      const configuration = profileConfiguration(records.find(profile => profile.id === profileId))
      if (owner.configuration && owner.configuration !== configuration) {
        void releaseLease(owner)
        owner.profileId = null
        owner.status = 'changed'
        setStream(owner, '')
        return
      }
      owner.configuration = configuration
      const current = () => {
        if (surface !== owner || workbench !== sources || owner.profileId !== profileId || owner.selectionRevision !== revision) return false
        if (!sources) return true
        const profile = sources.profiles().find(item => item.id === profileId)
        return !!profile && profileConfiguration(profile) === configuration
      }
      const sessionId = sources?.session(profileId)
      if (sessionId) {
        if (owner.lease) void releaseLease(owner)
        owner.fallbackStatus = null
        setStream(owner, `session:${sessionId}`)
        const stillConnected = () => current() && sources.session(profileId) === sessionId
        const existing = sources.cached(sessionId)
        if (existing?.ts > Date.now() - owner.interval) {
          keepPoint(owner, existing)
          return
        }
        if (!owner.points.length) owner.status = 'waiting'
        publish(owner)
        try {
          const sample = await sources.snapshot(sessionId)
          if (stillConnected()) keepPoint(owner, sample)
        } catch (error) { if (stillConnected()) owner.status = failureOf(error) }
        if (current() && !stillConnected()) owner.queued = true
      } else await useSelectedServer(owner, profileId, current)
    } finally {
      owner.polling = false
      if (surface === owner) {
        publish(owner)
        const delay = owner.queued ? 0 : owner.interval
        owner.queued = false
        schedule(owner, delay)
      }
    }
  }

  async function resize(owner) {
    if (owner.resizing) return
    owner.resizing = true
    try {
      while (surface === owner && owner.nextSize) {
        const bounds = owner.nextSize
        owner.nextSize = null
        await host.auxiliary.send(owner.id, { type: 'resized' }, { bounds })
      }
    } catch { owner.nextSize = null }
    finally { owner.resizing = false }
  }

  async function open(placement, signal) {
    if (!host?.auxiliary?.open) throw new Error('当前 eNest 版本不支持服务器资源小组件')
    if (disposed) throw new Error('SSH 插件已关闭')
    signal?.throwIfAborted()
    if (opening) {
      await opening.catch(() => {})
      return open(placement, signal)
    }
    const operation = (async () => {
      const previous = surface
      if (previous && !placement) {
        await host.auxiliary.send(previous.id, { type: 'present' }, { visible: true, focus: true })
        signal?.throwIfAborted()
        return
      }
      const { windowId } = await host.auxiliary.open({ entry: ENTRY, title: TITLE, transparent: true, resizable: true, movable: true,
        bounds: DEFAULT_BOUNDS, ...placement })
      try {
        signal?.throwIfAborted()
        if (disposed) throw new Error('SSH 插件已关闭')
        await host.auxiliary.send(windowId, { type: 'attached' })
        signal?.throwIfAborted()
        if (disposed) throw new Error('SSH 插件已关闭')
        if (previous) {
          void forget(previous)
          void host.auxiliary.close(previous.id).catch(() => {})
        }
        const owner = { id: windowId, ready: true, choices: new Map(), points: [], status: 'loading', interval: MONITOR_INTERVAL_DEFAULT,
          sequence: 0, selectionRevision: 0, streamRevision: 0, stream: '', profileId: null }
        surface = owner
        schedule(owner, 0)
      } catch (error) {
        await host.auxiliary.close(windowId).catch(() => {})
        throw error
      }
    })()
    opening = operation
    try { await operation } finally { if (opening === operation) opening = undefined }
  }

  async function command(request) {
    if (request?.reason === 'widget' && request.code === PLACEMENT_CODE) await open(placementOf(request.payload), request.signal)
    else if (request?.code === SEARCH_CODE && ['quick', 'workspace', 'shortcut'].includes(request.reason)) await open(undefined, request.signal)
    else throw new Error('不支持该服务器资源小组件入口')
    return { type: 'done' }
  }

  function receive({ windowId, data } = {}) {
    const owner = surface
    if (!owner || windowId !== owner.id) return
    if (data?.type === 'select' && hasFields(data, 'type', 'key', 'revision') && typeof data.key === 'string' && data.key.length <= 10
      && Number.isSafeInteger(data.revision) && data.revision > owner.selectionRevision && data.revision <= 1_000_000) {
      owner.selectionRevision = data.revision
      const chosen = data.key && [...owner.choices].find(([, choice]) => choice.key === data.key)
      void releaseLease(owner)
      owner.profileId = chosen?.[0] ?? null
      owner.configuration = null
      owner.fallbackStatus = null
      owner.status = owner.profileId ? 'waiting' : 'choose'
      owner.stream = ''
      owner.streamRevision++
      owner.points = []
      publish(owner)
      schedule(owner, 0)
    } else if (data?.type === 'resize' && hasFields(data, 'type', 'width', 'height')
      && Number.isSafeInteger(data.width) && Number.isSafeInteger(data.height)) {
      owner.nextSize = { width: Math.max(80, Math.min(1600, data.width)), height: Math.max(60, Math.min(1200, data.height)) }
      void resize(owner)
    }
  }

  const onClosed = event => { if (surface && event?.windowId === surface.id) forget(surface) }
  function dispose() {
    if (disposed) return
    disposed = true
    const owner = surface
    const release = owner && forget(owner)
    if (owner) void host.auxiliary.close(owner.id).catch(() => {})
    host?.off?.('auxiliary.message', receive)
    host?.off?.('auxiliary.closed', onClosed)
    window.removeEventListener('pagehide', dispose)
    workbench = undefined
    return release
  }
  host?.on?.('auxiliary.message', receive)
  host?.on?.('auxiliary.closed', onClosed)
  host?.onBeforeClose?.(dispose)
  host?.onDestroy?.(dispose)
  window.addEventListener('pagehide', dispose)

  return { open, command, bindWorkbench(sources) {
    workbench = sources
    if (surface) schedule(surface, 0)
    return () => { if (workbench === sources) workbench = undefined }
  } }
}

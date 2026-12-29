/** 服务器总览按档案归并终端。只有认证完成的远程会话能提供实时读数。 */
import { destination, recordHardware, serverHistory } from './services/server-history.js'
import { WARN_THRESHOLD, DANGER_THRESHOLD } from './constants.js'

const HISTORY_LENGTH = 40

export function bytesText(value) {
  if (!Number.isFinite(value)) return '—'
  if (value >= 1099511627776) return `${(value / 1099511627776).toFixed(2)} TB`
  if (value >= 1073741824) return `${(value / 1073741824).toFixed(1)} GB`
  if (value >= 1048576) return `${(value / 1048576).toFixed(0)} MB`
  return `${(value / 1024).toFixed(0)} KB`
}

export function rateText(kbps) {
  if (!Number.isFinite(kbps)) return '—'
  if (kbps >= 1048576) return `${(kbps / 1048576).toFixed(2)} GB/s`
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} MB/s`
  return `${Math.round(kbps)} KB/s`
}

export function uptimeText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const days = Math.floor(seconds / 86400), hours = Math.floor((seconds % 86400) / 3600)
  return days ? `${days} 天 ${hours} 小时` : hours ? `${hours} 小时` : `${Math.floor((seconds % 3600) / 60)} 分钟`
}

export function networkRate(sample, key) {
  const readings = (sample?.net || []).map(item => item[key]).filter(Number.isFinite)
  if (!readings.length) return undefined
  return readings.reduce((sum, value) => sum + value, 0)
}

export function networkTotal(sample) {
  const rx = networkRate(sample, 'rxKbps')
  const tx = networkRate(sample, 'txKbps')
  if (rx == null && tx == null) return undefined
  return (rx || 0) + (tx || 0)
}

export function rootDisk(sample) {
  const disks = Array.isArray(sample?.disks) ? sample.disks : []
  return disks.find(disk => disk.mount === '/') || disks[0] || null
}

export function alertLevel(value, thresholds) {
  if (value >= thresholds.danger) return 'danger'
  if (value >= thresholds.warn) return 'warn'
  return ''
}

function peakAlert(sample, thresholds) {
  if (!sample) return null
  const readings = [
    ['处理器', sample.cpuPercent], ['内存', sample.memPercent],
    ...(sample.disks || []).map(disk => ['磁盘 ' + disk.mount, disk.usedPercent]),
    ...(sample.gpus || []).flatMap(gpu => [
      ['显卡 ' + gpu.index, gpu.utilPercent], ['显存 ' + gpu.index, gpu.memPercent],
    ]),
  ]
  let peak = null
  for (const [label, value] of readings) {
    if (Number.isFinite(value) && value >= thresholds.warn && (!peak || value > peak.value)) {
      peak = { label, value, level: alertLevel(value, thresholds) }
    }
  }
  return peak
}

function byRecent(a, b) {
  return (b.activatedAt || 0) - (a.activatedAt || 0)
}

// 部分平台只给出名称或显存容量，使用数组顺序补充设备序号。
function gpuReadings(gpu, position) {
  const index = Number.isInteger(gpu.index) ? gpu.index : position
  const vramUsed = gpu.vramUsed ?? gpu.memUsed
  const vramTotal = gpu.vramTotal ?? gpu.memTotal
  const memPercent = gpu.memPercent ?? (vramTotal > 0 && Number.isFinite(vramUsed) ? vramUsed / vramTotal * 100 : undefined)
  return { ...gpu, index, vramUsed, vramTotal, memPercent }
}

export function createServerOverview(bridge, store) {
  const readings = new Map()
  const enabled = id => store.state.ui.monitorOff?.[id] !== true

  function thresholds() {
    return { warn: Number(store.state.ui.warnThreshold) || WARN_THRESHOLD, danger: Number(store.state.ui.dangerThreshold) || DANGER_THRESHOLD }
  }

  function applySessionSample(session, sample, interval) {
    const { sessionId, profileId } = session
    const profile = store.findProfile(profileId)
    if (!sessionId || !profile || !enabled(profileId) || session.status !== 'connected') return
    if (session.destination && session.destination !== destination(profile)) return
    const previous = readings.get(sessionId)
    const series = previous?.series || []
    const at = sample?.ts || Date.now()
    if (previous?.at >= at) return
    const normalized = sample && { ...sample, ts: at, gpus: (sample.gpus || []).map(gpuReadings) }
    // 首次读取或从后台恢复时，驱动的计数基准可能已过时。仅在有相邻有效样本时展示差值。
    if (normalized && (!previous?.sample || at - previous.at > interval * 2)) {
      normalized.net = []
      if (normalized.platform === 'linux') normalized.cpuPercent = undefined
    }
    series.push({ at, rx: networkRate(normalized, 'rxKbps'), tx: networkRate(normalized, 'txKbps') })
    if (series.length > HISTORY_LENGTH) series.splice(0, series.length - HISTORY_LENGTH)
    readings.set(sessionId, { at, sample: normalized, series })
    if (sample) recordHardware(profileId, sample)
  }

  function prune() {
    const connectedIds = new Set()
    for (const session of bridge.sessions.values()) {
      if (enabled(session.profileId) && session.status === 'connected') connectedIds.add(session.sessionId)
    }
    for (const id of readings.keys()) if (!connectedIds.has(id)) readings.delete(id)
  }

  function snapshot(interval) {
    const sessions = new Map()
    for (const session of bridge.sessions.values()) {
      if (session.kind === 'local' || !session.profileId) continue
      if (!sessions.has(session.profileId)) sessions.set(session.profileId, [])
      sessions.get(session.profileId).push(session)
    }

    const active = bridge.activeSession()
    const limits = thresholds()
    const now = Date.now()
    // 按保存顺序渲染。连接成功、资源排名或最近访问时间更新时不移动卡片。
    return store.state.profiles.map(profile => {
      const target = destination(profile)
      const matches = (sessions.get(profile.id) || []).filter(session => !session.destination || session.destination === target).sort(byRecent)
      const live = matches.filter(session => session.status === 'connected' && session.sessionId)
      const connecting = matches.find(session => session.status === 'connecting')
      const failed = matches.find(session => session.status === 'disconnected' && session.failedAt > (profile.lastConnectedAt || 0))
      const session = live.includes(active) ? active : live[0]
      const reading = session && readings.get(session.sessionId)
      const monitorOff = !enabled(profile.id)
      const stale = !!reading && (!reading.sample || now - reading.at > Math.max(interval * 3, 15000))
      const sample = !stale && !monitorOff ? reading?.sample : null
      const action = session ? 'open' : connecting ? 'connecting' : failed ? 'retry' : 'connect'
      return {
        profile, group: store.findGroup(profile.groupId)?.name || '未分组',
        session, active: !!session && session === active, count: live.length, action,
        reusableTab: (failed || matches.find(item => item.status === 'disconnected') || matches[0])?.tabId,
        error: action === 'retry' ? failed.error : '',
        monitorOff, stale, sample, series: reading?.series || [], alert: peakAlert(sample, limits),
        history: serverHistory.get(profile.id),
      }
    })
  }

  return { applySessionSample, prune, snapshot, thresholds }
}

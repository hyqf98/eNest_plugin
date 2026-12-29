/**
 * store.js — 内存状态 + enest.storage 持久化（Spec 2.0 键空间）
 */
import { api, StorageKeys, storageGet, storageSet, toast } from './api.js'
import { LIMITS } from './constants.js'
import { databaseLaunchIndex } from './launch-index.js'

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export const state = {
  connections: [],
  connectionGroups: [],
  sessions: [],
  activeSessionId: null,
  queryHistory: [],
  completionUsage: {},
  ui: {
    leftWidth: 236,
    rightWidth: 280,
    rightOpen: false,
    bottomHeight: 300,
    sidebarCollapsed: false,
    autoReconnect: false,
    learnUsage: true,
    exportBom: true,
    autoAliasAfterTable: false,
    railTool: 'connections', // 左竖条当前工具窗口：connections | sessions | drivers
    rightTool: 'changes', // 右竖条上次打开的工具窗口
    bottomHidden: false, // 底部工具窗口被用户隐藏
    statusBarVisible: true,
    resourceAutoRefresh: true, // 性能浮层每 5 秒采样一次
    // AI 助手偏好（随 db.ui 一并持久化）；面板停靠在右工具窗口，不再有位置记忆
    aiConfirmWrites: true, // AI 写操作执行前弹确认卡
    aiReasoningEffort: undefined // 思考程度：undefined=网关默认 | low | medium | high
  },
  // runtime
  runtime: {
    sessionKeys: new Map(), // connectionId -> sessionKey
    consoleSessionKeys: new Map(), // console id -> isolated transport/transaction session
    catalogs: new Map(), // sessionKey -> { catalog, ts }
    dialects: [],
    hostLagNotified: false,
    executing: false,
    lastExecuteToken: 0,
    activeQuery: null
  },
  /** editorId -> ResultState */
  results: new Map(),
  schemaNodes: new Map(), // connectionId -> expanded node cache
  selectedConnectionId: null
}

const persistTimers = new Map()
let connectionsLoaded = false
const sessionData = () => state.sessions.map(({ transactionActive: _transaction, ...session }) => session)

async function persistValue(key, value) {
  if (key !== StorageKeys.connections) return storageSet(key, value)
  try {
    if (!connectionsLoaded) throw new Error('连接尚未成功加载，不能覆盖已保存连接')
    return await databaseLaunchIndex.commit(value)
  } catch (error) {
    void toast('连接保存失败：' + (error?.message || '存储不可用'), 'error')
    throw error
  }
}

function schedulePersist(key, value, delay = 800) {
  clearTimeout(persistTimers.get(key))
  persistTimers.set(
    key,
    setTimeout(() => {
      persistTimers.delete(key)
      // storageSet displays the error; a background save must not reject globally.
      persistValue(key, value).catch(() => {})
    }, delay)
  )
}

export function persistNow(key, value) {
  clearTimeout(persistTimers.get(key))
  persistTimers.delete(key)
  return persistValue(key, value)
}

export function persistAll() {
  return Promise.all([
    persistNow(StorageKeys.connections, state.connections),
    persistNow(StorageKeys.sessions, sessionData()),
    persistNow(StorageKeys.activeSessionId, state.activeSessionId),
    persistNow(StorageKeys.queryHistory, state.queryHistory),
    persistNow(StorageKeys.completionUsage, state.completionUsage),
    persistNow(StorageKeys.ui, state.ui)
  ])
}

/** 清掉防抖定时器并立即落盘（beforeClose / pagehide） */
export async function flushPendingPersist() {
  for (const timer of persistTimers.values()) clearTimeout(timer)
  persistTimers.clear()
  await pendingWrites
  await persistAll()
  await api.storage.flush()
}

export async function loadAll() {
  const [connections, sessions, activeId, history, usage, ui, connectionGroups] = await Promise.all([
    databaseLaunchIndex.readRecords(),
    storageGet(StorageKeys.sessions, []),
    storageGet(StorageKeys.activeSessionId, null),
    storageGet(StorageKeys.queryHistory, []),
    storageGet(StorageKeys.completionUsage, {}),
    storageGet(StorageKeys.ui, {}),
    storageGet(StorageKeys.connectionGroups, [])
  ])
  state.connections = connections
  state.connectionGroups = Array.isArray(connectionGroups)
    ? connectionGroups.filter((group) => group && typeof group.id === 'string' && typeof group.name === 'string')
    : []
  connectionsLoaded = true
  try {
    state.sessions = Array.isArray(sessions) ? sessions.map((session) => ({ ...session, transactionActive: false })) : []
    state.queryHistory = Array.isArray(history) ? history : []
    state.completionUsage = usage && typeof usage === 'object' ? usage : {}
    state.ui = { ...state.ui, ...(ui && typeof ui === 'object' ? ui : {}) }
    state.activeSessionId =
      activeId && state.sessions.some((s) => s.id === activeId) ? activeId : state.sessions[0]?.id || null
  } catch {
    state.sessions = []
    state.queryHistory = []
    state.completionUsage = {}
    state.activeSessionId = null
    await toast('会话数据损坏，已重置', 'warn')
  }
  // A storage failure is not corrupt session data: retain the loaded state.
  if (activeId !== state.activeSessionId) await persistNow(StorageKeys.activeSessionId, state.activeSessionId).catch(() => {})
  return state
}

/* ── connections ── */

export function getConnection(id) {
  return state.connections.find((c) => c.id === id) || null
}

export function getConnectionGroup(id) {
  return state.connectionGroups.find((group) => group.id === id) || null
}

// 侧栏和连接表单都可改写同一份连接及分组列表。按提交顺序取最新列表，失败时允许重试。
let pendingWrites = Promise.resolve()
function enqueueWrite(write) {
  const operation = pendingWrites.then(write)
  pendingWrites = operation.catch(() => {})
  return operation
}

function writeGroup(name, id, icon) {
  return enqueueWrite(async () => {
    const label = String(name ?? '').trim().slice(0, 40)
    if (!label) throw new Error('请填写分组名称')
    const existing = id ? getConnectionGroup(id) : null
    if (id && !existing) throw new Error('分组已删除')
    if (state.connectionGroups.some(group => group.id !== id && group.name.toLocaleLowerCase() === label.toLocaleLowerCase())) {
      throw new Error('已有同名分组')
    }
    const group = existing
      ? { ...existing, name: label, updatedAt: Date.now() }
      : { id: uid('cgroup'), name: label, ...(icon ? { icon } : {}), createdAt: Date.now() }
    const next = existing
      ? state.connectionGroups.map(item => item.id === id ? group : item)
      : [...state.connectionGroups, group]
    await persistNow(StorageKeys.connectionGroups, next)
    state.connectionGroups = next
    return group
  })
}

export function createConnectionGroup(name, icon = '') {
  return writeGroup(name, null, icon)
}

export function renameConnectionGroup(id, name) {
  return writeGroup(name, id)
}

/** 删除分组只解除归类，不删除连接。 */
export function removeConnectionGroup(id) {
  return enqueueWrite(async () => {
    if (!getConnectionGroup(id)) return false
    const groups = state.connectionGroups.filter(group => group.id !== id)
    const previous = state.connections
    const move = previous.some(connection => connection.groupId === id)
    if (move) {
      const next = previous.map(item => item.groupId === id ? { ...item, groupId: undefined } : item)
      await persistNow(StorageKeys.connections, next)
      state.connections = next
    }
    try {
      await persistNow(StorageKeys.connectionGroups, groups)
    } catch (error) {
      if (move) {
        await persistNow(StorageKeys.connections, previous)
        state.connections = previous
      }
      throw error
    }
    state.connectionGroups = groups
    return true
  })
}

export function setConnectionGroup(connectionId, groupId) {
  return enqueueWrite(async () => {
    if (!getConnection(connectionId)) throw new Error('连接已删除')
    const nextGroupId = groupId || undefined
    if (nextGroupId && !getConnectionGroup(nextGroupId)) throw new Error('分组已删除')
    const connections = state.connections.map((item) => item.id === connectionId ? { ...item, groupId: nextGroupId } : item)
    await persistNow(StorageKeys.connections, connections)
    state.connections = connections
    return getConnection(connectionId)
  })
}

export function upsertConnection(conn) {
  const idx = state.connections.findIndex((c) => c.id === conn.id)
  const next = { ...conn, updatedAt: Date.now() }
  if (idx >= 0) state.connections[idx] = { ...state.connections[idx], ...next }
  else state.connections.unshift({ ...next, id: conn.id || uid('conn'), createdAt: Date.now() })
  schedulePersist(StorageKeys.connections, state.connections, 200)
  return idx >= 0 ? state.connections[idx] : state.connections[0]
}

// 同一连接可以改指其他服务器或文件。只记切换时间，避免把地址、账号复制到查询历史。
function connectionTargetChanged(previous, next) {
  const fields = ['driver', 'host', 'port', 'database', 'username', 'fileHandleId', 'org', 'bucket']
  const options = ['uri', 'endpoint', 'connectString', 'org', 'bucket']
  return fields.some(key => String(previous[key] ?? '') !== String(next[key] ?? '')) ||
    options.some(key => (previous.options?.[key] ?? '') !== (next.options?.[key] ?? ''))
}

/** Commit a form only after the host confirms its durable write. */
export function saveConnection(conn) {
  return enqueueWrite(async () => {
    const idx = state.connections.findIndex((item) => item.id === conn.id)
    const saved = idx >= 0
      ? { ...state.connections[idx], ...conn, updatedAt: Date.now() }
      : { ...conn, id: conn.id || uid('conn'), createdAt: Date.now(), updatedAt: Date.now() }
    if (idx >= 0 && connectionTargetChanged(state.connections[idx], saved)) {
      saved.targetChangedAt = saved.updatedAt
      delete saved.lastConnectedAt
      delete saved.lastUsedAt
    }
    const next = [...state.connections]
    if (idx >= 0) next[idx] = saved
    else next.unshift(saved)
    await persistNow(StorageKeys.connections, next)
    state.connections = next
    return saved
  })
}

export function removeConnection(id) {
  return enqueueWrite(async () => {
    const connections = state.connections.filter((c) => c.id !== id)
    await persistNow(StorageKeys.connections, connections)
    state.connections = connections
    state.runtime.sessionKeys.delete(id)
    state.sessions = state.sessions.filter((s) => s.connectionId !== id)
    if (state.activeSessionId && !state.sessions.some((s) => s.id === state.activeSessionId)) {
      state.activeSessionId = state.sessions[0]?.id || null
    }
    schedulePersist(StorageKeys.sessions, sessionData(), 100)
    schedulePersist(StorageKeys.activeSessionId, state.activeSessionId, 100)
  })
}

export async function duplicateConnection(id) {
  const c = getConnection(id)
  if (!c) return null
  const copy = {
    ...c,
    id: uid('conn'),
    name: `${c.name || '连接'}-副本`,
    secretRef: undefined,
    favorite: false,
    lastConnectedAt: undefined,
    createdAt: Date.now()
  }
  delete copy.secretRef
  return saveConnection(copy)
}

/* ── console sessions (DB-D) ── */

export function activeSession() {
  return state.sessions.find((s) => s.id === state.activeSessionId) || null
}

export function activeEditor() {
  const s = activeSession()
  if (!s) return null
  return s.editors.find((e) => e.id === s.activeEditorId) || s.editors[0] || null
}

export function createEditorTab(session, title, sql = '') {
  const editor = {
    id: uid('ed'),
    title: title || `查询-${(session.editors?.length || 0) + 1}.sql`,
    sql: sql.slice(0, LIMITS.sqlBytes),
    cursor: { line: 0, ch: 0 },
    dirty: false,
    gridState: { page: 0, pageSize: 200 }
  }
  session.editors = session.editors || []
  if (session.editors.length >= LIMITS.editorsPerSession) {
    toast(`单会话编辑器最多 ${LIMITS.editorsPerSession} 个`, 'warn')
    return null
  }
  session.editors.push(editor)
  session.activeEditorId = editor.id
  session.updatedAt = Date.now()
  schedulePersistSessions()
  return editor
}

export function createSession({ connectionId, database, schema, name, activate = true } = {}) {
  if (state.sessions.length >= LIMITS.sessions) {
    toast(`控制台数量已达 ${LIMITS.sessions} 个，请从文档中删除不再需要的控制台`, 'warn')
    return null
  }
  const conn = getConnection(connectionId)
  const session = {
    id: uid('sess'),
    name: name || conn?.name || '控制台',
    connectionId: connectionId || state.connections[0]?.id || '',
    database: database || conn?.database,
    schema: schema || conn?.schema,
    activeEditorId: '',
    editors: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pinned: false
  }
  createEditorTab(session)
  state.sessions.unshift(session)
  // 首页可在后台建立工作连接，只有打开标签时才切换当前控制台。
  if (activate) setActiveSession(session.id)
  else schedulePersistSessions()
  return session
}

export function setActiveSession(id) {
  if (!state.sessions.some((s) => s.id === id)) return
  state.activeSessionId = id
  schedulePersistSessions()
  schedulePersist(StorageKeys.activeSessionId, id, 0)
}

export function updateSessionEditorSql(editor, sql, cursor) {
  editor.sql = String(sql ?? '').slice(0, LIMITS.sqlBytes)
  if (cursor) editor.cursor = cursor
  editor.dirty = true
  const s = activeSession()
  if (s) {
    s.updatedAt = Date.now()
    schedulePersistSessions()
  }
}

export function schedulePersistSessions() {
  schedulePersist(StorageKeys.sessions, sessionData(), 800)
}

export function saveSessionsImmediate() {
  return persistNow(StorageKeys.sessions, sessionData()).then(() => persistNow(StorageKeys.activeSessionId, state.activeSessionId))
}

export function renameSession(id, name) {
  const s = state.sessions.find((x) => x.id === id)
  if (!s) return
  s.name = String(name || '').trim() || s.name
  s.updatedAt = Date.now()
  schedulePersistSessions()
}

export function togglePinSession(id) {
  const s = state.sessions.find((x) => x.id === id)
  if (!s) return
  s.pinned = !s.pinned
  s.updatedAt = Date.now()
  state.sessions.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  schedulePersistSessions()
}

export function deleteSession(id) {
  state.sessions = state.sessions.filter((s) => s.id !== id)
  if (state.activeSessionId === id) {
    state.activeSessionId = state.sessions[0]?.id || null
  }
  schedulePersistSessions()
  schedulePersist(StorageKeys.activeSessionId, state.activeSessionId, 0)
}

export function duplicateSession(id) {
  const s = state.sessions.find((x) => x.id === id)
  if (!s) return null
  const copy = JSON.parse(JSON.stringify(s))
  copy.id = uid('sess')
  copy.name = `${s.name}-副本`
  copy.createdAt = Date.now()
  copy.updatedAt = Date.now()
  copy.pinned = false
  copy.editors = (copy.editors || []).map((e) => ({ ...e, id: uid('ed') }))
  copy.activeEditorId = copy.editors[0]?.id || ''
  state.sessions.unshift(copy)
  state.activeSessionId = copy.id
  schedulePersistSessions()
  return copy
}

/* ── query history ── */

export function pushHistory(entry) {
  const item = {
    id: uid('qh'),
    connectionId: entry.connectionId,
    sql: entry.sql,
    durationMs: entry.durationMs,
    rowCount: entry.rowCount,
    ts: Date.now(),
    error: entry.error,
    sessionName: entry.sessionName,
    pinned: false
  }
  state.queryHistory.unshift(item)
  if (state.queryHistory.length > LIMITS.history) {
    const keep = []
    let count = 0
    for (const h of state.queryHistory) {
      if (h.pinned || count < LIMITS.history - 1) {
        keep.push(h)
        count++
      }
      if (keep.length >= LIMITS.history) break
    }
    state.queryHistory = keep
  }
  schedulePersist(StorageKeys.queryHistory, state.queryHistory, 400)
  return item
}

/* ── completion usage ── */

export function bumpCompletionUsage(kind, owner, label) {
  if (state.ui.learnUsage === false) return
  const key = `${kind}:${owner || ''}.${label}`
  state.completionUsage[key] = (state.completionUsage[key] || 0) + 1
  schedulePersist(StorageKeys.completionUsage, state.completionUsage, 1200)
}

/** Scoped engine IDs never collide across connections and learning stays bounded on disk. */
export function bumpScopedCompletionUsage(key) {
  state.completionUsage[key] = Math.min(9999, (Number(state.completionUsage[key]) || 0) + 1)
  const entries = Object.keys(state.completionUsage)
  for (const expired of entries.slice(0, Math.max(0, entries.length - 2000))) delete state.completionUsage[expired]
  schedulePersist(StorageKeys.completionUsage, state.completionUsage, 1200)
}

/* ── ui prefs ── */

export function setUiPref(key, value) {
  state.ui[key] = value
  schedulePersist(StorageKeys.ui, state.ui, 300)
}

/* ── results helpers ── */

export function getResultState(editorId) {
  if (!state.results.has(editorId)) {
    state.results.set(editorId, {
      tabs: [],
      activeTab: 0,
      tableRefOverride: null,
      message: '',
      error: ''
    })
  }
  return state.results.get(editorId)
}

export { uid }

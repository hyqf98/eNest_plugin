/**
 * store.js — 内存状态 + 800ms 防抖持久化（enest.storage KV）
 * 键：mw.connections / mw.ui（openTabs/activeTab 随 mw.ui 一并落盘，恢复上次布局）
 * 会话级数据（tail 状态、轮询开关、会话能力缓存）走 api.session，不在此落盘。
 * LIMITS：连接 ≤50、每连接历史 ≤100（内存 Map，供 B/C 页面回显最近操作）。
 */
import api from './api.js'
import { taskId, restoreTasks } from './workspace.js'
import { readProductivity, validateProductivity } from './preferences.js'

export const LIMITS = { connections: 50, historyPerConn: 100 }

const KEYS = {
  connections: 'mw.connections',
  ui: 'mw.ui'
}

export function uid(prefix = 'mw') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/* —— 内存 state —— */

const state = {
  /** [{ id, kind, name, env, readOnly, note, secretRef?, bootstrapServers?, managementUrl?, brokerUrl?, dashboardUrl?, vhost?, username?, saslMechanism?, tls?, emqx?{...}, options? }] */
  connections: [],
  /** 已打开 Tab 的连接 id 列表（顺序即 Tab 顺序） */
  tabs: [],
  tasks: [],
  activeTask: null,
  connectionTask: null,
  /** 当前激活 Tab 的连接 id | null */
  activeTab: null,
  ui: {
    treeWidth: 220,
    paper: 'glass',
    collapsedGroups: [],
    lastPage: {} // { connId: pageId }
  },
  /** 每连接操作历史（内存态）：connId -> [{ ts, ...entry }] */
  histories: new Map()
}

/* —— 防抖持久化 —— */

const timers = new Map()
const dirty = new Set()
let saveErrorShown = false
let uiWrites = Promise.resolve()
let connectionWrites = Promise.resolve()

// Serialize settings and layout writes. A pending layout save must not overwrite
// newly saved preferences, and a failed explicit save must leave live settings intact.
function writeUi(productivity) {
  const write = uiWrites.catch(() => {}).then(async () => {
    const value = { ...snapshotUi(), ...(productivity ? { productivity } : {}) }
    await api.storage.set(KEYS.ui, structuredClone(value))
    if (productivity) state.ui.productivity = productivity
  })
  uiWrites = write
  return write
}

// 表单和防抖写入共用一个队列。表单待提交的副本只在宿主确认后才替换当前连接。
function writeConnections(conn) {
  const write = connectionWrites.catch(() => {}).then(async () => {
    if (!conn) return api.storage.set(KEYS.connections, state.connections)
    const rows = [...state.connections]
    const next = putConnection(rows, conn)
    await api.storage.commit(KEYS.connections, rows)
    const index = state.connections.findIndex(row => row.id === next.id)
    if (index < 0) state.connections.push(next)
    else state.connections[index] = next
    return next
  })
  connectionWrites = write
  return write
}

function schedule(key, delay = 800) {
  dirty.add(key)
  clearTimeout(timers.get(key))
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key)
      const write = key === KEYS.ui ? writeUi() : writeConnections()
      write.catch((e) => {
        if (!saveErrorShown) {
          saveErrorShown = true // 持久化失败只提示一次，避免后台保存刷屏
          void api.toast(e?.message || '本地数据保存失败', 'error')
        }
      })
    }, delay)
  )
}

/** Tab 布局随 mw.ui 落盘，下次启动恢复 */
function snapshotUi() {
  state.ui.workspace = { version: 1, tabs: state.tasks.map(({ connectionId, pageId }) => ({ connectionId, pageId })), activeTask: state.activeTask, connectionTask: state.connectionTask }
  state.ui.openTabs = [...state.tabs]
  state.ui.activeTab = state.activeTab
  return state.ui
}

function persistConnections() {
  schedule(KEYS.connections)
}

function persistUi(delay = 800) {
  snapshotUi()
  schedule(KEYS.ui, delay)
}

/** 修改 state 后调用；fn 可选（先执行 patch(state) 再排队全部落盘） */
function patch(fn) {
  if (typeof fn === 'function') fn(state)
  persistConnections()
  persistUi()
}

function save() {
  persistConnections()
  persistUi()
}

/** 立即落盘未决变更（onBeforeClose / pagehide 调用） */
async function flush() {
  const writes = [connectionWrites.catch(() => {})]
  for (const key of [KEYS.connections, KEYS.ui]) {
    if (!dirty.has(key)) continue
    clearTimeout(timers.get(key))
    timers.delete(key)
    dirty.delete(key)
    writes.push((key === KEYS.ui ? writeUi() : writeConnections()).catch(() => {}))
  }
  await Promise.all(writes)
}

/* —— 连接集合操作 —— */

function getConnection(id) {
  return state.connections.find((c) => c.id === id) || null
}

/** 新建或更新连接（对象替换进 state.connections）；连接上限守卫 */
function putConnection(rows, conn) {
  const idx = rows.findIndex((c) => c.id === conn.id)
  if (idx < 0 && rows.length >= LIMITS.connections) {
    throw new Error(`连接数量已达上限 ${LIMITS.connections}`)
  }
  const next = idx >= 0
    ? { ...rows[idx], ...conn, updatedAt: Date.now() }
    : { ...conn, createdAt: Date.now(), updatedAt: Date.now() }
  // 可选字段（例如匿名连接的凭据引用）不用 undefined 占位，宿主只接收完整的 JSON 值。
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  if (idx >= 0) rows[idx] = next
  else rows.push(next)
  return next
}

function upsertConnection(conn) {
  const next = putConnection(state.connections, conn)
  persistConnections()
  return next
}

function removeConnection(id) {
  state.tasks = state.tasks.filter(task => task.connectionId !== id)
  if (state.activeTask && !state.tasks.some(task => task.id === state.activeTask)) state.activeTask = state.tasks.at(-1)?.id ?? null
  if (state.connectionTask && !state.tasks.some(task => task.id === state.connectionTask)) state.connectionTask = null
  state.connections = state.connections.filter((c) => c.id !== id)
  const idx = state.tabs.indexOf(id)
  if (idx >= 0) state.tabs.splice(idx, 1)
  if (state.activeTab === id) state.activeTab = state.tabs[Math.min(idx, state.tabs.length - 1)] ?? null
  state.histories.delete(id)
  delete state.ui.lastPage[id]
  save()
}

/* —— Tab 操作 —— */

/** 打开/激活某连接的 Tab；同一连接不重复开 */
function openTab(connId) {
  if (!getConnection(connId)) return false
  if (!state.tabs.includes(connId)) state.tabs.push(connId)
  state.activeTab = connId
  persistUi()
  return true
}

function closeTab(connId) {
  state.tasks = state.tasks.filter(task => task.connectionId !== connId)
  if (state.activeTask && !state.tasks.some(task => task.id === state.activeTask)) state.activeTask = state.tasks.at(-1)?.id ?? null
  if (state.connectionTask && !state.tasks.some(task => task.id === state.connectionTask)) state.connectionTask = null
  const idx = state.tabs.indexOf(connId)
  if (idx < 0) return
  state.tabs.splice(idx, 1)
  if (state.activeTab === connId) state.activeTab = state.tabs[Math.min(idx, state.tabs.length - 1)] ?? null
  persistUi()
}

function setActiveTab(connId) {
  if (!state.tabs.includes(connId)) return false
  state.activeTab = connId
  persistUi(0)
  return true
}

/** One task per full connection/page identity; drafts and result data remain in memory only. */
function openTask(connectionId, pageId = 'overview', { activate = true } = {}) {
  if (pageId === 'settings') { rememberConnectionTask(); connectionId = null }
  else if (!getConnection(connectionId)) return null
  const id = taskId(connectionId, pageId)
  if (!state.tasks.some(task => task.id === id)) state.tasks.push({ id, connectionId, pageId })
  // 首页只注册连接的工作标签，保留当前页面及上一次实际访问的工作页。
  if (connectionId && !activate) {
    if (!state.tabs.includes(connectionId)) state.tabs.push(connectionId)
    persistUi()
    return id
  }
  state.activeTask = id
  if (connectionId) { openTab(connectionId); state.ui.lastPage[connectionId] = pageId }
  else state.activeTab = null
  persistUi()
  return id
}
function closeTask(id) {
  const index = state.tasks.findIndex(task => task.id === id)
  if (index < 0) return
  const [closed] = state.tasks.splice(index, 1)
  if (id === state.connectionTask) state.connectionTask = null
  if (state.activeTask === id) {
    const previous = closed.pageId === 'settings' && state.tasks.find(task => task.id === state.connectionTask)
    state.activeTask = previous?.id ?? state.tasks[Math.min(index, state.tasks.length - 1)]?.id ?? null
  }
  state.activeTab = state.tasks.find(task => task.id === state.activeTask)?.connectionId ?? null
  state.tabs = [...new Set(state.tasks.map(task => task.connectionId).filter(Boolean))]
  persistUi()
}
function rememberConnectionTask() {
  if (state.tasks.some(task => task.id === state.activeTask && task.connectionId)) state.connectionTask = state.activeTask
}
function activateTask(id) {
  const task = state.tasks.find(task => task.id === id)
  if (!task && id !== null) return false
  if (task?.pageId === 'settings') rememberConnectionTask()
  state.activeTask = id
  state.activeTab = task?.connectionId ?? null
  if (task?.connectionId) state.ui.lastPage[task.connectionId] = task.pageId
  persistUi(0)
  return true
}

/* —— ui 偏好 —— */

function setUi(key, value) {
  state.ui[key] = value
  persistUi(300)
}

async function saveProductivity(value) {
  const next = validateProductivity(value)
  clearTimeout(timers.get(KEYS.ui)); timers.delete(KEYS.ui)
  dirty.add(KEYS.ui)
  await writeUi(next)
  return next
}

/* —— 每连接历史（内存，≤100）—— */

function pushHistory(connId, entry) {
  const list = state.histories.get(connId) ?? []
  list.unshift({ ts: Date.now(), ...entry })
  if (list.length > LIMITS.historyPerConn) list.length = LIMITS.historyPerConn
  state.histories.set(connId, list)
  return list[0]
}

/* —— 启动加载 —— */

export async function load() {
  const [connections, ui] = await Promise.all([
    api.storage.get(KEYS.connections, [], { strict: true }),
    api.storage.get(KEYS.ui, {}, { strict: true })
  ])
  // 读取失败时不得把空数组当作删除信号交给首页的历史清理。
  if (!Array.isArray(connections)) throw new Error('本机连接数据格式异常，请检查存储后重新打开中间件。')
  const savedUi = ui && typeof ui === 'object' && !Array.isArray(ui) ? ui : {}
  state.connections = connections
    .filter(c => c && c.id && typeof c.kind === 'string')
    .slice(0, LIMITS.connections)
  if (connections.length && !state.connections.length) throw new Error('无法识别本机连接，请检查存储后重新打开中间件。')
  state.ui = {
    treeWidth: 220,
    paper: 'glass',
    collapsedGroups: [],
    lastPage: {},
    ...savedUi,
    productivity: readProductivity(savedUi.productivity),
    lastPage: { ...(savedUi.lastPage && typeof savedUi.lastPage === 'object' ? savedUi.lastPage : {}) }
  }
  // 恢复上次打开的 Tab 与激活项
  const savedTabs = Array.isArray(savedUi.openTabs)
    ? savedUi.openTabs.filter((id) => state.connections.some((c) => c.id === id))
    : []
  state.tabs = savedTabs
  state.activeTab = savedTabs.includes(savedUi.activeTab)
    ? savedUi.activeTab
    : (savedTabs[savedTabs.length - 1] ?? null)
  state.tasks = restoreTasks(savedUi, state.connections)
  const workspace = savedUi.workspace
  const savedTask = workspace?.activeTask
  state.activeTask = (workspace?.version === 1 && savedTask === null) || state.tasks.some(task => task.id === savedTask)
    ? savedTask : state.tasks.find(task => task.connectionId === state.activeTab)?.id ?? state.tasks.at(-1)?.id ?? null
  state.connectionTask = state.tasks.find(task => task.id === workspace?.connectionTask && task.connectionId)?.id ?? null
  state.activeTab = state.tasks.find(task => task.id === state.activeTask)?.connectionId ?? null
  return state
}

/* —— store 单例：字段经 getter/setter 代理到 state，赋值自动排队持久化 —— */

const store = {
  LIMITS,
  KEYS,
  openTask, closeTask, activateTask,
  get tasks() { return state.tasks },
  get activeTask() { return state.activeTask },
  get connectionTask() { return state.connectionTask },
  uid,
  save,
  flush,
  patch,
  setUi,
  saveProductivity,
  getConnection,
  upsertConnection,
  saveConnection: writeConnections,
  removeConnection,
  openTab,
  closeTab,
  setActiveTab,
  pushHistory,
  load,
  get connections() { return state.connections },
  set connections(v) {
    state.connections = (Array.isArray(v) ? v : []).slice(0, LIMITS.connections)
    persistConnections()
  },
  get tabs() { return state.tabs },
  set tabs(v) {
    state.tabs = Array.isArray(v) ? v : []
    if (!state.tabs.includes(state.activeTab)) state.activeTab = state.tabs[state.tabs.length - 1] ?? null
    persistUi()
  },
  get activeTab() { return state.activeTab },
  set activeTab(v) {
    state.activeTab = v
    persistUi(0)
  },
  get ui() { return state.ui },
  set ui(v) {
    state.ui = v && typeof v === 'object' ? v : {}
    persistUi()
  },
  get histories() { return state.histories }
}

export default store

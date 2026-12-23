/**
 * sessions.mjs — AI 会话持久化
 */

/*
 * 索引：KV db.ai.sessions.v1 = [{ id, title, updatedAt }]（FIFO 50，超出删最旧分键）
 * 内容：KV db.ai.session.<id> = { id, title, createdAt, messages }
 * 消息类型：user{role,content,at,context?,contexts?} / assistant{role,content,at,a2ui?,surfaces?} /
 *   turn{role:'assistant-turn', toolCalls:[{tool,args,status,text,structured,ms}], content, ms, a2ui?, surfaces?, at}
 * context/contexts = 工作台显式附带的已清洗 JSON（sql/error/resultSelection/cell/object/changes/diff/import）；
 * connectionId = 会话绑定的连接；切换必须由用户明确确认，未绑定的旧会话在首次发送时补记。
 * 正文只保留用户问题，回放和大数据展示不重复拼接附件内容。
 * a2ui = 该轮 A2UI 线报（AgentToRendererMessage[]，切会话时 host.replay 重放恢复界面）；
 * surfaces = 线报产出的 surfaceId 顺序列表（React 消息区按消息归属渲染）。
 * 旧格式消息（无 a2ui）走 markdown 兼容路径（含 ```mermaid/```echarts 围栏降级）。
 * 每轮结束与确认状态变更时防抖 500ms 写盘（storage.set 为缓冲写，插件退出统一 flush）。
 */

import { getOptions } from './assistant.mjs'

/* 宿主存储经 createAiAssistant(options) 注入；存储键带 options.namespace 前缀 */
const storageGet = (key, fallback = null) => getOptions().host.storage.get(key, fallback)
const storageSet = (key, value) => getOptions().host.storage.set(key, value)
const storageRemove = (key) => getOptions().host.storage.remove(key)
const INDEX_KEY = () => `${getOptions().namespace}.ai.sessions.v1`
const sessionKeyOf = (id) => `${getOptions().namespace}.ai.session.${id}`
const MAX_SESSIONS = 50
const MAX_CACHED_SESSIONS = 3
const PERSIST_DELAY = 500

/** 内存缓存：id -> 会话对象；索引按 updatedAt 降序 */
const cache = new Map()
let indexCache = null
let loaded = false
const timers = new Map()
const dirty = new Map()
let revision = 0
let writeTail = Promise.resolve()

function enqueue(write) {
  const result = writeTail.then(write)
  writeTail = result.catch(() => {})
  return result
}

function trimCache() {
  const clean = [...cache.keys()].filter(id => !dirty.has(id))
  for (const id of clean.slice(0, -MAX_CACHED_SESSIONS)) cache.delete(id)
}

function remember(id, data) {
  cache.delete(id)
  cache.set(id, data)
  trimCache()
  return data
}

function uid() {
  return `ai_s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export async function loadSessions() {
  if (loaded) return
  const index = await storageGet(INDEX_KEY(), [])
  indexCache = Array.isArray(index) ? index : []
  loaded = true
}

export function sessionIndex() {
  return (indexCache || []).slice()
}

export async function getSession(id) {
  if (cache.has(id)) return remember(id, cache.get(id))
  const data = await storageGet(sessionKeyOf(id), null)
  if (!data || data.id !== id || !Array.isArray(data.messages) || !indexCache?.some(item => item.id === id)) return null
  return remember(id, data)
}

export async function createSession(title = '新会话', { connectionId = null, database = '', schema = '' } = {}) {
  await loadSessions()
  const session = {
    id: uid(),
    title,
    createdAt: Date.now(),
    messages: [],
    ...(connectionId ? { connectionId } : {}),
    ...(database ? { database } : {}),
    ...(schema ? { schema } : {})
  }
  remember(session.id, session)
  indexCache = [{
    id: session.id,
    title,
    updatedAt: Date.now(),
    ...(connectionId ? { connectionId } : {}),
    ...(database ? { database } : {}),
    ...(schema ? { schema } : {})
  }, ...(indexCache || [])]
  schedulePersist(session.id, true)
  return session
}

/** 索引重排（新消息置顶）+ 防抖写盘；writeIndex 供新建时立即落索引 */
function schedulePersist(id, writeIndex = false) {
  const session = cache.get(id)
  if (!session) return
  dirty.set(id, ++revision)
  const entry = indexCache?.find(item => item.id === id)
  if (entry) {
    entry.title = session.title
    entry.updatedAt = Date.now()
    entry.connectionId = session.connectionId || null
    entry.database = session.database || ''
    entry.schema = session.schema || ''
    indexCache.sort((left, right) => right.updatedAt - left.updatedAt)
  }
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    void save(id).catch(() => {})
  }, PERSIST_DELAY))
  if (writeIndex) {
    void enqueue(() => storageSet(INDEX_KEY(), indexCache)).catch(() => {})
  }
}

function save(id) {
  return enqueue(async () => {
    const version = dirty.get(id)
    if (version === undefined) return
    for (const dropped of indexCache.splice(MAX_SESSIONS)) {
      clearTimeout(timers.get(dropped.id))
      timers.delete(dropped.id)
      dirty.delete(dropped.id)
      cache.delete(dropped.id)
      await storageRemove(sessionKeyOf(dropped.id))
    }
    const data = cache.get(id)
    if (data) await storageSet(sessionKeyOf(id), data)
    await storageSet(INDEX_KEY(), indexCache)
    if (dirty.get(id) === version) dirty.delete(id)
    trimCache()
  })
}

/** 每轮结束/状态变更后调用（防抖 500ms） */
export function persistSession(id) {
  schedulePersist(id)
}

export async function deleteSession(id) {
  clearTimeout(timers.get(id))
  timers.delete(id)
  dirty.delete(id)
  cache.delete(id)
  indexCache = (indexCache || []).filter((item) => item.id !== id)
  await enqueue(async () => {
    await storageRemove(sessionKeyOf(id))
    await storageSet(INDEX_KEY(), indexCache)
  })
}

export async function renameSession(id, title) {
  const session = cache.get(id) || (await getSession(id))
  if (!session) return
  session.title = String(title || '').trim().slice(0, 60) || session.title
  schedulePersist(id)
  return session
}

/** 首条用户消息自动生成标题 */
export function autoTitle(session, text) {
  if (session.messages.filter((m) => m.role === 'user').length > 1) return
  session.title = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 24) || '新会话'
}

export function relativeTime(ts) {
  const delta = Date.now() - Number(ts || 0)
  if (delta < 60_000) return '刚刚'
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`
  if (delta < 7 * 86_400_000) return `${Math.floor(delta / 86_400_000)} 天前`
  return new Date(ts).toLocaleDateString()
}

/** 退出前 flush 全部待写会话 */
export async function flushSessions() {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  const pending = [...dirty.keys()].map(save)
  await Promise.all([...pending, writeTail])
}

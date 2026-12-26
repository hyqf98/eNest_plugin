/**
 * com.github.eNest.password-book — 数据层（v2）
 *
 * 存储布局（全部在插件私有 KV，随宿主 GitHub 同步走）：
 *   pb.entries.v2    { version:2, entries:[...] }  条目元数据，不含密码
 *   pb.entry.<id>    { v:1, iv, tag, ct }          单条密码密文（主密钥加密）
 *   pb.tags          [{ id, name }]                标签
 *   pb.keyblob       { v:1, kdf, iter, salt, iv, tag, ct }  主密钥被同步密码包裹
 *   pb.masterRef     主密钥在系统钥匙串里的引用（仅本机，不上传也无害）
 *
 * 安全模型：密码明文永不进 KV。写入时经后端 sealEntry 加密；读取经 openEntry 解密，
 * 明文只在本次调用返回给页面，不落盘、不写日志。主密钥由页面写进系统钥匙串缓存。
 *
 * 与 v1 的差异：密码从宿主 vault 搬进插件 KV，否则宿主同步带不走（同步排除 secrets/）。
 */
import { backend, isDemo } from './backend.js'

const api = () => window.enest || window.zapi

const KEY_ENTRIES = 'pb.entries.v2'
const KEY_TAGS = 'pb.tags'
const KEY_MASTER_REF = 'pb.masterRef'
const KEY_KEYBLOB = 'pb.keyblob'
const LEGACY_ENTRIES = 'pb.entries'
const LEGACY_CATEGORIES = 'pb.categories'

const entryKey = id => `pb.entry.${id}`

export const uid = prefix => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`

/* —— 状态与广播 —— */
let state = { entries: [], tags: [], masterKey: '', locked: false, syncConfigured: false }
let loaded = false
let loading = null
let preparingKey = null
const listeners = new Set()
function notify(event) { for (const listener of listeners) listener(event) }
export function onChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/* —— 归一化 —— */
const STRENGTHS = ['weak', 'fair', 'strong']

function normalizeTag(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = String(raw.name || '').trim().slice(0, 24)
  if (!name) return null
  const id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 32) : uid('tag')
  return { id, name }
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const title = String(raw.title || '').trim().slice(0, 128)
  if (!title) return null
  const tags = Array.isArray(raw.tags)
    ? [...new Set(raw.tags.filter(tag => typeof tag === 'string' && tag.trim()).map(tag => tag.trim().slice(0, 24)))].slice(0, 8)
    : []
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : uid('pb'),
    title,
    site: String(raw.site || '').trim().slice(0, 256),
    username: String(raw.username || '').trim().slice(0, 128),
    tags,
    notes: String(raw.notes || '').slice(0, 1024),
    strength: STRENGTHS.includes(raw.strength) ? raw.strength : 'weak',
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(),
  }
}

/* —— demo 数据（截图/预览环境，仅在 storage 与 backend 两个适配器层替换） —— */
const NOW = Date.parse('2026-10-30T10:00:00+08:00') || Date.now()
function demoState() {
  const tags = [
    { id: 'tag_web', name: '网站' }, { id: 'tag_dev', name: '开发' },
    { id: 'tag_test', name: '测试' }, { id: 'tag_work', name: '工作' },
  ]
  const rows = [
    { title: '代码仓库', site: 'github.com', username: 'hiJu', tags: ['开发'], strength: 'strong' },
    { title: '测试环境数据库', site: '10.0.0.12:5432', username: 'dev_ro', tags: ['开发', '测试'], strength: 'fair' },
    { title: '预发环境后台', site: 'staging.example.org', username: 'admin', tags: ['测试'], strength: 'strong' },
    { title: '生产控制台', site: 'console.example.org', username: 'ops', tags: ['工作'], strength: 'strong' },
    { title: '项目看板', site: 'board.example.org', username: 'hiJu', tags: ['工作'], strength: 'fair' },
    { title: '设计协作', site: 'figma.com', username: 'hiJu', tags: ['网站'], strength: 'fair' },
  ]
  return {
    tags,
    entries: rows.map((row, index) => normalizeEntry({ ...row, id: `pb_demo${index}`, createdAt: NOW - 86400000 * (30 - index), updatedAt: NOW - 86400000 * index })),
  }
}

/* —— 读取 —— */
async function readKV(key) {
  if (isDemo()) return null
  try { return await api()?.storage?.get?.(key) } catch { return null }
}
async function writeKV(key, value) {
  if (isDemo()) return
  await api()?.storage?.set?.(key, value)
}
/** 可靠提交：同步前必须落盘，否则快照可能拿到旧数据。 */
export async function flush() {
  if (isDemo()) return
  try { await api()?.storage?.flush?.() } catch { /* 旧宿主无 flush，忽略 */ }
}

export async function load() {
  if (isDemo()) {
    const demo = demoState()
    state = { ...demo, masterKey: 'demo-master-key', locked: false, syncConfigured: true }
    loaded = true
    notify({ kind: 'loaded' })
    return state
  }
  if (loaded) return state
  if (loading) return loading
  loading = (async () => {
    try {
      const [entriesRaw, tagsRaw, local, sync] = await Promise.all([
        api().storage.get(KEY_ENTRIES), api().storage.get(KEY_TAGS),
        api().storage.get(KEY_MASTER_REF), api().storage.get(KEY_KEYBLOB),
      ])
      const entries = (Array.isArray(entriesRaw?.entries) ? entriesRaw.entries : []).map(normalizeEntry).filter(Boolean)
      const tags = (Array.isArray(tagsRaw) ? tagsRaw : []).map(normalizeTag).filter(Boolean)
      // 恢复旧密码本时，仍由后端检查引用格式与同步包结构。
      const keyState = local || sync ? await backend.keyState() : null
      if (sync && !keyState?.hasSyncKey) throw new Error('同步密钥文件无法读取，请从原设备重新同步。')
      // 首次浏览空密码本只读私有存储。需要保存条目或配置同步时再创建钥匙串记录。
      let masterKey = ''
      let locked = false
      if (keyState?.hasLocalRef) {
        try {
          masterKey = (await backend.resolveMaster({ ref: local })).masterKey
        } catch { masterKey = '' }
        if (!masterKey && !sync) throw new Error('无法读取本机钥匙串。请解锁钥匙串后重试。')
        locked = !masterKey
      } else if (sync) {
        locked = true
      } else if (local || entries.length) {
        throw new Error('本机缺少这份密码本的密钥。请从原设备同步密钥后重试。')
      }
      state = { entries, tags, masterKey, locked, syncConfigured: Boolean(keyState?.hasSyncKey) }
      loaded = true
      notify({ kind: 'loaded' })
      return state
    } finally {
      loading = null
    }
  })()
  return loading
}

/** 把主密钥写进系统钥匙串（页面 vault.set），并把 ref 记进 KV 供后端判断。 */
async function persistMasterKey(base64) {
  const result = await api()?.vault?.set?.('pb.master', base64)
  const ref = result?.secretRef
  if (!ref) throw new Error('系统钥匙串不可用，无法保存主密钥')
  await api().storage.commit([{ op: 'set', key: KEY_MASTER_REF, value: ref }])
  return ref
}

/** 并发的首条保存共用同一次初始化。同步或恢复后，先重读归属，避免覆盖已有密钥。 */
async function ensureMasterKey() {
  if (!loaded) await load()
  if (state.masterKey || state.locked) return activeMasterKey()
  if (!preparingKey) {
    preparingKey = (async () => {
      const [ref, blob] = await Promise.all([api().storage.get(KEY_MASTER_REF), api().storage.get(KEY_KEYBLOB)])
      if (ref || blob) throw new Error('密码本的密钥已更新，请重新打开密码本。')
      const { masterKey } = await backend.createMasterKey()
      await persistMasterKey(masterKey)
      state.masterKey = masterKey
      return masterKey
    })().finally(() => { preparingKey = null })
  }
  return preparingKey
}

/** 加解密用的主密钥：内存里必须已有 base64（启动时解析或解锁后写入）。 */
function activeMasterKey() {
  if (!state.masterKey || state.masterKey === '__vault__') throw new Error('密码本已锁定，请先输入同步密码解锁')
  return state.masterKey
}

/* —— 查询 —— */
export function snapshot() {
  return {
    entries: state.entries.map(entry => ({ ...entry, tags: [...entry.tags] })),
    tags: state.tags.map(tag => ({ ...tag })),
    locked: state.locked,
    syncConfigured: state.syncConfigured,
  }
}

export function findEntry(idOrTitle) {
  const key = String(idOrTitle || '').trim()
  if (!key) return null
  return state.entries.find(entry => entry.id === key)
    || state.entries.find(entry => entry.title === key)
    || null
}

export function tagName(id) {
  return state.tags.find(tag => tag.id === id)?.name || id
}

/* —— 密码读写 —— */
/** 用主密钥加密一条密码，返回密文块。 */
async function sealPassword(password) {
  return backend.sealEntry({ masterKey: await ensureMasterKey(), password })
}

/** 解密一条密码（返回明文，仅本次调用）。 */
export async function revealPassword(id) {
  if (isDemo()) return { password: `demo-${id.slice(-4)}-8fQ!v2` }
  const entry = state.entries.find(item => item.id === id)
  if (!entry) throw new Error('未找到该条目')
  if (state.locked) throw new Error('密码本已锁定，请先输入同步密码解锁')
  const blob = await readKV(entryKey(id))
  if (!blob) throw new Error('该条目没有存储密码')
  return backend.openEntry({ masterKey: activeMasterKey(), blob })
}

/* —— 条目 CRUD —— */
async function persistEntries() {
  if (isDemo()) return
  await writeKV(KEY_ENTRIES, { version: 2, entries: state.entries })
  await flush()
}

export async function createEntry({ title, site, username, password, tags, notes, strength }) {
  const entry = normalizeEntry({ title, site, username, tags, notes, strength })
  if (!entry) throw new Error('标题不能为空')
  if (!entry.username) throw new Error('用户名不能为空')
  if (typeof password !== 'string' || !password) throw new Error('密码不能为空')
  if (password.length > 256) throw new Error('密码超过最大长度 256')
  if (state.locked) throw new Error('密码本已锁定，请先输入同步密码解锁')
  if (isDemo()) {
    state.entries.unshift(entry)
    notify({ kind: 'created', entry })
    return entry
  }
  const { blob } = await sealPassword(password)
  await writeKV(entryKey(entry.id), blob)
  state.entries.unshift(entry)
  await persistEntries()
  notify({ kind: 'created', entry })
  return entry
}

export async function updateEntry(id, patch = {}) {
  const index = state.entries.findIndex(entry => entry.id === id)
  if (index < 0) throw new Error('未找到该条目')
  const current = state.entries[index]
  const next = normalizeEntry({
    ...current,
    ...('title' in patch && patch.title !== undefined ? { title: patch.title } : {}),
    ...('site' in patch && patch.site !== undefined ? { site: patch.site } : {}),
    ...('username' in patch && patch.username !== undefined ? { username: patch.username } : {}),
    ...('tags' in patch && patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...('notes' in patch && patch.notes !== undefined ? { notes: patch.notes } : {}),
    strength: patch.strength || current.strength,
  })
  if (!next) throw new Error('标题不能为空')
  next.updatedAt = Date.now()
  const password = patch.password
  if (typeof password === 'string' && password) {
    if (password.length > 256) throw new Error('密码超过最大长度 256')
    if (state.locked) throw new Error('密码本已锁定，请先输入同步密码解锁')
    if (isDemo()) {
      // demo 不落密文
    } else {
      const { blob } = await sealPassword(password)
      await writeKV(entryKey(next.id), blob)
    }
  }
  state.entries[index] = next
  await persistEntries()
  notify({ kind: 'updated', entry: next })
  return next
}

export async function deleteEntry(id) {
  const index = state.entries.findIndex(entry => entry.id === id)
  if (index < 0) throw new Error('未找到该条目')
  const entry = state.entries[index]
  state.entries.splice(index, 1)
  if (!isDemo()) {
    await persistEntries()
    try { await api()?.storage?.remove?.(entryKey(entry.id)) } catch { /* 密文残留无害，下次覆盖 */ }
    await flush()
  }
  notify({ kind: 'deleted', entry })
  return entry
}

/* —— 标签 —— */
export async function persistTags() {
  if (isDemo()) return
  await writeKV(KEY_TAGS, state.tags)
  await flush()
}

export async function createTag(name) {
  const tag = normalizeTag({ name })
  if (!tag) throw new Error('标签名不能为空')
  if (state.tags.some(item => item.name === tag.name)) throw new Error('标签已存在')
  state.tags.push(tag)
  await persistTags()
  notify({ kind: 'tags' })
  return tag
}

export async function renameTag(id, name) {
  const tag = state.tags.find(item => item.id === id)
  if (!tag) throw new Error('未找到该标签')
  const next = normalizeTag({ id, name })
  if (!next) throw new Error('标签名不能为空')
  if (state.tags.some(item => item.id !== id && item.name === next.name)) throw new Error('标签名已存在')
  tag.name = next.name
  await persistTags()
  notify({ kind: 'tags' })
  return tag
}

export async function deleteTag(id) {
  const index = state.tags.findIndex(item => item.id === id)
  if (index < 0) throw new Error('未找到该标签')
  const [removed] = state.tags.splice(index, 1)
  // 条目上按名字存标签，删标签时同步清掉同名标签。
  for (const entry of state.entries) {
    if (removed && entry.tags.includes(removed.name)) entry.tags = entry.tags.filter(name => name !== removed.name)
  }
  await persistTags()
  await persistEntries()
  notify({ kind: 'tags' })
}

/* —— 密钥与同步密码 —— */
/** 解锁（换机首次）：用同步密码解开 KV 里的 keyblob，并把主密钥写回系统钥匙串。 */
export async function unlock(password) {
  if (isDemo()) { state.locked = false; notify({ kind: 'unlocked' }); return }
  const blob = await readKV(KEY_KEYBLOB)
  if (!blob) throw new Error('这台电脑上没有同步密钥，无法解锁')
  const { masterKey } = await backend.openKeyblob({ blob, password })
  await persistMasterKey(masterKey)
  state.masterKey = masterKey
  state.locked = false
  notify({ kind: 'unlocked' })
}

/** 设置/更换同步密码：把当前主密钥用同步密码重新包裹，写入 KV 随同步走。 */
export async function setSyncPassword(password) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('同步密码至少 8 位')
  if (state.locked) throw new Error('密码本已锁定，请先解锁')
  if (isDemo()) { state.syncConfigured = true; notify({ kind: 'sync' }); return }
  const { blob } = await backend.sealKeyblob({ masterKey: await ensureMasterKey(), password })
  await writeKV(KEY_KEYBLOB, blob)
  state.syncConfigured = true
  await flush()
  notify({ kind: 'sync' })
}

/* —— 旧数据迁移（v1 vault 条目 → v2 KV 密文） —— */
/**
 * 旧版把密码存在宿主 vault（`entry:<id>`），条目里只有 secretRef。
 * 宿主同步不带 vault，所以这些密码永远同步不了。这里一次性搬到 KV：
 * 后端 secret.resolve 取明文 → 主密钥加密 → 写 pb.entry.<id>。
 * 幂等：已有密文的条目跳过；失败不改原数据。
 */
export async function migrateLegacy() {
  if (isDemo()) return { migrated: 0, skipped: 0 }
  const legacyRaw = await readKV(LEGACY_ENTRIES)
  if (!Array.isArray(legacyRaw) || !legacyRaw.length) return { migrated: 0, skipped: 0 }
  const legacyCategories = await readKV(LEGACY_CATEGORIES)
  const categoryName = id => {
    const builtin = { default: '默认', web: '网站', dev: '开发', work: '工作' }
    if (builtin[id]) return builtin[id]
    return Array.isArray(legacyCategories) ? (legacyCategories.find(item => item?.id === id)?.name || '默认') : '默认'
  }
  let migrated = 0, skipped = 0
  for (const raw of legacyRaw) {
    const entry = normalizeEntry({
      ...raw,
      tags: raw?.category ? [categoryName(raw.category)] : [],
    })
    if (!entry) { skipped++; continue }
    if (state.entries.some(item => item.id === entry.id)) { skipped++; continue }
    try {
      if (raw?.secretRef && !(await readKV(entryKey(entry.id)))) {
        const { secret } = await backend.revealSecret({ ref: raw.secretRef })
        const { blob } = await sealPassword(secret)
        await writeKV(entryKey(entry.id), blob)
      }
      state.entries.push(entry)
      migrated++
    } catch {
      // 单条失败不阻断整体；原数据保留在 vault。
      skipped++
    }
  }
  // 旧分类名并入标签表
  const names = new Set(state.tags.map(tag => tag.name))
  for (const entry of state.entries) {
    for (const name of entry.tags) {
      if (!names.has(name)) { state.tags.push(normalizeTag({ name })); names.add(name) }
    }
  }
  if (migrated) {
    await persistEntries()
    await persistTags()
    // 迁移成功后清掉旧索引，避免重复搬；旧 vault 密文保留（宿主同步不带，删不删都行）。
    await writeKV(LEGACY_ENTRIES, [])
    await writeKV(LEGACY_CATEGORIES, [])
  }
  notify({ kind: 'migrated', migrated, skipped })
  return { migrated, skipped }
}

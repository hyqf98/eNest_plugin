/**
 * favorites — 收藏数据层：enest.storage KV（索引）+ assets（图片字节）。
 * 收藏条目：{ id, source, label, assetId, mime, width, height, animated, at }
 * 断网时收藏夹离线可用：assets.get(assetId) → dataUrl 渲染。
 */

import { storage, fromDataUrl, loadImageBytes, toDataUrl } from './api.mjs'

const KEY = 'favorites'
const MAX_FAVORITES = 2000

function normalize(raw) {
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.some(entry => !entry?.id || !entry.assetId)) throw new Error('收藏记录读取不完整，请重新打开插件')
  return raw
}

export async function listFavorites() {
  const raw = await storage().get(KEY)
  const entries = normalize(raw)
  return entries.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
}

// 同一页面的收藏、批量导入和清空依次改索引，避免两个操作读到同一份旧列表。
let writeQueue = Promise.resolve()
function updateFavorites(change) {
  const job = writeQueue.then(async () => {
    const store = storage()
    const previous = normalize(await store.get(KEY))
    const next = (await change(previous, store)).slice(0, MAX_FAVORITES)
    try {
      if (store.commit) await store.commit([{ op: 'set', key: KEY, value: next }])
      else {
        await store.set(KEY, next)
        await store.flush()
      }
    } catch (error) {
      // 丢失回执时只能回收确定没有写入索引的新图。读取失败时保留原件。
      const stored = await store.get(KEY).catch(() => undefined)
      if (stored === null || Array.isArray(stored)) {
        await releaseUnused(store, next, [...previous, ...normalize(stored)])
      }
      throw error
    }
    await releaseUnused(store, previous, next)
    return next
  })
  writeQueue = job.catch(() => {})
  return job
}

async function releaseUnused(store, before, after) {
  const retained = new Set(after.map(entry => entry.assetId))
  for (const id of new Set(before.map(entry => entry.assetId))) {
    if (retained.has(id)) continue
    renderCache.delete(id)
    pendingRenders.delete(id)
    await store.assets.remove(id).catch(() => {})
  }
}

async function saveImage(dataUrl, name, metadata) {
  const { bytes, mime } = fromDataUrl(dataUrl)
  if (!mime.startsWith('image/')) throw new Error('仅支持图片文件')
  const entries = await updateFavorites(async (previous, store) => {
    const assetId = (await store.assets.put({ bytes: bytes.buffer, mime, name }))?.assetId
    if (!assetId) throw new Error('保存图片失败')
    const id = metadata.id ?? `local:${assetId}`
    const entry = { ...metadata, id, assetId, mime, animated: metadata.animated ?? mime === 'image/gif', at: Date.now() }
    return [entry, ...previous.filter(item => item.id !== id)]
  })
  return entries[0]
}

/** 在线图片的名称与原始编号保持一致，重复收藏替换同一条记录。 */
export async function addFavorite(item, dataUrlIn) {
  const dataUrl = dataUrlIn || await loadImageBytes(item.imageUrl)
  const name = (item.label || item.id).slice(0, 40).replace(/[\\/:*?"<>|]/g, '')
  return saveImage(dataUrl, name + (/^data:image\/gif[;,]/i.test(dataUrl) ? '.gif' : ''), {
    id: item.id, source: item.source, label: item.label || '',
    width: item.width ?? 0, height: item.height ?? 0, animated: Boolean(item.animated),
  })
}

export async function importLocal(dataUrl, name = '') {
  return saveImage(dataUrl, name || 'local', {
    source: 'local', label: name.replace(/\.[a-z0-9]+$/i, '') || '本地图片', width: 0, height: 0,
  })
}

export function removeFavorite(id) {
  const removed = new Set(Array.isArray(id) ? id : [id])
  return updateFavorites(entries => entries.filter(entry => !removed.has(entry.id)))
}

export async function clearFavorites() {
  await updateFavorites(() => [])
}

/** 收藏夹条目 → 可渲染 dataUrl */
export async function favoriteDataUrl(entry) {
  const got = await storage().assets.get(entry.assetId)
  if (!got) return null
  return got.dataUrl
}

/** 批量取（首页渲染），LRU 内存缓存避免重复 assets.get */
const renderCache = new Map()
const pendingRenders = new Map()
export async function favoriteDataUrlCached(entry) {
  const hit = renderCache.get(entry.assetId)
  if (hit) {
    renderCache.delete(entry.assetId)
    renderCache.set(entry.assetId, hit)
    return hit
  }
  const id = entry.assetId
  if (pendingRenders.has(id)) return pendingRenders.get(id)
  const pending = favoriteDataUrl(entry).then(dataUrl => {
    if (!dataUrl || pendingRenders.get(id) !== pending) return null
    renderCache.set(id, dataUrl)
    if (renderCache.size > 400) renderCache.delete(renderCache.keys().next().value)
    return dataUrl
  }).finally(() => { if (pendingRenders.get(id) === pending) pendingRenders.delete(id) })
  pendingRenders.set(id, pending)
  return pending
}

export { toDataUrl }

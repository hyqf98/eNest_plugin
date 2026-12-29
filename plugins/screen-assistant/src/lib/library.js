/** 媒体库索引、旧数据迁移、私有文件对账与缩略图补全。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { host } from './env.js'
import { getThumb, putThumb, removeThumb } from './assets.js'
import { objectUrlFor, releaseObjectUrl, loadImageElement } from './blobs.js'
import { removeDraft } from './draft.js'
import { listFiles } from './files.js'
import { thumbFromImage, videoThumb, videoMeta } from './media.js'
import { stampName } from './format.js'

const INDEX_KEY = 'sa.library.v2'
const MIGRATION_KEY = 'sa.migration.v1'
const LEGACY_KEY = 'screen_workspace_v2'
const ALLOWED_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'webm'])
const PAGE_SIZE = 400
const pageKey = page => `${INDEX_KEY}.page.${page}`

const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`
const kindFor = ext => ext === 'webm' ? 'video' : ext === 'gif' ? 'gif' : 'image'
const extFor = ext => ext === 'jpeg' ? 'jpg' : ext

function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = ['image', 'video', 'gif'].includes(raw.kind) ? raw.kind : 'image'
  const ext = ALLOWED_EXT.has(String(raw.ext)) ? extFor(raw.ext) : kind === 'video' ? 'webm' : kind === 'gif' ? 'gif' : 'png'
  if (!raw.fileId && !raw.legacyBlobId && !raw.legacyThumbOnly) return null
  return {
    id: typeof raw.id === 'string' ? raw.id : uid(),
    kind,
    ext,
    fileId: typeof raw.fileId === 'string' ? raw.fileId : '',
    legacyBlobId: typeof raw.legacyBlobId === 'string' ? raw.legacyBlobId : '',
    legacyThumbOnly: raw.legacyThumbOnly === true,
    thumbId: typeof raw.thumbId === 'string' ? raw.thumbId : '',
    name: String(raw.name || stampName(kind === 'video' ? '录屏' : '截图')).slice(0, 120),
    createdAt: Number(raw.createdAt) || Date.now(),
    width: Math.max(0, Number(raw.width) || 0),
    height: Math.max(0, Number(raw.height) || 0),
    bytes: Math.max(0, Number(raw.bytes) || 0),
    durationMs: Math.max(0, Number(raw.durationMs) || 0),
    source: String(raw.source || 'capture'),
    originId: typeof raw.originId === 'string' ? raw.originId : ''
  }
}

function sortItems(list) {
  return [...list].sort((a, b) => b.createdAt - a.createdAt)
}

async function readIndex() {
  // 读取失败要留给下一次保存重试，不能拿空列表覆盖已有索引。
  const stored = await host.storage.get(INDEX_KEY)
  if (stored == null) return null
  const pages = stored.pages ?? 1
  if (!Array.isArray(stored.items) || !Number.isInteger(pages) || pages < 1 || pages > 100) {
    throw new Error('媒体库索引格式异常，已停止写入')
  }
  const items = [...stored.items]
  for (let page = 1; page < pages; page++) {
    const chunk = await host.storage.get(pageKey(page))
    if (!Array.isArray(chunk)) throw new Error('媒体库索引缺页，已停止写入')
    items.push(...chunk)
  }
  return { pages, items: items.map(normalizeItem).filter(Boolean) }
}

// 第一页仍可读旧版记录。用户可保留 500 张图片，录屏另计，多页索引随增删一起提交。
async function writeIndex(items, previousPages, durable) {
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE))
  const index = { version: 2, items: items.slice(0, PAGE_SIZE), pages }
  if (pages === 1 && previousPages === 1 && !durable) {
    await host.storage.set(INDEX_KEY, index)
    return pages
  }
  const operations = [{ op: 'set', key: INDEX_KEY, value: index }]
  for (let page = 1; page < pages; page++) {
    operations.push({ op: 'set', key: pageKey(page), value: items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) })
  }
  for (let page = pages; page < previousPages; page++) operations.push({ op: 'remove', key: pageKey(page) })
  await host.storage.commit(operations)
  return pages
}

async function readLegacy() {
  const stored = await host.storage.get(LEGACY_KEY)
  return stored && typeof stored === 'object' ? stored : null
}

async function migrateHistory() {
  const legacy = await readLegacy()
  if (!legacy) return null
  const marker = await host.storage.get(MIGRATION_KEY)
  if (marker?.done) return null
  const list = []
  for (const entry of Array.isArray(legacy.history) ? legacy.history : []) {
    if (!entry || typeof entry !== 'object') continue
    let thumbId = ''
    if (typeof entry.thumb === 'string' && /^data:image\//.test(entry.thumb)) {
      thumbId = await putThumb(entry.thumb, entry.name || '旧版缩略图').catch(() => '')
    }
    const id = typeof entry.id === 'string' ? entry.id : uid()
    const base = {
      id,
      name: String(entry.name || '旧版截图'),
      createdAt: Number(entry.ts) || Date.now(),
      width: Math.max(0, Number(entry.width) || 0),
      height: Math.max(0, Number(entry.height) || 0),
      bytes: Math.max(0, Number(entry.bytes) || 0),
      thumbId,
      source: 'legacy'
    }
    if (typeof entry.blobId === 'string' && entry.blobId) list.push({ ...base, kind: 'image', ext: 'png', legacyBlobId: entry.blobId })
    else if (thumbId) list.push({ ...base, kind: 'image', ext: 'png', legacyThumbOnly: true })
  }
  if (legacy.drafts && typeof legacy.drafts === 'object' && !Array.isArray(legacy.drafts)) {
    const current = await host.storage.get('sa.drafts.v2')
    if (!current) await host.storage.set('sa.drafts.v2', legacy.drafts)
  }
  return list
}

/** 只补回缺少索引的私有文件，正常启动无需读取包含缩略图的整份旧记录。 */
async function recoverFiles(known, signal) {
  const files = await listFiles(signal).catch(() => null)
  if (signal.aborted || !files?.some(file => !known.has(file.id))) return []
  const legacy = await readLegacy().catch(() => null)
  if (signal.aborted) return []
  const annotations = new Map()
  for (const record of Array.isArray(legacy?.recordings) ? legacy.recordings : []) {
    if (record && typeof record.id === 'string') annotations.set(record.id, record)
  }
  const added = []
  for (const file of files) {
    const ext = extFor(String(file.extension || '').toLowerCase())
    if (!ALLOWED_EXT.has(ext) || known.has(file.id)) continue
    const kind = kindFor(ext)
    const note = annotations.get(file.id)
    added.push({
      id: uid(),
      kind,
      ext,
      fileId: file.id,
      legacyBlobId: '',
      legacyThumbOnly: false,
      thumbId: '',
      name: note?.gif ? 'GIF 录制' : kind === 'video' ? '录屏文件' : '截图文件',
      createdAt: Number(note?.ts) || Number(file.createdAt) || Date.now(),
      width: 0,
      height: 0,
      bytes: Number(file.size) || 0,
      durationMs: Math.max(0, Number(note?.durationMs) || 0),
      source: 'recovered',
      originId: ''
    })
  }
  return added
}

/** 缩略图补全任务去重（同一 item 只跑一次）。 */
function createThumbLoader(items, patch) {
  const jobs = new Map()
  return function ensureThumb(item) {
    if (!item) return Promise.resolve('')
    if (item.thumbId) return getThumb(item.thumbId)
    if (item.legacyThumbOnly) return Promise.resolve('')
    const running = jobs.get(item.id)
    if (running) return running
    const job = (async () => {
      try {
        const entry = await objectUrlFor(item)
        let thumb = ''
        let meta = null
        if (item.kind === 'video') {
          try { meta = await videoMeta(entry.blob) } catch { meta = null }
          thumb = await videoThumb(entry.blob)
        } else {
          const image = await loadImageElement(entry.url)
          thumb = thumbFromImage(image, { topCrop: image.naturalHeight > image.naturalWidth * 2.2 })
          meta = { width: image.naturalWidth, height: image.naturalHeight }
        }
        if (!items.current.includes(item)) return ''
        const thumbId = thumb ? await putThumb(thumb, item.name).catch(() => '') : ''
        // 生成缩略图期间可能删除了记录，或者补录项已被正式记录替换。
        if (!items.current.includes(item)) {
          if (thumbId) await removeThumb(thumbId)
          return ''
        }
        const changes = { thumbId }
        if (meta) {
          if (meta.width) changes.width = meta.width
          if (meta.height) changes.height = meta.height
          if (meta.durationMs) changes.durationMs = meta.durationMs
        }
        if (thumbId || meta) patch(item.id, changes)
        return thumb
      } catch {
        return ''
      } finally {
        jobs.delete(item.id)
      }
    })()
    jobs.set(item.id, job)
    return job
  }
}

export function useLibrary({ imageLimit = 200, onError, enabled = true } = {}) {
  const [items, setItems] = useState([])
  const [ready, setReady] = useState(false)
  const itemsRef = useRef([])
  const queue = useRef(Promise.resolve())
  const indexPages = useRef(1)
  const indexTask = useRef(null)
  const recovering = useRef(null)
  const reportError = useRef(onError)
  reportError.current = onError
  const limitRef = useRef(imageLimit)
  limitRef.current = imageLimit

  const publish = useCallback((next, changed = true, durable = false) => {
    const previous = itemsRef.current
    itemsRef.current = next
    setItems(next)
    if (!changed) return Promise.resolve()
    queue.current = queue.current.catch(() => {}).then(async () => {
      try {
        indexPages.current = await writeIndex(next, indexPages.current, durable)
      } catch (error) {
        if (durable && itemsRef.current === next) {
          itemsRef.current = previous
          setItems(previous)
        }
        throw error
      }
    })
    queue.current.catch(() => {})
    return queue.current
  }, [])

  const patch = useCallback((id, changes) => {
    const current = itemsRef.current
    const index = current.findIndex(item => item.id === id)
    if (index < 0) return null
    if (Object.entries(changes).every(([key, value]) => current[index][key] === value)) return current[index]
    const next = current.slice()
    next[index] = { ...next[index], ...changes }
    void publish(next).catch(error => reportError.current?.(error))
    return next[index]
  }, [publish])

  const ensureThumb = useRef(null)
  if (!ensureThumb.current) ensureThumb.current = createThumbLoader(itemsRef, patch)

  const discard = useCallback(async item => {
    const retained = id => itemsRef.current.some(entry => entry.thumbId === id || entry.legacyBlobId === id)
    if (item.fileId && !itemsRef.current.some(entry => entry.fileId === item.fileId)) {
      await host.storage.files.remove(item.fileId)
    }
    if (item.legacyBlobId && !retained(item.legacyBlobId)) await host.storage.blobs.remove(item.legacyBlobId)
    await removeDraft(item.id).catch(() => {})
    releaseObjectUrl(item.id)
    if (item.thumbId && !retained(item.thumbId)) await removeThumb(item.thumbId)
  }, [])

  const publishLimited = useCallback(async (next, changed = true) => {
    const images = next.filter(item => item.kind === 'image' && !item.legacyThumbOnly)
    if (images.length <= limitRef.current) return publish(next, changed)
    const pruned = images.slice(limitRef.current)
    const prunedIds = new Set(pruned.map(item => item.id))
    // 先同步替换内存中的列表，清理旧文件期间新到的截图会接在这份列表上。
    await publish(next.filter(item => !prunedIds.has(item.id)), true, true)
    const failed = []
    for (const item of pruned) {
      try { await discard(item) } catch (error) {
        if (!failed.length) reportError.current?.(error)
        failed.push(item)
      }
    }
    const retry = failed.filter(item => !itemsRef.current.some(other => other.id === item.id || (item.fileId && item.fileId === other.fileId)))
    if (retry.length) await publish(sortItems([...itemsRef.current, ...retry]), true, true)
  }, [discard, publish])

  // 首次打开界面与第一次快捷键保存共用同一份索引。隐藏命令在用户取消时无需读取媒体库。
  const ensureIndex = useCallback(() => {
    if (!indexTask.current) {
      indexTask.current = readIndex().then(async indexed => {
        const migrated = indexed ? null : await migrateHistory()
        indexPages.current = indexed?.pages ?? 1
        await publishLimited(sortItems(indexed?.items ?? migrated ?? []), !indexed)
        // 索引写入失败时保留重试机会，避免下次读取把迁移当成已完成。
        if (migrated) await host.storage.set(MIGRATION_KEY, { done: true, at: Date.now(), from: LEGACY_KEY, items: migrated.length }).catch(() => {})
        setReady(true)
      }).catch(error => {
        indexTask.current = null
        throw error
      })
    }
    return indexTask.current
  }, [publishLimited])

  const add = useCallback(async item => {
    const normalized = normalizeItem(item)
    if (!normalized) throw new Error('媒体记录无效')
    await ensureIndex()
    if (normalized.fileId) recovering.current?.add(normalized.fileId)
    // 文件落盘和补录并行时，以真正的保存记录替换已经补录的占位项。
    const replaced = itemsRef.current.find(entry => normalized.fileId && entry.fileId === normalized.fileId)
    const previous = itemsRef.current.filter(entry => entry.id !== normalized.id
      && (!normalized.fileId || entry.fileId !== normalized.fileId))
    if (replaced) {
      normalized.id = replaced.id
      normalized.thumbId ||= replaced.thumbId
    }
    await publishLimited([normalized, ...previous])
    if (replaced?.thumbId && !itemsRef.current.some(entry => entry.thumbId === replaced.thumbId || entry.legacyBlobId === replaced.thumbId)) {
      await removeThumb(replaced.thumbId)
    }
    return normalized
  }, [ensureIndex, publishLimited])

  const addSaved = useCallback(async ({ kind, fileId, ext, thumb, name, width, height, bytes, durationMs, source = 'capture', originId = '' }) => {
    if (fileId) recovering.current?.add(fileId)
    const thumbId = thumb ? await putThumb(thumb, name || '缩略图').catch(() => '') : ''
    return add({
      id: uid(),
      kind,
      ext,
      fileId,
      thumbId,
      name: name || stampName(kind === 'video' ? '录屏' : kind === 'gif' ? 'GIF' : '截图'),
      createdAt: Date.now(),
      width,
      height,
      bytes,
      durationMs,
      source,
      originId
    })
  }, [add])

  const remove = useCallback(async id => {
    const item = itemsRef.current.find(entry => entry.id === id)
    if (!item) return false
    const next = itemsRef.current.filter(entry => entry.id !== id)
    if (item.fileId) recovering.current?.add(item.fileId)
    await publish(next, true, true)
    try {
      await discard(item)
    } catch (error) {
      // 原文件仍可能存在。恢复这条记录供重试，保留期间新增的截图。
      if (!itemsRef.current.some(entry => entry.id === id || (item.fileId && entry.fileId === item.fileId))) {
        await publish(sortItems([...itemsRef.current, item]), true, true)
      }
      throw error
    }
    return true
  }, [discard, publish])

  const flush = useCallback(async () => {
    await indexTask.current?.catch(() => {})
    await queue.current.catch(() => {})
    await host.storage.flush().catch(() => {})
  }, [])

  useEffect(() => {
    if (!enabled) return undefined
    // 窗口进入关闭流程就停止翻页，已发出的查询在返回时再次检查，避免写入过期的补录结果。
    const recovery = new AbortController()
    const stop = () => recovery.abort()
    const offClose = host.onBeforeClose?.(stop)
    const offDestroy = host.onDestroy?.(stop)
    void ensureIndex().then(async () => {
      if (recovery.signal.aborted) return
      // 扫描期间新增或删除的文件均已由前台处理。补录只合入最新列表，避免覆盖修改或恢复已删除项。
      const known = new Set(itemsRef.current.map(item => item.fileId).filter(Boolean))
      recovering.current = known
      try {
        const added = (await recoverFiles(known, recovery.signal)).filter(item => !known.has(item.fileId))
        if (!recovery.signal.aborted && added.length) await publishLimited(sortItems([...added, ...itemsRef.current]))
      } finally {
        if (recovering.current === known) recovering.current = null
      }
    }).catch(error => {
      if (recovery.signal.aborted) return
      setReady(true)
      onError?.(error)
    })
    return () => { stop(); offClose?.(); offDestroy?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ensureIndex, publishLimited])

  return {
    items,
    ready,
    add,
    addSaved,
    patch,
    remove,
    flush,
    ensureThumb: ensureThumb.current
  }
}

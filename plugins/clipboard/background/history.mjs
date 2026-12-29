const DOCUMENT = 'clipboard.history.v2'
/** v2 文档里还留着收藏字段；v3 起收藏功能移除，加载时一次性清掉 pinned。 */
const DOCUMENT_VERSION = 3
const PREFERENCES_DOCUMENT = 'clipboard.preferences.v1'
const LEGACY_SOURCE = 'clipboard-history-v1'
/** 历史容量默认 100 条；旧版默认 200，从未改过容量的用户在加载时一次性迁到 100。 */
const DEFAULT_HISTORY_LIMIT = 100
const LEGACY_DEFAULT_HISTORY_LIMIT = 200
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024
const encoder = new TextEncoder()

function imageBytes(dataUrl) {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]*={0,2})$/.exec(String(dataUrl))
  if (!match || match[1].length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) throw new Error('Invalid or oversized clipboard image')
  const raw = atob(match[1])
  if (raw.length > MAX_IMAGE_BYTES) throw new Error('Clipboard image exceeds 8 MiB')
  return Uint8Array.from(raw, char => char.charCodeAt(0))
}

async function digest(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('')
}

function publicEntry(entry) {
  const { blobId: _blobId, blobFile: _blobFile, hash: _hash, ...result } = entry
  return structuredClone(result)
}

function preferences(value = {}) {
  return {
    monitoring: value.monitoring !== false,
    historyLimit: Math.max(50, Math.min(10000, Number(value.historyLimit) || DEFAULT_HISTORY_LIMIT)),
    retentionDays: Math.max(0, Math.min(3650, Number(value.retentionDays) || 0)),
    recordSource: value.recordSource !== false,
    excludedApps: String(value.excludedApps || '').split(/[\n,，]/).map(value => value.trim().toLowerCase()).filter(Boolean)
  }
}

/** 偏好文档里是否仍是旧版默认容量，且用户从未手动改过。 */
function usesLegacyDefaultLimit(value) {
  return !value?.limitConfigured && Number(value?.historyLimit) === LEGACY_DEFAULT_HISTORY_LIMIT
}

function validateEntry(value) {
  if (!value || typeof value !== 'object' || !['text', 'image', 'files'].includes(value.type) ||
      typeof value.id !== 'string' || !value.id || value.id.length > 200 || !Number.isFinite(value.ts) ||
      typeof value.preview !== 'string') throw new Error('Invalid clipboard history record; original data retained')
  if (value.type === 'text' && typeof value.text !== 'string') throw new Error('Invalid clipboard text record')
  if (value.type === 'files' && (!Array.isArray(value.files) || !value.files.every(file =>
    file && typeof file.path === 'string' && file.path.length > 0 && !file.path.includes('\0') && typeof file.name === 'string'))) {
    throw new Error('Invalid clipboard file record')
  }
  if (value.blobId !== undefined && !/^[A-Za-z0-9._-]{1,128}$/.test(value.blobId)) throw new Error('Invalid clipboard attachment identifier')
  // 收藏已从产品移除；旧记录里残留的 pinned 在这里丢掉，不再参与任何排序或保留判断。
  const { pinned: _pinned, ...rest } = structuredClone(value)
  return rest
}

/** Business state is plugin-owned. The host only provides durable private documents and native snapshots. */
export function createClipboardHistory(host, { now = Date.now, uuid = () => crypto.randomUUID() } = {}) {
  let entries = [], migration = null, loaded = false, disposed = false, loading = null, tail = Promise.resolve()
  let newestRevision = -1
  let currentPreferences = preferences()
  const assertCurrent = () => { if (disposed) throw new Error('Clipboard background is closed') }
  const serial = task => {
    const result = tail.catch(() => {}).then(async () => { assertCurrent(); return task() })
    tail = result
    return result
  }

  async function documentWrite(next, nextMigration = migration) {
    assertCurrent()
    const document = { version: DOCUMENT_VERSION, entries: next, migration: nextMigration }
    if (encoder.encode(JSON.stringify(document)).byteLength > MAX_DOCUMENT_BYTES) throw new Error('Clipboard history exceeds private document limit; existing data retained')
    await host.private.writeDocument(DOCUMENT, document)
    assertCurrent()
    entries = next
    migration = nextMigration
  }

  /* Plugin-owned preferences live in a private document; the shell settings page no longer stores them.
     Legacy host settings (written while contributes.settings still existed) migrate once on first load. */
  async function loadPreferences() {
    const stored = await host.private.readDocument(PREFERENCES_DOCUMENT)
    const source = stored !== null && stored !== undefined ? stored : await host.settings.get()
    const next = preferences(source)
    // 旧默认值迁移：容量仍是旧默认 200 时改成 100 并写回；用户手动设的其它数值原样保留。
    const legacyDefault = usesLegacyDefaultLimit(source)
    if (legacyDefault) next.historyLimit = DEFAULT_HISTORY_LIMIT
    if (legacyDefault || source !== stored) await host.private.writeDocument(PREFERENCES_DOCUMENT, next)
    return next
  }

  async function writePreferences(next) {
    await host.private.writeDocument(PREFERENCES_DOCUMENT, { ...next, limitConfigured: true })
    currentPreferences = next
  }

  async function load() {
    assertCurrent()
    if (loaded) return
    if (!loading) loading = (async () => {
      currentPreferences = await loadPreferences()
      const stored = await host.private.readDocument(DOCUMENT)
      assertCurrent()
      if (stored !== null && stored !== undefined) {
        if (![2, DOCUMENT_VERSION].includes(stored.version) || !Array.isArray(stored.entries)) throw new Error('Invalid private clipboard history; existing data retained')
        // 旧格式（v2）在这里整体重写成 v3：validateEntry 已去掉 pinned，写回后不再留收藏字段。
        entries = stored.entries.map(validateEntry)
        migration = stored.migration ?? null
        if (stored.version !== DOCUMENT_VERSION) await documentWrite(entries)
        if (migration?.token && !migration.complete) {
          await host.legacy.commit(LEGACY_SOURCE, migration.token)
          await documentWrite(entries, { ...migration, complete: true })
        }
      } else {
        const legacy = await host.legacy.read(LEGACY_SOURCE)
        assertCurrent()
        if (legacy) {
          let parsed
          try { parsed = JSON.parse(legacy.document) } catch { throw new Error('Legacy clipboard history is not valid JSON; original data retained') }
          if (!Array.isArray(parsed)) throw new Error('Legacy clipboard history is not an array; original data retained')
          const imported = parsed.map(validateEntry)
          const ids = new Set()
          for (const entry of imported) {
            if (ids.has(entry.id)) throw new Error('Legacy clipboard history contains duplicate IDs; original data retained')
            ids.add(entry.id)
            assertCurrent()
            if (entry.type === 'image' && entry.blobFile) {
              if (!/^[A-Za-z0-9._-]{1,200}$/.test(entry.blobFile) || entry.blobFile === '.' || entry.blobFile === '..') throw new Error('Unsafe legacy clipboard attachment name')
              const image = await host.legacy.getBlob(LEGACY_SOURCE, legacy.token, entry.blobFile)
              assertCurrent()
              if (!image) throw new Error('Legacy clipboard image is missing; original data retained')
              const bytes = imageBytes(image.dataUrl)
              const id = `legacy-${await digest(entry.blobFile)}`
              await host.private.putBlob({ id, dataUrl: image.dataUrl })
              assertCurrent()
              entry.blobId = id
              entry.hash = await digest(bytes)
              delete entry.blobFile
            } else if (entry.type === 'text') entry.hash = await digest(entry.text)
            else if (entry.type === 'files') entry.hash = await digest(JSON.stringify(entry.files.map(file => file.path)))
          }
          await documentWrite(imported, { token: legacy.token, complete: false })
          await host.legacy.commit(LEGACY_SOURCE, legacy.token)
          await documentWrite(imported, { token: legacy.token, complete: true })
        } else await documentWrite([])
      }
      // 容量下调（含旧默认 200 → 100 的迁移）在加载时对存量记录立即生效，不等下一次复制才裁剪。
      // 旧数据不保证按时间倒序存放，先排序再裁，和查询用的顺序一致。
      const trimmed = trim([...entries].sort((a, b) => b.ts - a.ts), currentPreferences)
      if (trimmed.length !== entries.length) await commit(trimmed)
      loaded = true
    })().catch(error => {
      // 加载/迁移失败会把「读不出历史」呈现成「没有历史」，Quick 冷启动等无 UI 场景没有任何提示；
      // 后端 console 由宿主进程接管，这里留一条进程级日志供排查。
      console.warn(`[clipboard] 历史加载失败（原有数据保留）：${error?.message || error}`)
      loading = null
      throw error
    })
    await loading
  }

  async function changed() {
    assertCurrent()
    await host.emit('history.changed', { count: entries.length })
  }

  async function commit(next) {
    const previous = entries
    await documentWrite(next)
    const kept = new Set(next.map(entry => entry.blobId).filter(Boolean))
    const retired = previous.filter(entry => entry.blobId && !kept.has(entry.blobId))
    for (const entry of retired) {
      assertCurrent()
      // An index commit must precede garbage collection; failed cleanup cannot delete live data.
      await host.private.removeBlob(entry.blobId).catch(() => {})
    }
    await changed()
  }

  /** 容量与保留天数只按时间裁剪；收藏已移除，不再有置顶豁免。 */
  function trim(next, settings) {
    const rest = next.filter(entry => !settings.retentionDays || entry.ts >= now() - settings.retentionDays * 86400000)
    return rest.slice(0, Math.max(0, settings.historyLimit))
  }

  async function capture(snapshot) {
    await load()
    if (!snapshot || !Number.isSafeInteger(snapshot.revision) || snapshot.revision <= newestRevision) return false
    const settings = currentPreferences
    assertCurrent()
    if (!settings.monitoring) { newestRevision = snapshot.revision; return false }
    const source = snapshot.sourceApp
    if (source && settings.excludedApps.some(name => [source.id, source.name].some(value => typeof value === 'string' && value.toLowerCase() === name))) { newestRevision = snapshot.revision; return false }
    const sourceApp = settings.recordSource ? source : undefined
    const timestamp = Number.isFinite(snapshot.capturedAt) ? snapshot.capturedAt : now()
    let hash, nextEntry, newBlob
    if (snapshot.type === 'text') {
      if (typeof snapshot.text !== 'string' || !snapshot.text) return false
      if (encoder.encode(snapshot.text).byteLength > MAX_DOCUMENT_BYTES / 2) throw new Error('Clipboard text exceeds capture limit')
      hash = await digest(snapshot.text)
      nextEntry = { type: 'text', text: snapshot.text, preview: snapshot.text.length > 120 ? `${snapshot.text.slice(0, 120)}…` : snapshot.text, bytes: encoder.encode(snapshot.text).byteLength }
    } else if (snapshot.type === 'files') {
      if (!Array.isArray(snapshot.files) || !snapshot.files.length || snapshot.files.length > 10000) return false
      if (!snapshot.files.every(file => typeof file?.path === 'string' && file.path && !file.path.includes('\0') && typeof file.name === 'string')) throw new Error('Invalid native clipboard files')
      hash = await digest(JSON.stringify(snapshot.files.map(file => file.path)))
      nextEntry = { type: 'files', files: structuredClone(snapshot.files), preview: snapshot.files.map(file => file.name).join('、') }
    } else if (snapshot.type === 'image') {
      const bytes = imageBytes(snapshot.dataUrl)
      hash = await digest(bytes)
      nextEntry = { type: 'image', preview: `${snapshot.width}×${snapshot.height}`, hasImage: true, width: snapshot.width, height: snapshot.height, bytes: bytes.byteLength }
    } else return false
    assertCurrent()
    const existing = entries.find(entry => entry.type === snapshot.type && entry.hash === hash)
    if (snapshot.type === 'image' && !existing) {
      newBlob = await host.private.putBlob({ dataUrl: snapshot.dataUrl }); nextEntry.blobId = newBlob.id
    }
    const entry = { ...(existing || { id: uuid() }), ...nextEntry, hash, ts: timestamp, sourceApp }
    try {
      assertCurrent()
      await commit(trim([entry, ...entries.filter(value => value.id !== entry.id)], settings))
      newestRevision = snapshot.revision
    } catch (error) {
      if (newBlob && !entries.some(value => value.blobId === newBlob.id)) await host.private.removeBlob(newBlob.id).catch(() => {})
      throw error
    }
    return true
  }

  async function query(options = {}) {
    await load()
    const q = String(options.query || '').trim().toLocaleLowerCase()
    const filtered = entries.filter(entry => (!options.type || entry.type === options.type) &&
      (!q || `${entry.text || ''} ${entry.preview} ${entry.sourceApp?.name || ''} ${entry.files?.map(file => file.path).join(' ') || ''}`.toLocaleLowerCase().includes(q)))
      .sort((a, b) => b.ts - a.ts)
    const offset = Math.max(0, Math.floor(Number(options.cursor) || 0))
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 60))
    return { items: filtered.slice(offset, offset + limit).map(publicEntry), total: filtered.length, nextCursor: offset + limit < filtered.length ? offset + limit : null }
  }

  async function get(id) {
    await load()
    const entry = entries.find(entry => entry.id === id)
    if (!entry) return null
    const result = publicEntry(entry)
    if (entry.type === 'image' && entry.blobId) {
      const blob = await host.private.getBlob(entry.blobId)
      assertCurrent()
      if (blob) result.dataUrl = blob.dataUrl
    }
    return result
  }

  async function call(method, args = []) {
    await load()
    if (method === 'history.query') return query(args[0])
    if (method === 'history.get') return get(String(args[0] || ''))
    if (method === 'history.list') return entries.filter(entry => entry.type !== 'files').slice(0, Math.max(1, Math.min(10000, Number(args[0]?.limit) || 100))).map(publicEntry)
    if (method === 'history.remove') {
      const id = String(args[0] || '')
      if (!entries.some(entry => entry.id === id)) return false
      await commit(entries.filter(entry => entry.id !== id))
      return true
    }
    if (method === 'history.clear') { await commit([]); return true }
    if (method === 'history.preferencesChanged') {
      await commit(trim(entries, currentPreferences))
      return true
    }
    if (method === 'history.getPreferences') return structuredClone(currentPreferences)
    if (method === 'history.previewPreferences' || method === 'history.setPreferences') {
      const next = preferences(args[0])
      const kept = trim([...entries].sort((a, b) => b.ts - a.ts), next)
      const removed = entries.length - kept.length
      if (method === 'history.previewPreferences') return { total: entries.length, removed }
      // 预览与确认之间仍可复制新内容。裁剪数量变化后，需按新的影响范围重新确认。
      if (args[1] !== undefined && removed !== args[1]) throw new Error('历史已变化，请重新设置并核对移除数量')
      const previous = currentPreferences
      await writePreferences(next)
      if (removed) {
        try { await commit(kept) }
        catch (error) {
          if (entries !== kept) await writePreferences(previous)
          throw error
        }
      }
      return true
    }
    throw new Error('Unknown clipboard background operation')
  }

  async function search(queryText, limit = 6, context) {
    context?.signal.throwIfAborted()
    await load()
    context?.signal.throwIfAborted()
    const q = String(queryText || '').trim().toLowerCase()
    if (!q) return []
    const scores = []
    for (const entry of entries) {
      context?.signal.throwIfAborted()
      let score = 0
      if (entry.type === 'text') {
        const text = (entry.text || entry.preview).toLowerCase(), preview = entry.preview.toLowerCase()
        score = preview.startsWith(q) ? 60 : preview.includes(q) ? 40 : text.startsWith(q) ? 50 : text.includes(q) ? 30 : 0
      } else if (`${entry.width ?? ''}x${entry.height ?? ''} ${entry.preview} ${entry.files?.map(file => file.path).join(' ') || ''}`.toLowerCase().includes(q)) score = 12
      if (score) scores.push({ entry, score: score + Math.max(0, 4 - Math.floor((now() - entry.ts) / 86400000)) })
    }
    return scores.sort((a, b) => b.score - a.score || b.entry.ts - a.entry.ts).slice(0, Math.max(1, Math.min(20, Number(limit) || 6))).map(({ entry }) => ({
      id: entry.id, title: entry.type === 'image' ? `图片 ${entry.preview}` : entry.preview,
      subtitle: `剪贴板 · ${new Date(entry.ts).toLocaleString()}`,
      code: 'main', payload: { historyId: entry.id }
    }))
  }

  return {
    onEvent: (event, data) => serial(() => event === 'clipboard.changed' ? capture(data) : undefined),
    call: (method, args) => serial(() => call(method, args)),
    search: (query, limit, context) => serial(() => search(query, limit, context)),
    dispose() { disposed = true },
    idle: () => tail
  }
}

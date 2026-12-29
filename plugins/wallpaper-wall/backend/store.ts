import { logMessage, storageCommit, storageGet, storageKeys, type StorageChange } from '@backend/runtime'
import type {
  AppSettings,
  LibraryItem,
  RotationSettings,
  WallpaperFit,
} from '@backend/contracts'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_ENGINE_SETTINGS,
  DEFAULT_ROTATION_SETTINGS,
  FPS_LIMITS,
  isVideoQuality,
  isWallpaperFit,
} from '@backend/contracts'
import { asRecord, clamp, errorMessage, fail, pickBoolean, pickNumber, pickString, uniqueBy } from '@backend/util'

const SETTINGS_KEY = 'app.settings'
const LIBRARY_META_KEY = 'library.meta'
const LIBRARY_CHUNK_PREFIX = 'library.chunk.'
const LIBRARY_CHUNK_SIZE = 80
const LIBRARY_VERSION = 1
const MAX_LIBRARY_ITEMS = 2000

let settingsCache: AppSettings | undefined
let settingsLoad: Promise<AppSettings> | undefined
let settingsWrite: Promise<void> = Promise.resolve()
let defaultFitMigrated = false

export async function loadSettings(): Promise<AppSettings> {
  if (settingsCache) return structuredClone(settingsCache)
  if (!settingsLoad) {
    settingsLoad = (async () => {
      let raw: unknown = null
      try {
        raw = await storageGet(SETTINGS_KEY)
      } catch {
        return normalizeSettings(null)
      }
      defaultFitMigrated = asRecord(raw)?.defaultFitMigrated === true
      settingsCache = normalizeSettings(raw)
      return structuredClone(settingsCache)
    })().finally(() => { settingsLoad = undefined })
  }
  return settingsLoad
}

// 写入前在队列内读取最新设置。单次失败只拒绝本次操作，下次可以重新加载。
export async function changeSettings(
  change: (current: AppSettings) => AppSettings,
  extra: StorageChange[] = [],
  migrateFit = false,
): Promise<AppSettings> {
  const writing = settingsWrite.then(async () => {
    const current = await loadSettings()
    if (!settingsCache) fail('INTERNAL', '无法读取壁纸设置，请稍后重试')
    const next = normalizeSettings(change(current))
    const migrated = migrateFit || defaultFitMigrated
    try {
      await storageCommit([{ op: 'set', key: SETTINGS_KEY, value: { ...next, defaultFitMigrated: migrated } }, ...extra])
    } catch (error) {
      settingsCache = undefined
      throw error
    }
    defaultFitMigrated = migrated
    settingsCache = next
    return structuredClone(next)
  })
  settingsWrite = writing.then(() => {}, () => {})
  return writing
}

export async function migrateDefaultFit(value: unknown): Promise<AppSettings> {
  if (defaultFitMigrated) return loadSettings()
  return changeSettings(current => {
    if (!defaultFitMigrated && current.defaultFit === DEFAULT_APP_SETTINGS.defaultFit && typeof value === 'string' && isWallpaperFit(value)) {
      current.defaultFit = value
    }
    return current
  }, [], true)
}

export async function updateSettings(patch: unknown): Promise<AppSettings> {
  const record = asRecord(patch)
  if (!record) fail('INVALID_ARGUMENT', 'settings patch 必须是对象')
  const rotationPatch = asRecord(record.rotation)
  const enginePatch = asRecord(record.engineSettings)
  return changeSettings(current => ({
    ...current,
    ...record,
    rotation: rotationPatch ? { ...current.rotation, ...rotationPatch } : current.rotation,
    engineSettings: enginePatch ? { ...current.engineSettings, ...enginePatch } : current.engineSettings,
  }), [], Object.hasOwn(record, 'defaultFit'))
}

export function setSettings(next: AppSettings): Promise<AppSettings> {
  return changeSettings(() => next)
}

export function setSourceKeyRef(sourceId: string, secretRef: string | null): Promise<AppSettings> {
  return changeSettings(current => {
    if (secretRef) current.sourceKeyRefs[sourceId] = secretRef
    else delete current.sourceKeyRefs[sourceId]
    return current
  })
}

export function normalizeSettings(value: unknown): AppSettings {
  const record = asRecord(value) ?? {}
  const rotationRecord = asRecord(record.rotation) ?? {}
  const engineRecord = asRecord(record.engineSettings) ?? {}
  const sourceKeyRefsRecord = asRecord(record.sourceKeyRefs) ?? {}
  const sourceKeyRefs: Record<string, string> = {}
  for (const [key, ref] of Object.entries(sourceKeyRefsRecord)) {
    if (/^[A-Za-z0-9._-]{1,80}$/.test(key) && typeof ref === 'string' && ref.length <= 1024) sourceKeyRefs[key] = ref
  }
  const enabledSources = Array.isArray(record.enabledSources)
    ? uniqueBy(record.enabledSources.filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(id)), id => id)
    : []
  const selectedEngineId = typeof record.selectedEngineId === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(record.selectedEngineId)
    ? record.selectedEngineId
    : DEFAULT_APP_SETTINGS.selectedEngineId
  const fit = typeof record.defaultFit === 'string' && isWallpaperFit(record.defaultFit)
    ? record.defaultFit
    : DEFAULT_APP_SETTINGS.defaultFit
  const rotation = normalizeRotation(rotationRecord)
  const fps = FPS_LIMITS.includes(Number(engineRecord.fpsLimit) as (typeof FPS_LIMITS)[number])
    ? Number(engineRecord.fpsLimit) as AppSettings['engineSettings']['fpsLimit']
    : DEFAULT_ENGINE_SETTINGS.fpsLimit
  const quality = engineRecord.quality === 'low' || engineRecord.quality === 'medium' || engineRecord.quality === 'high'
    ? engineRecord.quality
    : DEFAULT_ENGINE_SETTINGS.quality
  return {
    defaultFit: fit,
    backgroundEnabled: pickBoolean(record.backgroundEnabled, false),
    libraryPath: typeof record.libraryPath === 'string' && record.libraryPath.trim() ? record.libraryPath.trim() : null,
    enabledSources,
    sourceKeyRefs,
    rotation,
    engineSettings: {
      fpsLimit: fps,
      mute: pickBoolean(engineRecord.mute, true),
      pauseOnFullscreen: pickBoolean(engineRecord.pauseOnFullscreen, true),
      pauseOnBattery: pickBoolean(engineRecord.pauseOnBattery, true),
      pauseOnLock: pickBoolean(engineRecord.pauseOnLock, true),
      lowPower: pickBoolean(engineRecord.lowPower, false),
      quality,
      videoQuality: isVideoQuality(engineRecord.videoQuality) ? engineRecord.videoQuality : '1080p',
    },
    selectedEngineId,
  }
}

export function normalizeRotation(value: unknown): RotationSettings {
  const record = asRecord(value) ?? {}
  const fit = typeof record.fit === 'string' && isWallpaperFit(record.fit) ? record.fit : DEFAULT_ROTATION_SETTINGS.fit
  return {
    enabled: pickBoolean(record.enabled, false),
    intervalMinutes: Math.round(clamp(pickNumber(record.intervalMinutes, 60), 5, 24 * 60)),
    source: record.source === 'favorites' ? 'favorites' : 'library',
    order: record.order === 'random' ? 'random' : 'sequential',
    fit: fit as WallpaperFit,
    includeDynamic: pickBoolean(record.includeDynamic, false),
  }
}

interface LibraryMeta {
  version: number
  count: number
  chunks: number
  updatedAt: number
  alternate?: boolean
}

const chunkKey = (alternate: boolean, index: number) => LIBRARY_CHUNK_PREFIX + (alternate ? 'alt.' : '') + index
const MAX_CHUNK_BYTES = 500 * 1024
const MAX_BATCH_BYTES = 7 * 1024 * 1024

// 大索引分批写入另一组键，直到最后一批才切换元数据。中途失败仍能读取完整的上次保存。
function libraryChunks(items: LibraryItem[]): LibraryItem[][] {
  const chunks: LibraryItem[][] = []
  let bytes = 2
  let current: LibraryItem[] = []
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1
    if (size > MAX_CHUNK_BYTES) fail('INVALID_ARGUMENT', '单条壁纸记录过大，请缩短图片链接或说明')
    if (current.length >= LIBRARY_CHUNK_SIZE || bytes + size > MAX_CHUNK_BYTES) {
      chunks.push(current)
      current = []
      bytes = 2
    }
    current.push(item)
    bytes += size
  }
  if (current.length) chunks.push(current)
  if (chunks.length > 64) fail('INVALID_ARGUMENT', '壁纸库索引已达到上限，请先移除部分壁纸')
  return chunks
}

export class LibraryStore {
  private items = new Map<string, LibraryItem>()
  private loaded = false
  private loadPromise: Promise<void> | undefined
  private savePromise: Promise<void> = Promise.resolve()
  private meta: LibraryMeta | null = null
  private keys: Set<string> | undefined

  async load(): Promise<void> {
    if (this.loaded) return
    if (this.loadPromise) return this.loadPromise
    this.loadPromise = (async () => {
      const raw = await storageGet(LIBRARY_META_KEY)
      const meta = normalizeMeta(raw)
      if (raw != null && !meta) throw new Error('壁纸库索引格式异常，已停止写入')
      const indexes = Array.from({ length: meta?.chunks ?? 0 }, (_, index) => index)
      const chunks = await mapLimit(indexes, 4, index => storageGet(chunkKey(!!meta?.alternate, index)))
      const items = new Map<string, LibraryItem>()
      for (const chunk of chunks) {
        if (!Array.isArray(chunk)) throw new Error('壁纸库读取不完整，请稍后重试')
        for (const item of chunk) {
          const normalized = normalizeLibraryItem(item)
          if (!normalized || items.has(normalized.id)) throw new Error('壁纸库记录异常，已停止写入')
          items.set(normalized.id, normalized)
        }
      }
      if (meta && items.size !== meta.count) throw new Error('壁纸库条目缺失，已停止写入')
      this.items = items
      this.meta = meta
      this.loaded = true
    })().finally(() => { this.loadPromise = undefined })
    return this.loadPromise
  }

  list(): LibraryItem[] {
    return [...this.items.values()].sort((a, b) => b.createdAt - a.createdAt)
  }

  get(id: string): LibraryItem | null {
    return this.items.get(id) ?? null
  }

  get size(): number {
    return this.items.size
  }

  totalBytes(): number {
    let total = 0
    for (const item of this.items.values()) total += item.bytes
    return total
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const job = this.savePromise.then(async () => {
      await this.load()
      return operation()
    })
    this.savePromise = job.then(() => {}, () => {})
    return job
  }

  add(item: LibraryItem, prepare?: () => Promise<void>): Promise<LibraryItem> {
    return this.enqueue(async () => {
      const duplicate = this.list().find(entry => entry.sha256 === item.sha256)
      if (duplicate) return duplicate
      if (this.items.size >= MAX_LIBRARY_ITEMS && !this.items.has(item.id)) {
        fail('INVALID_ARGUMENT', '本地库最多 2000 项，请先删除不再使用的壁纸')
      }
      await prepare?.()
      await this.save(new Map(this.items).set(item.id, item))
      return item
    })
  }

  remove(id: string, prepare?: (item: LibraryItem) => Promise<(() => Promise<void>) | undefined>): Promise<boolean> {
    return this.enqueue(async () => {
      const item = this.get(id)
      if (!item) return false
      const previous = this.items
      const next = new Map(previous)
      next.delete(id)
      const removeFile = await prepare?.(item)
      await this.save(next)
      // 索引保存失败时保留文件。文件被占用或已替换时还原原索引，用户可以重试。
      if (removeFile) {
        try { await removeFile() }
        catch (error) {
          await this.save(previous)
          throw error
        }
      }
      return true
    })
  }

  update(id: string, patch: Partial<LibraryItem>): Promise<LibraryItem | null> {
    return this.enqueue(async () => {
      const current = this.get(id)
      if (!current) return null
      const next = normalizeLibraryItem({ ...current, ...patch, id: current.id })
      if (!next) return null
      await this.save(new Map(this.items).set(id, next))
      return next
    })
  }

  private async save(next: Map<string, LibraryItem>): Promise<void> {
    const chunks = libraryChunks([...next.values()])
    const alternate = !this.meta?.alternate
    const updatedAt = Math.max(Date.now(), (this.meta?.updatedAt ?? 0) + 1)
    const meta = { version: LIBRARY_VERSION, count: next.size, chunks: chunks.length, updatedAt, alternate }
    const keys = new Set(chunks.map((_, index) => chunkKey(alternate, index)))
    if (!this.keys) {
      const stored = await storageKeys(LIBRARY_CHUNK_PREFIX)
      this.keys = new Set(stored?.filter(key => /^library\.chunk\.(?:alt\.)?\d+$/.test(key)))
    }
    const obsolete: StorageChange[] = [...this.keys].filter(key => !keys.has(key)).map(key => ({ op: 'remove', key }))
    let operations: StorageChange[] = []
    let bytes = 0
    try {
      for (const [index, value] of chunks.entries()) {
        const size = Buffer.byteLength(JSON.stringify(value))
        if (bytes + size > MAX_BATCH_BYTES) {
          await storageCommit(operations)
          operations = []
          bytes = 0
        }
        operations.push({ op: 'set', key: chunkKey(alternate, index), value })
        bytes += size
      }
      operations.push({ op: 'set', key: LIBRARY_META_KEY, value: meta })
      operations.push(...obsolete.splice(0, 100 - operations.length))
      await storageCommit(operations)
    } catch (error) {
      // 单次错误不能污染后续保存。若只是回执丢失，用发布的索引核对写入结果。
      this.keys = undefined
      const saved = normalizeMeta(await storageGet(LIBRARY_META_KEY).catch(() => null))
      if (saved?.updatedAt !== updatedAt || !!saved.alternate !== alternate) {
        this.loaded = false
        throw new Error('本地库索引写入失败：' + errorMessage(error))
      }
    }
    this.items = next
    this.meta = meta
    this.keys = keys
    // 上次清理中断可能留下额外分块。只清理由本插件定义的分块键。
    while (obsolete.length) {
      try { await storageCommit(obsolete.splice(0, 100)) }
      catch (error) {
        this.keys = undefined
        void logMessage('warn', 'library', '旧分块清理失败，下次保存重试：' + errorMessage(error))
        break
      }
    }
  }

  flush(): Promise<void> {
    return this.savePromise
  }
}

export const libraryStore = new LibraryStore()

export function normalizeMeta(value: unknown): LibraryMeta | null {
  const record = asRecord(value)
  if (!record || record.version !== LIBRARY_VERSION) return null
  const count = Number(record.count)
  const chunks = Number(record.chunks)
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(chunks) || count < 0 || chunks < 0 || chunks > 64) return null
  return { version: LIBRARY_VERSION, count, chunks, updatedAt: pickNumber(record.updatedAt), alternate: record.alternate === true }
}

export function normalizeLibraryItem(value: unknown): LibraryItem | null {
  const record = asRecord(value)
  if (!record) return null
  const item = asRecord(record.item)
  if (!item) return null
  const id = pickString(record.id)
  const sourceId = pickString(item.sourceId)
  const remoteId = pickString(item.remoteId)
  const mediaType = item.mediaType
  if (!id || id.length > 100 || !sourceId || !remoteId) return null
  if (mediaType !== 'image' && mediaType !== 'video' && mediaType !== 'gif' && mediaType !== 'web') return null
  const title = pickString(item.title, '未命名壁纸').slice(0, 240)
  const thumbUrl = pickString(item.thumbUrl)
  const previewUrl = pickString(item.previewUrl, thumbUrl)
  const fullUrl = pickString(item.fullUrl, previewUrl)
  const fileName = pickString(record.fileName)
  const bytes = pickNumber(record.bytes)
  const sha256 = pickString(record.sha256)
  if (!fileName || !sha256) return null
  const displayPath = pickString(record.displayPath, fileName)
  return {
    id,
    item: {
      sourceId,
      remoteId,
      title,
      mediaType,
      thumbUrl,
      previewUrl,
      fullUrl,
      width: optionalPositive(item.width),
      height: optionalPositive(item.height),
      fileSize: optionalPositive(item.fileSize),
      mime: typeof item.mime === 'string' ? item.mime.slice(0, 120) : undefined,
      author: optionalText(item.author, 240),
      authorUrl: optionalText(item.authorUrl, 2048),
      license: optionalText(item.license, 240),
      licenseUrl: optionalText(item.licenseUrl, 2048),
      sourceUrl: optionalText(item.sourceUrl, 2048),
      attribution: optionalText(item.attribution, 1024),
      color: typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : undefined,
      tags: Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 32) : undefined,
      durationMs: optionalPositive(item.durationMs),
      downloadAllowed: item.downloadAllowed !== false,
      exportAllowed: item.exportAllowed !== false,
      thumbHeaders: stringRecord(item.thumbHeaders),
      downloadHeaders: stringRecord(item.downloadHeaders),
    },
    fileName: fileName.slice(0, 180),
    bytes: Math.max(0, Math.round(bytes)),
    sha256: sha256.slice(0, 64),
    createdAt: Math.max(0, Math.round(pickNumber(record.createdAt, Date.now()))),
    favorite: pickBoolean(record.favorite),
    width: optionalPositive(record.width) ?? optionalPositive(item.width),
    height: optionalPositive(record.height) ?? optionalPositive(item.height),
    displayPath: displayPath.slice(0, 2048),
    mediaType,
  }
}

function optionalPositive(value: unknown): number | undefined {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.round(number) : undefined
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  return typeof value === 'string' && value ? value.slice(0, maxLength) : undefined
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  const record = asRecord(value)
  if (!record) return undefined
  const result: Record<string, string> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (/^[A-Za-z0-9-]{1,64}$/.test(key) && typeof entry === 'string' && entry.length <= 1024) result[key] = entry
  }
  return Object.keys(result).length ? result : undefined
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let index = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++
      results[current] = await worker(items[current] as T)
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * 插件的持久化：图床列表、偏好设置、相册记录，都走宿主的插件 KV。
 * 相册按分片存（每片 200 条），因为 KV 单值上限 512 KiB；图床配置是一个整体。
 * 凭据不在这里：页面经 vault.set 入库，这里只存 secretRef。
 *
 * 页面后端与常驻服务是两个进程、一份存储：读永远取最新值，写在进程内串行（见下方 serialized）。
 */

import { storageGet, storageSet } from './runtime.ts'
import type { AppSettings, Bed, GalleryItem } from '../src/shared/contracts.ts'
import { randomId } from './sign.ts'

const CONFIG_KEY = 'config'
const GALLERY_INDEX_KEY = 'gallery.index'
const galleryKey = (index: number): string => `gallery.${index}`
const SHARD_SIZE = 200
const MAX_GALLERY_ITEMS = 10_000

export const DEFAULT_SETTINGS: AppSettings = {
  defaultBedId: '',
  linkFormat: 'markdown',
  customLinkTemplate: '![$fileName]($url)',
  autoCopy: true,
  naming: 'timestamp',
  deleteRemote: false
}

interface StoredConfig {
  version: 1
  beds: Bed[]
  settings: AppSettings
}

/*
 * 不做跨请求的缓存：页面后端与常驻服务是两个进程，写的是同一份宿主 KV，
 * 任何一边缓存住旧值都会看不到另一边的修改（例如页面里新增了图床，服务进程仍报「还没有配置图床」）。
 * 每次操作都重读最新值；一次 KV 读取是毫秒级，相对上传本身可以忽略。
 * 同一进程内的写操作串行化，避免并发上传互相覆盖相册分片。
 */
let writes: Promise<unknown> = Promise.resolve()

/** 把一个写操作排到本进程的写队列后面；读在队列内部执行，保证读到的是此前写入的结果 */
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = writes.then(task, task)
  writes = run.catch(() => undefined)
  return run
}

const LINK_FORMATS: ReadonlySet<string> = new Set(['url', 'markdown', 'html', 'ubb', 'custom'])
const NAMING_RULES: ReadonlySet<string> = new Set(['origin', 'timestamp', 'hash'])

function oneOf<T extends string>(value: unknown, allowed: ReadonlySet<string>, fallback: T): T {
  return typeof value === 'string' && allowed.has(value) ? value as T : fallback
}

function normalizeSettings(raw: unknown): AppSettings {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const format = oneOf(source.linkFormat, LINK_FORMATS, DEFAULT_SETTINGS.linkFormat)
  const naming = oneOf(source.naming, NAMING_RULES, DEFAULT_SETTINGS.naming)
  return {
    defaultBedId: typeof source.defaultBedId === 'string' ? source.defaultBedId : '',
    linkFormat: format,
    customLinkTemplate: typeof source.customLinkTemplate === 'string' && source.customLinkTemplate ? source.customLinkTemplate : DEFAULT_SETTINGS.customLinkTemplate,
    autoCopy: typeof source.autoCopy === 'boolean' ? source.autoCopy : DEFAULT_SETTINGS.autoCopy,
    naming,
    deleteRemote: source.deleteRemote === true
  }
}

function normalizeBed(raw: unknown): Bed | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.kind !== 'string' || typeof record.name !== 'string') return null
  return {
    id: record.id, kind: record.kind as Bed['kind'], name: record.name,
    config: record.config && typeof record.config === 'object' ? { ...(record.config as Record<string, string>) } : {},
    secrets: record.secrets && typeof record.secrets === 'object' ? { ...(record.secrets as Record<string, string>) } : {},
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : Date.now()
  }
}

async function loadConfig(): Promise<StoredConfig> {
  const stored = await storageGet<Partial<StoredConfig>>(CONFIG_KEY)
  return {
    version: 1,
    beds: Array.isArray(stored?.beds) ? stored.beds.map(normalizeBed).filter((bed): bed is Bed => bed !== null) : [],
    settings: normalizeSettings(stored?.settings)
  }
}

async function saveConfig(next: StoredConfig): Promise<void> {
  await storageSet(CONFIG_KEY, next)
}

export async function listBeds(): Promise<Bed[]> {
  return (await loadConfig()).beds
}

export function newBedId(): string {
  return randomId().slice(0, 12)
}

export function putBed(bed: Bed): Promise<Bed[]> {
  return serialized(async () => {
    const config = await loadConfig()
    const index = config.beds.findIndex(item => item.id === bed.id)
    const beds = index >= 0 ? config.beds.map(item => item.id === bed.id ? bed : item) : [...config.beds, bed]
    await saveConfig({ ...config, beds })
    return beds
  })
}

/** 删除图床；返回被删的图床与剩余列表，调用方据此清理它不再引用的凭据 */
export function removeBed(id: string): Promise<{ removed: Bed | null; beds: Bed[]; stillReferenced: Set<string> }> {
  return serialized(async () => {
    const config = await loadConfig()
    const removed = config.beds.find(item => item.id === id) ?? null
    const beds = config.beds.filter(item => item.id !== id)
    const settings = config.settings.defaultBedId === id ? { ...config.settings, defaultBedId: beds[0]?.id ?? '' } : config.settings
    await saveConfig({ ...config, beds, settings })
    // 相册记录里不再有任何凭据引用：删除凭据由页面在确认后执行
    const stillReferenced = new Set<string>()
    for (const bed of beds) for (const ref of Object.values(bed.secrets)) stillReferenced.add(ref)
    return { removed, beds, stillReferenced }
  })
}

export async function getSettings(): Promise<AppSettings> {
  return (await loadConfig()).settings
}

export function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  return serialized(async () => {
    const config = await loadConfig()
    const settings = normalizeSettings({ ...config.settings, ...patch })
    await saveConfig({ ...config, settings })
    return settings
  })
}

/* ---------------- 相册 ---------------- */

async function loadGallery(): Promise<GalleryItem[]> {
  const count = await storageGet<number>(GALLERY_INDEX_KEY)
  const shards = Number.isSafeInteger(count) && Number(count) > 0 ? Number(count) : 0
  const items: GalleryItem[] = []
  for (let index = 0; index < shards; index++) {
    const shard = await storageGet<GalleryItem[]>(galleryKey(index))
    if (Array.isArray(shard)) items.push(...shard.filter(item => item && typeof item.id === 'string'))
  }
  return items
}

async function persistGallery(items: GalleryItem[]): Promise<void> {
  const shards: GalleryItem[][] = []
  for (let offset = 0; offset < items.length; offset += SHARD_SIZE) shards.push(items.slice(offset, offset + SHARD_SIZE))
  for (let index = 0; index < shards.length; index++) await storageSet(galleryKey(index), shards[index])
  // 多出来的旧分片清空，避免残留旧记录
  const previous = await storageGet<number>(GALLERY_INDEX_KEY)
  const previousCount = Number.isSafeInteger(previous) ? Number(previous) : 0
  for (let index = shards.length; index < previousCount; index++) await storageSet(galleryKey(index), [])
  await storageSet(GALLERY_INDEX_KEY, shards.length)
}

export function addGalleryItem(item: Omit<GalleryItem, 'id'>): Promise<GalleryItem> {
  return serialized(async () => {
    const items = await loadGallery()
    const full: GalleryItem = { ...item, id: randomId() }
    // 新的在前；超出上限时丢弃最旧的
    const next = [full, ...items].slice(0, MAX_GALLERY_ITEMS)
    await persistGallery(next)
    return full
  })
}

export async function listGallery(): Promise<GalleryItem[]> {
  return [...await loadGallery()]
}

export function updateGalleryItem(id: string, patch: Partial<Pick<GalleryItem, 'url' | 'fileName'>>): Promise<GalleryItem | null> {
  return serialized(async () => {
    const items = await loadGallery()
    let updated: GalleryItem | null = null
    const next = items.map(item => {
      if (item.id !== id) return item
      updated = { ...item }
      if (typeof patch.fileName === 'string' && patch.fileName.trim()) updated.fileName = patch.fileName
      if (typeof patch.url === 'string' && patch.url.trim()) updated.url = patch.url
      return updated
    })
    if (!updated) return null
    await persistGallery(next)
    return updated
  })
}

/** 在请求发出前标记所选对象。即使页面重开，未确认结果的记录也只能在本地处理。 */
export function reserveRemoteRemovals(targets: GalleryItem[]): Promise<void> {
  return serialized(async () => {
    const expected = new Map(targets.map(item => [item.id, JSON.stringify(item)]))
    const count = await storageGet<number>(GALLERY_INDEX_KEY)
    const changedShards = new Map<number, GalleryItem[]>()
    for (let index = 0; index < Number(count) && expected.size; index++) {
      const shard = await storageGet<GalleryItem[]>(galleryKey(index))
      if (!Array.isArray(shard)) continue
      for (const item of shard) {
        if (!item || !expected.has(item.id)) continue
        if (item.remoteRemovalPending || expected.get(item.id) !== JSON.stringify(item)) {
          throw new Error('相册已变，请刷新后重新核对')
        }
        expected.delete(item.id)
        item.remoteRemovalPending = true
        changedShards.set(index, shard)
      }
    }
    if (expected.size) throw new Error('相册已变，请刷新后重新核对')
    for (const [index, shard] of changedShards) await storageSet(galleryKey(index), shard)
  })
}

export function removeGalleryItems(ids: string[]): Promise<GalleryItem[]> {
  return serialized(async () => {
    const target = new Set(ids)
    const items = await loadGallery()
    const removed = items.filter(item => target.has(item.id))
    if (removed.length) await persistGallery(items.filter(item => !target.has(item.id)))
    return removed
  })
}

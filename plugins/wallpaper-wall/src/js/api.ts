import type {
  AppSettings,
  BackgroundStatus,
  DiagnosticsReport,
  DownloadProgress,
  EngineInstallOutcome,
  EngineInstallProgress,
  EngineListItem,
  EngineSettings,
  LibraryFolderResult,
  LibraryItem,
  LibraryListResult,
  MediaPreviewResult,
  VideoPreviewResult,
  RotationSettings,
  RotationState,
  SourceListEntry,
  SourcePage,
  SourceQuery,
  SourceScriptInfo,
  ThumbResult,
  WallpaperCapabilities,
  WallpaperFit,
  WallpaperItem,
} from '../shared/contracts'
import { ThumbnailCache } from '../shared/thumbnailCache'

type BackendEvent = { event: string; data: unknown }
type Listener = (payload: BackendEvent) => void

export function getApi() {
  const enest = window.enest || window.zapi
  if (!enest?.backend?.call) throw new Error('壁纸社需要 eNest 宿主后端支持（backend.node）')
  return enest
}

export async function flushStorage(): Promise<void> {
  await getApi().storage.flush?.()
}

/** 导入完成后，后端已保存副本或目录记录，释放本次选择用的短期句柄。 */
async function withPickedHandle<T>(handleId: string, action: Promise<T>): Promise<T> {
  try { return await action }
  finally { await getApi().localFiles.release?.([handleId]).catch(() => {}) }
}

export async function call<T>(method: string, args: unknown[] = [], timeoutMs = 60_000): Promise<T> {
  return getApi().backend.call<T>(method, args, { timeoutMs })
}

export function onBackendEvent(listener: Listener): () => void {
  const api = getApi()
  const wrapped = (data: unknown) => listener(data as BackendEvent)
  api.on('backend.event', wrapped)
  return () => api.off('backend.event', wrapped)
}

export const settings = {
  get: () => call<AppSettings>('settings.get'),
  update: (patch: Partial<AppSettings>) => call<AppSettings>('settings.update', [patch]),
  migrateDefaultFit: (legacy: unknown) => call<AppSettings>('settings.migrateDefaultFit', [legacy ?? null]),
}

export const sources = {
  list: () => call<SourceListEntry[]>('sources.list'),
  search: (request: SourceQuery) =>
    call<SourcePage>('sources.search', [request], 45_000),
  cancel: (sourceId: string) => call<{ ok: boolean }>('sources.cancel', [{ sourceId }], 5_000),
  setEnabled: (sourceId: string, enabled: boolean) => call<SourceListEntry[]>('sources.setEnabled', [{ sourceId, enabled }]),
}

export const thumbs = {
  get: (url: string, headers?: Record<string, string>) =>
    call<ThumbResult>('thumbs.get', [{ url, headers }], 30_000),
}

// 首页与详情共用预览。只在当前实例内保留最近使用的 6 张，且限制编码后的总大小。
const previews = new ThumbnailCache<MediaPreviewResult>(6, 24 * 1024 * 1024)
const pendingPreviews = new Map<string, Promise<MediaPreviewResult>>()

function previewKey(target: WallpaperItem | string): string {
  if (typeof target === 'string') return 'library:' + target
  return JSON.stringify([target.sourceId, target.remoteId, target.previewUrl || target.thumbUrl, target.thumbHeaders])
}

async function readPreview(target: WallpaperItem | string): Promise<MediaPreviewResult> {
  const key = previewKey(target)
  const cached = previews.get(key) ?? pendingPreviews.get(key)
  if (cached) return cached
  const params = typeof target === 'string' ? { libraryId: target } : { item: target }
  const request = call<MediaPreviewResult>('media.preview', [params], 45_000)
  pendingPreviews.set(key, request)
  try {
    const result = await request
    // 删除后重建的库项目即使同名，也不能接收上一次读取的结果。
    if (result.dataUrl && pendingPreviews.get(key) === request) previews.set(key, result)
    return result
  } finally {
    if (pendingPreviews.get(key) === request) pendingPreviews.delete(key)
  }
}

export const media = {
  cachedPreview: (target: WallpaperItem | string) => previews.get(previewKey(target))?.dataUrl,
  preview: readPreview,
  async preload(target: WallpaperItem | string) {
    // 后台最多预取一张，不给快速翻页积压等待队列。
    if (!pendingPreviews.size) await readPreview(target)
  },
  invalidateLibraryPreview(id: string) {
    const key = previewKey(id)
    pendingPreviews.delete(key)
    previews.delete(key)
  },
  video: (input: { item?: WallpaperItem; libraryId?: string }) => call<VideoPreviewResult>('media.video', [input], 60_000),
  releaseVideo: (token: string) => call<{ ok: boolean }>('media.releaseVideo', [{ token }], 5_000),
}

export const library = {
  list: () => call<LibraryListResult>('library.list', [], 30_000),
  download: (item: WallpaperItem) => call<{ jobId: string }>('library.download', [{ item }], 15_000),
  cancel: (jobId: string) => call<{ ok: boolean }>('library.cancel', [{ jobId }], 5_000),
  remove: (id: string, deleteFile: boolean) => call<{ ok: boolean }>('library.remove', [{ id, deleteFile }]),
  favorite: (id: string, favorite: boolean) => call<LibraryItem | null>('library.favorite', [{ id, favorite }]),
  thumbnail: (id: string) => call<ThumbResult>('library.thumb', [{ id }], 30_000),
  preview: (id: string) => call<MediaPreviewResult>('library.preview', [{ id }], 45_000),
  importLocal: (handleId: string, title?: string) => withPickedHandle(handleId, call<LibraryItem>('library.importLocal', [{ handleId, title }], 120_000)),
  importUrl: (url: string, title?: string) => call<LibraryItem>('library.importUrl', [{ url, title }], 120_000),
  setFolder: (handleId: string) => withPickedHandle(handleId, call<LibraryFolderResult>('library.folder.set', [{ handleId }], 30_000)),
  useDefaultFolder: () => call<LibraryFolderResult>('library.folder.useDefault', [], 30_000),
}

export const wallpaper = {
  capabilities: () => call<WallpaperCapabilities>('wallpaper.capabilities', [], 60_000),
  setStatic: (libraryId: string, fit: WallpaperFit, displayIds: string[], confirmedDisplayIds?: string[]) =>
    call<{ ok: boolean; applied: Array<{ displayId: string; path: string }>; message?: string }>('wallpaper.setStatic', [{ libraryId, fit, displayIds, confirmedDisplayIds }], 60_000),
  current: () => call<Array<{ displayId: string; path: string }>>('wallpaper.current', [], 30_000),
}

export const engines = {
  list: () => call<EngineListItem[]>('engines.list', [], 60_000),
  select: (engineId: string) => call<EngineListItem[]>('engines.select', [{ engineId }], 30_000),
  install: (engineId: string) => call<{ accepted: boolean; engineId: string }>('engines.install', [{ engineId }], 10_000),
  uninstall: (engineId: string) => call<{ accepted: boolean; engineId: string }>('engines.uninstall', [{ engineId }], 10_000),
  start: (libraryId?: string, url?: string) => call<{ state: string; message?: string }>('engines.start', [{ libraryId, url }], 60_000),
  stop: () => call<{ state: string }>('engines.stop', [], 30_000),
  status: () => call<{ state: string }>('engines.status', [], 10_000),
  applySettings: (patch: Partial<EngineSettings>) => call<{ state: string }>('engines.settings', [{ settings: patch }], 20_000),
  diagnostics: (engineId: string) => call<{ lines: string[] }>('engines.diagnostics', [{ engineId }], 30_000),
}

export const rotation = {
  get: () => call<{ settings: RotationSettings; state: RotationState }>('rotation.get'),
  update: (patch: Partial<RotationSettings>) => call<{ settings: RotationSettings; state: RotationState }>('rotation.update', [{ patch }]),
  next: () => call<RotationState>('rotation.next', [], 60_000),
}

export const background = {
  start: () => call<BackgroundStatus>('background.start', [], 30_000),
  stop: () => call<BackgroundStatus>('background.stop', [], 30_000),
  status: () => call<BackgroundStatus>('background.status', [], 30_000),
  diagnostics: () => call<DiagnosticsReport>('diagnostics', [], 60_000),
}

export const scripts = {
  list: () => call<SourceScriptInfo[]>('scripts.list'),
  installFromFile: (handleId: string) => withPickedHandle(handleId, call<SourceScriptInfo>('scripts.install', [{ source: 'file', handleId }], 60_000)),
  installFromUrl: (url: string) => call<SourceScriptInfo>('scripts.install', [{ source: 'url', url }], 60_000),
  uninstall: (id: string) => call<{ ok: boolean; unusedKey?: string }>('scripts.uninstall', [{ id }]),
  setEnabled: (id: string, enabled: boolean) => call<{ ok: boolean }>('scripts.setEnabled', [{ id, enabled }], 110_000),
}

export const host = {
  async pickDirectory(): Promise<string | null> {
    const handles = await getApi().localFiles.pick({ kind: 'directory', access: 'write' })
    return handles[0]?.id ?? null
  },
  async pickFile(extensions: string[] = []): Promise<{ handleId: string; name: string } | null> {
    const handles = await getApi().localFiles.pick({ kind: 'file', access: 'read' })
    const handle = handles[0]
    if (!handle) return null
    if (extensions.length) {
      const lower = handle.name.toLowerCase()
      if (!extensions.some(extension => lower.endsWith(extension))) {
        await getApi().localFiles.release?.([handle.id]).catch(() => {})
        throw new Error(`请选择 ${extensions.join(' / ')} 文件`)
      }
    }
    return { handleId: handle.id, name: handle.name }
  },
  async readText(handleId: string, maxBytes = 2 * 1024 * 1024): Promise<string> {
    return getApi().localFiles.read({ handleId, encoding: 'text', maxBytes })
  },
  async saveKey(key: string, value: string): Promise<string> {
    const result = await getApi().vault.set(key, value)
    return result.secretRef
  },
  async removeKey(ref: string): Promise<boolean> {
    return getApi().vault.remove(ref)
  },
  async openExternal(url: string): Promise<boolean> {
    return getApi().shell.openExternal(url)
  },
  async toast(body: string, level: 'info' | 'success' | 'error' = 'info'): Promise<boolean> {
    return getApi().ui.toast({ body, level })
  },
  async setResidentSetting(enabled: boolean): Promise<boolean> {
    return getApi().settings.set('backgroundEnabled', enabled)
  },
}

export function subscribeDownload(listener: (progress: DownloadProgress) => void): () => void {
  return onBackendEvent(payload => {
    if (payload.event === 'download.progress') listener(payload.data as DownloadProgress)
  })
}

export function subscribeInstall(listener: (progress: EngineInstallProgress) => void): () => void {
  return onBackendEvent(payload => {
    if (payload.event === 'engine.install') listener(payload.data as EngineInstallProgress)
  })
}

export function subscribeInstallOutcome(listener: (outcome: EngineInstallOutcome) => void): () => void {
  return onBackendEvent(payload => {
    if (payload.event === 'engine.install.outcome') listener(payload.data as EngineInstallOutcome)
  })
}

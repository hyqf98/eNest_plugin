/**
 * 前后端桥接：backend.call 封装 + 宿主能力（选文件、读剪贴板、写剪贴板、保险库、服务状态）。
 * 所有与后端的通信都从这里走，视图不直接碰 window.enest.backend。
 */

import type { AppSettings, Bed, BedDefinition, BedDraft, BedKind, GalleryItem, GalleryPage, GalleryQuery, LinkFormat, UploadTask } from '../shared/contracts'
import { EVENTS, METHODS } from '../shared/contracts'
import type { PluginServiceStatus } from '@enest/plugin-sdk'

type BackendEvent = { event: string; data: unknown }

export function getApi() {
  const enest = window.enest || window.zapi
  if (!enest?.backend?.call) throw new Error('图床管理需要 eNest 宿主后端支持（backend.node）')
  return enest
}

export async function call<T>(method: string, args: unknown[] = [], timeoutMs = 30_000): Promise<T> {
  return getApi().backend.call<T>(method, args, { timeoutMs })
}

export function onBackendEvent(listener: (payload: BackendEvent) => void): () => void {
  const api = getApi()
  const wrapped = (data: unknown) => listener(data as BackendEvent)
  api.on('backend.event', wrapped)
  return () => api.off('backend.event', wrapped)
}

/* ---------------- 领域接口 ---------------- */

export interface BedView extends Omit<Bed, 'secrets'> { secretSet: string[] }
export interface ConfigGet { beds: BedView[]; settings: AppSettings; definitions: BedDefinition[] }

export const config = {
  get: () => call<ConfigGet>(METHODS.configGet),
  save: (bed: BedDraft) => call<{ beds: BedView[]; settings: AppSettings }>(METHODS.configSave, [bed]),
  removeBed: (id: string) => call<{ cancelled?: boolean; beds: BedView[]; releaseRefs: string[] }>(METHODS.configRemoveBed, [id], 120_000),
  test: (bedId: string) => call<{ ok: boolean; url: string }>(METHODS.bedTest, [bedId], 60_000),
}

export const settingsApi = {
  save: (patch: Partial<AppSettings>) => call<{ beds: BedView[]; settings: AppSettings }>(METHODS.settingsSave, [patch]),
}

export const upload = {
  handle: (bedId: string, handleId: string, fileName: string, mime: string) =>
    call<{ taskId: string }>(METHODS.uploadHandle, [{ bedId, handleId, fileName, mime }]),
  bytes: (bedId: string, bytesBase64: string, fileName: string, mime: string) =>
    call<{ taskId: string }>(METHODS.uploadBytes, [{ bedId, bytesBase64, fileName, mime }], 60_000),
  cancel: (taskId: string) => call<{ ok: boolean }>(METHODS.uploadCancel, [taskId]),
  /** 页面启动时拉一次：仍在进行的上传不至于因为页面重开而看不到 */
  list: () => call<UploadTask[]>(METHODS.tasksList),
}

export const gallery = {
  list: (query: GalleryQuery) => call<GalleryPage>(METHODS.galleryList, [query], 30_000),
  update: (id: string, patch: { url?: string; fileName?: string }) => call<GalleryItem>(METHODS.galleryUpdate, [id, patch]),
  remove: (ids: string[], deleteRemote: boolean) =>
    call<{ removed: string[]; failed: Array<{ id: string; error: string }> }>(METHODS.galleryRemove, [ids, deleteRemote], 120_000),
  image: (id: string) => call<{ kind: 'data'; dataUrl: string; mime: string } | { kind: 'proxy'; url: string; mime: string }>(METHODS.galleryImage, [id], 45_000),
}

export function onUploadProgress(listener: (task: UploadTask) => void): () => void {
  return onBackendEvent(payload => { if (payload.event === EVENTS.uploadProgress) listener(payload.data as UploadTask) })
}

export interface GalleryChange { added?: GalleryItem[]; removed?: string[]; updated?: GalleryItem }

export function onGalleryChanged(listener: (change: GalleryChange) => void): () => void {
  return onBackendEvent(payload => { if (payload.event === EVENTS.galleryChanged) listener(payload.data as GalleryChange) })
}

export function onServiceUpload(listener: (info: { count: number; urls: string[] }) => void): () => void {
  return onBackendEvent(payload => { if (payload.event === EVENTS.serviceUpload) listener(payload.data as { count: number; urls: string[] }) })
}

/* ---------------- 宿主能力 ---------------- */

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif']

export const host = {
  /** 让用户选图片；选择器不能按类型过滤，拿到句柄后自己筛 */
  async pickImages(multiple = true): Promise<Array<{ handleId: string; name: string; size: number }>> {
    const handles = await getApi().localFiles.pick({ kind: 'file', access: 'read', multiple })
    return handles
      .filter(handle => handle.kind === 'file' && IMAGE_EXTENSIONS.some(extension => handle.name.toLowerCase().endsWith(extension)))
      .map(handle => ({ handleId: handle.id, name: handle.name, size: handle.size }))
  },
  /** 拖入的文件：宿主会先弹原生确认框 */
  async dropImages(files: File[]): Promise<Array<{ handleId: string; name: string; size: number }>> {
    const handles = await getApi().localFiles.fromDrop(files)
    return handles
      .filter(handle => handle.kind === 'file' && IMAGE_EXTENSIONS.some(extension => handle.name.toLowerCase().endsWith(extension)))
      .map(handle => ({ handleId: handle.id, name: handle.name, size: handle.size }))
  },
  async readClipboardImage(): Promise<{ dataUrl: string; width: number; height: number } | null> {
    return getApi().clipboard.readImage()
  },
  async writeText(text: string): Promise<void> {
    await getApi().clipboard.writeText(text)
  },
  /** 凭据入库，返回引用；明文只在这一次调用里经过页面 */
  async saveSecret(key: string, value: string): Promise<string> {
    const result = await getApi().vault.set(key, value)
    return result.secretRef
  },
  async hasSecret(key: string): Promise<boolean> {
    return getApi().vault.has(key)
  },
  async removeSecret(ref: string): Promise<void> {
    await getApi().vault.remove(ref).catch(() => undefined)
  },
  async toast(body: string, level: 'info' | 'success' | 'warn' | 'error' = 'info'): Promise<void> {
    try { await getApi().ui.toast({ body, level }) } catch { /* 提示失败不影响业务 */ }
  },
  async serviceStatus(): Promise<PluginServiceStatus> {
    return getApi().service.status()
  },
  async setServiceEnabled(value: boolean): Promise<void> {
    await getApi().settings.set('serviceEnabled', value)
  },
  onServiceChanged(listener: (status: PluginServiceStatus) => void): () => void {
    const api = getApi()
    const wrapped = (data: unknown) => listener(data as PluginServiceStatus)
    api.on('service.changed', wrapped)
    return () => api.off('service.changed', wrapped)
  },
}

/* ---------------- 链接格式 ---------------- */

/** 模板变量与 PicList 一致：$url、$fileName（不含扩展名）、$extName（含点） */
export function formatLink(format: LinkFormat, template: string, url: string, fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName
  const ext = dot > 0 ? fileName.slice(dot) : ''
  switch (format) {
    case 'url': return url
    case 'html': return `<img src="${url}"/>`
    case 'ubb': return `[IMG]${url}[/IMG]`
    case 'custom': return (template || '![$fileName]($url)').replaceAll('$url', url).replaceAll('$fileName', stem).replaceAll('$extName', ext)
    case 'markdown':
    default: return `![](${url})`
  }
}

export function mimeOf(name: string): string {
  const map: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' }
  return map[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/png'
}

export type { BedKind }

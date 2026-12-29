/**
 * 前后端共享契约：方法名、事件名与 DTO。
 * 页面与后端都从这里取名字，避免两边各写一套字符串。
 */

export const METHODS = {
  systemHello: 'system.hello',
  configGet: 'config.get',
  configSave: 'config.save',
  configRemoveBed: 'config.removeBed',
  /** 只改偏好，不碰图床列表 */
  settingsSave: 'settings.save',
  bedTest: 'bed.test',
  /** 上传一个已授权的本地文件句柄（后端分块流式读取） */
  uploadHandle: 'upload.handle',
  /** 上传一段内存字节（剪贴板图片 / Quick 粘贴上下文） */
  uploadBytes: 'upload.bytes',
  uploadCancel: 'upload.cancel',
  /** 页面重新挂载时拉取仍在后端内存里的上传任务（关掉页面再打开不至于丢失进度） */
  tasksList: 'tasks.list',
  galleryList: 'gallery.list',
  galleryUpdate: 'gallery.update',
  galleryRemove: 'gallery.remove',
  /** 取相册图片用于预览：小图回 data URL，大图回回环代理地址 */
  galleryImage: 'gallery.image',
} as const

export const EVENTS = {
  uploadProgress: 'upload.progress',
  galleryChanged: 'gallery.changed',
  serviceUpload: 'service.upload',
} as const

export const BED_KINDS = ['s3', 'github', 'smms', 'webdav', 'imgur', 'custom', 'piclist'] as const
export type BedKind = (typeof BED_KINDS)[number]

export const LINK_FORMATS = ['url', 'markdown', 'html', 'ubb', 'custom'] as const
export type LinkFormat = (typeof LINK_FORMATS)[number]

export type SecretField = { key: string; label: string }
export interface FieldBase {
  key: string
  label: string
  /** 保存前必填 */
  required?: boolean
  placeholder?: string
  hint?: string
}
export type Field =
  | (FieldBase & { type: 'text' })
  | (FieldBase & { type: 'secret' })
  | (FieldBase & { type: 'switch' })
  | (FieldBase & { type: 'select'; options: Array<{ value: string; label: string }> })

/** 页面提交保存的图床：secrets 只带这次新填的凭据，没重新填的由后端沿用已有引用 */
export type BedDraft = Omit<Bed, 'secrets'> & { secrets?: Record<string, string> }

export interface BedDefinition {
  kind: BedKind
  label: string
  /** 一句话说明，用于「添加图床」的选择列表 */
  summary: string
  fields: Field[]
  /** 是否支持删除远端文件；不支持的图床相册里只能删记录 */
  canDelete: boolean
}

export interface Bed {
  id: string
  kind: BedKind
  name: string
  /** 非凭据配置 */
  config: Record<string, string>
  /** 凭据字段 → 保险库引用（secretRef）；明文永不落在这里 */
  secrets: Record<string, string>
  createdAt: number
}

export interface AppSettings {
  defaultBedId: string
  linkFormat: LinkFormat
  customLinkTemplate: string
  /** 上传成功后自动把链接复制到剪贴板 */
  autoCopy: boolean
  /** 文件名规则：origin 保留原名；timestamp 时间戳；hash 内容摘要 */
  naming: 'origin' | 'timestamp' | 'hash'
  /** 相册确认框是否预选删除云端文件 */
  deleteRemote: boolean
}

export interface GalleryItem {
  id: string
  bedId: string
  bedKind: BedKind
  fileName: string
  url: string
  width: number
  height: number
  bytes: number
  mime: string
  createdAt: number
  /** 删除远端所需的元数据，由各适配器定义（hash / sha / bucket+key / 路径） */
  remote: Record<string, unknown>
  /** 上传时的图床配置标识。缺失时只能移除本地记录。 */
  uploadedWith?: string
  /** 发起云端删除前持久化。中断、回执丢失或本地保存失败时，避免再次向云端提交。 */
  remoteRemovalPending?: boolean
  /** 仅在相册查询结果上附带，提交时由后端复核。 */
  removal?: { revision: string; canDelete: boolean; sharedObject: boolean; bedName: string }
}

export interface RemovalTarget {
  id: string
  revision: string
  remote: boolean
}

export interface RemovalResult {
  removed: string[]
  remote: string[]
  failed: Array<{ id: string; error: string }>
}

export interface UploadInput {
  bedId: string
  /** 本地文件句柄；与 bytes 二选一 */
  handleId?: string
  /** 内存字节（base64）；与 handleId 二选一 */
  bytesBase64?: string
  fileName: string
  mime: string
}

export interface UploadTask {
  id: string
  fileName: string
  bedName: string
  state: 'queued' | 'reading' | 'uploading' | 'done' | 'failed' | 'cancelled'
  /** 0–100 */
  progress: number
  url: string
  error: string
  itemId: string
}

export interface GalleryQuery {
  keyword: string
  bedId: string
  limit: number
  offset: number
}

export interface GalleryPage {
  items: GalleryItem[]
  total: number
}

/**
 * 上传管线：字节来源 → 命名规则 → 适配器上传 → 写相册记录 → 发事件。
 * 字节来源有两种：
 *  - 文件句柄（页面选中的本地文件）：宿主 files.open 后按 256 KiB 分块读，不把字节塞进 RPC；
 *  - 内存字节（剪贴板图片、服务端口收到的 multipart 文件）。
 * 进度经 upload.progress 事件推给页面；取消靠 AbortController。
 */

import { requestHost, postEvent, logMessage } from './runtime.ts'
import { acquireTargetAccess } from './targetAccess.ts'
import { providerOf } from './providers/index.ts'
import { hex } from './sign.ts'
import { http, readImageSize } from './http.ts'
import { addGalleryItem, getSettings, listBeds, listGallery, removeGalleryItems, reserveRemoteRemovals } from './store.ts'
import type { Bed, GalleryItem, RemovalTarget, UploadTask } from '../src/shared/contracts.ts'
import { MemorySource, ProviderError, type ByteSource, type UploadContext } from './providers/types.ts'

const tasks = new Map<string, UploadTask>()
const aborts = new Map<string, AbortController>()
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024

/* ---------------- 字节来源 ---------------- */

/** 宿主文件句柄来源：打开后分块顺序读；restart 关掉重开 */
class HandleSource implements ByteSource {
  readonly handleId: string
  readonly fileName: string
  readonly mime: string
  private token: string | null = null
  private offset = 0
  private total = 0
  private closed = false
  constructor(handleId: string, fileName: string, mime: string) {
    this.handleId = handleId
    this.fileName = fileName
    this.mime = mime
  }

  async size(): Promise<number> {
    if (!this.token) await this.open()
    return this.total
  }

  private async open(): Promise<void> {
    const opened = await requestHost<{ token: string; size: number }>('files.open', { handleId: this.handleId })
    this.token = opened.token
    this.total = opened.size
    this.offset = 0
  }

  async read(): Promise<Uint8Array> {
    if (this.closed) return new Uint8Array(0)
    if (!this.token) await this.open()
    if (this.offset >= this.total) return new Uint8Array(0)
    const length = Math.min(256 * 1024, this.total - this.offset)
    const chunk = await requestHost<{ bytes: Uint8Array; bytesRead: number }>('files.read', { token: this.token, offset: this.offset, length })
    this.offset += chunk.bytesRead
    return chunk.bytes
  }

  async restart(): Promise<void> {
    if (this.token) { await requestHost('files.close', { token: this.token }).catch(() => undefined); this.token = null }
    await this.open()
  }

  /** 上传结束或取消后释放宿主侧的打开句柄（最多 64 个，不释放会耗尽） */
  async release(): Promise<void> {
    this.closed = true
    if (this.token) { await requestHost('files.close', { token: this.token }).catch(() => undefined); this.token = null }
  }
}

/* ---------------- 命名 ---------------- */

type AppNaming = 'origin' | 'timestamp' | 'hash'

function pad(n: number, width = 2): string { return String(n).padStart(width, '0') }

/** 按命名规则生成最终文件名；扩展名保留原文件的（没有则按 mime 推断） */
export function targetFileName(rule: AppNaming, original: string, mime: string, digest: string, now = new Date()): string {
  const base = original.replace(/^.*[\\/]/, '')
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : extensionOf(mime)
  if (rule === 'origin') return sanitizeName(stem) + ext
  if (rule === 'hash') return digest.slice(0, 16) + ext
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${pad(now.getMilliseconds(), 3)}-${digest.slice(0, 6)}${ext}`
}

function extensionOf(mime: string): string {
  const map: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/bmp': '.bmp', 'image/avif': '.avif' }
  return map[mime.toLowerCase()] ?? ''
}

/** 去掉路径分隔符与控制字符，避免适配器把名字拼进 URL 或路径时越界 */
function sanitizeName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
  return cleaned || 'image'
}

/* ---------------- 上下文 ---------------- */

function contextFor(bed: Bed, fileName: string, signal: AbortController, onProgress: (percent: number) => void): UploadContext {
  return {
    secret: key => bed.secrets[key] ?? '',
    config: key => bed.config[key] ?? '',
    http,
    fileName,
    progress: onProgress,
    aborted: () => signal.signal.aborted
  }
}

/* ---------------- 任务 ---------------- */

/** 页面发起上传时先登记一条排队中的任务，页面据此立刻显示进度条 */
export function registerTask(task: UploadTask): void {
  tasks.set(task.id, task)
}

function setTask(task: UploadTask): void {
  tasks.set(task.id, task)
  postEvent('upload.progress', task)
}

export function listTasks(): UploadTask[] {
  return [...tasks.values()]
}

export function cancelUpload(id: string): boolean {
  aborts.get(id)?.abort(new Error('已取消'))
  return aborts.has(id)
}

/**
 * 执行一次上传。返回相册记录；失败时抛错（错误文案已面向用户）。
 * task 可选：相册补录、服务端口上传这类不需要页面进度条的场景不传。
 */
export async function runUpload(input: { bedId: string; handleId?: string; bytesBase64?: string; fileName: string; mime: string; taskId?: string }): Promise<GalleryItem> {
  const taskId = input.taskId ?? hex('sha256', String(Math.random()) + Date.now()).slice(0, 16)
  const controller = new AbortController()
  if (taskId) aborts.set(taskId, controller)
  const progress = (percent: number): void => {
    if (!taskId) return
    const task = tasks.get(taskId)
    if (task && task.state !== 'done' && task.state !== 'failed' && task.state !== 'cancelled') {
      setTask({ ...task, state: percent > 0 ? 'uploading' : 'reading', progress: Math.round(percent) })
    }
  }
  let source: ByteSource | null = null
  let releasable: HandleSource | null = null
  let release: (() => Promise<void>) | undefined
  try {
    const bed = (await listBeds()).find(item => item.id === input.bedId)
    if (!bed) throw new ProviderError('图床不存在或已被删除')
    const provider = providerOf(bed.kind)
    if (!provider) throw new ProviderError(`不支持的图床类型：${bed.kind}`)

    release = await acquireTargetAccess('upload', [bed], controller.signal)
    controller.signal.throwIfAborted()
    if (input.handleId) {
      releasable = new HandleSource(input.handleId, input.fileName, input.mime)
      source = releasable
    } else if (typeof input.bytesBase64 === 'string') {
      source = new MemorySource(input.fileName, input.mime, Buffer.from(input.bytesBase64, 'base64'))
    } else {
      throw new ProviderError('缺少要上传的内容')
    }
    progress(0)
    const size = await source.size()
    if (size > MAX_UPLOAD_BYTES) throw new ProviderError(`文件超过 64 MiB（当前 ${Math.round(size / 1048576)} MiB）`)
    if (size === 0) throw new ProviderError('文件是空的')

    // 命名规则需要内容摘要：读一遍算 sha256（小文件留在内存里重放，避免二次读盘）
    const head = await readAll(source)
    const digest = hex('sha256', head)
    await source.restart()
    const settings = await getSettings()
    const fileName = targetFileName(settings.naming, input.fileName, input.mime, digest)
    progress(10)

    controller.signal.throwIfAborted()
    const result = await provider.upload(contextFor(bed, fileName, controller, percent => progress(10 + percent * 0.8)), source)
    if (!result.url) throw new ProviderError('图床没有返回图片地址')
    const image = readImageSize(head.subarray(0, Math.min(head.length, 256 * 1024)))
    const item = await addGalleryItem({
      bedId: bed.id, bedKind: bed.kind, fileName, url: result.url, uploadedWith: bedRevision(bed),
      width: result.width ?? image?.width ?? 0, height: result.height ?? image?.height ?? 0,
      bytes: size, mime: input.mime || image?.mime || 'application/octet-stream', createdAt: Date.now(), remote: result.remote
    })
    postEvent('gallery.changed', { added: [item] })
    if (taskId) {
      const task = tasks.get(taskId)
      if (task) setTask({ ...task, state: 'done', progress: 100, url: result.url, itemId: item.id })
    }
    return item
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (taskId) {
      const task = tasks.get(taskId)
      if (task) setTask({ ...task, state: controller.signal.aborted ? 'cancelled' : 'failed', error: message })
    }
    // 常驻服务模式下页面可能没开，失败只存在于 HTTP 响应里；留一条持久记录。
    // 用户主动取消不算故障，不记。
    if (!controller.signal.aborted) void logMessage('warn', 'upload', `上传失败（bed=${input.bedId}）：${message}`)
    throw error instanceof ProviderError ? error : new ProviderError(message)
  } finally {
    if (taskId) aborts.delete(taskId)
    await release?.()
    await releasable?.release()
  }
}

/** 读完整份字节（上限 64 MiB 已在前面校验） */
async function readAll(source: ByteSource): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await source.read()
    if (!chunk.length) break
    chunks.push(chunk); total += chunk.length
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}

/* ---------------- 删除 ---------------- */

/** 只在后端核对配置和凭据引用，页面只收到不可读的版本标识。 */
function bedRevision(bed: Bed): string {
  return hex('sha256', JSON.stringify([bed.id, bed.kind, bed.createdAt, bed.config, bed.secrets]))
}

function hasObject(item: GalleryItem): boolean {
  const remote = item.remote ?? {}
  const has = (key: string) => {
    const value = remote[key]
    return typeof value === 'string' && !!value.trim()
  }
  switch (item.bedKind) {
    case 'github': return ['owner', 'name', 'key', 'sha'].every(has)
    case 's3': return has('key') && has('bucket')
    case 'webdav': return has('path')
    case 'piclist': return !!remote.fullResult && typeof remote.fullResult === 'object' && Object.keys(remote.fullResult).length > 0
    case 'imgur': case 'smms': return has('hash')
    default: return false
  }
}

/** S3 和 WebDAV 的删除按路径生效，同一路径上的旧记录无法指明要删哪次上传。 */
export function sharedObjectIds(gallery: GalleryItem[], beds: Bed[]): Set<string> {
  const configs = new Map(beds.map(bed => [bed.id, bed.config]))
  const first = new Map<string, string>()
  const shared = new Set<string>()
  for (const item of gallery) {
    if (item.bedKind !== 's3' && item.bedKind !== 'webdav') continue
    const config = configs.get(item.bedId)
    if (!config || !hasObject(item)) continue
    let target: string
    try {
      if (item.bedKind === 's3') {
        const endpoint = config.endpoint.trim()
        const host = new URL(/^https?:\/\//i.test(endpoint) ? endpoint : 'https://' + endpoint).host
        target = JSON.stringify(['s3', host, item.remote.bucket, item.remote.key])
      } else {
        const base = config.host.trim().replace(/\/+$/, '')
        const path = String(item.remote.path).split('/').map(encodeURIComponent).join('/')
        const url = new URL(base + path)
        target = JSON.stringify(['webdav', url.host, url.pathname])
      }
    } catch {
      // 旧配置不可解析时，至少核对同一图床下的对象标识。
      target = JSON.stringify([item.bedId, item.remote.bucket, item.remote.key, item.remote.path])
    }
    const other = first.get(target)
    if (other === undefined) first.set(target, item.id)
    else { shared.add(other); shared.add(item.id) }
  }
  return shared
}

export function removalInfo(item: GalleryItem, bed: Bed | undefined, sharedObject: boolean): NonNullable<GalleryItem['removal']> {
  const provider = providerOf(item.bedKind)
  const config = bed && bedRevision(bed)
  const canDelete = !!bed && bed.kind === item.bedKind && !!provider?.canDelete && !!provider.remove && hasObject(item)
    && !!item.uploadedWith && config === item.uploadedWith && !item.remoteRemovalPending && !sharedObject
    && !provider.validate(bed.config, Object.keys(bed.secrets))
  const revision = hex('sha256', JSON.stringify([item, config, bed?.name, canDelete]))
  return { revision, canDelete, sharedObject, bedName: bed?.name ?? '图床已移除' }
}

async function removalBatch(unique: Set<string>, targets: RemovalTarget[] | false) {
  const [gallery, beds] = await Promise.all([listGallery(), listBeds()])
  const items = gallery.filter(item => unique.has(item.id))
  if (targets && (items.length !== unique.size || targets.length !== unique.size)) throw new Error('相册已变，请刷新后重新选择')
  const shared = targets && sharedObjectIds(gallery, beds)
  return items.map(item => {
    const bed = beds.find(candidate => candidate.id === item.bedId)
    const target = targets && targets.find(candidate => candidate.id === item.id)
    if (targets) {
      const info = removalInfo(item, bed, !!shared && shared.has(item.id))
      if (!target || target.revision !== info.revision || (target.remote && !info.canDelete)) throw new Error('图片或图床已变，请重新核对')
    }
    return { item, bed, remote: !!target && target.remote === true }
  })
}

const removing = new Set<string>()

/** 整批先核对，再按已确认的图床与对象处理。服务和配置清理仅能提交本地记录。 */
export async function removeItems(ids: string[], targets: RemovalTarget[] | false) {
  const unique = new Set(ids)
  if (unique.size !== ids.length || ids.some(id => removing.has(id))) throw new Error('有记录正在移除，请刷新相册后核对')
  for (const id of ids) removing.add(id)
  let release: (() => Promise<void>) | undefined
  try {
    let batch = await removalBatch(unique, targets)
    const destinations = batch.flatMap(entry => entry.remote && entry.bed ? [entry.bed] : [])
    if (destinations.length) {
      release = await acquireTargetAccess('remove', destinations)
      // 等待期间可能有同名上传完成，须从完整相册重新核对配置、路径冲突和确认版本。
      batch = await removalBatch(unique, targets)
    }
    const pending = batch.filter(entry => entry.remote).map(entry => entry.item)
    if (pending.length) await reserveRemoteRemovals(pending)
    const failed: Array<{ id: string; error: string }> = []
    const accepted: string[] = []
    const remote: string[] = []
    for (const { item, bed, remote: requested } of batch) {
      if (requested) {
        const provider = providerOf(item.bedKind)
        if (!provider?.remove || !bed) {
          failed.push({ id: item.id, error: '图床不可用，请重新核对' })
          continue
        }
        try {
          await provider.remove(contextFor(bed, item.fileName, new AbortController(), () => undefined), item.remote)
          remote.push(item.id)
        } catch (error) {
          failed.push({ id: item.id, error: error instanceof Error ? error.message : String(error) })
          continue
        }
      }
      accepted.push(item.id)
    }
    let removed: GalleryItem[] = []
    try {
      if (accepted.length) removed = await removeGalleryItems(accepted)
    } catch (error) {
      if (!targets) throw error
      // 分片可能已部分写入。保留服务端已确认的删除回执，再独立核对本地记录。
      const current = await listGallery().catch(() => null)
      const remaining = current && new Set(current.map(item => item.id))
      for (const { item } of batch) {
        if (!accepted.includes(item.id)) continue
        if (remaining && !remaining.has(item.id)) removed.push(item)
        else failed.push({ id: item.id, error: remaining ? '相册记录移除失败' : '相册记录状态待核对' })
      }
    }
    if (removed.length || pending.length) postEvent('gallery.changed', { removed: removed.map(item => item.id) })
    return { removed, remote, failed }
  } finally {
    await release?.()
    for (const id of ids) removing.delete(id)
  }
}

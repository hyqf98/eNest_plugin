import { createHash } from 'node:crypto'
import { access, copyFile, link, lstat, mkdir, mkdtemp, rm, stat, unlink } from 'node:fs/promises'
import { constants as fsConstants, createReadStream, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { extname, join, resolve } from 'node:path'
import type {
  DownloadJobStart,
  DownloadProgress,
  ImportLocalRequest,
  ImportUrlRequest,
  LibraryFolderResult,
  LibraryItem,
  LibraryListResult,
  MediaPreviewResult,
  ThumbResult,
  WallpaperItem,
} from '@backend/contracts'
import { resolveFileHandle, postEvent, acquireActivity, onShutdown, logMessage } from '@backend/runtime'
import { downloadToFile } from '@backend/net'
import { comparablePath, pluginPaths, resolveLibraryFile, suggestedLibraryPath } from '@backend/paths'
import { libraryStore, loadSettings, updateSettings } from '@backend/store'
import { resolveAsset } from '@backend/sources/registry'
import { staticWallpaperService } from '@backend/wallpaper'
import { getLibraryPreview, getLibraryThumbnail, getPreview, getThumbnail, removeThumbnail } from '@backend/thumbs'
import { selectVideoVariant } from '@backend/contracts'
import {
  errorMessage,
  extensionFor,
  fail,
  isHttpUrl,
  newId,
  safeFileName,
  shortHash,
} from '@backend/util'

const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024
const MAX_CONCURRENT_DOWNLOADS = 2

interface Job {
  id: string
  item: WallpaperItem
  controller: AbortController
  status: DownloadProgress['phase']
  task: () => Promise<void>
}

const jobs = new Map<string, Job>()
const queue: Job[] = []
let active = 0

export async function startDownload(item: WallpaperItem): Promise<DownloadJobStart> {
  if (!item.downloadAllowed) fail('INVALID_ARGUMENT', '此来源不允许下载该壁纸')
  const settings = await loadSettings()
  if (!settings.libraryPath) fail('LIBRARY_NOT_CONFIGURED', '请先在设置中选择壁纸库目录')
  const id = newId('download')
  const controller = new AbortController()
  const job: Job = {
    id,
    item,
    controller,
    status: 'queued',
    task: async () => { await runDownload(job) },
  }
  jobs.set(id, job)
  queue.push(job)
  emit({ jobId: id, sourceId: item.sourceId, remoteId: item.remoteId, title: item.title, phase: 'queued' })
  void pump()
  return { jobId: id }
}

export function cancelDownload(jobId: string): boolean {
  const job = jobs.get(jobId)
  if (!job) return false
  job.controller.abort()
  const index = queue.indexOf(job)
  if (index >= 0) {
    queue.splice(index, 1)
    job.status = 'cancelled'
    emit({ jobId, sourceId: job.item.sourceId, remoteId: job.item.remoteId, title: job.item.title, phase: 'cancelled' })
    jobs.delete(jobId)
  }
  return true
}

export function importLocalWallpaper(request: ImportLocalRequest): Promise<LibraryItem> {
  const controller = new AbortController()
  const task = importLocalFile(request, controller.signal)
  const unregister = onShutdown(async () => { controller.abort(); await task.catch(() => {}) })
  return task.finally(unregister)
}

async function importLocalFile(request: ImportLocalRequest, signal: AbortSignal): Promise<LibraryItem> {
  const settings = await loadSettings()
  if (!settings.libraryPath) fail('LIBRARY_NOT_CONFIGURED', '请先在设置中选择壁纸库目录')
  const sourcePath = await resolveFileHandle(request.handleId, 'read')
  const info = await stat(sourcePath)
  if (!info.isFile()) fail('INVALID_ARGUMENT', '选择的不是普通文件')
  if (info.size > MAX_DOWNLOAD_BYTES) fail('INVALID_ARGUMENT', '文件超过 256MB')
  const mediaType = request.mediaType || inferLocalMediaType(sourcePath)
  if (mediaType === 'web') fail('INVALID_ARGUMENT', 'Web 壁纸请使用 URL 导入')
  const root = await ensureLibraryRoot(settings.libraryPath)
  signal.throwIfAborted()
  const digest = createHash('sha256')
  const stage = await mkdtemp(join(root, '.enest-import-')), stagedFile = join(stage, 'content')
  let bytes = 0
  try {
    await pipeline(createReadStream(sourcePath), async function* (chunks) {
      for await (const chunk of chunks) {
        bytes += chunk.length
        if (bytes > MAX_DOWNLOAD_BYTES) fail('INVALID_ARGUMENT', '文件超过 256MB')
        digest.update(chunk)
        yield chunk
      }
    }, createWriteStream(stagedFile, { flags: 'wx' }), { signal })
    signal.throwIfAborted()
    const hash = digest.digest('hex')
    const extension = sourcePath.includes('.') ? sourcePath.slice(sourcePath.lastIndexOf('.')).toLowerCase() : mediaType === 'video' ? '.mp4' : '.jpg'
    const fileName = safeFileName(`local-${shortHash(hash)}${safeExtension(extension)}`)
    const item: WallpaperItem = {
      sourceId: 'local',
      remoteId: hash,
      title: request.title?.trim() || safeFileName(sourcePath, '本地壁纸'),
      mediaType,
      thumbUrl: '',
      previewUrl: '',
      fullUrl: '',
      license: '用户本地文件',
      downloadAllowed: true,
      exportAllowed: true,
      meta: { originalName: safeFileName(sourcePath) },
    }
    return await addStagedFile(root, stagedFile, fileName, item, bytes, hash)
  } finally { await rm(stage, { recursive: true, force: true }) }
}

export async function importUrlWallpaper(request: ImportUrlRequest): Promise<LibraryItem> {
  const url = request.url.trim()
  if (!isHttpUrl(url)) fail('INVALID_ARGUMENT', '请输入 http(s) 图片/视频地址')
  const settings = await loadSettings()
  if (!settings.libraryPath) fail('LIBRARY_NOT_CONFIGURED', '请先在设置中选择壁纸库目录')
  const root = await ensureLibraryRoot(settings.libraryPath)
  const mediaType = request.mediaType || inferUrlMediaType(url)
  if (mediaType === 'web') fail('INVALID_ARGUMENT', 'Web 壁纸请直接使用 URL 预览/动态设置')
  const extension = extensionFor({ mediaType, fullUrl: url })
  const tempPath = join(pluginPaths().downloads, `${newId('url')}${extension}`)
  const result = await downloadToFile(url, { targetPath: tempPath, maxBytes: MAX_DOWNLOAD_BYTES, timeoutMs: 120_000 })
  try {
    const fileName = safeFileName(`url-${shortHash(result.sha256)}${extension}`)
    const item: WallpaperItem = {
      sourceId: 'url',
      remoteId: result.sha256,
      title: request.title?.trim() || safeFileName(new URL(url).pathname, 'URL 壁纸'),
      mediaType,
      thumbUrl: '',
      previewUrl: '',
      fullUrl: url,
      author: request.author?.trim() || undefined,
      license: request.license?.trim() || '用户导入 URL',
      sourceUrl: request.sourceUrl?.trim() || url,
      downloadAllowed: true,
      exportAllowed: true,
      mime: result.contentType || undefined,
    }
    return await addStagedFile(root, tempPath, fileName, item, result.bytes, result.sha256)
  } finally {
    await rm(tempPath, { force: true }).catch(() => {})
  }
}

export async function listLibrary(): Promise<LibraryListResult> {
  await libraryStore.load()
  const settings = await loadSettings()
  return {
    items: libraryStore.list(),
    totalBytes: libraryStore.totalBytes(),
    folder: await folderStatus(settings.libraryPath),
  }
}

export async function removeLibraryItem(id: string, deleteFile: boolean): Promise<boolean> {
  await libraryStore.load()
  const item = libraryStore.get(id)
  if (!item) return false
  const removed = await libraryStore.remove(id, async current => {
    if (!deleteFile) return
    const settings = await loadSettings()
    const path = await resolveLibraryFile(settings.libraryPath, current, true)
    if (!path) return
    const inUse = await staticWallpaperService.current().catch(() => [])
    if (inUse.some(entry => entry.path && comparablePath(entry.path) === comparablePath(path))) {
      fail('INVALID_ARGUMENT', '当前壁纸正在使用该文件，请先切换到其它壁纸再删除')
    }
    return prepareRemoval(path, current)
  })
  const thumb = item.item.thumbUrl
  if (removed && thumb && !libraryStore.list().some(other => other.item.thumbUrl === thumb)) {
    await removeThumbnail(thumb).catch(error => {
      void logMessage('warn', 'library', '缩略图清理失败：' + errorMessage(error))
    })
  }
  return removed
}

// 用户可以在壁纸库目录里替换同名文件，删除时还需检查文件内容及校验期间的身份变化。
async function prepareRemoval(path: string, item: LibraryItem): Promise<() => Promise<void>> {
  const info = await lstat(path)
  if (!info.isFile() || info.size !== item.bytes) fail('LIBRARY_PATH_INVALID', '壁纸文件已被替换，已停止删除')
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  if (digest.digest('hex') !== item.sha256) fail('LIBRARY_PATH_INVALID', '壁纸内容已更改，已停止删除')
  return async () => {
    const current = await lstat(path)
    if (info.dev !== current.dev || info.ino !== current.ino || info.ctimeMs !== current.ctimeMs) {
      fail('LIBRARY_PATH_INVALID', '壁纸文件已更改，已停止删除')
    }
    await unlink(path)
  }
}

export async function setFavorite(id: string, favorite: boolean): Promise<LibraryItem | null> {
  return libraryStore.update(id, { favorite })
}

export async function libraryThumbnail(id: string): Promise<ThumbResult> {
  await libraryStore.load()
  const item = libraryStore.get(id)
  if (!item) fail('LIBRARY_FILE_MISSING', '本地库项目不存在')
  const settings = await loadSettings()
  const filePath = settings.libraryPath ? await resolveLibraryFile(settings.libraryPath, item, true) : null
  return getLibraryThumbnail(item, filePath)
}

export async function libraryPreview(id: string): Promise<MediaPreviewResult> {
  await libraryStore.load()
  const item = libraryStore.get(id)
  if (!item) fail('LIBRARY_FILE_MISSING', '本地库项目不存在')
  const settings = await loadSettings()
  const filePath = settings.libraryPath ? await resolveLibraryFile(settings.libraryPath, item, true) : null
  return getLibraryPreview(item, filePath)
}

export async function sourcePreview(item: WallpaperItem): Promise<MediaPreviewResult> {
  return getPreview(item)
}

export async function sourceThumbnail(item: WallpaperItem): Promise<ThumbResult> {
  if (!item.thumbUrl) return { dataUrl: null, bytes: 0 }
  try {
    return await getThumbnail({ url: item.thumbUrl, headers: item.thumbHeaders })
  } catch (error) {
    return { dataUrl: null, bytes: 0, message: errorMessage(error) }
  }
}

export async function setLibraryFolder(handleId: string): Promise<LibraryFolderResult> {
  const path = await resolveFileHandle(handleId, 'write')
  const info = await stat(path).catch(() => null)
  if (!info?.isDirectory()) fail('LIBRARY_PATH_INVALID', '选择的不是目录')
  await access(path, fsConstants.W_OK).catch(() => fail('LIBRARY_PATH_INVALID', '目录不可写'))
  await updateSettings({ libraryPath: path })
  return folderStatus(path)
}

export async function useDefaultLibraryFolder(): Promise<LibraryFolderResult> {
  const path = suggestedLibraryPath()
  await mkdir(path, { recursive: true })
  await updateSettings({ libraryPath: path })
  return folderStatus(path)
}

export function shutdownDownloads(): void {
  for (const job of jobs.values()) job.controller.abort()
  queue.length = 0
}

async function runDownload(job: Job): Promise<void> {
  const release = await acquireActivity(`download:${job.item.sourceId}`)
  const tempExtension = extensionFor(job.item)
  const tempPath = join(pluginPaths().downloads, `${job.id}${tempExtension}`)
  try {
    job.status = 'downloading'
    emit({ jobId: job.id, sourceId: job.item.sourceId, remoteId: job.item.remoteId, title: job.item.title, phase: 'downloading', percent: 0 })
    const settings = await loadSettings()
    const directVideo = job.item.mediaType === 'video' && job.item.variants?.length
    const resolved = directVideo ? null : await resolveAsset(job.item)
    const downloadUrl = directVideo
      ? selectVideoVariant(job.item, settings.engineSettings.videoQuality)
      : resolved?.url ?? job.item.fullUrl
    if (!settings.libraryPath) fail('LIBRARY_NOT_CONFIGURED', '壁纸库目录未设置')
    const root = await ensureLibraryRoot(settings.libraryPath)
    const result = await downloadToFile(downloadUrl, {
      targetPath: tempPath,
      headers: { ...job.item.downloadHeaders, ...(resolved?.headers ?? {}) },
      maxBytes: MAX_DOWNLOAD_BYTES,
      timeoutMs: 180_000,
      signal: job.controller.signal,
      onProgress: (received, total) => emit({
        jobId: job.id,
        sourceId: job.item.sourceId,
        remoteId: job.item.remoteId,
        title: job.item.title,
        phase: 'downloading',
        receivedBytes: received,
        totalBytes: total,
        percent: total ? Math.min(99, Math.round(received / total * 100)) : undefined,
      }),
    })
    if (job.controller.signal.aborted) throw new DOMException('已取消', 'AbortError')
    emit({ jobId: job.id, sourceId: job.item.sourceId, remoteId: job.item.remoteId, title: job.item.title, phase: 'verifying', percent: 99 })
    const extension = extensionFor({ mediaType: job.item.mediaType, mime: result.contentType, fullUrl: downloadUrl })
    const fileName = safeFileName(`${job.item.sourceId}-${job.item.remoteId}-${shortHash(result.sha256, 10)}${extension}`)
    const item = { ...job.item, mime: job.item.mime || result.contentType }
    const saved = await addStagedFile(root, tempPath, fileName, item, result.bytes, result.sha256)
    emit({ jobId: job.id, sourceId: job.item.sourceId, remoteId: job.item.remoteId, title: job.item.title, phase: 'done', percent: 100, libraryId: saved.id })
  } catch (error) {
    const cancelled = job.controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')
    if (!cancelled) void logMessage('warn', 'download', `下载失败 ${job.item.title}：${errorMessage(error)}`)
    emit({
      jobId: job.id,
      sourceId: job.item.sourceId,
      remoteId: job.item.remoteId,
      title: job.item.title,
      phase: cancelled ? 'cancelled' : 'failed',
      message: cancelled ? '已取消' : errorMessage(error),
    })
  } finally {
    await rm(tempPath, { force: true }).catch(() => {})
    release()
    jobs.delete(job.id)
  }
}

async function pump(): Promise<void> {
  while (active < MAX_CONCURRENT_DOWNLOADS && queue.length) {
    const job = queue.shift()
    if (!job) break
    active += 1
    void job.task().finally(() => {
      active -= 1
      void pump()
    })
  }
}

function emit(progress: DownloadProgress): void {
  postEvent('download.progress', progress)
}

async function folderStatus(path: string | null): Promise<LibraryFolderResult> {
  if (!path) return { path: null, exists: false, writable: false, message: '尚未选择壁纸目录' }
  const info = await stat(path).catch(() => null)
  if (!info?.isDirectory()) return { path, exists: false, writable: false, message: '目录不存在' }
  try {
    await access(path, fsConstants.W_OK)
    return { path, exists: true, writable: true }
  } catch {
    return { path, exists: true, writable: false, message: '目录不可写' }
  }
}

async function ensureLibraryRoot(path: string): Promise<string> {
  const root = resolve(path)
  await mkdir(root, { recursive: true })
  await access(root, fsConstants.W_OK).catch(() => fail('LIBRARY_PATH_INVALID', '壁纸库目录不可写'))
  return root
}

/** 下载和导入共用入库队列。已有同名文件时换名，新文件独占创建，跨磁盘时复制。 */
async function addStagedFile(root: string, staged: string, name: string, item: WallpaperItem, bytes: number, sha256: string): Promise<LibraryItem> {
  const entry: LibraryItem = {
    id: newId('lib'), item, bytes, sha256, createdAt: Date.now(), favorite: false, mediaType: item.mediaType,
    fileName: name, displayPath: join(root, name),
  }
  let created = false
  try {
    return await libraryStore.add(entry, async () => {
      const extension = extname(name)
      const base = name.slice(0, name.length - extension.length)
      for (let attempt = 1; attempt <= 100; attempt++) {
        if (attempt > 1) entry.fileName = `${base}-${attempt}${extension}`
        entry.displayPath = join(root, entry.fileName)
        try {
          try { await link(staged, entry.displayPath) }
          catch (error) {
            if (!['EXDEV', 'EPERM', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code || '')) throw error
            await copyFile(staged, entry.displayPath, fsConstants.COPYFILE_EXCL)
          }
          created = true
          return
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
      fail('LIBRARY_PATH_INVALID', '同名文件过多，请更换壁纸库目录')
    })
  } catch (error) {
    if (created) {
      // 只有能读回索引且确认未提交时才删除本次创建的副本。
      try {
        await libraryStore.load()
        if (!libraryStore.get(entry.id)) {
          const remove = await prepareRemoval(entry.displayPath, entry)
          await remove()
        }
      } catch (cleanupError) {
        void logMessage('warn', 'library', '未能确认导入副本的状态：' + errorMessage(cleanupError))
      }
    }
    throw error
  }
}

function safeExtension(extension: string): string {
  return /^\.(jpe?g|png|webp|gif|mp4|webm|avif)$/i.test(extension) ? extension.toLowerCase() : '.jpg'
}

function inferLocalMediaType(path: string): WallpaperItem['mediaType'] {
  const lower = path.toLowerCase()
  if (/\.(mp4|webm|mov|mkv)$/.test(lower)) return 'video'
  if (/\.gif$/.test(lower)) return 'gif'
  return 'image'
}

function inferUrlMediaType(url: string): WallpaperItem['mediaType'] {
  const lower = url.toLowerCase()
  if (/\.(mp4|webm)(\?|$)/.test(lower)) return 'video'
  if (/\.gif(\?|$)/.test(lower)) return 'gif'
  return 'image'
}

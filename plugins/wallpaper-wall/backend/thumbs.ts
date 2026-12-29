import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LibraryItem, MediaPreviewResult, ThumbResult, WallpaperItem } from '@backend/contracts'
import { pluginPaths } from '@backend/paths'
import { fetchBuffer } from '@backend/net'
import { shortHash, errorMessage } from '@backend/util'
import { loadImageCodec } from '@backend/imageCodec'
import { ThumbnailCache } from '../src/shared/thumbnailCache'

const DISK_LIMIT_BYTES = 512 * 1024 * 1024
const MAX_REMOTE_THUMB_BYTES = 8 * 1024 * 1024
const MAX_PREVIEW_BYTES = 24 * 1024 * 1024
const MAX_LOCAL_BYTES = 64 * 1024 * 1024

// 宿主按整条消息限制 8 MiB。5 MiB 图片转成 Base64 约占 6.67 MiB，给消息字段留出空间。
const MAX_DISPLAY_BYTES = 5 * 1024 * 1024
const THUMB = { longEdge: 480, quality: 80, maxBytes: 512 * 1024, passthrough: 180 * 1024 }
const PREVIEW = { longEdge: 1920, quality: 86, maxBytes: MAX_DISPLAY_BYTES, passthrough: 1024 * 1024 }

interface DisplayImage {
  buffer: Buffer
  mime: string
  width?: number
  height?: number
}

const memory = new ThumbnailCache<ThumbResult>(300)
const inFlight = new Map<string, Promise<ThumbResult>>()
const writing = new Map<string, Promise<void>>()
let pruneRunning = false
let lastPrune = 0

/** 删除时只等已经开始的磁盘写入。仍在下载或解码的任务会检查自身是否已失效。 */
export async function removeThumbnail(url: string): Promise<void> {
  const key = shortHash(url, 32)
  inFlight.delete(key)
  memory.delete(key)
  await writing.get(key)
  await unlink(join(pluginPaths().thumbs, key + '.bin')).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
}

export async function getThumbnail(request: { url: string; headers?: Record<string, string> }): Promise<ThumbResult> {
  const key = shortHash(request.url, 32)
  const cached = memory.get(key)
  if (cached) return cached
  const running = inFlight.get(key)
  if (running) return running
  const promise: Promise<ThumbResult> = Promise.resolve().then(async () => {
    const path = join(pluginPaths().thumbs, key + '.bin')
    const disk = await readDiskThumb(path)
    if (inFlight.get(key) !== promise) return { dataUrl: null, bytes: 0 }
    let normalized = disk?.image
    if (!normalized) {
      const response = await fetchBuffer(request.url, {
        headers: request.headers,
        maxBytes: MAX_REMOTE_THUMB_BYTES,
        timeoutMs: 20_000,
      })
      if (!response.contentType.startsWith('image/')) throw new Error(`缩略图不是图片：${response.contentType || 'unknown'}`)
      if (inFlight.get(key) !== promise) return { dataUrl: null, bytes: 0 }
      normalized = await normalizeImage(response.buffer, THUMB)
    }
    if (inFlight.get(key) !== promise) return { dataUrl: null, bytes: 0 }
    const result = thumbnailResult(normalized)
    // 浏览器可直接显示的 WebP 等原图仍能预览，超出缩略图预算时跳过写盘。
    if (result.bytes > THUMB.maxBytes || (disk && !disk.rewrite)) return memory.set(key, result)
    const write = writeFile(path, normalized.buffer).catch(() => {})
    writing.set(key, write)
    await write
    if (writing.get(key) === write) writing.delete(key)
    if (inFlight.get(key) !== promise) return { dataUrl: null, bytes: 0 }
    void pruneThumbs().catch(() => {})
    return memory.set(key, result)
  }).finally(() => { if (inFlight.get(key) === promise) inFlight.delete(key) })
  inFlight.set(key, promise)
  return promise
}

export async function getPreview(item: WallpaperItem): Promise<MediaPreviewResult> {
  if (item.mediaType === 'video' || item.mediaType === 'web') {
    return { dataUrl: null, mediaType: item.mediaType, message: '视频/Web 预览请在详情页播放或设置动态壁纸后查看' }
  }
  try {
    const response = await fetchBuffer(item.previewUrl || item.thumbUrl, {
      headers: item.thumbHeaders,
      maxBytes: MAX_PREVIEW_BYTES,
      timeoutMs: 25_000,
    })
    if (!response.contentType.startsWith('image/')) {
      return { dataUrl: null, mediaType: item.mediaType, message: '预览不是图片' }
    }
    return await previewResult(response.buffer, item.mediaType)
  } catch (error) {
    return { dataUrl: null, mediaType: item.mediaType, message: errorMessage(error) }
  }
}

export async function getLibraryThumbnail(item: LibraryItem, filePath: string | null): Promise<ThumbResult> {
  if (item.item.thumbUrl) {
    try {
      return await getThumbnail({ url: item.item.thumbUrl, headers: item.item.thumbHeaders })
    } catch {
      // 源站缩略图失败时尝试本地文件。
    }
  }
  if (item.mediaType === 'video' || item.mediaType === 'web' || !filePath || !existsSync(filePath)) return { dataUrl: null, bytes: 0 }
  try {
    const buffer = await readLocalImage(filePath, MAX_LOCAL_BYTES)
    return thumbnailResult(await normalizeImage(buffer, THUMB))
  } catch {
    return { dataUrl: null, bytes: 0 }
  }
}

export async function getLibraryPreview(item: LibraryItem, filePath: string | null): Promise<MediaPreviewResult> {
  if (item.mediaType === 'video' || item.mediaType === 'web') {
    return { dataUrl: null, mediaType: item.mediaType, message: '动态内容请在详情页播放或设为动态壁纸' }
  }
  if (item.item.previewUrl) {
    const remote = await getPreview(item.item)
    if (remote.dataUrl) return remote
  }
  if (!filePath || !existsSync(filePath)) return { dataUrl: null, mediaType: item.mediaType, message: '本地文件不存在' }
  try {
    return await previewResult(await readLocalImage(filePath, MAX_LOCAL_BYTES), item.mediaType)
  } catch (error) {
    return { dataUrl: null, mediaType: item.mediaType, message: errorMessage(error) }
  }
}

export async function pruneThumbs(): Promise<void> {
  if (pruneRunning || Date.now() - lastPrune < 60_000) return
  pruneRunning = true
  lastPrune = Date.now()
  try {
    const dir = pluginPaths().thumbs
    await mkdir(dir, { recursive: true })
    const files = (await readdir(dir)).filter(file => /^[a-f0-9]{32}\.bin$/.test(file))
    const entries = await Promise.all(files.map(async file => {
      const path = join(dir, file)
      const info = await stat(path).catch(() => null)
      return info?.isFile() ? { path, size: info.size, mtimeMs: info.mtimeMs } : null
    }))
    const valid = entries.filter((entry): entry is { path: string; size: number; mtimeMs: number } => Boolean(entry))
    let total = valid.reduce((sum, entry) => sum + entry.size, 0)
    if (total <= DISK_LIMIT_BYTES) return
    valid.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of valid) {
      if (total <= DISK_LIMIT_BYTES) break
      const removed = await unlink(entry.path).then(() => true, () => false)
      if (removed) total -= entry.size
    }
  } finally {
    pruneRunning = false
  }
}

async function readLocalImage(path: string, maxBytes: number): Promise<Buffer> {
  const info = await stat(path)
  if (!info.isFile() || info.size > maxBytes) throw new Error('图片过大或无法读取')
  return readFile(path)
}

async function readDiskThumb(path: string): Promise<{ image: DisplayImage; rewrite: boolean } | null> {
  try {
    const buffer = await readLocalImage(path, MAX_REMOTE_THUMB_BYTES)
    // 旧版可能把解码失败的原图写进缓存。优先缩小并走同一条写入链，避免重复下载。
    if (buffer.length > THUMB.maxBytes) {
      const image = await normalizeImage(buffer, THUMB)
      return image.buffer.length <= MAX_DISPLAY_BYTES ? { image, rewrite: true } : null
    }
    const mime = detectImageMime(buffer)
    if (!mime) return null
    return { image: { buffer, mime }, rewrite: false }
  } catch {
    return null
  }
}

async function normalizeImage(buffer: Buffer, target: typeof THUMB): Promise<DisplayImage> {
  const mime = detectImageMime(buffer)
  if (!mime) throw new Error('无法识别的图片格式')
  // 浏览器可直接显示小图和 WebP。当前 Jimp 未注册 WebP 解码器。
  if (mime === 'image/webp' || (buffer.length <= target.passthrough && mime !== 'image/gif')) {
    return { buffer, mime }
  }
  try {
    const Jimp = await loadImageCodec()
    const image = await Jimp.read(buffer)
    // 竖图和全景图都按长边缩放。最多再缩小一次，避免反复解码或编码拖慢下一张。
    for (const edge of [target.longEdge, target.longEdge / 2]) {
      const { width, height } = image.bitmap
      const scale = edge / Math.max(width, height)
      if (scale < 1) {
        image.resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
      }
      image.quality(target.quality)
      const output = await image.getBufferAsync(Jimp.MIME_JPEG)
      if (output.length <= target.maxBytes) {
        return { buffer: output, mime: 'image/jpeg', width: image.bitmap.width, height: image.bitmap.height }
      }
    }
  } catch {
    // 浏览器仍可能支持该原图，交由最终的大小检查决定能否返回。
  }
  return { buffer, mime }
}

function thumbnailResult(image: DisplayImage): ThumbResult {
  return { dataUrl: dataUrl(image), bytes: image.buffer.length }
}

async function previewResult(buffer: Buffer, mediaType: MediaPreviewResult['mediaType']): Promise<MediaPreviewResult> {
  const image = await normalizeImage(buffer, PREVIEW)
  return { dataUrl: dataUrl(image), mediaType, width: image.width, height: image.height }
}

function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 6 && buffer.subarray(0, 6).toString('ascii') === 'GIF87a') return 'image/gif'
  if (buffer.length >= 6 && buffer.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif'
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp'
  return null
}

// 旧缓存、已压缩图与原图回退都在编码和写入缓存前经过此处。
function dataUrl({ buffer, mime }: DisplayImage): string {
  if (buffer.length > MAX_DISPLAY_BYTES) throw new Error('图片过大，无法生成预览')
  return `data:${mime};base64,${buffer.toString('base64')}`
}

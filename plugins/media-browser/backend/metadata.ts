/** 只读图片头和可用的内嵌预览。缺失的拍摄时间由界面标为文件时间。 */
import { open } from 'node:fs/promises'
import type { Capture } from '../src/shared/contracts.ts'
import { extractEmbeddedJpeg, RAW_EXTENSIONS } from './thumbs.ts'

const exif = require('exif-parser') as {
  create(bytes: Buffer): { parse(): { tags: Record<string, unknown>; imageSize?: { width: number; height: number } } }
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function clean(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().slice(0, 160) || undefined : undefined
}

export async function readCapture(path: string, ext: string, size: number): Promise<Capture> {
  if (!['jpeg', 'jpg', 'tif', 'tiff', 'heic', 'heif', 'png', 'webp'].includes(ext) && !RAW_EXTENSIONS.has(ext)) return {}
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(size, 128 * 1024))
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    let bytes: Buffer = buffer.subarray(0, bytesRead)
    if (ext === 'png' && bytes.length >= 24 && bytes.toString('ascii', 1, 4) === 'PNG') {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    }
    if (RAW_EXTENSIONS.has(ext)) {
      const preview = await extractEmbeddedJpeg(path, size, 128 * 1024)
      if (preview) bytes = preview
    }
    // HEIF、WebP 等容器中带有可识别的 TIFF 目录时，包装为有界的 Exif 数据段。
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      const little = bytes.indexOf(Buffer.from([73, 73, 42, 0]))
      const big = bytes.indexOf(Buffer.from([77, 77, 0, 42]))
      const start = [little, big].filter(offset => offset >= 0).sort((a, b) => a - b)[0]
      if (start === undefined) return {}
      const tiff = bytes.subarray(start, start + 65520)
      const header = Buffer.from([255, 216, 255, 225, 0, 0, 69, 120, 105, 102, 0, 0])
      header.writeUInt16BE(tiff.length + 8, 4)
      bytes = Buffer.concat([header, tiff, Buffer.from([255, 217])])
    }
    const { tags, imageSize } = exif.create(bytes).parse()
    const when = number(tags.DateTimeOriginal) ?? number(tags.CreateDate)
    const make = clean(tags.Make)
    const model = clean(tags.Model)
    const lat = number(tags.GPSLatitude)
    const lon = number(tags.GPSLongitude)
    const hasLocation = lat !== undefined && lon !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0)
    return {
      width: number(tags.ExifImageWidth) ?? imageSize?.width ?? number(tags.ImageWidth),
      height: number(tags.ExifImageHeight) ?? imageSize?.height ?? number(tags.ImageHeight),
      date: when ? new Date(when * 1000).toISOString().slice(0, 19).replace('T', ' ') : undefined,
      camera: [make, model].filter(Boolean).join(' ') || undefined,
      lens: clean(tags.LensModel), iso: number(tags.ISO), focal: number(tags.FocalLength),
      exposure: number(tags.ExposureTime), aperture: number(tags.FNumber), bias: number(tags.ExposureCompensation),
      lat: hasLocation ? lat : undefined, lon: hasLocation ? lon : undefined,
    }
  } catch { return {} } finally { await file.close() }
}

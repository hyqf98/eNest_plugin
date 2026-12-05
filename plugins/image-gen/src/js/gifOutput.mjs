/** 原生 GIF 输出的渠道识别、参数规则与图像容器检查。 */

export const DEFAULT_GIF_OPTIONS = Object.freeze({ outputFormat: 'gif', frameCount: 9, frameDurationMs: 200 })
export const GIF_FRAME_COUNT = Object.freeze({ min: 2, max: 16, step: 1 })
export const GIF_FRAME_DURATION_MS = Object.freeze({ min: 20, max: 2000, step: 10 })

const GIF_MODEL = /^gpt-image-2\.6(?:(?:-sunburst|-flare)(?:-\d{4}-\d{2}-\d{2})?)?$/i

export function supportsGifOutput(provider) {
  return provider?.apiKind === 'images' && GIF_MODEL.test(String(provider.model ?? '').trim())
}

function frameOption(value, fallback, { min, max, step }, explanation) {
  const number = Number(value ?? fallback)
  if (!Number.isInteger(number) || number < min || number > max || number % step !== 0) throw new Error(explanation)
  return number
}

export function getGifOptions(provider, { outputFormat, size = 'auto', frameCount, frameDurationMs } = {}) {
  if (outputFormat !== 'gif') return null
  if (!supportsGifOutput(provider)) throw new Error('GIF 动图需要使用 Images 协议的 GPT‑Image 2.6 渠道，请切换渠道或改用静态图片。')
  if (size !== 'auto') {
    const match = /^(\d+)x(\d+)$/.exec(size)
    if (!match || !match.slice(1).map(Number).every(dimension => Number.isSafeInteger(dimension) && dimension > 0 && dimension % 16 === 0)) {
      throw new Error('GIF 动图的宽和高必须是 16 的倍数，也可选择自动尺寸。')
    }
  }
  return {
    outputFormat,
    frameCount: frameOption(frameCount, DEFAULT_GIF_OPTIONS.frameCount, GIF_FRAME_COUNT, 'GIF 动图的帧数必须是 2 到 16 的整数。'),
    frameDurationMs: frameOption(frameDurationMs, DEFAULT_GIF_OPTIONS.frameDurationMs, GIF_FRAME_DURATION_MS, 'GIF 动图的每帧时长必须为 20 到 2000 毫秒，且为 10 毫秒的倍数。')
  }
}

function matchesTag(bytes, offset, tag) {
  for (let index = 0; index < tag.length; index += 1) {
    if (bytes[offset + index] !== tag.charCodeAt(index)) return false
  }
  return true
}

function isGif(bytes) {
  return matchesTag(bytes, 0, 'GIF87a') || matchesTag(bytes, 0, 'GIF89a')
}

function isAnimatedPng(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0x89 || !matchesTag(bytes, 1, 'PNG')) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const type = offset + 4
    if (matchesTag(bytes, type, 'acTL')) return true
    if (matchesTag(bytes, type, 'IDAT') || matchesTag(bytes, type, 'IEND')) return false
    offset += 12 + view.getUint32(offset)
  }
  return false
}

function isAnimatedWebp(bytes) {
  return matchesTag(bytes, 0, 'RIFF') && matchesTag(bytes, 8, 'WEBP')
    && matchesTag(bytes, 12, 'VP8X') && Boolean(bytes[20] & 0x02)
}

export function validateGifReferences(images) {
  for (const { mime, bytes } of images) {
    if (mime === 'image/gif' || isGif(bytes) || isAnimatedPng(bytes) || isAnimatedWebp(bytes)) {
      throw new Error('GIF 动图生成只接受静态参考图，请将附件另存为一张 PNG、JPEG 或静态 WebP 后再试。')
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
      throw new Error('GIF 动图生成只接受静态 PNG、JPEG 或 WebP 参考图，请换一张图再试。')
    }
  }
}

function colorTableLength(flags) {
  return flags & 0x80 ? 3 * (2 << (flags & 0x07)) : 0
}

function skipSubBlocks(bytes, offset) {
  while (offset < bytes.length) {
    const length = bytes[offset++]
    if (!length) return offset
    offset += length
  }
  return -1
}

/** 遍历 GIF 图像块，不解压像素。直至结束标记才承认帧数，避免把截断响应当成动图。 */
export function inspectGif(bytes) {
  if (bytes.length < 14 || !isGif(bytes)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!view.getUint16(6, true) || !view.getUint16(8, true)) return null
  let offset = 13 + colorTableLength(bytes[10])
  let frameCount = 0
  let delayMs = 0
  let frameDurationMs = null
  while (offset < bytes.length) {
    const block = bytes[offset++]
    if (block === 0x3b) return frameCount ? { frameCount, frameDurationMs } : null
    if (block === 0x21) {
      const extension = bytes[offset++]
      if (extension === 0xf9) {
        if (offset + 6 > bytes.length || bytes[offset] !== 4 || bytes[offset + 5] !== 0) return null
        delayMs = view.getUint16(offset + 2, true) * 10
        offset += 6
        continue
      }
      if (extension === 0x01) delayMs = 0
    } else if (block === 0x2c) {
      if (offset + 9 > bytes.length || !view.getUint16(offset + 4, true) || !view.getUint16(offset + 6, true)) return null
      offset += 9 + colorTableLength(bytes[offset + 8])
      if (offset + 2 >= bytes.length || bytes[offset] < 2 || bytes[offset] > 8 || !bytes[offset + 1]) return null
      offset += 1
      if (!frameCount) frameDurationMs = delayMs
      else if (frameDurationMs !== delayMs) frameDurationMs = null
      frameCount += 1
      delayMs = 0
    } else {
      return null
    }
    offset = skipSubBlocks(bytes, offset)
    if (offset < 0) return null
  }
  return null
}

import { extname } from 'node:path'

export const TEXT_BYTES = 2 * 1024 * 1024
export const MEDIA_BYTES = 32 * 1024 * 1024
export const RANGE_BYTES = 384 * 1024
export const HEAD_BYTES = 4096
export interface PreviewStamp { size: number; mtime: number }

export function previewDescriptor(name: string, bytes: Buffer, stamp: PreviewStamp) {
  const ascii = (start: number, length: number) => bytes.toString('latin1',start,start+length)
  const hex = bytes.subarray(0,16).toString('hex'), extension = extname(name).toLowerCase()
  let mime = ''
  if (hex.startsWith('89504e470d0a1a0a')) mime = 'image/png'
  else if (hex.startsWith('ffd8ff')) mime = 'image/jpeg'
  else if (['GIF87a','GIF89a'].includes(ascii(0,6))) mime = 'image/gif'
  else if (ascii(0,4) === 'RIFF' && ascii(8,4) === 'WEBP') mime = 'image/webp'
  else if (ascii(0,4) === 'RIFF' && ascii(8,4) === 'WAVE') mime = 'audio/wav'
  else if (ascii(0,4) === 'fLaC') mime = 'audio/flac'
  else if (ascii(0,4) === 'OggS') mime = extension === '.ogv' ? 'video/ogg' : 'audio/ogg'
  else if (ascii(0,3) === 'ID3' || extension === '.mp3' && bytes[0] === 255 && (bytes[1] & 224) === 224) mime = 'audio/mpeg'
  else if (ascii(4,4) === 'ftyp') {
    const brand = ascii(8,4)
    if (['avif','avis'].includes(brand)) mime = 'image/avif'
    else if (['M4A ','M4B '].includes(brand) || extension === '.m4a') mime = 'audio/mp4'
    else if (['isom','iso2','mp41','mp42','avc1','M4V ','dash','qt  '].includes(brand)) mime = brand === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  } else if (hex.startsWith('1a45dfa3') && ['.webm','.weba'].includes(extension)) mime = extension === '.weba' ? 'audio/webm' : 'video/webm'
  if (mime && stamp.size <= MEDIA_BYTES) return { ...stamp, kind:mime.split('/')[0], mime }
  if (mime) return { ...stamp, kind:'unsupported', reason:'媒体超过 32 MiB，请下载后打开' }
  if (stamp.size <= TEXT_BYTES && !ascii(0,5).startsWith('%PDF-')) {
    try { const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes,{stream:bytes.length < stamp.size}); if (!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return { ...stamp, kind:'text', mime:'text/plain' } } catch { /* not UTF-8 */ }
  }
  return { ...stamp, kind:'unsupported', reason:'不支持此文件格式或文本超过 2 MiB，请下载或在系统中打开' }
}

export function previewRange(stamp: PreviewStamp, expected: PreviewStamp, offset: number) {
  if (!expected || expected.size !== stamp.size || expected.mtime !== stamp.mtime) throw Error('预览期间文件已变化，请重新打开')
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= stamp.size || stamp.size > MEDIA_BYTES) throw Error('无效的媒体读取范围')
  return Math.min(RANGE_BYTES,stamp.size-offset)
}

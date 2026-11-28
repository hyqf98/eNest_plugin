import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import { ENTRY, MANIFEST, MAX_FILE_BYTES, MAX_FILES, MAX_MANIFEST_BYTES, MAX_UNPACKED_BYTES, MAX_ZIP_BYTES, extensionFile, packagePath, parseJson, validateManifest } from '#extension-contract'
import type { ExtensionDescriptor, ExtensionTarget } from '#extension-contract'

export function hash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function readBoundedFile(path: string, limit: number): Promise<Buffer> {
  const listed = await lstat(path)
  if (!listed.isFile() || await realpath(path) !== path) throw new Error('Expected a canonical regular file')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const before = await file.stat()
    if (!before.isFile() || before.size > limit || before.dev !== listed.dev || before.ino !== listed.ino) throw new Error('Expected a regular file within the size limit')
    const bytes = Buffer.alloc(before.size)
    let read = 0
    while (read < bytes.length) {
      const { bytesRead } = await file.read(bytes, read, bytes.length - read, read)
      if (!bytesRead) throw new Error('File changed during read')
      read += bytesRead
    }
    const after = await file.stat()
    const final = await lstat(path)
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs || !final.isFile() || final.dev !== before.dev || final.ino !== before.ino || await realpath(path) !== path) throw new Error('File changed during read')
    return bytes
  } finally { await file.close() }
}

export function readLocalExtensionZip(path: string): Promise<Uint8Array> {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Expected a host-granted ZIP path')
  return readBoundedFile(path, MAX_ZIP_BYTES)
}

interface ZipEntry {
  name: string
  offset: number
  end: number
  payload: number
  compressed: number
  size: number
  method: number
  crc: number
  directory: boolean
}

function fail(reason: string): never { throw new Error(`Invalid driver ZIP: ${reason}`) }

export function inspectZip(input: Uint8Array, target?: ExtensionTarget): { files: Map<string, Buffer>, manifest: ExtensionDescriptor, sha256: string } {
  if (input.byteLength < 22 || input.byteLength > MAX_ZIP_BYTES) fail('compressed size limit')
  const zip = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const uint16 = (offset: number) => zip.readUInt16LE(offset)
  const uint32 = (offset: number) => zip.readUInt32LE(offset)
  let footer = zip.length - 22
  while (footer >= Math.max(0, zip.length - 22 - 65_535) && (uint32(footer) !== 0x06054b50 || footer + 22 + uint16(footer + 20) !== zip.length)) footer--
  if (footer < Math.max(0, zip.length - 22 - 65_535) || uint16(footer + 4) || uint16(footer + 6)) fail('missing end record or multi-disk archive')
  const count = uint16(footer + 10), centralSize = uint32(footer + 12), centralStart = uint32(footer + 16)
  if (!count || count > MAX_FILES || count !== uint16(footer + 8) || centralStart + centralSize !== footer) fail('bad central directory')

  const entries: ZipEntry[] = [], names = new Map<string, { name: string, directory: boolean, explicit: boolean }>()
  let central = centralStart, total = 0
  for (let index = 0; index < count; index++) {
    if (central + 46 > footer || uint32(central) !== 0x02014b50) fail('bad entry record')
    const flags = uint16(central + 8), method = uint16(central + 10), crc = uint32(central + 16)
    const compressed = uint32(central + 20), size = uint32(central + 24), nameLength = uint16(central + 28)
    const next = central + 46 + nameLength + uint16(central + 30) + uint16(central + 32)
    const attributes = uint32(central + 38), mode = (attributes >>> 16) & 0xf000, offset = uint32(central + 42)
    if (next > footer || !nameLength || nameLength > 241 || uint16(central + 34) || (flags & ~0x080e) || ![0, 8].includes(method)) fail('unsupported entry format')
    const nameBytes = zip.subarray(central + 46, central + 46 + nameLength)
    if (nameBytes.some(value => value < 0x21 || value > 0x7e)) fail('non-portable file name')
    const rawName = nameBytes.toString('ascii'), directory = rawName.endsWith('/'), name = directory ? rawName.slice(0, -1) : rawName
    if (directory ? !packagePath(name) || !(name === 'backend' || name === 'views' || name.startsWith('views/')) : !extensionFile(name)) fail('entry is outside the v1 package layout')
    if ((mode && mode !== (directory ? 0x4000 : 0x8000)) || (!directory && (attributes & 0x10)) || (directory && size) || size > (name === MANIFEST ? MAX_MANIFEST_BYTES : MAX_FILE_BYTES)) fail('unsafe entry type or size')
    total += size
    if (total > MAX_UNPACKED_BYTES || (method === 0 && size !== compressed)) fail('uncompressed size limit')

    let prefix = ''
    const segments = name.split('/')
    for (const [segmentIndex, segment] of segments.entries()) {
      prefix = prefix ? `${prefix}/${segment}` : segment
      const explicit = segmentIndex === segments.length - 1, folded = prefix.toLowerCase(), prior = names.get(folded)
      const isDirectory = !explicit || directory
      if (prior && (prior.name !== prefix || prior.directory !== isDirectory || (explicit && prior.explicit))) fail('duplicate or conflicting entry')
      if (!prior || explicit) names.set(folded, { name: prefix, directory: isDirectory, explicit })
    }

    if (offset + 30 > centralStart || uint32(offset) !== 0x04034b50 || uint16(offset + 6) !== flags || uint16(offset + 8) !== method || uint16(offset + 26) !== nameLength) fail('bad local entry')
    const nameStart = offset + 30, payload = nameStart + nameLength + uint16(offset + 28)
    let end = payload + compressed
    if (end > centralStart || !zip.subarray(nameStart, nameStart + nameLength).equals(nameBytes)) fail('inconsistent local entry')
    if (flags & 8) {
      if (end + 16 <= centralStart && uint32(end) === 0x08074b50) end += 4
      if (end + 12 > centralStart || uint32(end) !== crc || uint32(end + 4) !== compressed || uint32(end + 8) !== size) fail('inconsistent data descriptor')
      end += 12
    } else if (uint32(offset + 14) !== crc || uint32(offset + 18) !== compressed || uint32(offset + 22) !== size) fail('inconsistent entry sizes')
    entries.push({ name, offset, end, payload, compressed, size, method, crc, directory })
    central = next
  }
  if (central !== footer) fail('unexpected central directory data')
  let end = 0
  for (const item of entries.sort((left, right) => left.offset - right.offset)) {
    if (item.offset !== end) fail('overlapping or hidden ZIP data')
    end = item.end
  }
  if (end !== centralStart) fail('hidden ZIP data')

  const files = new Map<string, Buffer>()
  for (const item of entries) {
    const compressed = zip.subarray(item.payload, item.payload + item.compressed)
    let bytes: Buffer
    try {
      if (item.method === 0) bytes = compressed
      else {
        const inflated = inflateRawSync(compressed, { maxOutputLength: Math.max(1, item.size), info: true }) as unknown as { buffer: Buffer, engine: { bytesWritten: number } }
        if (inflated.engine.bytesWritten !== item.compressed) fail('hidden data in deflate stream')
        bytes = inflated.buffer
      }
    }
    catch { fail('invalid or oversized deflate stream') }
    if (bytes.length !== item.size || crc32(bytes) !== item.crc) fail('entry integrity check failed')
    if (!item.directory) files.set(item.name, bytes)
  }
  const manifestBytes = files.get(MANIFEST)
  if (!manifestBytes || !files.get(ENTRY)?.length) fail('root manifest or driver entry missing')
  const manifest = validateManifest(parseJson(manifestBytes, MAX_MANIFEST_BYTES, 'extension manifest'), target)
  for (const view of manifest.views ?? []) if (!files.get(view.entry)?.length) fail('declared view entry missing')
  return { files, manifest, sha256: hash(zip) }
}

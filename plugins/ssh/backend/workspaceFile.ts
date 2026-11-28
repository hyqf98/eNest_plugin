import { constants } from 'node:fs'
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { HEAD_BYTES, TEXT_BYTES, previewDescriptor, previewRange, type PreviewStamp } from '@enest/ssh-backend/file-preview'
import type { SshWorkerExtensionContext } from '@enest/ssh-backend/runtime'

interface LocalRequest { action: string; path: string; handleId: string; content?: string; expectedHash?: string; stamp?: PreviewStamp; offset?: number }
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
export async function workspaceFile(context: SshWorkerExtensionContext, check: () => void, request: LocalRequest) {
  const saving = request.action === 'files.write'
  if (!['files.preview','files.previewChunk','files.read','files.write'].includes(request.action)) throw Error('本机文件操作无效')
  check()
  async function authorized() {
    const path = await context.hostCall<string>('files.resolve',{handleId:request.handleId,access:saving ? 'write' : 'read'})
    if (path !== request.path || await realpath(path) !== path) throw Error('所选文件已变化，请重新打开')
    check(); return path
  }
  const path = await authorized(), file = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat(), stamp = {size:stat.size,mtime:stat.mtimeMs}
    if (!stat.isFile()) throw Error('仅支持普通文件')
    const chunk = request.action === 'files.previewChunk', head = request.action === 'files.preview'
    const offset = chunk ? Number(request.offset) : 0, length = chunk ? previewRange(stamp,request.stamp!,offset) : head ? Math.min(HEAD_BYTES,stamp.size) : stamp.size
    if (!head && !chunk && length > TEXT_BYTES) throw Error('文本文件超过 2 MiB')
    const bytes = Buffer.alloc(length); let total = 0
    while (total < length) { const {bytesRead} = await file.read(bytes,total,length-total,offset+total); if (!bytesRead) throw Error('读取期间文件已变化'); total += bytesRead }
    const after = await file.stat(); check(); if (after.size !== stamp.size || after.mtimeMs !== stamp.mtime) throw Error('读取期间文件已变化')
    if (head) return previewDescriptor(path,bytes,stamp)
    if (chunk) return bytes.toString('base64')
    if (!saving) { if (bytes.includes(0)) throw Error('不是 UTF-8 文本'); return {content:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),hash:digest(bytes)} }
    if (!request.expectedHash || request.expectedHash !== digest(bytes) || typeof request.content !== 'string' || Buffer.byteLength(request.content) > TEXT_BYTES) throw Error('文件已被修改或超过大小限制，未保存')
    const next = Buffer.from(request.content), temporary = `${path}.enest-${randomUUID()}.tmp`, output = await open(temporary,'wx',stat.mode & 0o777)
    try { await output.writeFile(next); await output.sync(); await authorized(); const latest = await lstat(path); check(); if (latest.ino !== stat.ino || latest.dev !== stat.dev || latest.mtimeMs !== stat.mtimeMs || latest.size !== stat.size) throw Error('保存期间文件已变化'); await rename(temporary,path); return {hash:digest(next)} }
    finally { await output.close(); await unlink(temporary).catch(() => {}) }
  } finally { await file.close() }
}

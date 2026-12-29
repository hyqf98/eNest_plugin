/** 文稿只认宿主签发的句柄。文件监听用于提示，提交前还须比对编辑器实际读过的版本。 */
import { createHash, randomUUID } from 'node:crypto'
import { constants, unwatchFile, watchFile } from 'node:fs'
import { link, open, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

type ResolveFile = (handleId: unknown, access: 'read' | 'write') => Promise<string>
type OpenDocument = { path: string; changed?: () => void }
const versionOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function snapshot(path: string) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new Error('请选择普通文件')
    if (info.size > 8 * 1024 * 1024) throw new Error('文稿过大')
    const bytes = await file.readFile()
    return { bytes, mode: info.mode & 0o777, version: versionOf(bytes) }
  } finally { await file.close() }
}

async function targetSnapshot(path: string) {
  try { return await snapshot(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function documentMethods(resolveFile: ResolveFile, changed: (handleId: string) => void, recent: (path: string) => Promise<void>) {
  const documents = new Map<string, OpenDocument>()
  const writing = new Set<string>()

  function unwatch(handleId: string) {
    const entry = documents.get(handleId)
    if (!entry) return
    if (entry.changed) unwatchFile(entry.path, entry.changed)
    documents.delete(handleId)
  }

  // 文稿绑定和监听分开。新版由宿主监听单文件，后台只校验打开时的路径及内容版本。
  function bind(handleId: string, path: string) {
    if (documents.get(handleId)?.path === path) return
    unwatch(handleId)
    documents.set(handleId, { path })
    void recent(path).catch(() => {})
  }

  // 旧宿主只支持目录。切换文件或关闭页面后，过期的授权查询不能重新启动轮询。
  async function watchLegacy(handleId: string) {
    const entry = documents.get(handleId)
    const path = await resolveFile(handleId, 'read')
    if (!entry || entry !== documents.get(handleId) || entry.path !== path) throw new Error('请重新打开文件')
    if (!entry.changed) {
      const listener = () => changed(handleId)
      watchFile(path, { persistent: false, interval: 750 }, listener)
      entry.changed = listener
    }
    return { ok: true }
  }

  async function read(handleId: string, opening: boolean, expected?: unknown) {
    const path = await resolveFile(handleId, 'read')
    if (!opening && documents.get(handleId)?.path !== path) throw new Error('请重新打开文件')
    const { bytes, version } = await snapshot(path)
    if (!opening && expected === version) return { version }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (Buffer.byteLength(JSON.stringify(text)) > 8 * 1024 * 1024 - 1024) throw new Error('文稿过大')
    if (opening) bind(handleId, path)
    return { text, version }
  }

  async function save(handleId: string, text: unknown, expected: unknown, copy: boolean) {
    if (typeof text !== 'string' || (!copy && typeof expected !== 'string')) throw new Error('请重新打开文稿')
    const path = await resolveFile(handleId, 'write')
    if (!copy && documents.get(handleId)?.path !== path) throw new Error('请重新打开文件')
    if (writing.has(path)) throw new Error('正在保存，请稍后重试')
    writing.add(path)
    const temporary = join(dirname(path), `.md-${randomUUID()}.tmp`)
    let staged = false
    try {
      const original = await targetSnapshot(path)
      if (expected != null && original?.version !== expected) return { conflict: true, version: original?.version ?? null }
      const bytes = Buffer.from(text)
      const file = await open(temporary, 'wx', original?.mode ?? 0o600)
      staged = true
      try { await file.writeFile(bytes); await file.sync() }
      finally { await file.close() }
      if (await resolveFile(handleId, 'write') !== path) throw new Error('保存位置已变更')
      if (original) {
        const current = await targetSnapshot(path)
        if (current?.version !== original.version) return { conflict: true, version: current?.version ?? null }
        await rename(temporary, path)
        staged = false
      } else {
        await link(temporary, path)
      }
      if (copy) bind(handleId, path)
      return { version: versionOf(bytes) }
    } finally {
      writing.delete(path)
      if (staged) await unlink(temporary).catch(() => {})
    }
  }

  return {
    'doc.open': async ([id]: unknown[]) => read(String(id), true),
    'doc.read': async ([id, expected]: unknown[]) => read(String(id), false, expected),
    'doc.watchLegacy': async ([id]: unknown[]) => watchLegacy(String(id)),
    'doc.save': async ([id, text, expected]: unknown[]) => save(String(id), text, expected, false),
    'doc.saveAs': async ([id, text, expected]: unknown[]) => save(String(id), text, expected, true),
    'doc.unwatch': async ([id]: unknown[]) => { unwatch(String(id)); return { ok: true } },
  }
}

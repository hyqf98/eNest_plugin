/** macOS 和 Linux 的配置写入及备份管理。路径只来自系统主目录和宿主初始化消息。 */
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { updateManaged } from './parser'
import type { BackupEntry, WriteResult } from './types'

const home = homedir()
const writable = process.platform === 'darwin' ? ['.zshenv', '.zprofile', '.zshrc'] : process.platform === 'linux' ? ['.profile'] : []
const prefix = '.enest-backup-'
const maxBackups = 5
const selections = new Map<string, { path: string; target: string; info: fs.Stats }>()
let dataPath: string | undefined

export function configureShellFiles(path: unknown): void {
  if (path === undefined) return
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path || path === home) {
    throw new Error('插件备份目录无效，请重新打开插件')
  }
  dataPath = path
}

function backupDirectory(create: boolean): string {
  if (!dataPath) return home
  if (fs.realpathSync(dataPath) !== dataPath) throw new Error('插件数据目录已变更，请重新打开插件')
  const directory = join(dataPath, 'backups')
  if (create) fs.mkdirSync(directory, { mode: 0o700, recursive: true })
  const info = fs.lstatSync(directory, { throwIfNoEntry: false })
  if (info && (!info.isDirectory() || info.uid !== process.getuid?.())) throw new Error('备份目录无效，请检查目录权限')
  return directory
}

function targetPath(name: string): string {
  if (!writable.includes(name)) throw new Error('只允许写入指定的用户配置文件')
  return join(home, name)
}

function sameFile(first: fs.Stats, second: fs.Stats): boolean {
  return first.dev === second.dev && first.ino === second.ino && first.size === second.size && first.ctimeMs === second.ctimeMs
}

function regularFile(file: string): fs.Stats | undefined {
  const info = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!info) return undefined
  if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.()) {
    throw new Error(basename(file) + ' 需要是当前用户拥有的普通文件，请检查文件或链接')
  }
  return info
}

function readFile(file: string, info: fs.Stats): Buffer {
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    if (!sameFile(info, fs.fstatSync(descriptor))) throw new Error('文件已变更，请刷新后重试')
    const bytes = fs.readFileSync(descriptor)
    if (!sameFile(info, fs.fstatSync(descriptor))) throw new Error('读取时文件已变更，请刷新后重试')
    return bytes
  } finally { fs.closeSync(descriptor) }
}

function configText(bytes: Buffer): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

/** .zlogin 只用于展示来源。软链接等非普通文件不参与配置读取和写入。 */
export function readShellFile(file: string): string | null {
  if (file !== join(home, '.zlogin') || process.platform !== 'darwin') {
    if (file !== targetPath(basename(file))) throw new Error('配置文件路径无效')
  }
  const info = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!info?.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.()) return null
  return configText(readFile(file, info))
}

function writeExclusive(file: string, bytes: Buffer, mode: number): void {
  const descriptor = fs.openSync(file, 'wx', 0o600)
  let complete = false
  try {
    fs.writeFileSync(descriptor, bytes)
    fs.fchmodSync(descriptor, mode)
    fs.fsyncSync(descriptor)
    complete = true
  } finally {
    try { fs.closeSync(descriptor) }
    finally { if (!complete) fs.unlinkSync(file) }
  }
}

function backupName(name: string): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  const date = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate())
  const time = pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds())
  return name + prefix + date + '-' + time + '-' + randomUUID()
}

/** 只认可完整的旧时间戳名及本版本生成的带随机后缀的备份名。 */
function backupTarget(name: string): string | undefined {
  const [base, stamp, extra] = name.split(prefix)
  if (extra !== undefined || !writable.includes(base)) return undefined
  if (!/^\d{8}-\d{6}(?:-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})?$/.test(stamp ?? '')) return undefined
  return base
}

function prunePrivateBackups(target: string, newest: string): void {
  if (!dataPath) return
  const directory = backupDirectory(false)
  const entries = fs.readdirSync(directory)
    .filter(name => backupTarget(name) === target)
    .map(name => join(directory, name))
    .filter(path => path !== newest)
    .flatMap(path => {
      const info = regularFile(path)
      return info ? [{ path, info }] : []
    })
    .sort((a, b) => b.info.mtimeMs - a.info.mtimeMs)
  for (const entry of entries.slice(maxBackups - 1)) {
    const info = regularFile(entry.path)
    if (info && sameFile(info, entry.info)) fs.unlinkSync(entry.path)
  }
}

// 写入、删除变量和恢复均使用这条路径。备份完成后再原子替换，失败时只处理本次独占创建的临时文件。
function writeConfig(name: string, change: (bytes: Buffer) => Buffer | null): WriteResult {
  const target = targetPath(name)
  const original = regularFile(target)
  const bytes = original ? readFile(target, original) : Buffer.alloc(0)
  const next = change(bytes)
  if (next === null) return { ok: false, note: '该变量不在指定文件的 eNest 管理块中' }
  if (original && next.equals(bytes)) return { ok: true, note: '文件内容相同' }
  const temporary = target + '.enest-tmp-' + randomUUID()
  const backup = original ? join(backupDirectory(true), backupName(name)) : null
  writeExclusive(temporary, next, original ? original.mode & 0o777 : 0o600)
  let moved = false
  try {
    if (backup) writeExclusive(backup, bytes, 0o600)
    const current = regularFile(target)
    if (original) {
      if (!current || !sameFile(original, current)) throw new Error('配置文件已变更，请刷新后重试')
      fs.renameSync(temporary, target)
      moved = true
    } else {
      fs.linkSync(temporary, target)
    }
  } finally {
    if (!moved) fs.unlinkSync(temporary)
  }
  let note = '已写入 ' + target
  if (backup) {
    note += '，已备份原文件'
    try { prunePrivateBackups(name, backup) }
    catch { note += '，旧备份清理失败，请检查目录权限' }
  }
  return { ok: true, elevated: false, note }
}

export function changeVariable(file: string, name: string, value?: string): WriteResult {
  return writeConfig(file, bytes => {
    const text = updateManaged(configText(bytes), name, value)
    return text === null ? null : Buffer.from(text, 'utf8')
  })
}

export function listBackups(): BackupEntry[] {
  selections.clear()
  const results: BackupEntry[] = []
  for (const directory of new Set([backupDirectory(false), home])) {
    if (!fs.existsSync(directory)) continue
    for (const name of fs.readdirSync(directory)) {
      const target = backupTarget(name)
      if (!target) continue
      const path = join(directory, name)
      const inHome = directory === home
      try {
        const info = regularFile(path)
        if (!info) continue
        const file = inHome ? path : name
        selections.set(file, { path, target, info })
        results.push({ file, target: targetPath(target), inHome, size: info.size, createdAt: Math.round(info.mtimeMs) })
      } catch { /* 无效或已消失的文件不提供恢复入口。 */ }
    }
  }
  return results.sort((a, b) => b.createdAt - a.createdAt)
}

/** 只恢复本次列表签发且仍然匹配的备份。目标由已核对的文件名决定，不接收另一个写入路径。 */
export function restoreBackup(file: string): WriteResult {
  const selected = selections.get(file)
  if (!selected) throw new Error('请刷新备份列表后重新选择')
  if (selected.path !== join(home, basename(selected.path))) backupDirectory(false)
  const info = regularFile(selected.path)
  if (!info || !sameFile(selected.info, info)) throw new Error('备份已变更，请刷新后重新选择')
  const bytes = readFile(selected.path, info)
  const result = writeConfig(selected.target, () => bytes)
  selections.delete(file)
  return result
}

export function managedLocation(file: string): string {
  if (!file) return home
  if (selections.has(file)) return selections.get(file)!.path
  if (file !== targetPath(basename(file))) throw new Error('请选择配置文件或备份')
  regularFile(file)
  return file
}

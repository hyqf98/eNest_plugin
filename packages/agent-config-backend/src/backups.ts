/**
 * backups.ts — 写前快照：备份目录、备份 ID、列举与保留清理
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AgentBackupEntry, AgentAdapter } from './contracts'

const BACKUP_KEEP = 20
const backupIdPattern = /^\d{4}-\d{2}-\d{2}T\d{2}\.\d{2}\.\d{2}\.\d{3}Z(?:-[a-f0-9]{8})?$/
const newBackupId = () => `${new Date().toISOString().replace(/:/g, '.')}-${randomUUID().slice(0, 8)}`

export interface BackupFsDeps {
  existsSync(path: string): boolean
  readdirSync(path: string, options: { withFileTypes: true }): Array<{ isDirectory(): boolean; name: string }>
  readdirSync(path: string): string[]
  mkdirSync(path: string, options: { recursive: true }): void
  readFileSync(path: string): Buffer
  writeFileSync(path: string, data: Buffer): void
  rmSync(path: string, options: { recursive: true; force: true }): void
}

export function createBackupStore(
  appDataPath: string,
  fs: BackupFsDeps
) {
  const backupRoot = (): string => join(join(appDataPath, '..'), 'agent-config-backups')
  const backupDir = (app: string): string => join(backupRoot(), app)

  function listBackupIds(app: string): string[] {
    const dir = backupDir(app)
    if (!fs.existsSync(dir)) return []
    try {
      return fs.readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isDirectory() && backupIdPattern.test(e.name))
        .map(e => e.name)
        .sort()
        .reverse()
    } catch {
      return []
    }
  }

  /** 只保留最近 BACKUP_KEEP 份快照（按目录名时间倒序） */
  function pruneBackups(app: string): void {
    const ids = listBackupIds(app)
    for (const stale of ids.slice(BACKUP_KEEP)) {
      try { fs.rmSync(join(backupDir(app), stale), { recursive: true, force: true }) } catch { /* 忽略 */ }
    }
  }

  /** 创建快照目录并写入文件集；返回备份 ID */
  function createBackup(app: string, files: Array<{ name: string; data: Buffer }>): string {
    const backupId = newBackupId()
    const dir = join(backupDir(app), backupId)
    fs.mkdirSync(dir, { recursive: true })
    for (const file of files) fs.writeFileSync(join(dir, file.name), file.data)
    return backupId
  }

  function agentBackups(adapters: AgentAdapter[], _pluginId: string, app: string): AgentBackupEntry[] {
    const adapter = adapters.find(a => a.app === app)
    if (!adapter) throw new Error(`unknown app "${app}"`)
    const dir = backupDir(adapter.app)
    const ids = listBackupIds(adapter.app)
    return ids.map(id => {
      let files: string[] = []
      try { files = fs.readdirSync(join(dir, id)) } catch { /* 忽略 */ }
      return { id, app: adapter.app, createdAt: Date.parse(id.replace(/-[a-f0-9]{8}$/, '').replace(/T(\d{2})\.(\d{2})\.(\d{2})\./, 'T$1:$2:$3.')) || 0, files }
    })
  }

  return { backupRoot, backupDir, listBackupIds, pruneBackups, createBackup, agentBackups, newBackupId, backupIdPattern, BACKUP_KEEP }
}

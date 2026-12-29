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
  fs: BackupFsDeps,
  managedRoot?: string
) {
  const sharedRoot = join(appDataPath, '..', 'agent-config-backups')
  const backupRoot = (): string => managedRoot || sharedRoot
  const backupDir = (app: string): string => join(backupRoot(), app)

  /** 旧版两个插件共用的目录仅供列举与用户主动恢复，清理只处理本插件新写的快照。 */
  function locateBackup(app: string, id: string): string {
    const target = join(backupDir(app), id)
    return fs.existsSync(target) ? target : join(sharedRoot, app, id)
  }

  function listBackupIds(app: string, root = backupRoot()): string[] {
    const dir = join(root, app)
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
    const legacy = backupRoot() === sharedRoot ? [] : listBackupIds(adapter.app, sharedRoot)
    const ids = [...new Set([...listBackupIds(adapter.app), ...legacy])].sort().reverse()
    return ids.map(id => {
      let files: string[] = []
      try { files = fs.readdirSync(locateBackup(adapter.app, id)) } catch { /* 忽略 */ }
      return { id, app: adapter.app, createdAt: Date.parse(id.replace(/-[a-f0-9]{8}$/, '').replace(/T(\d{2})\.(\d{2})\.(\d{2})\./, 'T$1:$2:$3.')) || 0, files }
    })
  }

  return { backupRoot, backupDir, locateBackup, listBackupIds, pruneBackups, createBackup, agentBackups, newBackupId, backupIdPattern, BACKUP_KEEP }
}

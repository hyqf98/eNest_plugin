/** 插件私有内核的安装、选择、卸载与失败恢复。 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { assertDshPath, removeDshEntries } from '@backend/dshPaths'
import { join } from 'node:path'
import { emitDshEvent, getRuntimeScope, type PluginRuntimeScope } from '@backend/runtimeContext'
import { fetchRuntime } from '@backend/runtimeNetwork'
import { npmInstallRuntime } from '@backend/npmRuntime'
import {
  activeMarkerPath, clearActiveMarker, dataRuntimeRoot, DSH_PLUGIN_ID, dshDataDirs, ensureDshDirs, getActiveMarker,
  listInstalledRuntimes, resolveRuntimeSelection, runtimeIdentity, safeRuntimeVersion,
  setActiveMarker, validateRuntimeRoot, type DshRuntimeSelection, type ResolvedRuntime
} from '@backend/dshRuntimeStore'
import { createBackup, restoreBackup } from '@backend/dshProfileService'
import {
  probeDshRuntime, releaseManagedVersion, restartDshProcesses, snapshotDshProcesses, stopAllDshAndWait, withDshMaintenance
} from '@backend/dshRuntimeService'
import type { DshRemoteVersion, DshRuntimeVersion, DshWorkbenchEvent } from '@backend/contracts/dsh-workbench'

const NPM_REGISTRY = 'https://registry.npmjs.org/@deepseek-ai%2fdsh'
function emit(pluginId: string, event: DshWorkbenchEvent): void { emitDshEvent(pluginId, event) }
function errorMessage(error: unknown): string { return String((error as Error)?.message ?? error) }
function operationScope(pluginId: string): PluginRuntimeScope {
  const scope = getRuntimeScope(pluginId)
  if (!scope || !scope.isCurrent() || scope.signal.aborted) throw new Error('plugin runtime is closing')
  return scope
}
function assertCurrent(scope: PluginRuntimeScope): void {
  if (!scope.isCurrent() || scope.signal.aborted) throw new Error('plugin runtime is closing; DSH operation cancelled')
}
async function fetchTimed(url: string, signal?: AbortSignal): Promise<Response> {
  return fetchRuntime(url, { headers: { accept: 'application/vnd.github+json' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000) })
}
interface DownloadableVersion extends DshRemoteVersion { npmInstallable?: boolean }
export async function listRemoteVersions(pluginId: string, limit = 20): Promise<DownloadableVersion[]> {
  const signal = getRuntimeScope(pluginId)?.signal
  const json = async (url: string) => { const response = await fetchTimed(url, signal); if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json() }
  // 版本目录直接来自 npm registry 元数据；npm 本身保证平台原生依赖与镜像兼容。
  const meta = await json(NPM_REGISTRY).catch(error => { throw new Error(`DSH 版本列表获取失败（npm registry）: ${errorMessage(error)}`) }) as {
    'dist-tags'?: Record<string, string>; time?: Record<string, string>
  } | null
  if (!meta || typeof meta !== 'object' || !meta.time) throw new Error('DSH 版本列表响应格式错误')
  const tags = meta['dist-tags'] ?? {}
  const result = new Map<string, DownloadableVersion>()
  for (const [version, date] of Object.entries(meta.time)) {
    if (['created', 'modified'].includes(version)) continue
    try { safeRuntimeVersion(version) } catch { continue }
    result.set(version, { version, date, npmInstallable: true })
  }
  for (const [tag, version] of Object.entries(tags)) {
    const entry = result.get(version)
    if (entry) entry.distTag = tag
  }
  return [...result.values()]
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
    .slice(0, Math.max(1, Math.min(50, Number.isFinite(limit) ? Math.floor(limit) : 20)))
}
export async function installRuntimeVersion(pluginId: string, version: string): Promise<boolean> {
  safeRuntimeVersion(version)
  return withDshMaintenance(pluginId, async () => {
    const scope = operationScope(pluginId)
    const { runtimeDir } = ensureDshDirs('runtimeDir')
    const target = dataRuntimeRoot(version)
    if (existsSync(target)) { validateRuntimeRoot(target, version, true); return false }
    const work = mkdtempSync(join(runtimeDir, '.install-'))
    const staging = join(work, 'runtime')
    try {
      mkdirSync(staging)
      await npmInstallRuntime(pluginId, version, staging, scope)
      // npm 只产出 @deepseek-ai/dsh；补写 enest-dsh-runtime 守护清单（身份/依赖/平台）供 validateRuntimeRoot 校验。
      writeFileSync(join(staging, 'package.json'), JSON.stringify({
        name: 'enest-dsh-runtime', version, private: true,
        dependencies: { '@deepseek-ai/dsh': version },
        platform: process.platform, arch: process.arch
      }, null, 2) + '\n')
      emit(pluginId, { type: 'runtime-progress', phase: 'extract', detail: 'npm 安装完成，校验 runtime 布局' })
      validateRuntimeRoot(staging, version, true)
      assertCurrent(scope)
      // Same filesystem, atomic promotion. Never overwrite an active/partially installed version.
      if (existsSync(dataRuntimeRoot(version))) throw new Error(`版本 ${version} 安装目录已存在，请先检查或移除`)
      renameSync(staging, target)
      emit(pluginId, { type: 'runtime-progress', phase: 'installed', detail: version })
      return true
    } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
  })
}

export interface SwitchDshRuntimeInput extends DshRuntimeSelection { restart?: boolean }
export interface DshRuntimeChangeResult { backupId: string | null; application: 'stopped' | 'restarted'; message: string }
async function healthCheck(pluginId: string, runtime: ResolvedRuntime, scope: PluginRuntimeScope): Promise<void> {
  const work = mkdtempSync(join(ensureDshDirs('runtimeDir').runtimeDir, '.health-'))
  const home = join(work, 'home')
  try {
    assertCurrent(scope)
    mkdirSync(home, { mode: 0o700 })
    const actual = await probeDshRuntime(pluginId, runtime, home)
    if (runtime.version && actual !== runtime.version && !actual.split(/\s+/).some(part => part.replace(/^v/, '') === runtime.version)) {
      throw new Error(`健康检查版本不匹配（期望 ${runtime.version}，实际 ${actual}）`)
    }
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
function restoreMarker(previous: DshRuntimeSelection | null): void {
  if (previous) setActiveMarker(previous)
  else clearActiveMarker()
}
async function changeRuntime(pluginId: string, input: SwitchDshRuntimeInput, install: boolean): Promise<DshRuntimeChangeResult> {
  safeRuntimeVersion(input.version)
  if (!['data', 'bundled', 'system'].includes(input.source)) throw new Error('非法 runtime 来源')
  return withDshMaintenance(pluginId, async () => {
    const scope = operationScope(pluginId)
    const previous = getActiveMarker()
    const snapshot = snapshotDshProcesses(pluginId)
    const label = runtimeIdentity(input)
    emit(pluginId, { type: 'runtime-progress', phase: 'upgrade-start', detail: `目标 ${label}` })
    await stopAllDshAndWait(pluginId)
    assertCurrent(scope)
    const { dshHome } = dshDataDirs()
    const home = assertDshPath(dshHome)
    // 空白安装无需生成含空目录的备份。探测使用独立目录，探测失败时无需回写用户数据。
    const backupId = existsSync(home) && readdirSync(home).length
      ? createBackup('home', (`内核变更前快照 → ${label}`).slice(0, 120)) : null
    let installed = false
    let committed = false
    try {
      if (install) installed = await installRuntimeVersion(pluginId, input.version)
      const target = resolveRuntimeSelection(input)
      emit(pluginId, { type: 'runtime-progress', phase: 'health-check', detail: label })
      await healthCheck(pluginId, target, scope)
      assertCurrent(scope)
      setActiveMarker(input)
      committed = true
      if (input.restart) await restartDshProcesses(pluginId, snapshot)
      emit(pluginId, { type: 'runtime-progress', phase: 'activated', detail: label })
      emit(pluginId, { type: 'runtime-progress', phase: 'upgrade-done', detail: label })
      return { backupId, application: input.restart ? 'restarted' : 'stopped',
        message: input.restart ? '已切换内核并重新启动原进程，请查看进程状态。' : '内核检查通过，已切换。下次启动时生效。' }
    } catch (error) {
      const detail = errorMessage(error)
      emit(pluginId, { type: 'runtime-progress', phase: 'rollback', detail })
      const failures: string[] = []
      try {
        await stopAllDshAndWait(pluginId)
        if (committed) restoreMarker(previous)
        // 只有本次新增的版本可以撤销。用户提前下载的版本始终由用户自行管理。
        if (installed) removeManagedVersion(input.version)
        if (committed && input.restart && backupId) restoreBackup(backupId, 'home')
      } catch (rollbackError) { failures.push(errorMessage(rollbackError)) }
      emit(pluginId, { type: 'runtime-progress', phase: 'error', detail })
      const recovery = backupId ? `。已保留备份 ${backupId}` : ''
      if (failures.length) throw new Error(`切换内核失败，${detail}。回滚未完成，${failures.join('、')}${recovery}`)
      throw new Error(`切换内核失败，${detail}。进程已停止${recovery}`)
    }
  })
}
export async function switchDshRuntime(pluginId: string, input: SwitchDshRuntimeInput): Promise<DshRuntimeChangeResult> {
  return changeRuntime(pluginId, input, false)
}
export async function activateRuntimeVersion(pluginId: string, version: string): Promise<DshRuntimeChangeResult> {
  return switchDshRuntime(pluginId, { source: 'data', version })
}
export async function oneClickUpgrade(pluginId: string, version: string): Promise<DshRuntimeChangeResult> {
  return changeRuntime(pluginId, { version, source: 'data' }, true)
}
/** 仅卸载有 eNest 安装清单和对应软件包的本地版本。内置及系统安装不在可删除范围内。 */
function removeManagedVersion(version: string): void {
  const target = dataRuntimeRoot(version)
  validateRuntimeRoot(target, version, true)
  const marker = getActiveMarker()
  const targets = [target]
  if (marker?.source === 'data' && marker.version === version) targets.push(activeMarkerPath())
  const { runtimeDir } = dshDataDirs()
  removeDshEntries(runtimeDir, targets)
  // 目录仍有其他安装、标记或未知文件时由操作系统拒绝移除。
  try { rmdirSync(runtimeDir) } catch (error) {
    if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
  }
}

export async function removeRuntimeVersion(version: string, pluginId = DSH_PLUGIN_ID, expectedActive?: boolean) {
  safeRuntimeVersion(version)
  return withDshMaintenance(pluginId, async () => {
    const scope = operationScope(pluginId)
    validateRuntimeRoot(dataRuntimeRoot(version), version, true)
    const marker = getActiveMarker()
    const active = marker?.source === 'data' && marker.version === version
    // 用户确认后可能已经切换了版本，不能按过时的“本地内核”确认停止正在使用的进程。
    if (expectedActive !== undefined && expectedActive !== active) throw new Error('内核选择已变化，请刷新本地内核列表后重试')
    const cleared = await releaseManagedVersion(pluginId, version, active)
    assertCurrent(scope)
    removeManagedVersion(version)
    return cleared
  })
}
export function installedVersions(): DshRuntimeVersion[] { return listInstalledRuntimes() }
export function backupsDiskUsage(): { bytes: number; count: number } {
  const { backupDir } = dshDataDirs()
  if (!existsSync(backupDir)) return { bytes: 0, count: 0 }
  let bytes = 0
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) walk(path, depth + 1)
      else { try { bytes += statSync(path).size } catch { /* ignore inaccessible entries */ } }
    }
  }
  walk(backupDir, 0)
  return { bytes, count: readdirSync(backupDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).length }
}

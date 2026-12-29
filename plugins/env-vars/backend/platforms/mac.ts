/**
 * macOS 平台实现：
 * - process 范围直接读 process.env
 * - persistent 范围解析 ~/.zshenv / ~/.zprofile / ~/.zshrc / ~/.zlogin
 * - 写入目标文件由前端传入的 settings.macTarget 决定，写入前自动备份（保留最近 5 份）
 * - 受管块外的用户内容一字不动；原子写（临时文件 + rename）
 * - launchctl setenv/unsetenv 同步失败不阻断
 * - path 范围聚合 /etc/paths、/etc/paths.d/* 与当前 process PATH
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { exec } from '../exec'
import { parseShellFile } from '../parser'
import { changeVariable, readShellFile } from '../shellFiles'
import type { EnvVar, PathParts, PluginSettings, ScopeInfo, Snapshot, WriteResult } from '../types'

const TARGET_FILES = ['.zshenv', '.zprofile', '.zshrc', '.zlogin'] as const

export const MAC_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function defaultSettings(): PluginSettings {
  return { macTarget: 'zshenv', launchctlSync: false }
}

export function parseSettings(input: unknown): PluginSettings {
  if (input === undefined || input === null) return defaultSettings()
  if (typeof input !== 'object' || Array.isArray(input)) return defaultSettings()
  const raw = input as Record<string, unknown>
  const target = raw.macTarget
  return {
    macTarget: target === 'zprofile' || target === 'zshrc' ? target : 'zshenv',
    launchctlSync: raw.launchctlSync === true
  }
}

export function snapshot(): Snapshot {
  const vars: EnvVar[] = []
  for (const [name, value] of Object.entries(process.env)) {
    if (typeof value === 'string') vars.push({ name, value, scope: 'process' })
  }
  const persistent: EnvVar[] = []
  for (const file of TARGET_FILES) {
    const filePath = path.join(os.homedir(), file)
    const content = readShellFile(filePath)
    if (content === null) continue
    for (const entry of parseShellFile(content)) {
      persistent.push({
        name: entry.name, value: entry.value, scope: 'persistent',
        origin: filePath, line: entry.line, managed: entry.managed,
        exported: entry.exported, hasReference: entry.hasReference
      })
    }
  }
  const scopes: ScopeInfo[] = [
    { id: 'process', label: '当前进程', count: vars.length },
    { id: 'persistent', label: '持久化（shell 配置）', count: persistent.length },
    { id: 'path', label: 'PATH 来源', count: 0 }
  ]
  return { platform: process.platform, scopes, vars: vars.concat(persistent) }
}

async function writeVariable(name: string, settings: PluginSettings, value?: string): Promise<WriteResult> {
  const result = changeVariable('.' + settings.macTarget, name, value)
  if (result.ok && settings.launchctlSync) {
    try {
      await exec('/bin/launchctl', value === undefined ? ['unsetenv', name] : ['setenv', name, value])
    } catch {
      result.note += '，launchctl 同步失败'
    }
  }
  return result
}

export function setVar(name: string, value: string, settings: PluginSettings): Promise<WriteResult> {
  return writeVariable(name, settings, value)
}

export function deleteVar(name: string, settings: PluginSettings): Promise<WriteResult> {
  return writeVariable(name, settings)
}

export async function pathParts(): Promise<PathParts> {
  const entries = String(process.env.PATH ?? '').split(':').filter(Boolean)
  const sources: { file: string; entries: string[] }[] = []
  const readLines = (file: string): string[] => {
    try {
      return fs.readFileSync(file, 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'))
    } catch { return [] }
  }
  const pathsMain = readLines('/etc/paths')
  if (pathsMain.length) sources.push({ file: '/etc/paths', entries: pathsMain })
  let extra: string[] = []
  try { extra = fs.readdirSync('/etc/paths.d').sort() } catch { extra = [] }
  for (const name of extra) {
    const file = `/etc/paths.d/${name}`
    try {
      if (!fs.statSync(file).isFile()) continue
    } catch { continue }
    const items = readLines(file)
    if (items.length) sources.push({ file, entries: items })
  }
  return { entries, sources }
}

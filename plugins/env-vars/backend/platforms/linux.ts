/**
 * Linux 平台实现：
 * - process 范围直接读 process.env
 * - persistent 范围解析 ~/.profile 受管块（bash/zsh 登录 shell 通用）
 * - 写入目标固定 ~/.profile，写入前自动备份（保留最近 5 份）
 * - 受管块外的用户内容一字不动；原子写（临时文件 + rename）
 * - 无 launchctl 对应物：设置中 launchctlSync 恒为 false，macTarget 仅在 macOS 生效
 * - PATH 来源视图（/etc/paths 聚合）不适用，见 index.ts 的 pathParts 分发
 */
import * as os from 'node:os'
import * as path from 'node:path'

import { parseShellFile } from '../parser'
import { changeVariable, readShellFile } from '../shellFiles'
import type { EnvVar, PluginSettings, ScopeInfo, Snapshot, WriteResult } from '../types'

/** POSIX shell 变量名（与 macOS 实现同规则：字母/数字/下划线，字母或下划线开头）。 */
export const POSIX_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function defaultSettings(): PluginSettings {
  // Linux 写入目标固定 ~/.profile，无 launchctl 对应物。
  return { macTarget: 'zshenv', launchctlSync: false }
}

export function parseSettings(input: unknown): PluginSettings {
  // 设置项在 Linux 无可调内容：launchctlSync 恒 false，macTarget 由 macOS 分支自行解析。
  void input
  return defaultSettings()
}

function targetPath(): string {
  return path.join(os.homedir(), '.profile')
}

export function snapshot(): Snapshot {
  const vars: EnvVar[] = []
  for (const [name, value] of Object.entries(process.env)) {
    if (typeof value === 'string') vars.push({ name, value, scope: 'process' })
  }
  const persistent: EnvVar[] = []
  const filePath = targetPath()
  const content = readShellFile(filePath)
  if (content !== null) {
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
    { id: 'persistent', label: '持久化（~/.profile）', count: persistent.length }
  ]
  return { platform: process.platform, scopes, vars: vars.concat(persistent) }
}

export function setVar(name: string, value: string): WriteResult {
  return changeVariable('.profile', name, value)
}

export function deleteVar(name: string): WriteResult {
  return changeVariable('.profile', name)
}

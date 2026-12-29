/**
 * service.ts — agent-config 服务聚合工厂：组合适配器 / 合并 / 快照 / 会话 / 资产通道
 */
import { basename, dirname, join } from 'node:path'
import { realpathSync } from 'node:fs'
import { createSafeFiles } from './safeFiles'
import { adapterExtraRoots, createAgentAdapters, findAdapterIn, resolveAdapterEnv } from './adapters'
import { createBackupStore } from './backups'
import { createSessionsService } from './sessions'
import { createAssetsService } from './assets'
import { createLiveService, redactJson, redactText } from './live'
import { mergeMcpConfig, readMcpEntries, resolveMcpTarget } from './mcp'
import { mergeJsonConfig, mergeTomlConfig, mergeYamlConfig } from './merge'
import type { AgentAdapter, AgentAppStatus, AgentBackupEntry, AgentAssetInput, AgentConfigFormat, AgentDeleteAssetsResultPayload, AgentFileSnapshot, AgentListAssetsResult, AgentLiveKeyResult, AgentLiveResult, AgentMcpListResult, AgentMcpWriteInputPayload, AgentMcpWriteResultPayload, AgentReadResult, AgentSessionsDeleteResult, AgentSessionsListResult, AgentSessionsReadResult, AgentWriteAssetsResultPayload, AgentWriteInputPayload, AgentWriteResultPayload } from './contracts'
export type * from './contracts'
export { mergeJsonConfig, mergeTomlConfig, mergeYamlConfig, tomlValue } from './merge'

export interface AgentConfigOptions { homePath: string; appDataPath: string; pluginDataPath?: string }

export function createAgentConfigService(options: AgentConfigOptions) {
  const legacyBase = join(dirname(options.appDataPath), 'agent-config-backups')
  const backupBase = options.pluginDataPath ? join(options.pluginDataPath, 'backups') : legacyBase
  const logWarn = (category: string, message: string) => console.warn(`[${category}] ${message}`)
  const HOME = realpathSync(options.homePath)
  const adapterEnv = resolveAdapterEnv({ home: HOME })
  const desktopRoot = adapterEnv.desktopRoot
  // 环境变量可以把某个应用的配置指到用户目录之外（如 D 盘、外接盘），这些根目录一并放行
  const safe = createSafeFiles(options.homePath, backupBase, [legacyBase, desktopRoot, ...adapterExtraRoots(adapterEnv)])
  const { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } = safe
  const AGENT_ADAPTERS = createAgentAdapters(HOME, desktopRoot, { existsSync, readFileSync }, adapterEnv)
  const findAdapter = (app: string): AgentAdapter => findAdapterIn(AGENT_ADAPTERS, app)
  const backupStore = createBackupStore(options.appDataPath, { existsSync, readdirSync, mkdirSync, readFileSync, writeFileSync, rmSync }, backupBase)
  const { backupDir, locateBackup, pruneBackups, createBackup, newBackupId, backupIdPattern } = backupStore
  const sessions = createSessionsService({ existsSync, statSync, openSync, unlinkSync })
  const assets = createAssetsService({ existsSync, readdirSync, statSync, mkdirSync, readFileSync, writeFileSync, checked: safe.checked, assertTree: safe.assertTree })
  const live = createLiveService({ existsSync, readFileSync })
  const backupHooks = { newBackupId, backupDirOf: backupDir, pruneBackups }

  /** 按 changes 归属文件：写默认落 adapter 的主配置文件（configPaths[0]）；codex auth 用 "auth.json" 子键指定 */
  function resolveTarget(adapter: AgentAdapter, fileHint?: string): { path: string; format: AgentConfigFormat } {
    // 同名候选（如 opencode.json 与 opencode.jsonc）按已存在的那个落盘
    const candidates = adapter.configPaths.map((path, index) => ({ path, format: adapter.formats[index] }))
    if (!fileHint) {
      return candidates.find(item => existsSync(item.path)) ?? candidates[0]
    }
    const hits = candidates.filter(item => basename(item.path) === fileHint)
    const hit = hits.find(item => existsSync(item.path)) ?? hits[0]
    if (hit) return { path: hit.path, format: hit.format }
    throw new Error(`file "${fileHint}" not in whitelist for ${adapter.app}`)
  }

  function agentApps(allowedApps?: string[]): AgentAppStatus[] {
    return AGENT_ADAPTERS.filter(adapter => !allowedApps || allowedApps.includes(adapter.app)).map(adapter => ({
      app: adapter.app,
      name: adapter.name,
      configPaths: adapter.configPaths,
      installed: adapter.isInstalled ? adapter.isInstalled() : existsSync(adapter.configPaths[0]),
      active: adapter.isActive?.() ?? existsSync(adapter.configPaths[0]),
      present: adapter.configPaths.map(path => existsSync(path))
    }))
  }

  function agentRead(_pluginId: string, app: string): AgentReadResult {
    const adapter = findAdapter(app)
    const files: AgentFileSnapshot[] = adapter.configPaths.map((path, i) => {
      if (!existsSync(path)) return { path, content: '', parsed: null, exists: false }
      // 读到的内容先清掉密钥字段：auth.json、provider_config.json、settings.json 的 env 里都有明文密钥
      const raw = readFileSync(path, 'utf-8')
      const format = adapter.formats[i]
      let content = raw
      let parsed: unknown = null
      let redacted = false
      if (format === 'json') {
        try {
          const doc = JSON.parse(raw)
          const clean = redactJson(doc)
          parsed = clean.data
          redacted = clean.redacted
          if (redacted) content = JSON.stringify(parsed, null, 2)
        } catch {
          logWarn('agent-config', `Invalid JSON configuration: ${path}`)
          // 解析不了的 JSON 不回传原文：无法确认里面有没有密钥
          content = ''
          redacted = true
        }
      } else {
        const clean = redactText(raw, format)
        content = clean.data
        redacted = clean.redacted
      }
      return { path, content, parsed, exists: true, redacted }
    })
    return { app: adapter.app, files, active: adapter.isActive?.() ?? false, readAt: Date.now() }
  }

  /** 应用配置里现有的供应商（脱敏字段），供界面回显 */
  function agentLive(_pluginId: string, app: string): AgentLiveResult {
    return live.agentLive(findAdapter(app))
  }

  /** 编辑现有配置时按需回读该供应商的密钥；只由显式 live.key 调用返回，不进入列表 */
  function agentLiveKey(_pluginId: string, app: string, id: string): AgentLiveKeyResult {
    return live.agentLiveKey(findAdapter(app), id)
  }

  function agentWrite(_pluginId: string, input: AgentWriteInputPayload): AgentWriteResultPayload {
    const adapter = findAdapter(String(input?.app ?? ''))
    if (!input?.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) {
      throw new Error('changes required (top-level key map)')
    }
    if (input.confirmed !== true) throw new Error('请先确认写入配置')
    const { $file: fileHint, ...changes } = input.changes as Record<string, unknown> & { $file?: string }
    const target = resolveTarget(adapter, typeof fileHint === 'string' ? fileHint : undefined)
    if (Object.keys(changes).length === 0) throw new Error('changes is empty (nothing to merge)')
    const source = existsSync(target.path) ? readFileSync(target.path, 'utf-8') : ''
    const merged =
      target.format === 'json'
        ? mergeJsonConfig(source, changes)
        : target.format === 'toml'
          ? mergeTomlConfig(source, changes)
          : mergeYamlConfig(source, changes)
    if (Buffer.byteLength(merged) > 8 * 1024 * 1024) throw new Error('Merged configuration exceeds 8 MiB')
    // 写前快照（目录 id：ISO 时间戳，冒号替换为点，跨平台安全）
    const backupId = createBackup(adapter.app, adapter.configPaths.flatMap((path, index) => {
      if (!existsSync(path)) return []
      const name = index === 0 ? `main${extOf(path)}` : basename(path)
      return [{ name, data: readFileSync(path) }]
    }))
    // 落盘（先确保父目录存在——首写场景）
    mkdirSync(dirname(target.path), { recursive: true })
    writeFileSync(target.path, merged, 'utf-8')
    pruneBackups(adapter.app)
    return { ok: true, app: adapter.app, written: [target.path], backupId }
  }

  function extOf(path: string): string {
    const m = /\.[a-z]+$/.exec(path)
    return m ? m[0] : ''
  }

  /** 每个应用自己的 MCP 配置读取（密钥字段脱敏） */
  function agentMcpRead(_pluginId: string, app: string): AgentMcpListResult {
    return readMcpEntries(findAdapter(app), { existsSync, readFileSync })
  }

  /** 修改应用 MCP 配置：只动 put/remove 的条目，其余条目与密钥原样保留 */
  function agentMcpWrite(_pluginId: string, input: AgentMcpWriteInputPayload): AgentMcpWriteResultPayload {
    const adapter = findAdapter(String(input?.app ?? ''))
    if (input?.confirmed !== true) throw new Error('请先确认写入配置')
    const target = resolveMcpTarget(adapter, existsSync)
    if (!target) throw new Error('该应用暂不支持 MCP 配置')
    const source = existsSync(target.path) ? readFileSync(target.path, 'utf-8') : ''
    const merged = mergeMcpConfig(adapter, source, { put: input.put, remove: input.remove }, existsSync)
    if (Buffer.byteLength(merged) > 8 * 1024 * 1024) throw new Error('Merged configuration exceeds 8 MiB')
    const files: Array<{ name: string; data: Buffer }> = []
    const usedNames = new Set<string>()
    const addSnapshot = (path: string): void => {
      if (!existsSync(path)) return
      let name = adapter.configPaths[0] === path ? `main${extOf(path)}` : basename(path)
      if (usedNames.has(name)) name = `${name}.${files.length}`
      usedNames.add(name)
      files.push({ name, data: readFileSync(path) })
    }
    for (const path of adapter.configPaths) addSnapshot(path)
    if (!adapter.configPaths.includes(target.path)) addSnapshot(target.path)
    const backupId = createBackup(adapter.app, files)
    if (!existsSync(target.path) || source !== merged) {
      mkdirSync(dirname(target.path), { recursive: true })
      writeFileSync(target.path, merged, 'utf-8')
      pruneBackups(adapter.app)
    }
    return { ok: true, app: adapter.app, written: [target.path], backupId }
  }

  function agentRestore(_pluginId: string, input: { app: string; id: string; confirmed?: boolean }): boolean {
    const adapter = findAdapter(String(input?.app ?? ''))
    if (input.confirmed !== true) throw new Error('Restore requires confirmation')
    const id = String(input?.id ?? '')
    if (!backupIdPattern.test(id)) throw new Error('invalid backup id')
    const dir = locateBackup(adapter.app, id)
    if (!existsSync(dir)) throw new Error(`backup not found: ${id}`)
    const targets: Array<{ target: string; name: string; data: Buffer; previous: Buffer | undefined }> = []
    const usedNames = new Set<string>()
    for (const [index, target] of adapter.configPaths.entries()) {
      const name = index === 0 ? `main${extOf(target)}` : basename(target)
      const source = join(dir, name)
      if (!existsSync(source)) continue
      usedNames.add(name)
      safe.checked(target)
      targets.push({ target, name, data: readFileSync(source), previous: existsSync(target) ? readFileSync(target) : undefined })
    }
    // MCP 写入可能落在 configPaths 之外（pi/minimax 的 mcp.json、zcode 的 cli/config.json）
    const mcpTarget = resolveMcpTarget(adapter, existsSync)
    if (mcpTarget && !adapter.configPaths.includes(mcpTarget.path)) {
      let name = basename(mcpTarget.path)
      if (usedNames.has(name)) name = `${name}.${usedNames.size}`
      const source = join(dir, name)
      if (existsSync(source)) {
        safe.checked(mcpTarget.path)
        targets.push({ target: mcpTarget.path, name, data: readFileSync(source), previous: existsSync(mcpTarget.path) ? readFileSync(mcpTarget.path) : undefined })
      }
    }
    if (!targets.length) throw new Error('backup contains no whitelisted files')
    // Validate/read every source and target and complete the safety snapshot before any restore.
    const safetyDir = join(backupDir(adapter.app), newBackupId())
    mkdirSync(safetyDir, { recursive: true })
    for (const target of targets) if (target.previous) writeFileSync(join(safetyDir, target.name), target.previous)
    for (const target of targets) {
      mkdirSync(dirname(target.target), { recursive: true })
      writeFileSync(target.target, target.data)
    }
    pruneBackups(adapter.app)
    return true
  }

  // —— 会话日志通道（agent.sessions.list / sessions.read / sessions.delete）——
  // 语义移植自 cc-switch session_usage_*（Claude ~/.claude/projects/**/*.jsonl、
  // Codex ~/.codex/sessions/**、Gemini ~/.gemini/tmp/**、OpenCode/ Pi / OpenClaw 各自
  // 会话目录）：只列出/读取/删除白名单目录下的 jsonl/json 文件；删除仅移除选中
  // 会话文件，完整校验后才落盘，且由 worker 先取得宿主原生确认。
  const { agentSessionsList, agentSessionsRead, agentSessionsDelete } = sessions

  // —— 资产文件通道（agent.listAssets / agent.writeAssets / agent.deleteAssets）——
  // 面向「向 AI CLI 应用数据目录安装资产文件」的通用受控通道（如 Codex 桌面宠物包）。
  // 边界：只进入 adapter 声明的 assetRoot + assetSubdirs 一级子目录；相对路径拒绝
  // 绝对路径 / ../ 逃逸 / 反斜杠 / 编码分隔符 / 隐藏段；命中 configPaths 一律拒绝
  // （配置文件只能走最小侵入合并）。写入/删除由插件后端请求宿主原生确认；
  // confirmed 仅为服务内部前置条件。backend.node 是完整信任，不是操作系统沙箱。

  return {
    agentApps,
    agentRead,
    agentLive,
    agentLiveKey,
    agentWrite,
    agentMcpRead,
    agentMcpWrite,
    agentBackups: (pluginId: string, app: string) => backupStore.agentBackups(AGENT_ADAPTERS, pluginId, app),
    agentRestore,
    agentSessionsList: (pluginId: string, app: string) => agentSessionsList(pluginId, app, findAdapter),
    agentSessionsRead: (pluginId: string, input: Parameters<typeof agentSessionsRead>[1]) => agentSessionsRead(pluginId, input, findAdapter),
    agentSessionsDelete: (pluginId: string, input: Parameters<typeof agentSessionsDelete>[1]) => agentSessionsDelete(pluginId, input, findAdapter),
    agentListAssets: (pluginId: string, input: { app: string; path?: string }) => assets.agentListAssets(pluginId, input, findAdapter),
    agentWriteAssets: (pluginId: string, input: { app: string; assets: AgentAssetInput[]; confirmed?: boolean }) => assets.agentWriteAssets(pluginId, input, findAdapter, backupHooks),
    agentDeleteAssets: (pluginId: string, input: { app: string; paths: string[]; confirmed?: boolean }) => assets.agentDeleteAssets(pluginId, input, findAdapter),
    validateAssetPaths: (app: string, paths: string[]) => assets.validateAssetPaths(app, paths, findAdapter),
    writeStagedAssets: (app: string, assetsInput: Array<{ path: string; data: Buffer }>, confirmed: boolean) => assets.writeStagedAssets(app, assetsInput, confirmed, findAdapter, backupHooks),
    resolveAssetTarget: (app: string, rel: string, forList?: boolean) => {
      const adapter = findAdapter(app)
      return assets.resolveAssetTarget(adapter, rel, forList)
    },
    adapters: AGENT_ADAPTERS
  } as {
    agentApps(allowedApps?: string[]): AgentAppStatus[]
    agentRead(pluginId: string, app: string): AgentReadResult
    agentLive(pluginId: string, app: string): AgentLiveResult
    agentLiveKey(pluginId: string, app: string, id: string): AgentLiveKeyResult
    agentWrite(pluginId: string, input: AgentWriteInputPayload): AgentWriteResultPayload
    agentMcpRead(pluginId: string, app: string): AgentMcpListResult
    agentMcpWrite(pluginId: string, input: AgentMcpWriteInputPayload): AgentMcpWriteResultPayload
    agentBackups(pluginId: string, app: string): import('./contracts').AgentBackupEntry[]
    agentRestore(pluginId: string, input: { app: string; id: string; confirmed?: boolean }): boolean
    agentSessionsList(pluginId: string, app: string): AgentSessionsListResult[]
    agentSessionsRead(pluginId: string, input: { app: string; file: string; maxBytes?: number; fromEnd?: boolean }): AgentSessionsReadResult
    agentSessionsDelete(pluginId: string, input: { app: string; files: string[]; confirmed?: boolean }): AgentSessionsDeleteResult
    agentListAssets(pluginId: string, input: { app: string; path?: string }): AgentListAssetsResult
    agentWriteAssets(pluginId: string, input: { app: string; assets: import('./contracts').AgentAssetInput[]; confirmed?: boolean }): AgentWriteAssetsResultPayload
    agentDeleteAssets(pluginId: string, input: { app: string; paths: string[]; confirmed?: boolean }): AgentDeleteAssetsResultPayload
    validateAssetPaths(app: string, paths: string[]): void
    writeStagedAssets(app: string, assets: Array<{ path: string; data: Buffer }>, confirmed: boolean): AgentWriteAssetsResultPayload
    resolveAssetTarget(app: string, rel: string, forList?: boolean): { abs: string; root: string }
    adapters: AgentAdapter[]
  }
}

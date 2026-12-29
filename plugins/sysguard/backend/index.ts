/**
 * 任务管理器后端入口：接收宿主消息，把方法名分发到采样、历史、写操作，并把采样帧推给页面。
 * 信任边界：页面传来的参数一律当作不可信输入校验；会改动系统的操作只认宿主的原生确认，
 * 页面传来的 confirmed 之类的字段不起作用。
 */
import { join } from 'node:path'
import {
  beginShutdown,
  confirmWithUser,
  currentScope,
  initializeRuntime,
  installSignalHandlers,
  isClosing,
  onShutdown,
  parentPort,
  postEvent,
  receiveHostResponse,
  storageGet,
  storageSet,
} from './runtime.ts'
import { ActionError, guardKill, guarded } from './actions.ts'
import { Sampler } from './sampler.ts'
import { HistoryRecorder, DEFAULT_HISTORY_CONFIG } from './history/recorder.ts'
import { HistoryStore, bucketize, type HistoryFrame } from './history/store.ts'
import { createCollector } from './platforms/index.ts'
import { stopCommands } from './platforms/shared.ts'
import { EVENTS, METHODS, sampleInterval } from '../src/shared/contracts.ts'
import type { ActionResult } from '../src/shared/contracts.ts'

const port = parentPort()
let ready: Promise<void> | undefined
let collector: ReturnType<typeof createCollector> | null = null
let sampler: Sampler | null = null
let recorder: HistoryRecorder | null = null
let store: HistoryStore | null = null

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  const message = data as Record<string, unknown>
  if (message.type === 'init') {
    try { initializeRuntime(message as never); ready = bootstrap() }
    catch (error) { port.postMessage({ id: 0, ok: false, error: errorText(error) }) }
    return
  }
  if (message.type === 'host.response') { receiveHostResponse(message as never); return }
  if (message.type === 'shutdown') { void beginShutdown(); return }
  if (!Number.isSafeInteger(message.id)) return
  if (typeof message.method !== 'string') {
    port.postMessage({ id: message.id, ok: false, error: 'invalid backend method' })
    return
  }
  void handleRequest(message.id as number, message.method, message.args)
})

installSignalHandlers()
onShutdown(async () => {
  // 先停采样再落最后一帧，关闭期间不再起新的系统命令
  sampler?.stop()
  stopCommands()
  await recorder?.flush()
})

/** 初始化：建平台实现、历史存储、采样器。历史开关与保留设置从插件存储里读 */
async function bootstrap(): Promise<void> {
  const scope = currentScope()
  collector = createCollector()
  const legacy = join(scope.context.appDataPath, 'sysguard', 'history')
  const managed = scope.context.pluginDataPath
  store = managed ? new HistoryStore(join(managed, 'history'), legacy) : new HistoryStore(legacy)
  recorder = new HistoryRecorder(store)
  sampler = new Sampler(collector, {
    emit: frame => {
      recorder?.onFrame(frame)
      postEvent(EVENTS.frame, frame)
    },
  })
  // 托盘快照不推送事件、不写历史，可与配置读取并行。连续采样仍需等用户的历史设置生效。
  const saved = await readHistoryConfig().catch(() => ({}))
  if (scope.isCurrent()) recorder.configure(saved)
}

async function readHistoryConfig(): Promise<Partial<{ enabled: boolean; keepDays: number; maxBytes: number }>> {
  // 宿主回复慢时不等它，3 秒后按默认配置启动；之后用户改设置会再同步
  const value = await Promise.race([
    storageGetSafe('history.config'),
    new Promise<null>(resolve => { const timer = setTimeout(() => resolve(null), 3_000); timer.unref?.() }),
  ])
  if (!value || typeof value !== 'object') return {}
  const record = value as Record<string, unknown>
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : DEFAULT_HISTORY_CONFIG.enabled,
    keepDays: clampNumber(record.keepDays, 1, 365, DEFAULT_HISTORY_CONFIG.keepDays),
    maxBytes: clampNumber(record.maxBytesMB, 20, 2048, DEFAULT_HISTORY_CONFIG.maxBytes / 1048576) * 1048576,
  }
}

async function handleRequest(id: number, method: string, rawArgs: unknown): Promise<void> {
  try {
    if (isClosing()) throw new Error('后端正在关闭')
    const scope = currentScope()
    if (method !== METHODS.sampleOverview || !sampler) await ready
    if (!scope.isCurrent()) return
    const args = Array.isArray(rawArgs) ? rawArgs : []
    const data = await dispatch(method, args)
    // 请求处理期间实例可能已被替换，旧结果不能交给新实例
    if (!scope.isCurrent()) return
    port.postMessage({ id, ok: true, data })
  } catch (error) {
    if (isClosing()) return
    port.postMessage({ id, ok: false, error: errorText(error) })
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}

/** 把写操作的结果统一成页面好处理的形状：取消不是失败 */
function actionResult(error: unknown): ActionResult {
  if (error instanceof ActionError) {
    if (error.code === 'cancelled') return { ok: false, cancelled: true, message: error.message }
    return { ok: false, message: error.message }
  }
  return { ok: false, message: errorText(error) }
}

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  const platform = collector
  const activeSampler = sampler
  const history = recorder
  const historyStore = store
  if (!platform || !activeSampler || !history || !historyStore) throw new Error('后端尚未就绪')
  switch (method) {
    case METHODS.hello:
      return {
        platform: platform.platform,
        elevated: await platform.isElevated(),
        canDisconnect: platform.canDisconnect,
        history: history.configValue(),
      }

    /* ---------------- 采样 ---------------- */
    case METHODS.sampleStart:
      activeSampler.start(sampleInterval(args[0]))
      return true
    case METHODS.sampleStop:
      activeSampler.stop()
      return true
    case METHODS.sampleOverview:
      return activeSampler.overview()
    case METHODS.sampleOnce:
      await activeSampler.tickNow()
      return true
    case METHODS.sampleHidden: {
      activeSampler.setHidden(args[0] === true)
      return true
    }
    case METHODS.sampleProcessesWanted: {
      activeSampler.setProcessesWanted(args[0] === true)
      return true
    }

    /* ---------------- 按需读取 ---------------- */
    case METHODS.servicesList:
      return platform.readServices()
    case METHODS.startupList:
      return platform.readStartupItems()
    case METHODS.connectionsList:
      return platform.readConnections()
    case METHODS.hardware:
      return platform.readHardware()

    /* ---------------- 写操作 ---------------- */
    case METHODS.processKill: {
      const pid = requirePid(args[0])
      const signal = requireSignal(args[1])
      const result = await runAction(() => guardKill({
        host: { confirm: confirmWithUser },
        pid,
        signal,
        describe: () => platform.readProcess(pid),
        kill: (target, sig) => platform.killProcess(target, sig),
      }))
      // 结束之后立刻补一帧，表格不用等下一个采样周期
      if (result.ok) void activeSampler.tickNow()
      return result
    }
    case METHODS.serviceAction: {
      const id = requireIdentifier(args[0], '服务名')
      const action = requireChoice(args[1], ['start', 'stop', 'restart'] as const, '服务操作')
      const label = { start: '启动', stop: '停止', restart: '重新启动' }[action]
      return runAction(() => guarded({
        host: { confirm: confirmWithUser },
        title: `${label}服务`,
        message: `即将${label}服务「${id}」`,
        detail: '系统服务被改动后可能影响依赖它的功能。',
        run: () => platform.serviceAction(id, action),
      }))
    }
    case METHODS.serviceStartKind: {
      const id = requireIdentifier(args[0], '服务名')
      const kind = requireChoice(args[1], ['auto', 'manual', 'disabled'] as const, '启动类型')
      const label = { auto: '自动', manual: '手动', disabled: '禁用' }[kind]
      return runAction(() => guarded({
        host: { confirm: confirmWithUser },
        title: '修改服务启动类型',
        message: `把服务「${id}」的启动类型改为「${label}」`,
        detail: '禁用的服务在系统重启后不会自动运行。',
        run: () => platform.setServiceStartKind(id, kind),
      }))
    }
    case METHODS.startupEnable: {
      const id = requireIdentifier(args[0], '启动项')
      const enabled = args[1] === true
      return runAction(() => guarded({
        host: { confirm: confirmWithUser },
        title: enabled ? '启用启动项' : '禁用启动项',
        message: `${enabled ? '启用' : '禁用'}启动项「${id}」`,
        detail: '改动在下次登录后生效。',
        run: () => platform.setStartupEnabled(id, enabled),
      }))
    }
    case METHODS.startupRemove: {
      const id = requireIdentifier(args[0], '启动项')
      return runAction(() => guarded({
        host: { confirm: confirmWithUser },
        title: '删除启动项',
        message: `删除启动项「${id}」`,
        detail: '启动项的配置文件会被删除，这个操作无法撤销。',
        run: () => platform.removeStartupItem(id),
      }))
    }
    case METHODS.connectionDisconnect: {
      const token = requireText(args[0], '连接标识')
      if (!platform.canDisconnect) {
        return { ok: false, message: '此平台不支持断开单个网络连接' }
      }
      return runAction(() => guarded({
        host: { confirm: confirmWithUser },
        title: '断开连接',
        message: '断开这条网络连接',
        detail: '对应的程序可能重新建立连接。',
        run: () => platform.disconnect(token),
      }))
    }
    case METHODS.fileLocks:
      return platform.findFileLocks(requirePath(args[0]))

    /* ---------------- 历史 ---------------- */
    case METHODS.historyRanges:
      return historyStore.range()
    case METHODS.historyConfig: {
      if (args[0] && typeof args[0] === 'object') {
        const input = args[0] as Record<string, unknown>
        const next: Partial<{ enabled: boolean; keepDays: number; maxBytes: number }> = {}
        if (typeof input.enabled === 'boolean') next.enabled = input.enabled
        if (input.keepDays != null) next.keepDays = clampNumber(input.keepDays, 1, 365, history.configValue().keepDays)
        if (input.maxBytesMB != null) next.maxBytes = clampNumber(input.maxBytesMB, 20, 2048, history.configValue().maxBytes / 1048576) * 1048576
        history.configure(next)
        await writeHistoryConfig(history.configValue())
        // 保留策略收紧后立刻清一次
        if (next.keepDays != null || next.maxBytes != null) {
          await historyStore.prune(next.keepDays ?? history.configValue().keepDays, next.maxBytes ?? history.configValue().maxBytes)
        }
      }
      return history.configValue()
    }
    case METHODS.historySeries: {
      const from = requireTimestamp(args[0], '起始时间')
      const to = requireTimestamp(args[1], '结束时间')
      const points = clampNumber(args[2], 30, 720, 180)
      const frames: HistoryFrame[] = []
      await historyStore.read(from, to, frame => { frames.push(frame) })
      return { series: bucketize(frames, points), frameCount: frames.length }
    }
    case METHODS.historyMoment: {
      // 取离指定时刻最近的一帧
      const at = requireTimestamp(args[0], '时间')
      const frames: HistoryFrame[] = []
      await historyStore.read(at - 60_000, at + 60_000, frame => { frames.push(frame) })
      if (!frames.length) return null
      frames.sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))
      const nearest = frames[0]
      return { at: nearest.at, top: nearest.top, distanceMs: Math.abs(nearest.at - at) }
    }
    case METHODS.historyLegacy:
      return historyStore.legacyAvailable(history.configValue())
    case METHODS.historyImport: {
      const directory = await historyStore.legacyAvailable(history.configValue())
      if (!directory || !await confirmWithUser('导入旧版历史', '将旧版性能记录复制到当前插件？仅导入尚未记录的日期，按当前保留规则清理。', directory)) return false
      return historyStore.importHistory(history.configValue())
    }
    case METHODS.historyClear:
      await historyStore.clear()
      return true

    default:
      throw new Error(`未知后端方法：${method}`)
  }
}

async function runAction(run: () => Promise<void>): Promise<ActionResult> {
  try {
    await run()
    return { ok: true }
  } catch (error) {
    return actionResult(error)
  }
}

/* ---------------- 参数校验：页面传来的都是不可信输入 ---------------- */

function requirePid(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error('进程号无效')
  return value as number
}

function requireSignal(value: unknown): 'TERM' | 'KILL' | 'INT' {
  return requireChoice(value, ['TERM', 'KILL', 'INT'] as const, '信号')
}

function requireIdentifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:\-]{0,255}$/.test(value)) throw new Error(`${label}无效`)
  return value
}

function requireChoice<T extends string>(value: unknown, choices: readonly T[], label: string): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) throw new Error(`${label}无效`)
  return value as T
}

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value || value.length > 2048) throw new Error(`${label}无效`)
  return value
}

function requireTimestamp(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${label}无效`)
  return value as number
}

function requirePath(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\0\r\n]/.test(value)) throw new Error('路径无效')
  return value
}

/** 读插件存储，失败时返回 null，不让历史配置读取挡住后端启动 */
async function storageGetSafe(key: string): Promise<unknown> {
  try {
    return await storageGet(key)
  } catch {
    return null
  }
}

async function writeHistoryConfig(config: { enabled: boolean; keepDays: number; maxBytes: number }): Promise<void> {
  try {
    await storageSet('history.config', { enabled: config.enabled, keepDays: config.keepDays, maxBytesMB: Math.round(config.maxBytes / 1048576) })
  } catch {
    // 设置写不进去时本次仍然生效，只是重启后会回到默认值
  }
}

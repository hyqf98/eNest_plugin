/**
 * 写操作的公共安全步骤，三个平台共用。
 * 每个会改动系统的操作都走同一条路：原生确认 → 需要时系统授权 → 复核目标身份 → 执行。
 * 页面传来的 confirmed 一律不认，确认只来自宿主的原生对话框。
 */
import type { RawProcess } from '../src/shared/contracts.ts'

export interface HostBridge {
  /** 宿主原生确认框，用户点「取消」时返回 false */
  confirm(title: string, message: string, detail: string): Promise<boolean>
}

export class ActionError extends Error {
  constructor(message: string, readonly code: 'cancelled' | 'unsafe' | 'failed') {
    super(message)
  }
}

/** 一次写操作前后的完整流程 */
export async function guarded(options: {
  host: HostBridge
  /** 给用户看的确认内容 */
  title: string
  message: string
  detail: string
  /** 执行前复核目标还是原来那个，返回 false 表示目标已变化，放弃执行 */
  revalidate?: () => Promise<boolean> | boolean
  /** 是否需要管理员权限；不传或返回 false 就以当前身份执行 */
  elevate?: boolean
  run: (elevate: boolean) => Promise<void>
}): Promise<void> {
  const confirmed = await options.host.confirm(options.title, options.message, options.detail)
  if (!confirmed) throw new ActionError('已取消', 'cancelled')
  if (options.revalidate && !(await options.revalidate())) {
    throw new ActionError('目标已变化，请刷新后重新选择', 'unsafe')
  }
  try {
    await options.run(options.elevate === true)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // 系统授权框里点了取消，各平台的报错文案不同，但都带「取消」或用户中止的字样
    if (/cancel|取消|user canceled|-128|1223/i.test(message)) throw new ActionError('已取消授权', 'cancelled')
    throw new ActionError(message, 'failed')
  }
}

/**
 * 结束进程前的身份复核。进程号会被系统重复使用：确认框弹出期间目标可能已退出，
 * 同一个号码被别的进程占用。所以确认前后各读一次身份串，不一致就放弃。
 * 另外拒绝结束 1 号进程、自己、自己的父进程和整个后端进程组。
 */
export async function guardKill(options: {
  host: HostBridge
  pid: number
  signal: 'TERM' | 'KILL' | 'INT'
  /** 当前读到的进程信息，取不到表示进程已不存在 */
  describe: () => Promise<RawProcess | null>
  kill: (pid: number, signal: 'TERM' | 'KILL' | 'INT') => Promise<void>
}): Promise<void> {
  const { pid, signal } = options
  if (!Number.isInteger(pid) || pid <= 1) throw new ActionError('拒绝结束系统关键进程', 'unsafe')
  if (pid === process.pid || pid === process.ppid) throw new ActionError('拒绝结束 eNest 自身的进程', 'unsafe')
  const before = await options.describe()
  if (!before) throw new ActionError('进程已不存在', 'unsafe')
  const confirmed = await options.host.confirm(
    `结束进程 ${pid}？`,
    `即将结束「${before.name}」（进程号 ${pid}）`,
    `身份：${before.identity}\n信号：${signal}\n进程未保存的数据可能丢失。`,
  )
  if (!confirmed) throw new ActionError('已取消', 'cancelled')
  const after = await options.describe()
  // 进程在确认期间退出、号码被复用，身份串就会变
  if (!after || after.identity !== before.identity) {
    throw new ActionError('进程已变化，没有执行结束。请刷新后重新选择', 'unsafe')
  }
  await options.kill(pid, signal)
}

/**
 * 把参数安全地拼进 shell 命令。只允许单引号包裹的字面量，
 * 参数里出现单引号时用标准方法转义，不经过任何解释器展开。
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** 服务名、启动项标识只允许安全字符，从源头挡住拼进管理员命令的注入 */
export function assertSafeIdentifier(value: string, label: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:\-]{0,255}$/.test(value)) {
    throw new ActionError(`${label}包含不支持的字符`, 'unsafe')
  }
  return value
}

/** 绝对路径校验：必须以 / 开头，不含空字节和换行 */
export function assertSafePath(value: string, label: string): string {
  if (!value.startsWith('/') || /[\0\r\n]/.test(value)) {
    throw new ActionError(`${label}不是有效的绝对路径`, 'unsafe')
  }
  return value
}

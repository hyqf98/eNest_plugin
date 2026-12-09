/**
 * 页面与后端的调用层。视图不直接碰 window.enest.backend。
 * 后端崩溃时经 backend.event 里的 backend.exit 得知，调用方据此提示重启插件。
 */
import { EVENTS, METHODS, type ActionResult } from '../shared/contracts'

interface BackendApi {
  call<T>(method: string, args?: unknown[], options?: { timeoutMs?: number }): Promise<T>
  stop?(): Promise<unknown>
}

interface EnestWindow extends Window {
  enest?: { backend?: BackendApi; on?: (event: string, handler: (payload: unknown) => void) => () => void; off?: (event: string, handler: (payload: unknown) => void) => () => void }
  zapi?: { backend?: BackendApi }
  backend?: BackendApi
}

/** 写操作要等用户在系统授权框里输密码，超时给 5 分钟；其他请求 30 秒 */
const ACTION_TIMEOUT_MS = 300_000

export class BackendUnavailable extends Error {
  constructor() {
    super('任务管理器需要 eNest 宿主后端支持')
  }
}

function hostWindow(): EnestWindow {
  return window as unknown as EnestWindow
}

function api(): BackendApi {
  const host = hostWindow()
  const backend = host.enest?.backend ?? host.zapi?.backend ?? host.backend
  if (!backend?.call) throw new BackendUnavailable()
  return backend
}

export async function call<T>(method: string, args: unknown[] = [], timeoutMs?: number): Promise<T> {
  return api().call<T>(method, args, timeoutMs ? { timeoutMs } : undefined)
}

/** 写操作统一走这里，超时放长，因为要等系统授权框 */
export function act(method: string, args: unknown[] = []): Promise<ActionResult> {
  return call<ActionResult>(method, args, ACTION_TIMEOUT_MS)
}

/** 订阅采样帧 */
export function onFrame(handler: (frame: unknown) => void): () => void {
  const host = hostWindow()
  if (typeof host.enest?.on !== 'function') return () => undefined
  const listener = (payload: unknown) => {
    const message = payload as { event?: string; data?: unknown } | null
    if (message?.event === EVENTS.frame) handler(message.data)
  }
  host.enest.on('backend.event', listener)
  return () => host.enest?.off?.('backend.event', listener)
}

/** 后端异常退出 */
export function onBackendExit(handler: () => void): () => void {
  const host = hostWindow()
  if (typeof host.enest?.on !== 'function') return () => undefined
  const listener = (payload: unknown) => {
    const message = payload as { event?: string } | null
    if (message?.event === 'backend.exit') handler()
  }
  host.enest.on('backend.event', listener)
  return () => host.enest?.off?.('backend.event', listener)
}

export const backendMethods = METHODS

/**
 * hosts-manager 后端入口：接收宿主消息，分发到读取与授权写入。
 * 信任边界：页面传来的内容一律当作不可信输入校验；写入系统文件只认宿主的原生确认，
 * 页面传来的 confirmed 之类的字段不起作用。确认必须排在授权之前——宿主在后台调用时
 * 会拒绝弹确认框，这样后台调用就到不了系统密码框那一步。
 */
import { beginShutdown, confirmWithUser, currentScope, initializeRuntime, isClosing, parentPort, receiveHostResponse } from './runtime.ts'
import { hostsPath, isElevated, readHosts, requireContent } from './hostsFile.ts'
import { writeToHosts, type WriteResult } from './writer.ts'

const port = parentPort()

/* ---------------- 读取 ---------------- */

async function snapshot(): Promise<unknown> {
  const path = hostsPath()
  let content: string | null = null
  let readError: string | null = null
  try {
    content = await readHosts(path)
  } catch (error) {
    readError = errorText(error)
  }
  return { platform: process.platform, path, content, readError, elevated: isElevated() }
}

async function readSystem(): Promise<unknown> {
  const path = hostsPath()
  return { path, content: await readHosts(path) }
}

/* ---------------- 写入 ---------------- */

/** 「系统当前」的直接保存：把页面上的任意一段内容原样写进系统 hosts。 */
async function saveSystem(rawContent: unknown, expected: unknown): Promise<WriteResult & { stale?: boolean }> {
  const content = requireContent(rawContent)
  const scope = currentScope()
  const confirmed = await confirmWithUser('写入系统 hosts 文件', '把当前编辑的内容写进系统 hosts 文件。', `文件：${hostsPath()}`)
  if (!confirmed) return { ok: false, cancelled: true, message: '已取消' }
  if (!scope.isCurrent()) return { ok: false, message: '插件实例已变化' }
  if (typeof expected !== 'string' || await readHosts(hostsPath()) !== expected) {
    return { ok: false, stale: true, message: '系统内容已变化，请重新核对并确认写入。' }
  }
  if (!scope.isCurrent()) return { ok: false, message: '插件实例已变化' }
  return writeToHosts(content)
}

/** 切换环境：把「环境 + 公共」拼好的内容写进系统 hosts。 */
async function apply(rawContent: unknown, expected: unknown): Promise<WriteResult & { stale?: boolean }> {
  const content = requireContent(rawContent)
  const scope = currentScope()
  const confirmed = await confirmWithUser('切换 hosts 环境', '把所选环境的内容写入系统 hosts 文件，整个文件会被替换。', `文件：${hostsPath()}`)
  if (!confirmed) return { ok: false, cancelled: true, message: '已取消' }
  if (!scope.isCurrent()) return { ok: false, message: '插件实例已变化' }
  if (typeof expected !== 'string' || await readHosts(hostsPath()) !== expected) {
    return { ok: false, stale: true, message: '系统内容已变化，请重新核对并确认写入。' }
  }
  if (!scope.isCurrent()) return { ok: false, message: '插件实例已变化' }
  return writeToHosts(content)
}

/* ---------------- 分发 ---------------- */

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  switch (method) {
    case 'snapshot': return snapshot()
    case 'readSystem': return readSystem()
    case 'saveSystem': return saveSystem(args[0], args[1])
    case 'apply': return apply(args[0], args[1])
    default: throw new Error(`未知后端方法：${method}`)
  }
}

async function handleRequest(id: number, method: string, rawArgs: unknown): Promise<void> {
  try {
    if (isClosing()) throw new Error('后端正在关闭')
    const scope = currentScope()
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

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  const message = data as Record<string, unknown>
  if (message.type === 'init') {
    try { initializeRuntime(message) } catch (error) { port.postMessage({ id: 0, ok: false, error: errorText(error) }) }
    return
  }
  if (message.type === 'host.response') { receiveHostResponse(message as never); return }
  if (message.type === 'shutdown') { beginShutdown(); return }
  if (!Number.isSafeInteger(message.id)) return
  if (typeof message.method !== 'string') {
    port.postMessage({ id: message.id, ok: false, error: 'invalid backend method' })
    return
  }
  void handleRequest(message.id as number, message.method, message.args)
})

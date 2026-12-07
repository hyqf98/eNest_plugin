/**
 * log.js — 插件向宿主上报运行日志的统一入口。
 *
 * 为什么放在 kit：50 个插件各自写一套判空与容错太容易做错，且旧宿主没有 enest.log。
 * 这里把三件事一次性处理掉：桥不存在时静默跳过、写入失败不影响业务、消息超长自动截断。
 *
 * 用法：
 *   import { logInfo, logWarn, logError, logDebug } from '@enest/plugin-kit/log'
 *   logWarn('sync', '3 个文件被跳过：只读')
 *
 * 分类名（source）最长 64 字符，正文最长 16 KiB，超出被宿主截断；这里先截一次，
 * 免得多余的数据穿过桥。宿主按调用者填插件归属，插件不能冒充别的来源。
 */

/** 宿主契约里的正文上限；提前截断，避免把超长内容送过 IPC。 */
const MAX_SOURCE = 64
const MAX_MESSAGE = 16 * 1024

/** 取日志桥；旧宿主返回 undefined，调用方据此跳过。 */
function bridge() {
  try {
    const host = globalThis.enest ?? globalThis.zapi
    return host?.log?.write ? host.log : undefined
  } catch { return undefined }
}

/**
 * 上报一条日志。永远不抛错、永远不返回被拒绝的 promise：
 * 日志失败不得影响业务，调用方不必 catch。
 */
export function log(level, source, message) {
  try {
    const api = bridge()
    if (!api) return Promise.resolve(false)
    const text = typeof message === 'string' ? message : String(message ?? '')
    return Promise.resolve(api.write({
      level,
      source: String(source || 'log').slice(0, MAX_SOURCE),
      message: text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…[截断]` : text
    })).then(() => true, () => false)
  } catch { return Promise.resolve(false) }
}

export const logDebug = (source, message) => log('debug', source, message)
export const logInfo = (source, message) => log('info', source, message)
export const logWarn = (source, message) => log('warn', source, message)
export const logError = (source, message) => log('error', source, message)

/**
 * 把错误对象转成一行可读文本。异常里常带堆栈，日志里只要第一行加简短位置即可。
 * 与上面的 log* 配合：logError('sync', `失败：${errorText(err)}`)
 */
export function errorText(error) {
  if (error instanceof Error) return error.message || error.name || 'Error'
  if (typeof error === 'string') return error
  try { return String(error) } catch { return 'unknown error' }
}

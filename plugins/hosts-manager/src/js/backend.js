/**
 * backend.js —— backend.call 的包装。
 * window.__preview（截图环境）或后端接口不可用时切到演示模式，返回写死的演示数据，
 * 界面保持完整可见。写系统文件的调用传较长超时：系统密码框可能等人很久。
 */

import { demo } from './demo.js'

const api = () => window.enest || window.zapi

export function demoMode() {
  return Boolean(window.__preview) || !api()?.backend?.call
}

async function call(method, args = [], options) {
  if (demoMode()) {
    const handler = demo[method]
    if (typeof handler === 'function') return handler(...args)
    throw new Error(`演示模式不支持 ${method}`)
  }
  const host = api()
  if (!host?.backend?.call) throw new Error('后端接口不可用，请更新 eNest 壳子后重试')
  return host.backend.call(method, args, options)
}

/** 写入要等用户输密码，给 5 分钟；超时会让宿主终止后端，所以不能沿用默认的 30 秒 */
const WRITE_TIMEOUT = { timeoutMs: 300_000 }

export const backend = {
  snapshot: () => call('snapshot'),
  readSystem: () => call('readSystem'),
  saveSystem: (content, expected) => call('saveSystem', [content, expected], WRITE_TIMEOUT),
  apply: (content, expected) => call('apply', [content, expected], WRITE_TIMEOUT),
}

/**
 * host.js — 后端调用适配：错误翻译、mw() 统一入口与 callBackend
 * 宿主引用由 bridge.js 提供，UI 通道不反向依赖本模块。
 * 错误约定：
 *  - backend.call 缺失       → HOST_LAG
 *  - 宿主拒绝本次本机后端调用 → PERM
 *  - 其余失败原样 reject Error；err.original 保留宿主原文
 */
import { host } from './bridge.js'
import { toast } from './system.js'

const MSG = {
  hostLag: '请使用 eNest 0.0.1 或更新版本并更新中间件插件，本机后端需要重新构建',
  perm: '本机后端调用失败：请重新打开插件后重试'
}

export function wrapError(e, fallback = '宿主调用失败') {
  if (e instanceof Error) return e
  return new Error(String(e?.message ?? e ?? fallback))
}

export function translateMwError(e) {
  const raw = String(e?.message ?? e ?? '')
  let err
  if (e?.code === 'permission-denied' || /permission denied/i.test(raw)) {
    err = new Error(MSG.perm)
    err.code = 'PERM'
  } else if (/unknown method/i.test(raw)) {
    err = new Error(MSG.hostLag)
    err.code = 'HOST_LAG'
  } else {
    err = wrapError(e)
  }
  err.original = raw
  return err
}

/* —— 插件私有 workbench 统一入口 —— */

export async function mw(action, input = {}, options = {}) {
  try {
    const runtime = host()?.backend
    if (typeof runtime?.call !== 'function') throw Object.assign(new Error(MSG.hostLag), { code: 'HOST_LAG' })
    const timeoutMs = options.timeoutMs ?? (action === 'test' || action === 'session.close' ? 15000 : 30000)
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 86400000) throw new Error('后端超时必须为 250ms 至 24h')
    return await runtime.call('workbench', [{ action, input }], { timeoutMs })
  } catch (error) {
    const translated = translateMwError(error)
    if (action !== 'kinds.list') {
      if (translated.code === 'PERM') void toast(translated.message, 'error')
      if (translated.code === 'HOST_LAG') void toast(translated.message, 'warn')
    }
    throw translated
  }
}

export function callBackend(method, args, options) {
  const runtime = host()?.backend
  if (!runtime?.call) throw Object.assign(new Error(MSG.hostLag), { code: 'HOST_LAG' })
  return runtime.call(method, args, options)
}

/* —— 键约定 —— */

export const sessionKeyOf = (connId) => `mw:${connId}`
export const sessionInfoKey = (connId) => `mw:session:${connId}`

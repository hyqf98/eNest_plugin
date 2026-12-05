/**
 * common.js — 宿主能力检测与错误文本，不持有宿主实例
 */
export function errMessage(e) {
  return String((e && e.message) || e || '未知错误')
}

export function missing(name) {
  return new Error('功能未就绪')
}

export function has(fn) {
  return typeof fn === 'function'
}

export function isAuthError(e) {
  const low = errMessage(e).toLowerCase()
  return (
    low.includes('permission denied') ||
    low.includes('authentication') ||
    low.includes('password secret required') ||
    low.includes('private key not found') ||
    low.includes('ssh_auth_sock')
  )
}

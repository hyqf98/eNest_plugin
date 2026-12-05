/**
 * host-ui.js — 宿主通知、窗口标题、剪贴板与事件订阅
 */
import { has, missing } from './common.js'

export function createHostUi(api) {
  function toast(message, type) {
    try {
      const t = api?.ui?.toast || api?.toast
      if (t) {
        const r = t.call(api.ui || api, { message: String(message), type: type || 'info' })
        if (r && typeof r.catch === 'function') r.catch(() => {})
        return
      }
    } catch (_) { /* host toast optional */ }
  }

  async function notify(payload) {
    if (!has(api?.notify)) return false
    try {
      return await api.notify(payload)
    } catch {
      return false
    }
  }

  async function setTitle(t) {
    try {
      const f = api?.ui?.setTitle || api?.setTitle
      if (has(f)) await f.call(api.ui || api, t)
    } catch (_) { /* optional */ }
  }

  async function copyText(text) {
    if (!has(api?.clipboard?.writeText)) throw missing('clipboard.writeText')
    return api.clipboard.writeText(String(text))
  }

  function on(event, cb) {
    if (!has(api?.on)) return () => {}
    api.on(event, cb)
    return () => {
      try { api.off && api.off(event, cb) } catch (_) { /* ignore */ }
    }
  }

  return { toast, notify, setTitle, copyText, on }
}

/**
 * system.js — 宿主 UI 与系统通道：toast / notify / clipboard / 模式 / 窗口 / 生命周期订阅 / 事件流 / 主题
 * toast 宿主不可用时回落本地 #local-toast（index.html 挂载点默认 hidden）。
 */
import { host } from './bridge.js'

function localToast(message, type = 'info') {
  const root = document.getElementById('local-toast')
  if (!root) return
  // index.html 的挂载点默认带 hidden（占位不占屏）。这条回落只在宿主 ui.toast
  // 不可用时才会走到，若不在这里揭开，纸面样式的本地提示永远看不见。
  root.hidden = false
  const item = document.createElement('div')
  item.className = 'toast-item ' + (type === 'success' ? 'ok' : type === 'error' || type === 'warn' ? 'err' : '')
  item.textContent = String(message ?? '').slice(0, 200)
  root.appendChild(item)
  setTimeout(() => {
    item.remove()
    if (!root.childElementCount) root.hidden = true
  }, 3200)
}

/** 'info'|'success'|'warn'|'error'；宿主 toast 不可用时回落本地 #local-toast */
export async function toast(message, type = 'info') {
  try {
    await host()?.ui?.toast?.({ message: String(message ?? ''), type })
  } catch {
    localToast(message, type)
  }
}

export async function notify(title, body) {
  try {
    return (await host()?.notify?.({ title, body })) === true
  } catch {
    return false
  }
}

export async function copy(text) {
  try {
    if (await host().clipboard.writeText(String(text ?? '')) === false) throw new Error('剪贴板未写入')
    return true
  } catch (error) {
    localToast(`复制失败：${error?.message || '剪贴板不可用'}`, 'error')
    return false
  }
}

/* —— 事件订阅 —— */

function subscribe(event, cb) {
  const h = host()
  if (!h || typeof h.on !== 'function' || typeof cb !== 'function') return () => {}
  const listener = message => { if (message?.event === event) cb(message.data) }
  let unsubscribe
  try {
    unsubscribe = h.on('backend.event', listener)
  } catch {
    return () => {}
  }
  return () => {
    try {
      if (typeof unsubscribe === 'function') unsubscribe()
      else h.off?.('backend.event', listener)
    } catch { /* ignore */ }
  }
}

/** tail/监听数据流：payload { sessionKey, tailId, message } */
export const onMwData = (cb) => subscribe('mw.data', cb)
export const onMwError = (cb) => subscribe('mw.error', cb)

/* —— 模式 / 生命周期 / 窗口 —— */

export async function mode() {
  try {
    return (await host()?.getLaunchMode?.()) === 'quick' ? 'quick' : 'shell'
  } catch {
    return 'shell'
  }
}

export function onModeChange(cb) {
  const h = host()
  if (typeof h?.onModeChange !== 'function') return () => {}
  try {
    return h.onModeChange(cb) || (() => {})
  } catch {
    return () => {}
  }
}

export async function openInShell() {
  try {
    return (await host()?.ui?.openInShell?.()) === true
  } catch {
    return false
  }
}

export async function setTitle(text) {
  try {
    await (host()?.ui?.setTitle?.(text) ?? host()?.setTitle?.(text))
    return true
  } catch {
    return false
  }
}

export function onEnter(cb) {
  const h = host()
  if (typeof h?.onEnter !== 'function') return () => {}
  try {
    return h.onEnter(cb) || (() => {})
  } catch {
    return () => {}
  }
}

export function onBeforeClose(cb) {
  const h = host()
  if (typeof h?.onBeforeClose !== 'function') return () => {}
  try {
    return h.onBeforeClose(cb) || (() => {})
  } catch {
    return () => {}
  }
}

export function onDestroy(cb) {
  const h = host()
  if (typeof h?.onDestroy !== 'function') return () => {}
  try {
    return h.onDestroy(cb) || (() => {})
  } catch {
    return () => {}
  }
}

/* —— 主题：theme.getTokens + onThemeChange → 写 :root（themeAware 注入后的双保险） —— */

export async function applyTheme() {
  const apply = (tokens, modeValue) => {
    if (tokens && typeof tokens === 'object') {
      const root = document.documentElement
      for (const [k, v] of Object.entries(tokens)) {
        if (k.startsWith('--') && typeof v === 'string' && v) root.style.setProperty(k, v)
      }
    }
    if (modeValue === 'light' || modeValue === 'dark') {
      document.documentElement.dataset.theme = modeValue
      document.documentElement.dataset.scheme = modeValue
    }
  }
  try {
    const h = host()
    const res = await (h?.theme?.getTokens?.() ?? h?.ui?.getThemeTokens?.())
    if (res) apply(res.tokens || res, res.mode)
  } catch { /* 兜底 token 已在 main.css :root */ }
  try {
    host()?.ui?.onThemeChange?.((ev) => apply(ev?.tokens, ev?.mode))
  } catch { /* ignore */ }
}

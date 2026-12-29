import { createDialog } from '@enest/plugin-kit/workbench'
import './style.css'

const maxInputBytes = 65536
const encoder = new TextEncoder()
const themeNames = ['--bg', '--surface', '--surface-2', '--text', '--text-2', '--border', '--border-strong', '--accent', '--accent-contrast', '--danger', '--appearance-control-radius']

function themeSnapshot() {
  const style = getComputedStyle(document.body)
  const tokens = Object.fromEntries(themeNames.map(name => [name, style.getPropertyValue(name).trim().slice(0, 96)]))
  const scheme = style.colorScheme
  // 扩展只能收到已有主题端口传来的角色名称，图片由扩展包自己提供。
  const { theme, runner } = document.documentElement.dataset
  return {
    tokens,
    dark: scheme === 'dark' || scheme !== 'light' && theme === 'dark',
    runner: runner === 'courier' ? 'courier' : 'sprout'
  }
}

export async function openExtensionView({ call, extensionId, viewId, viewType = 'view', title, invoke, onClose }) {
  if (typeof call !== 'function') throw new Error('无效的扩展页面上下文')
  const grant = await call('extensions.view.open', [{ id: extensionId, viewId, type: viewType }])
  const release = () => call('extensions.view.close', [{ token: grant.token }])
  try {
    const url = new URL(grant.url)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || !Array.isArray(grant.actions) || typeof grant.token !== 'string') throw new Error('扩展页面地址或能力无效')
    const abort = new AbortController(), actions = new Set(grant.actions), pending = new Set()
    const settings = viewType === 'settings'
    let port, themeObserver, resizeFrame, contentHeight
    const sheet = createDialog({ title: title || grant.title || '驱动视图', className: settings ? 'driver-market driver-settings' : 'driver-market', onClose: () => {
      abort.abort(); port?.close(); themeObserver?.disconnect(); cancelAnimationFrame(resizeFrame); void release().catch(error => console.warn('无法撤销扩展视图', error)); onClose?.()
    } })
    const frame = document.createElement('iframe')
    frame.className = settings ? 'dm-view dm-settings-view' : 'dm-view'; frame.title = title || grant.title || '驱动视图'; frame.sandbox = 'allow-scripts'; frame.referrerPolicy = 'no-referrer'
    let loadCount = 0
    frame.addEventListener('load', () => {
      if (abort.signal.aborted) return
      if (++loadCount > 1) { sheet.close(); return }
      const channel = new MessageChannel(); port = channel.port1
      port.onmessage = async ({ data }) => {
        if (abort.signal.aborted || !data) return
        if (settings && data.type === 'layout') {
          if (!Number.isSafeInteger(data.contentHeight) || data.contentHeight <= 0) return
          const height = Math.min(640, Math.max(96, data.contentHeight))
          if (height === contentHeight) return
          contentHeight = height
          resizeFrame ??= requestAnimationFrame(() => { resizeFrame = undefined; frame.style.setProperty('--dm-content-height', `${contentHeight}px`) })
          return
        }
        if (!Number.isSafeInteger(data.id) || data.id <= 0 || pending.has(data.id)) return
        const respond = result => { if (!abort.signal.aborted) port.postMessage({ id: data.id, ...result }) }
        if (!actions.has(data.action) || !invoke || pending.size >= 8) { respond({ error: '扩展视图无权执行该操作或请求过多' }); return }
        pending.add(data.id)
        try {
          const input = data.input ?? {}
          if (Object.getPrototypeOf(input) !== Object.prototype || encoder.encode(JSON.stringify(input)).byteLength > maxInputBytes) throw new Error('扩展请求格式无效或超过 64 KiB')
          const value = await invoke(data.action, input, { token: grant.token, signal: abort.signal })
          respond({ value })
        } catch (error) { respond({ error: String(error?.message || error).slice(0, 512) }) }
        finally { pending.delete(data.id) }
      }
      frame.contentWindow.postMessage({ type: 'enest.extension.view.v1', theme: themeSnapshot() }, '*', [channel.port2])
      const root = document.documentElement
      themeObserver = new MutationObserver(changes => {
        if (!abort.signal.aborted && changes.some(change => change.oldValue !== root.getAttribute(change.attributeName))) port.postMessage({ type: 'theme', theme: themeSnapshot() })
      })
      themeObserver.observe(root, { attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style', 'data-theme', 'data-scheme', 'data-color-scheme', 'data-paper', 'data-runner'] })
    })
    frame.src = url.href; sheet.body.append(frame)
    return sheet
  } catch (error) { await release().catch(() => {}); throw error }
}

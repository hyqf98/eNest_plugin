/**
 * mode-mirror.js — 为只使用布局的消费方镜像启动模式，并保持宿主订阅与页面退出清理成对。
 */
import { launchMode } from './runtime.js'

export function bindModeMirror(hostMirror) {
  const mirrorLaunchMode = next => {
    const mode = launchMode(next)
    if (mode) document.documentElement.dataset.mode = mode
  }
  const offMirrorMode = hostMirror?.onModeChange?.(mirrorLaunchMode)
  const offMirrorEnter = hostMirror?.onEnter?.(event => mirrorLaunchMode(event?.mode))
  mirrorLaunchMode(hostMirror?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode') || 'shell')
  let mirrorDisposed = false
  let offMirrorDestroy
  const disposeModeMirror = () => {
    if (mirrorDisposed) return
    mirrorDisposed = true
    offMirrorMode?.()
    offMirrorEnter?.()
    offMirrorDestroy?.()
    window.removeEventListener('pagehide', disposeModeMirror)
  }
  offMirrorDestroy = hostMirror?.onDestroy?.(disposeModeMirror)
  window.addEventListener('pagehide', disposeModeMirror, { once: true })

  return disposeModeMirror
}

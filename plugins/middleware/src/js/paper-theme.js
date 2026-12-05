/**
 * paper-theme.js — 纸面主题：挂载 / 监听 / 归一化 store.ui.paper，并透出 PAPER_OPTIONS 供设置页使用
 */
import { PAPER_OPTIONS } from '@enest/plugin-kit/paper-settings'

export { PAPER_OPTIONS }

export function normalizePaper(value) {
  return PAPER_OPTIONS.some((option) => option.id === value) ? value : 'auto'
}

/** 宿主 data-theme 优先，其次系统偏好。 */
export function resolvePaper(paper) {
  if (paper !== 'auto') return paper
  const host = document.documentElement.dataset.theme || document.documentElement.dataset.scheme
  if (host === 'dark') return 'dark'
  if (host === 'light') return 'paper'
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper'
}

/** 应用主题到 <html> 与 .app；返回实际生效的主题 ID。 */
export function applyPaper(paper) {
  const resolved = resolvePaper(paper)
  const root = document.documentElement
  const app = document.getElementById('app')
  for (const surface of app ? [root, app] : [root]) {
    if (surface.dataset.paper !== resolved) surface.dataset.paper = resolved
    if (surface.dataset.paperPref !== paper) surface.dataset.paperPref = paper
  }
  return resolved
}

/** <html> 先应用主题，.app 可在渲染后补挂。 */
export function mountPaper(getPref) {
  applyPaper(normalizePaper(getPref()))
  const appObserver = new MutationObserver(() => applyPaper(normalizePaper(getPref())))
  appObserver.observe(document.getElementById('root'), { childList: true })
  return appObserver
}

/** 订阅系统明暗 + 宿主 data-theme/scheme 翻转（仅 auto 偏好需要重解析）。 */
export function watchPaperChanges(getPref) {
  const reapply = () => { applyPaper(normalizePaper(getPref())) }
  const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
  scheme?.addEventListener?.('change', reapply)
  const observer = new MutationObserver(reapply)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme'] })
  return () => {
    scheme?.removeEventListener?.('change', reapply)
    observer.disconnect()
  }
}

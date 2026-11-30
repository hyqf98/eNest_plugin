/**
 * 工作台主题。保留已有 paper 偏好键与主题 ID，自动模式跟随外部明暗。
 * 把解析结果写到 <html data-paper> 与 .app[data-paper]（CSS 令牌桥双挂点），
 * 并按偏好选择 eNest 或系统明暗。纸面偏好持久化由调用方经 state.ui.paper 完成。
 */

import { getFollowShellTheme } from './api.js'
import { PAPER_OPTIONS } from '@enest/plugin-kit/paper-settings'

export { PAPER_OPTIONS }

export function normalizePaper(value) {
  return PAPER_OPTIONS.some((option) => option.id === value) ? value : 'auto'
}

export function resolvePaper(paper) {
  if (paper !== 'auto') return paper
  if (getFollowShellTheme()) {
    const host = document.documentElement.dataset.theme || document.documentElement.dataset.scheme
    if (host === 'dark') return 'dark'
    if (host === 'light') return 'paper'
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'paper'
}

/** 应用纸面到 <html> 与 .app；返回实际生效的纸面 id。 */
export function applyPaper(paper) {
  const resolved = resolvePaper(paper)
  const root = document.documentElement
  const changed = root.dataset.paper !== resolved
  const app = document.getElementById('app')
  for (const surface of app ? [root, app] : [root]) {
    if (surface.dataset.paper !== resolved) surface.dataset.paper = resolved
    if (surface.dataset.paperPref !== paper) surface.dataset.paperPref = paper
  }
  if (changed) document.dispatchEvent(new CustomEvent('database-workbench-theme', { detail: { paper: resolved } }))
  return resolved
}

/** 挂载入口：<html> 先落属性（首帧即有纸面），.app 由 React 渲染后 observer 补挂。 */
export function mountPaper(getPref) {
  applyPaper(normalizePaper(getPref()))
  const rootObserver = new MutationObserver(() => applyPaper(normalizePaper(getPref())))
  rootObserver.observe(document.getElementById('root'), { childList: true })
  return rootObserver
}

/** 订阅系统明暗 + 宿主 data-theme/scheme 翻转（仅 auto 偏好需要重解析）。 */
export function watchPaperChanges(paper) {
  const reapply = () => { if ((paper() ?? 'auto') === 'auto') applyPaper('auto') }
  const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
  scheme?.addEventListener?.('change', reapply)
  const observer = new MutationObserver(reapply)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme'] })
  return () => {
    scheme?.removeEventListener?.('change', reapply)
    observer.disconnect()
  }
}

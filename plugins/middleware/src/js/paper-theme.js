/**
 * paper-theme.js — 界面主题：glass（默认样式的历史存储名）+ 纸面系列，挂载 / 监听 / 归一化 store.ui.paper
 */
import { PAPER_OPTIONS } from '@enest/plugin-kit/paper-settings'

const GLASS_OPTION = Object.freeze({ id: 'glass', label: '默认', desc: '跟随宿主明暗，使用蓝色标记当前选择' })
export const THEME_OPTIONS = Object.freeze([GLASS_OPTION, ...PAPER_OPTIONS.filter(option => option.id !== 'auto')])

export function normalizePaper(value) {
  return THEME_OPTIONS.some((option) => option.id === value) ? value : 'glass'
}

/** glass 不落 data-paper，由 css/glass.css 接管；其余纸面照常落属性。 */
export function resolvePaper(paper) {
  return paper === 'glass' ? '' : paper
}

/** 应用主题到 <html> 与 .app；返回实际生效的主题 ID（glass 返回空串）。 */
export function applyPaper(paper) {
  const resolved = resolvePaper(paper)
  const root = document.documentElement
  const app = document.getElementById('app')
  for (const surface of app ? [root, app] : [root]) {
    if ((surface.dataset.paper ?? '') !== resolved) {
      if (resolved) surface.dataset.paper = resolved
      else delete surface.dataset.paper
    }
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

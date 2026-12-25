/**
 * paper-theme.js — 纸感手绘主题（与 database 插件同构，移植自 ai-canvas/src/js/theme.mjs）。
 * paper 偏好：glass | paper | cream | dark | board。glass 是默认工作台，
 * 不写 data-paper，由 css/glass.css 接管；其余纸面把结果写到 <html data-paper> 与 .app[data-paper]。
 * 偏好持久化走 state.ui.paper（'ssh.ui' 键）。
 */

export const PAPER_CHOICES = [
  { id: 'glass', label: '默认', desc: '跟随系统明暗，使用蓝色标记当前选择' },
  { id: 'paper', label: '白纸', desc: '白底与雾灰侧栏，石板蓝强调色' },
  { id: 'cream', label: '米黄', desc: '象牙白底与沙色侧栏，栗棕强调色' },
  { id: 'dark', label: '深色', desc: '石墨灰底，浅蓝强调色' },
  { id: 'board', label: '黑板', desc: '深绿底，鼠尾草绿强调色' }
]

export function normalizePaper(value) {
  return PAPER_CHOICES.some((option) => option.id === value) ? value : 'glass'
}

/** 把 glass 归一为「无纸面」：不写 data-paper，使用默认工作台样式；其余纸面照常落属性。 */
export function resolvePaper(paper) {
  return paper === 'glass' ? '' : paper
}

/**
 * 应用纸面到 <html> 与 .app；返回实际生效的纸面 id。
 * 值没有变化时不重写属性、不重发事件：term.js 观察 <html data-paper> 后会让 xterm 重排，
 * xterm 改自身 class 又会唤醒 mountPaper 的观察者；同值重写会把这两边接成一个死循环。
 */
export function applyPaper(paper) {
  const resolved = resolvePaper(paper)
  const root = document.documentElement
  const previous = root.dataset.paper ?? ''
  const changed = previous !== resolved || root.dataset.paperPref !== paper
  if (changed) {
    if (resolved) root.dataset.paper = resolved
    else delete root.dataset.paper
    root.dataset.paperPref = paper
  }
  let appsChanged = false
  for (const app of document.querySelectorAll('.app')) {
    if ((app.dataset.paper ?? '') === resolved && app.dataset.paperPref === paper) continue
    if (resolved) app.dataset.paper = resolved
    else delete app.dataset.paper
    app.dataset.paperPref = paper
    appsChanged = true
  }
  if (changed || appsChanged) {
    // 终端/xterm 观察器与设置页复用既有事件通道重取 CSS 变量
    document.dispatchEvent(new CustomEvent('ssh-paper-theme', { detail: { paper: resolved } }))
  }
  return resolved
}

/** 挂载入口：<html> 先落属性（首帧即有纸面），.app 由渲染后 observer 补挂。 */
export function mountPaper(getPref) {
  applyPaper(normalizePaper(getPref()))
  const rootObserver = new MutationObserver(() => applyPaper(normalizePaper(getPref())))
  rootObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  return rootObserver
}

/** 订阅系统明暗 + 宿主 data-theme/scheme 翻转；主题值固定，监听只为兼容旧偏好写法。 */
export function watchPaperChanges(paper) {
  const reapply = () => applyPaper(normalizePaper(paper()))
  const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
  scheme?.addEventListener?.('change', reapply)
  const observer = new MutationObserver(reapply)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme'] })
  return () => {
    scheme?.removeEventListener?.('change', reapply)
    observer.disconnect()
  }
}

/**
 * mode.js — 启动模式切换（shell | quick）：写 body[data-mode]、同步标签 surface 与侧栏宽度
 * 从 workbench.js 隔离出来，便于下一轮 IDE 壳子改造时替换布局实现，不动 boot 编排。
 * body[data-mode=quick] 由 main.css 用来收窄树 / 隐藏 .write。
 */
import { setMode as setTabsMode } from '@mw/tabs.js'
import { applyTreeWidth } from '@mw/tree.js'

let mode = 'shell'

export const currentMode = () => mode

export function applyMode(nextMode) {
  mode = nextMode === 'quick' ? 'quick' : 'shell'
  document.body.dataset.mode = mode // main.css 按 body[data-mode=quick] 收窄树/隐藏 .write
  setTabsMode(mode)
  applyTreeWidth(mode)
}

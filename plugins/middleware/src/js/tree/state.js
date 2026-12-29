/**
 * state.js — 左侧导航的模块级共享可变状态（tree/ 子模块之间唯一的数据总线）
 * navigationMode：'shell' | 'quick'，由 applyTreeWidth 写入；其余为紧凑抽屉与搜索框状态。
 * 用一个对象承载引用，保证拆分后各子模块读写的是同一份状态（等价于原单文件里的模块级 let）。
 */
export const nav = {
  navigationMode: 'shell',
  searchText: '',
  drawerOpen: false,
  drawerTrigger: null,
  navigationCleanup: null,
  resizeBound: false
}

export const MIN_TREE_WIDTH = 192
export const MAX_TREE_WIDTH = 398
export const DEFAULT_TREE_WIDTH = 220
export const clampTreeWidth = width => Math.min(MAX_TREE_WIDTH, Math.max(MIN_TREE_WIDTH, Math.round(width)))

export const isHome = () => !!document.querySelector('.mw-connection-home:not([hidden])')
export const isCompact = () => nav.navigationMode === 'quick' || window.innerWidth < 720 || isHome()

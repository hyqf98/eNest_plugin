/**
 * tree.js — 左侧连接导航出口（保留为真实文件：workbench.js / App.jsx / tabs.js / connections.js 从此处导入）
 * 实现拆在 ./tree/：state（共享状态）/ navigation（状态机）/ render（树渲染）/ menu（右键菜单与删除流程）/ resize（拖宽）/ compact（轨道按钮与抽屉事件）。
 * 下一轮 IDE 壳子改造时，替换 render.js 与 compact.js 即可换掉导航实现，不动对外导出。
 */
export { renderTree } from './tree/render.js'
export { showConnectionMenu } from './tree/menu.js'
export { applyTreeWidth } from './tree/resize.js'
export { initializeNavigation, closeNavigation, disposeNavigation, focusConnectionNavigation } from './tree/compact.js'

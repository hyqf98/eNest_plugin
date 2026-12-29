/**
 * components.js — 共享组件聚合出口（页面与工作台统一从 @mw/components.js 导入）
 * 实现按职责拆在 ./components/：el / dom / format / badges / tables / dialogs / json。
 * 本文件只做 re-export，禁止在此处写逻辑。
 */
export { escapeHtml, el, loadingBar, runner } from './components/dom.js'
export { fieldRow, helpDisclosure, searchField, overviewNotes, emptyState, gate, capTitle, closeContextMenu, showContextMenu } from './components/dom.js'
export { fmt, fmtMetricValue } from './components/format.js'
export { envChip, chip, healthChip, lagBar } from './components/badges.js'
export { simpleGrid, columnsFromSpec, sparkline } from './components/tables.js'
export { dialogButtons, confirmDanger, infoDialog } from './components/dialogs.js'
export { payloadHighlight } from './components/json.js'

/**
 * constants.js — 跨模块复用的展示常量：阈值回退值、监控采样间隔、标签表、会话缓冲上限
 *
 * 只收录在两个以上文件中重复出现的字面量；单一使用点的数值留在各自文件里。
 * 持久化键名、IPC 方法名不在此处（它们归 store.js / api.js）。
 */

/** 资源告警阈值回退值（store.state.ui.warnThreshold / dangerThreshold 缺省时使用） */
export const WARN_THRESHOLD = 85
export const DANGER_THRESHOLD = 95

/** 监控采样间隔：默认值与下限（毫秒），旧监控面板与工作台概览共用 */
export const MONITOR_INTERVAL_DEFAULT = 5000
export const MONITOR_INTERVAL_MIN = 2000

/** 导出文件格式标识（与导入解析约定一致，不可随意更名） */
export const EXPORT_FORMAT_PROFILES = 'enest.ssh.export'
export const EXPORT_FORMAT_SNIPPETS = 'enest.ssh.snippets'
export const EXPORT_VERSION = 1

/** 会话缓冲上限：终端回放文本字符数 / 旧监控面板保留的采样条数 */
export const SESSION_BUFFER_MAX = 400000
export const SESSION_METRICS_MAX = 120

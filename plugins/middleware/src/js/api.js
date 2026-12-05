/**
 * api.js — window.enest 适配层出口（保留为真实文件：Node 测试直接 import('../src/js/api.js')）
 * 实现拆在 ./api/：host / config / sessions / system，由 ./api/index.js 聚合。
 * 本文件是页面与工作台唯一允许 import 的 api 入口；ctx.api 即此处 default 导出的单例。
 */
export { default } from './api/index.js'
export * from './api/index.js'

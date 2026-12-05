/**
 * workbench.js — SSH 工作台入口：转发 index.js 的启动与两个纯函数导出
 *
 * tests/ssh-command-routing.test.mjs 在 Node 下静态 import 本文件取 isSshCompositionEvent /
 * canRouteSshShortcut，所以这两个导出必须留在顶层；index.js 自身挂在 ssh-workbench-ready 上自举。
 * 实现见 workbench/ 目录：layout（壳层 DOM）/ commands（命令与快捷键）/ dock（工具坞）/
 * settings（设置页）/ overview（服务器总览）/ index（编排）。
 */
export { isSshCompositionEvent, canRouteSshShortcut } from './workbench/index.js'

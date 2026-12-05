/**
 * mcp/index.js — MCP 处理器注册：聚合各工具族并挂到 window.SshMcp
 *
 * handler 键集合必须与 plugin.json contributes.mcpTools 完全一致（宿主注册握手逐一对比，
 * 不符即拒绝），修改两侧时同步增删。app.js 的 boot 在 store.loadAll() 完成后动态 import('./mcp.js')
 * 并调用 registerSshMcp()：注册不等页面可见（MCP 冷启动页面是隐藏的，也没有 onEnter）。
 * 宿主不支持 MCP 或握手失败时静默降级为纯 UI 插件。
 */
import { profileHandlers } from './profiles.js'
import { sessionHandlers } from './sessions.js'
import { sftpHandlers } from './sftp.js'
import { systemHandlers } from './system.js'
import { fileHandlers } from './files.js'

const handlers = {
  ...profileHandlers(window),
  ...sessionHandlers(window),
  ...sftpHandlers(window),
  ...systemHandlers(window),
  ...fileHandlers(window),
}

/** app.js boot 在 store.loadAll() 成功后调用一次；返回注册是否成功 */
export function registerSshMcp() {
  const api = window.enest
  if (!api?.mcp?.registerHandlers) return Promise.resolve(false)
  return api.mcp.registerHandlers(handlers).then(() => true)
}

window.SshMcp = { registerSshMcp }

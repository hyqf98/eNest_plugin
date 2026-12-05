/**
 * mcp.js — MCP 工具面入口：加载即把 registerSshMcp 挂到 window.SshMcp
 *
 * app.js 在 boot 里 `await import('./mcp.js')` 后调用 window.SshMcp.registerSshMcp()。
 * 各工具族按目录拆分：mcp/profiles.js（档案）、sessions.js（连接/执行）、sftp.js、system.js（进程/服务/Docker/隧道）、
 * files.js（远程读写）；共享的截断与确认校验在 mcp/shared.js。
 */
import './mcp/index.js'

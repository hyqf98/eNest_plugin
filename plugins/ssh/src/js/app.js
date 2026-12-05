/**
 * app.js — SSH 插件命令式引导入口：从 app/boot 导入 boot 并执行，逻辑全部在 ./app/ 分层
 * Storage keys unchanged: ssh.profiles/groups/history/snippets/ui
 * React 视图（jsx/App.jsx）提交后动态 import 本文件；boot 内再动态 import mcp.js。
 */
import { sshIndexedView } from './launch-index.js'
import { boot } from './app/boot.js'

void boot().catch(error => sshIndexedView.fail(error))

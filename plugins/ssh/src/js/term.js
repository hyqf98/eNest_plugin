/**
 * term.js — 终端聚合入口，保留 window.SshTerm 单例；实现按会话状态、渲染和搜索分离
 */
import { createTerminalApi } from './term/index.js'

window.SshTerm = createTerminalApi(window)

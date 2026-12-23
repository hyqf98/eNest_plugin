/**
 * ai/bridge.mjs — SSH AI 助手与插件运行时的接缝：取全局的 store / 宿主 / 工作台桥，
 * 并把工具调用翻译成对宿主的请求。只有这个文件直接碰 window.*，ai/ 下的其余模块都经它拿依赖。
 */

export const globalStore = () => globalThis.SshStore || null
export const globalBridge = () => globalThis.SshWorkbenchBridge || null

/* 宿主对象由装配处注入（workbench/index.js 启动时调 configure），不在模块里猜全局：
   插件里对宿主的访问都经由那条链路拿到的 host，AI 这边不另开一个来源。 */
let injectedHost = null
export function configure({ host } = {}) { if (host) injectedHost = host }
const host = () => injectedHost

/** 当前活动会话（本机终端不算，它没有远程可查） */
export function activeRemoteSession() {
  const session = globalBridge()?.activeSession?.()
  return session && session.kind !== 'local' && session.sessionId ? session : null
}

/** 按 profileId 找一个已连上的会话；没有就返回 null（调用方决定是报错还是走监控） */
export function sessionOfProfile(profileId) {
  const bridge = globalBridge()
  if (!bridge) return null
  return [...bridge.sessions.values()].find(session => session.profileId === profileId && session.kind !== 'local' && session.status === 'connected' && session.sessionId) || null
}

export async function listProfiles() {
  return globalStore()?.state.profiles || []
}

export async function listSessions() {
  return [...(globalBridge()?.sessions.values() || [])]
    .filter(session => session.kind !== 'local' && session.sessionId && session.status === 'connected')
    .map(session => ({ profileId: session.profileId, sessionId: session.sessionId }))
}

/**
 * 资源快照：只走已打开的终端会话，不另开连接。
 * 没登录的服务器读不到——后台监控那条路要先经用户授权凭据，AI 不替用户做这个决定，
 * 直接报错让模型告诉用户「先登录」。
 */
export async function readResources(profileId) {
  const session = requireSession(profileId, '读资源')
  return host().ssh.workbench({ action: 'system.snapshot', sessionId: session.sessionId })
}

/** 按目标找会话。指定了服务器就必须是那台：没登录直接报错，绝不改用别的会话——
 *  否则确认卡上写的目标和实际执行的服务器会对不上，执行命令时后果不可接受。
 *  没指定服务器（或就是活动会话那台）才用活动会话。 */
function requireSession(profileId, what) {
  const active = activeRemoteSession()
  if (!profileId || (active && active.profileId === profileId)) {
    if (active) return active
    if (profileId) throw new Error(`要${what}，先登录那台服务器`)
    throw new Error(`要${what}，先登录一台服务器`)
  }
  const session = sessionOfProfile(profileId)
  if (!session) {
    const profile = globalStore()?.findProfile?.(profileId)
    throw new Error(`要${what}，先登录「${profile?.name || profile?.host || profileId}」`)
  }
  return session
}

export async function listProcesses(profileId) {
  const session = requireSession(profileId, '看进程')
  return host().ssh.workbench({ action: 'system.processes', sessionId: session.sessionId })
}

export async function listPorts(profileId) {
  const session = requireSession(profileId, '看端口')
  return host().ssh.workbench({ action: 'system.ports', sessionId: session.sessionId })
}

export async function listServices(profileId) {
  const session = requireSession(profileId, '看服务')
  return host().ssh.workbench({ action: 'system.services', sessionId: session.sessionId })
}

export async function listDirectory(profileId, path) {
  const session = requireSession(profileId, '列目录')
  return host().ssh.sftp.list({ sessionId: session.sessionId, path: path || '.' })
}

export async function readFile(profileId, path) {
  const session = requireSession(profileId, '读文件')
  return host().ssh.workbench({ action: 'files.read', sessionId: session.sessionId, path })
}

export async function readHistory(profileId, limit = 20) {
  const store = globalStore()
  const all = (store?.state.history || []).filter(item => !profileId || item.profileId === profileId)
  return all.slice(0, Math.max(1, Math.min(100, limit))).map(item => ({ command: item.command, exitCode: item.exitCode, durationMs: item.durationMs, ts: item.ts }))
}

export async function listSnippets() {
  return (globalStore()?.state.snippets || []).map(item => ({ title: item.title, command: item.command, tags: item.tags || [] }))
}

/**
 * 执行一条命令。这是唯一的写操作，调用前必须已经过用户确认（确认流程在 assistant.mjs 里）。
 * 和插件里「广播命令」走同一条通道（宿主 ssh.exec），命令和输出都显示在助手的回复里。
 */
export async function execCommand(profileId, command, timeoutMs = 30000) {
  const session = requireSession(profileId, '执行命令')
  const capped = Math.max(1000, Math.min(120000, Number(timeoutMs) || 30000))
  const result = await host().ssh.exec({ sessionId: session.sessionId, command, timeoutMs: capped })
  return { exitCode: result?.exitCode, stdout: result?.stdout, stderr: result?.stderr }
}

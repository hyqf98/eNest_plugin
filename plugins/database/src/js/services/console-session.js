/** Native console sessions: opening, closing and optional metadata warmup; no connection UI orchestration. */
import { rt } from '@db/runtime.js'
import { state, getConnection, upsertConnection } from '@db/store.js'
import { DbHost, sessionKeyOf } from '@db/api.js'
import { driverDescriptor } from '@db/driverDirectory.js'
import { driverLabel } from '@db/components/side-panel/treeModel.js'
import { warmCompletionCatalog, getCompletionCatalog } from '@db/completion.js'
import { completionScopeFor, consoleConnectionInput } from './context.js'
import { completionConsoleLifecycle } from './completion-context.js'

export async function closeConsole(session) {
  if (!session) return
  if (session.transactionActive) throw new Error('此控制台仍有事务，请先提交或回滚')
  if ((state.runtime.activeQuery?.consoleId === session.id || state.runtime.activeQuery?.consoleIds?.includes(session.id))) throw new Error('此控制台仍有任务，请先取消或等待完成')
  const completionScope = completionScopeFor(session)
  const sessionKey = await completionConsoleLifecycle.close(session.id, completionScope)
  if (!sessionKey) return
  rt.transactionWrites.delete(session.id)
  if (state.runtime.sessionKeys.get(session.connectionId) === sessionKey) {
    const other = state.sessions.find((item) => item.id !== session.id && item.connectionId === session.connectionId && state.runtime.consoleSessionKeys.has(item.id))
    if (other) state.runtime.sessionKeys.set(session.connectionId, state.runtime.consoleSessionKeys.get(other.id))
    else state.runtime.sessionKeys.delete(session.connectionId)
  }
}

export async function ensureConsoleConnected(context) {
  const session = context.session, connection = context.connection || getConnection(session?.connectionId)
  if (!session || !connection) throw new Error('请先选择连接与控制台')
  if (completionConsoleLifecycle.isClosing(session.id)) throw new Error('此控制台正在断开，请稍后重试')
  const existing = state.runtime.consoleSessionKeys.get(session.id)
  if (existing) return existing
  if (!driverDescriptor(connection.driver)) throw new Error(`驱动不可用：${driverLabel(connection.driver)}。请在驱动市场安装或启用后重试。`)
  if (rt.connectingConsoles.has(session.id)) return rt.connectingConsoles.get(session.id)
  const generation = rt.consoleGenerations.get(session.id) || 0
  const promise = (async () => {
    const database = session.database || connection.database
    const preferred = `${sessionKeyOf(connection.id, database)}::console:${session.id}`
    const response = await DbHost.open({ config: consoleConnectionInput(connection, session, database), sessionKey: preferred })
    const sessionKey = response?.sessionKey || response?.key || preferred
    if (!state.sessions.includes(session) || generation !== (rt.consoleGenerations.get(session.id) || 0)) { await DbHost.close(sessionKey); throw new Error('连接上下文已失效，请重新连接') }
    state.runtime.consoleSessionKeys.set(session.id, sessionKey)
    state.runtime.sessionKeys.set(connection.id, sessionKey)
    session.transactionActive = !!response?.transactionActive
    rt.completionContexts.set(session.id, { contextKnown: true, sessionContextRevision: 0 })
    // 后台建立连接期间可能已调整分组或收藏，只合并此次打开得到的信息。
    const latest = getConnection(connection.id)
    if (latest) upsertConnection({ ...latest, lastConnectedAt: Date.now(), dialect: response?.dialect || latest.dialect })
    if (!session.objectContext) void warmConsoleCatalog(session, connection, sessionKey)
    return sessionKey
  })()
  rt.connectingConsoles.set(session.id, promise)
  try { return await promise } finally { rt.connectingConsoles.delete(session.id); rt.side?.render() }
}

/** Discovery loads object names only; the engine lazily requests referenced columns. */
export function warmConsoleCatalog(session, connection, targetKey) {
  if (rt.warmingCatalogs.has(targetKey)) return rt.warmingCatalogs.get(targetKey)
  const generation = rt.consoleGenerations.get(session.id) || 0
  const valid = () => state.sessions.includes(session) && (rt.consoleGenerations.get(session.id) || 0) === generation && state.runtime.consoleSessionKeys.get(session.id) === targetKey
  const promise = (async () => {
    try {
      if (!valid()) return
      const scope = completionScopeFor(session, connection, { sessionKey: targetKey })
      await warmCompletionCatalog(scope)
      if (valid()) return getCompletionCatalog(scope)
    } catch { /* Optional completion metadata does not interrupt user queries. */ }
    finally { rt.warmingCatalogs.delete(targetKey) }
  })()
  rt.warmingCatalogs.set(targetKey, promise)
  return promise
}

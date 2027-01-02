/**
 * loaders.js — 左侧连接导航的数据加载：远程搜索、展开/收起、复用只读浏览会话读取对象树与列、按连接失效与释放。
 * 所有函数接收 SidePanel 实例 panel（原类方法体原样搬出，this → panel）。
 */

import { DbHost, hostLag, toConnectionInput } from '../../api.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { state, getConnection } from '../../store.js'
import { OBJECT_TYPES } from '../../constants.js'
import { objectPolicy, listDatabaseObjects, serializeMetadata } from '../../databaseObjectDetails.js'
import { driverDescriptor } from '../../driverDirectory.js'
import { part, rootKey, normalizeTreeNodes } from './treeModel.js'

/* ── 搜索命中未展开节点 ──
   已加载节点的即时筛选在 render() 里做；这里补的是「树里还没拉下来的对象」：
   输入停顿 250ms 后，对已连接的连接复用浏览会话拉库列表，再按库带 filter 查表，
   结果作为一组「搜索结果」节点挂在树顶，点击直接打开。未连接的连接只匹配名称。 */
export function scheduleSearch(panel) {
  clearTimeout(panel.searchTimer)
  panel.searchGeneration = (panel.searchGeneration || 0) + 1
  const query = panel.el.search.value.trim()
  panel.search = { query: '', items: [], loading: false }
  if (query.length < 2 || panel.surface === 'quick') { panel.render(); return }
  // 已加载节点的即时筛选不等远程搜索
  panel.render()
  panel.searchTimer = setTimeout(() => void panel._runSearch(query.toLocaleLowerCase()), 250)
}

export async function runSearch(panel, query) {
  panel.search = { query, items: [], loading: true }
  panel.render()
  const candidates = state.connections.filter((conn) => state.runtime.sessionKeys.has(conn.id) || [...panel.metadataSessions.values()].some((entry) => entry.connectionId === conn.id))
  const generation = panel.searchGeneration = (panel.searchGeneration || 0) + 1
  const items = []
  await Promise.all(candidates.map(async (conn) => {
    const scopeKey = `search:${panel.instanceId}:${conn.id}`
    try {
      const sessionKey = await panel._metadataSession(conn, { database: conn.database }, panel.generation(conn.id), panel.surface)
      const databases = await serializeMetadata(sessionKey, () => DbHost.schema.tree({ sessionKey, connectionId: conn.id, parent: 'root', node: { type: 'root' }, filter: query }))
      const targets = Array.isArray(databases) && databases.length && typeof databases[0] === 'object' && 'children' in databases[0]
        ? databases // 无 schema 的驱动直接把表塞在 children 里
        : (databases || []).map((db) => db && typeof db === 'object' ? { ...db, type: 'database' } : { name: db, type: 'database', children: undefined })
      for (const db of targets) {
        if (db.children) { for (const child of db.children) items.push({ conn, database: db.name, node: normalizeTreeNodes([child], conn, { key: rootKey(conn.id), type: 'root', database: db.name })[0] }); continue }
        const tables = await serializeMetadata(sessionKey, () => DbHost.schema.tree({ sessionKey, connectionId: conn.id, parent: 'database', database: db.name, node: { type: 'database', database: db.name }, filter: query }))
        for (const table of tables || []) items.push({ conn, database: db.name, node: normalizeTreeNodes([table], conn, { key: rootKey(conn.id), type: 'root', database: db.name })[0] })
      }
    } catch { /* 某个连接搜不到不影响其他连接 */ }
  }))
  if (panel.disposed || generation !== panel.searchGeneration || panel.el.search.value.trim().toLocaleLowerCase() !== query) return
  const seen = new Set()
  panel.search = { query, items: items.filter((item) => { if (!item.node || !OBJECT_TYPES.has(item.node.type)) return false; const k = `${item.conn.id}|${item.database}|${item.node.name}`; if (seen.has(k)) return false; seen.add(k); return true }).slice(0, 200), loading: false }
  panel.render()
}

export async function openObject(panel, key, view) {
  const node = panel.nodes.get(key), conn = node && getConnection(node.connectionId)
  if (!node || !conn || !OBJECT_TYPES.has(node.type)) return
  if (!objectPolicy(node.type).browse) view = 'structure'
  panel._selectNode(key)
  if (panel.h.onOpenObject) await panel.h.onOpenObject(node, conn, view)
  else if (view === 'data') await panel.h.onOpenTable?.(node, conn)
}

export function nodeFor(panel, key) {
  if (panel.nodes.has(key)) return panel.nodes.get(key)
  const conn = state.connections.find((item) => rootKey(item.id) === key)
  return conn ? { key, connectionId: conn.id, type: 'root', database: conn.database, schema: conn.schema, name: '', label: conn.name, expandable: true } : null
}

export async function toggleNode(panel, key, conn, force) {
  const open = force ?? !panel.expanded.has(key)
  if (!open) { panel.expanded.delete(key); panel._persistExpanded(); panel.render(); return }
  panel.expanded.add(key); panel._persistExpanded()
  if (conn) panel.h.onSelectConnection?.(conn.id)
  panel.pendingOpenKey = key
  panel.render()
  if (panel._nodeFor(key)?.data?.unsupportedReason) return
  if (!panel.treeData.has(key) || panel.errors.has(key)) await panel.loadNode(key)
}

export function scope(panel, conn, node) {
  const database = node.database ?? conn.database, schema = node.schema ?? conn.schema
  return { database, schema, surface: panel.surface, key: [conn.id, database || '', schema || '', panel.surface].map(part).join('|') }
}

export async function metadataSession(panel, conn, node, generation, surface) {
  const scope = panel._scope(conn, node)
  if (scope.surface !== surface) throw new Error('连接浏览上下文已改变')
  const existing = panel.metadataSessions.get(scope.key)
  if (existing?.generation === generation) return existing.sessionKey
  const pending = panel.openingSessions.get(scope.key)
  if (pending?.generation === generation) return pending.promise
  if (!driverDescriptor(conn.driver)) throw new Error('驱动不可用，请在驱动市场安装或启用后重试。')
  const sessionKey = `db-nav:${panel.instanceId}:${scope.key}:g${generation}`
  const config = toConnectionInput(conn, { database: scope.database, readOnly: true, createIfMissing: false })
  config.options = { ...config.options, schema: scope.schema, readOnly: true, createIfMissing: false }
  const promise = (async () => {
    const result = await DbHost.open({ config, sessionKey })
    const key = result?.sessionKey || result?.key || sessionKey
    if (panel.disposed || panel.generation(conn.id) !== generation || panel.surface !== surface) {
      await DbHost.close(key)
      throw new Error('连接浏览请求已过期')
    }
    panel.metadataSessions.set(scope.key, { sessionKey: key, connectionId: conn.id, generation, surface })
    return key
  })()
  panel.openingSessions.set(scope.key, { promise, generation, connectionId: conn.id })
  try { return await promise } finally { if (panel.openingSessions.get(scope.key)?.promise === promise) panel.openingSessions.delete(scope.key) }
}

export async function loadNode(panel, key, { more = false } = {}) {
  if (panel.disposed) return
  const node = panel._nodeFor(key), conn = node && getConnection(node.connectionId)
  if (!conn) return
  if (panel.requests.has(key)) return panel.requests.get(key).promise
  const generation = panel.generation(conn.id), surface = panel.surface
  const valid = () => !panel.disposed && panel.generation(conn.id) === generation && panel.surface === surface && !!getConnection(conn.id)
  const run = (async () => {
    try {
      const sessionKey = await panel._metadataSession(conn, node, generation, surface)
      if (!valid()) return
      const result = await serializeMetadata(sessionKey, async () => {
        if (!valid()) return []
        let result
        if (node.type === 'group') {
          result = await listDatabaseObjects({ driver: conn.driver, sessionKey, database: node.database, schema: node.schema, type: node.data.groupType })
        } else if (driverDescriptor(conn.driver)?.capabilities?.keyScan?.state === 'available' && node.type === 'root' && DbHost.supportsWorkbench()) {
          const scan = await DbHost.workbench('keys.scan', { sessionKey, cursor: more ? panel.keyScans.get(key)?.cursor : undefined, match: '*', count: 200 })
          if (!valid()) return
          const keys = new Set(more ? panel.keyScans.get(key)?.keys || [] : [])
          for (const item of scan.keys || []) keys.add(item)
          panel.keyScans.set(key, { cursor: scan.cursor, hasMore: scan.hasMore, keys })
          result = [...keys].map((name) => ({ name, type: 'key', expandable: false, database: node.database ?? conn.database }))
        } else {
          try {
            result = await DbHost.schema.tree({ sessionKey, connectionId: conn.id, database: node.database, schema: node.schema, node: { type: node.type, database: node.database, schema: node.schema, table: node.name, data: node.data } })
          } catch (error) {
            if (!valid()) return
            // 库节点展开失败时直接拉表列表：schema.tree 对部分驱动不接受 database 类型，
            // 不兜底就会一直停在「读取对象」，用户点不动。
            if (node.type === 'root' || node.type === 'database') result = await DbHost.schema.tables({ sessionKey, connectionId: conn.id, database: node.name || node.database, schema: node.schema })
            else if (OBJECT_TYPES.has(node.type) && !objectPolicy(node.type).special && node.type !== 'key') {
              const columns = await DbHost.schema.columns({ sessionKey, connectionId: conn.id, database: node.database, schema: node.schema, table: node.name })
              result = (Array.isArray(columns) ? columns : columns?.columns || []).map((column) => ({ name: column.name, type: 'column', column, expandable: false }))
              if (valid()) panel.h.onCatalogPatch?.(conn.id, node.name, Array.isArray(columns) ? columns : columns?.columns || [])
            } else throw error
          }
        }
        return result
      })
      if (!valid()) return
      panel._storeNodes(key, normalizeTreeNodes(result, conn, node))
      panel.errors.delete(key)
    } catch (error) {
      if (valid()) {
        const message = String(error.message || error)
        const disconnected = /session not found or closed|database session closed|runtime closed|service closed|reconnect/i.test(message)
        if (disconnected) for (const [scope, entry] of panel.metadataSessions) { if (entry.connectionId === conn.id) panel.metadataSessions.delete(scope) }
        panel.errors.set(key, disconnected ? '浏览连接已断开，重试可重新连接' : hostLag(error) ? '当前宿主暂不能读取对象，请重试' : pluginErrorMessage(error, '读取对象失败，请检查连接后重试。'))
      }
    } finally {
      if (panel.requests.get(key)?.promise === run) panel.requests.delete(key)
      if (valid()) panel.render()
    }
  })()
  panel.errors.delete(key)
  panel.requests.set(key, { promise: run, connectionId: conn.id })
  panel.render()
  return run
}

export function storeNodes(panel, key, nodes) {
  panel.treeData.set(key, nodes)
  for (const node of nodes) {
    panel.nodes.set(node.key, node)
    if (node.type === 'group' && !panel.initializedGroups.has(node.key)) {
      panel.initializedGroups.add(node.key)
      if (node.data.defaultExpanded) panel.expanded.add(node.key)
    }
    if (node.children) panel._storeNodes(node.key, node.children)
  }
}

export async function describeForResult(panel, connection, { database, schema, table }, surface = panel.surface) {
  if (!connection || !table || panel.disposed) throw new Error('对象上下文已失效')
  const generation = panel.generation(connection.id)
  const valid = () => !panel.disposed && panel.generation(connection.id) === generation && panel.surface === surface && !!getConnection(connection.id)
  const sessionKey = await panel._metadataSession(connection, { database, schema }, generation, surface)
  return serializeMetadata(sessionKey, async () => {
    if (!valid()) throw new Error('对象读取上下文已改变')
    const detail = await DbHost.schema.describe({ sessionKey, database, schema, table })
    if (!valid()) throw new Error('对象读取上下文已改变')
    return detail
  })
}

export async function refreshTree(panel, conn) {
  if (!conn || panel.disposed) return
  panel.h.onMetadataInvalidate?.(conn.id, '手动刷新对象目录')
  await panel.invalidateConnection(conn.id)
  panel.expanded.add(rootKey(conn.id)); panel._persistExpanded()
  await panel.loadTreeRoot(conn)
}

export async function invalidateConnection(panel, id) {
  panel.generations.set(id, panel.generation(id) + 1)
  const root = rootKey(id)
  for (const key of [...panel.treeData.keys()]) if (key === root || key.startsWith(`${root}/`)) panel.treeData.delete(key)
  for (const [key, node] of panel.nodes) if (node.connectionId === id) panel.nodes.delete(key)
  for (const key of [...panel.errors.keys()]) if (key === root || key.startsWith(`${root}/`)) panel.errors.delete(key)
  for (const [key, request] of panel.requests) if (request.connectionId === id) panel.requests.delete(key)
  panel.keyScans.delete(root)
  const entries = [...panel.metadataSessions.entries()].filter(([, entry]) => entry.connectionId === id)
  for (const [key] of entries) panel.metadataSessions.delete(key)
  panel.render()
  const closing = entries.map(([, entry]) => DbHost.close(entry.sessionKey))
  const opening = [...panel.openingSessions.values()].filter((entry) => entry.connectionId === id).map((entry) => entry.promise.catch(() => {}))
  const results = await Promise.allSettled([...closing, ...opening])
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

export async function dispose(panel) {
  if (panel.disposed) return
  panel.disposed = true
  clearTimeout(panel.searchTimer)
  panel.unbindRailTips?.()
  const ids = new Set([...panel.metadataSessions.values(), ...panel.openingSessions.values()].map((entry) => entry.connectionId))
  await Promise.allSettled([...ids].map((id) => panel.invalidateConnection(id)))
  panel.treeData.clear(); panel.nodes.clear(); panel.requests.clear(); panel.errors.clear()
}

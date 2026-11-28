/** Editor/store adapter. SQL syntax, providers, metadata and configuration live in sql-intelligence/. */
import { DbHost } from './api.js'
import { state, bumpCompletionUsage, bumpScopedCompletionUsage } from './store.js'
import { driverDescriptor, driverDirectoryRevision, driverEditorDefinition, driverUsesSqlCompletion } from './driverDirectory.js'

const KIND_META = {
  keyword: { color: 'var(--tok-kw)', label: '关键字', mark: 'K' },
  table: { color: 'var(--tok-table)', label: '表', mark: 'T' },
  view: { color: 'var(--tok-table)', label: '视图', mark: 'V' },
  column: { color: 'var(--tok-str)', label: '列', mark: 'C' },
  function: { color: 'var(--tok-fn)', label: '函数', mark: 'F' },
  database: { color: 'var(--tok-identq)', label: '库', mark: 'D' },
  schema: { color: 'var(--tok-identq)', label: '库', mark: 'S' },
  snippet: { color: 'var(--tok-num)', label: '模板', mark: 'S' },
  alias: { color: 'var(--tok-alias)', label: '别名', mark: 'A' },
  measurement: { color: 'var(--tok-table)', label: '时序表', mark: 'M' }
}

export function kindMeta(kind) {
  return KIND_META[kind] || { color: 'var(--text-3)', label: kind || '其它' }
}

// Thin compatibility facade. Engines and metadata stay independent of the store/editor.
let runtimePromise, runtimeOptions = {}, configResolver
let behaviorConfig, behaviorCache = new Map()
const runtime = () => runtimePromise ||= import('./sql-intelligence/index.js').then(({ CompletionRuntime }) => { const service = new CompletionRuntime(runtimeOptions); configResolver = service.config.bind(service); return service })
export function configureCompletionRuntime(options) { runtimeOptions = options; return runtime().then(service => service.configure(options)) }
export const getCompletionCatalog = scope => runtime().then(service => service.catalog(scope))
export const ensureCompletionColumns = (scope, refs) => runtime().then(service => service.metadata.ensureColumns(service.scope(scope), refs))
export const warmCompletionCatalog = scope => runtime().then(service => service.metadata.ensureObjects(service.scope(scope)))
export const captureCompletionMetadataRead = scope => runtime().then(service => service.captureMetadataRead(scope))
export const validateCompletionMetadataRead = (scope, ticket) => runtime().then(service => service.metadataReadCurrent(scope, ticket))
export const publishCompletionTable = (scope, ref, detail, ticket) => runtime().then(service => service.publishMetadataTable(scope, ref, detail, ticket))
export const invalidateCompletionContext = (scope, reason) => runtime().then(service => service.invalidate(scope, reason))
export const recordCompletionExecution = (scope, execution) => runtime().then(service => service.record(scope, execution))
export const disposeCompletionRuntime = () => runtimePromise?.then(service => service.dispose())
export const validateCompletionItem = (item, scope, options = {}) => runtime().then(service => service.validateItem(item, scope, { ...options, rawConfig: state.ui.completion, legacy: state.ui }))
let configGeneration = 0, lastConfiguration
export function completionContextKey(scope) {
  if (lastConfiguration !== state.ui.completion) { lastConfiguration = state.ui.completion; configGeneration++ }
  return JSON.stringify([configGeneration,driverDirectoryRevision(),scope.dialect, scope.searchPath, scope.configRevision, scope.sessionKey, scope.connectionId, scope.consoleId, scope.documentId, scope.database, scope.schema, scope.surface, scope.generation, scope.contextRevision, scope.sessionContextRevision, scope.contextKnown])
}
export function getCompletionBehavior(scope = {}) {
  if (behaviorConfig !== state.ui.completion) { behaviorConfig = state.ui.completion; behaviorCache.clear() }
  const key = JSON.stringify([scope.connectionId, scope.dialect, scope.database, scope.schema, scope.table, state.ui.autoAliasAfterTable, state.ui.learnUsage])
  if (behaviorCache.has(key)) return behaviorCache.get(key)
  const behavior = configResolver?.(scope, state.ui.completion, state.ui).behavior || { automatic: true, delayMs: 70, minPrefixLength: 1, acceptOnEnter: false, acceptOnTab: true, ...(state.ui.completion?.behavior || {}) }
  if (behaviorCache.size >= 32) behaviorCache.clear()
  behaviorCache.set(key, behavior)
  return behavior
}
export async function requestCompletion(request, options = {}) {
  const service = await runtime()
  const scope = service.scope(request)
  const descriptor = driverDescriptor(scope.dialect)
  const connected = scope.connected === true && scope.contextKnown !== false
  const key = completionContextKey(scope)
  const pending = () => !options.signal?.aborted && key === completionContextKey(service.scope(request)) && service.metadataReadCurrent(scope, metadataTicket)
  const metadataTicket = connected ? service.captureMetadataRead(scope) : undefined
  const driverCompletion = () => service.metadata.withMetadataSession(scope, ({ sessionKey }) => options.signal?.aborted ? null : DbHost.completion({ sessionKey, sql: request.sql, cursor: request.cursor, database: scope.database, schema: scope.schema, providerOnly: true }))
  const config = () => service.config(scope, state.ui.completion, state.ui)
  const empty = { items: [], isIncomplete: false }
  if (!driverUsesSqlCompletion(scope.dialect)) {
    if (options.method === 'signature') return null
    if (!connected || descriptor?.completion !== true || options.signal?.aborted || options.channel === 'diagnostics') return empty
    const result = await driverCompletion()
    if (!pending()) return { ...empty, stale: true }
    const resolved = config()
    const prefix = request.sql.slice(result?.replace?.from ?? request.cursor, request.cursor).replace(/^"/, '')
    return service.ticketedResult({ ...(result || empty), _unified: true, config: resolved.behavior, context: { prefix } }, scope, service.catalog(scope), resolved)
  }
  const usagePrefix = JSON.stringify([scope.connectionId, scope.dialect, scope.database || '', scope.schema || '']) + ':'
  const usage = Object.fromEntries(Object.entries(state.completionUsage).filter(([key]) => key.startsWith(usagePrefix)).map(([key, count]) => [key.slice(usagePrefix.length), count]))
  let result = await service.complete(request, { rawConfig: state.ui.completion, legacy: state.ui, usage, ...options })
  if (!result?.items) return result
  if (descriptor?.completion === true && connected && !result.stale && !result.context?.suppressed && !result.context?.limited && !options.signal?.aborted && (!options.method || options.method === 'complete') && !['diagnostics', 'accept'].includes(options.channel)) {
    const provided = await driverCompletion().catch(() => null)
    const range = provided?.replace
    if (pending() && Number.isInteger(range?.from) && Number.isInteger(range?.to) && range.from >= 0 && range.to >= range.from && range.to <= request.sql.length && Array.isArray(provided.items)) {
      const resolved = config()
      const limit = Math.max(1, Math.min(Number(resolved.behavior?.maxItems) || 100, 500))
      const items = provided.items.slice(0, limit).flatMap(item => typeof item?.label === 'string' && typeof item.insertText === 'string' ? [{
        id: JSON.stringify(['driver', scope.dialect, item.kind, item.label, item.insertText]), source: 'driver',
        kind: item.kind, label: item.label, insertText: item.insertText, filterText: item.filterText, detail: item.detail, doc: item.doc,
        editPlan: { from: range.from, to: range.to, text: item.insertText, documentId: scope.documentId, expectedModelVersion: scope.modelVersion }
      }] : [])
      const driverItems = service.ticketedResult({ items }, scope, service.catalog(scope), resolved).items
      const append = result.items.filter(item => !driverItems.some(driverItem => driverItem.label === item.label && driverItem.kind === item.kind && driverItem.insertText === (item.editPlan?.text ?? item.insertText)))
      result = { ...result, items: driverItems.concat(append).slice(0, limit), isIncomplete: result.isIncomplete || provided.isIncomplete || driverItems.length + append.length > limit }
    }
  }
  return { ...result, items: result.items.map(item => ({ ...item, _usageKey: usagePrefix + item.id, _learnUsage: result.config?.learnUsage !== false })) }
}
export const requestSignatureHelp = request => requestCompletion(request, { method: 'signature' })
export async function previewSqlCompletion({ text, cursorOffset, scope, config, catalog }) {
  const service = await runtime()
  const { engineRequest } = await import('./sql-intelligence/index.js')
  const dialect = scope.dialect || scope.dialectId
  return service.engine.run('complete', engineRequest({ ...scope, dialect, sql: text, cursor: cursorOffset }), { catalog, config: service.config(scope, config, state.ui), usage: {}, dialectDefinition: driverEditorDefinition(dialect) })
}

export function applyCompletionItem(item) {
  if (item._learnUsage === false || item._learnUsage === undefined && getCompletionBehavior().learnUsage === false) return
  if (item._usageKey) bumpScopedCompletionUsage(item._usageKey)
  else bumpCompletionUsage(item.kind, item.owner, item.label)
}

/**
 * 子序列模糊匹配（与宿主 completion.ts fuzzyMatch 对齐）
 * 返回 { rank, ranges }：3=前缀 2=包含 1=子序列；ranges 为 label 内高亮下标
 */
export function fuzzyMatch(label, prefix) {
  if (!prefix) return { rank: 2, ranges: [] }
  const l = String(label).toLowerCase()
  const p = String(prefix).toLowerCase()
  const idx = l.indexOf(p)
  if (idx >= 0) {
    const ranges = []
    for (let i = 0; i < p.length; i++) ranges.push(idx + i)
    return { rank: idx === 0 ? 3 : 2, ranges }
  }
  const ranges = []
  let li = 0
  for (let pi = 0; pi < p.length; pi++) {
    const ch = p[pi]
    let found = -1
    while (li < l.length) {
      if (l[li] === ch) {
        found = li
        break
      }
      li++
    }
    if (found < 0) return null
    ranges.push(found)
    li = found + 1
  }
  return { rank: 1, ranges }
}

export function filterItems(items, prefix, limit = 80) {
  const p = (prefix || '').toLowerCase()
  if (!p) return items.slice(0, limit)
  const exact = []
  const start = []
  const sub = []
  for (const it of items) {
    const label = String(it.label || '').toLowerCase()
    const filter = String(it.filterText || it.label || '').toLowerCase()
    if (label === p || filter === p) {
      it._matchRanges = it.matchRanges || []
      exact.push(it)
    } else {
      // 优先 filterText（多表列带别名前缀时的裸列名），其次 label 子序列
      const fz = fuzzyMatch(filter, p) || fuzzyMatch(label, p)
      if (!fz) continue
      it._matchRanges = fz.ranges
      if (label.startsWith(p) || filter.startsWith(p)) start.push(it)
      else sub.push(it)
    }
  }
  return [...exact, ...start, ...sub].slice(0, limit)
}

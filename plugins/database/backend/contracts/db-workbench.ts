import type { DbTablePage, DbTableDesign } from '@backend/contracts/db-table-operations'
import type { DbColumnMeta, DbConnectionConfig, DbExecuteInput, QueryResult, SchemaObject, TableRef } from '@backend/contracts/ssh-db'

export type DbFeatureState = 'available' | 'unsupported' | 'permission-denied' | 'not-configured' | 'error'
export interface DbCapability { state: DbFeatureState; reason?: string }
export interface DbDriverDescriptor {
  id: string
  label: string
  family: string
  language: string
  defaultPort?: number
  transport: 'native' | 'http' | 'websocket' | 'file'
  compatibility?: string
  capabilities: Record<string, DbCapability>
  editor?: Record<string, unknown> & { mode?: 'sql' | 'json' | 'text' }
  completion?: boolean
  connectionFields?: Array<{ key: string; label: string; type?: 'text' | 'number' | 'checkbox'; placeholder?: string }>
  settings?: Array<{ key: string; label: string; type: 'text' | 'number' | 'select' | 'boolean'; default?: unknown }>
  queryTemplates?: Array<{ label: string; text: string }>
  objectQuery?: { select?: string; count?: string }
  objectDetails?: { groups: string[]; types: string[] }
  views?: Array<{ id: string; title: string; type: 'view' | 'settings'; actions: string[] }>
}
export interface DbWorkbenchExecuteInput extends DbExecuteInput {
  executionId?: string
  /** Quick rejects writes and limits returned rows to 200. */
  surface?: 'quick' | 'shell'
}
export interface DbExecutionResult {
  executionId: string
  results: QueryResult[]
  durationMs: number
  state: 'completed' | 'cancelled'
}
export type DbInspectionKind = 'client' | 'sessions' | 'resources' | 'locks' | 'queries' | 'jobs'
export interface DbInspection {
  kind: DbInspectionKind
  state: DbFeatureState
  source: 'enest-client' | 'database-server'
  sampledAt: number
  reason?: string
  columns: Array<{ name: string; unit?: string }>
  rows: unknown[][]
  /** 驱动确认仍有未返回的行，不能将当前样本作为全量统计。 */
  truncated?: boolean
  /** No host CPU/memory inference is made from database statistics. */
  note?: string
}
export interface DbCompareInput {
  /** Optional one-use run identifier used to cancel the two isolated read connections. */
  comparisonId?: string
  left: { sessionKey: string; sql: string }
  right: { sessionKey: string; sql: string }
  keyColumns: string[]
  /** Key names refer to left columns. Explicit mappings define the compared projection. */
  columnMappings?: Array<{ left: string; right: string; rule?: DbCompareValueRule }>
  defaultRule?: DbCompareValueRule
  maxRows?: number
}
export interface DbCompareStructureInput {
  comparisonId?: string
  left: { sessionKey: string; table: string }
  right: { sessionKey: string; table: string }
}
export interface DbCompareStructureResult {
  left: unknown
  right: unknown
  snapshot: 'independent-query-snapshots'
  comparedAt: number
}
export type DbCompareValueRule = 'strict' | 'text' | 'numeric' | 'json'
export interface DbCompareResult {
  left: QueryResult
  right: QueryResult
  rows: Array<{
    key: string
    status: 'equal' | 'left-only' | 'right-only' | 'different' | 'ambiguous'
    left?: unknown[]
    right?: unknown[]
    /** Left-side mapped column names whose values differ under the active rule. */
    differentColumns?: string[]
  }>
  partial: boolean
  snapshot: 'independent-query-snapshots'
  comparedAt: number
  columnMappings?: Array<{ left: string; right: string; rule: DbCompareValueRule }>
  coverage?: { leftRows: number; rightRows: number; leftTruncated: boolean; rightTruncated: boolean }
}
export interface DbKeyScanInput { sessionKey: string; cursor?: string; match?: string; count?: number }
export interface DbKeyScanResult { cursor: string; keys: string[]; hasMore: boolean }
export interface DbObjectScope { database?: string; schema?: string; type: SchemaObject['type'] }
export interface DbObjectDetail {
  state: 'available' | 'unavailable'
  reason?: string
  properties?: Array<[string, unknown]>
  parameters?: Array<{ position: number; name: string; mode: string; dataType: string }>
  parametersKnown?: boolean
  columns?: DbColumnMeta[]
  definition?: string
  definitionLabel?: string
  invocationTemplate?: string
}

export type DbWorkbenchRequest =
  | { action: 'drivers.list'; input?: Record<string, never> }
  | { action: 'driver.view'; input: { sessionKey: string; viewToken: string; operation: string; input?: unknown } }
  | { action: 'browse'; input: { sessionKey: string; table: TableRef; maxRows?: number; surface?: 'quick' | 'shell' } }
  | { action: 'keys.scan' | 'redis.scan'; input: DbKeyScanInput }
  | { action: 'objects.list'; input: DbObjectScope & { sessionKey: string } }
  | { action: 'objects.describe'; input: DbObjectScope & { sessionKey: string; name: string } }
  | { action: 'table.page'; input: DbTablePage & { sessionKey: string; surface?: 'quick' | 'shell' } }
  | { action: 'table.design.preview'; input: { sessionKey: string; design: DbTableDesign } }
  | { action: 'table.design.apply'; input: { sessionKey: string; design: DbTableDesign; previewToken?: string; confirmed?: boolean } }
  | { action: 'execute'; input: DbWorkbenchExecuteInput }
  | { action: 'cancel'; input: { sessionKey?: string; executionId?: string; comparisonId?: string } }
  | { action: 'transaction'; input: { sessionKey: string; operation: 'begin' | 'commit' | 'rollback' } }
  | { action: 'inspect'; input: { sessionKey: string; kind: DbInspectionKind } }
  | { action: 'compare'; input: DbCompareInput }
  | { action: 'compare.structure'; input: DbCompareStructureInput }
  | { action: 'test'; input: DbConnectionConfig }

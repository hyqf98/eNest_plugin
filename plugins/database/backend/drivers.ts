import type { HostDbConnectionConfig as DbConnectionConfig } from '@backend/hostDbConfig'
/** Database driver contract and lazy native adapter registry. Runs only in dbUtility. */
import type {
  BatchResult,
  CompletionCatalog,
  CompletionResponse,
  DbCompletionInput,
  DbDriverId,
  DbTestResult,
  QueryResult,
  RowChange,
  SchemaObject,
  TableDetail,
  TableRef
} from '@backend/contracts/ssh-db'
import type { DbInspectionKind, DbKeyScanInput, DbKeyScanResult, DbObjectDetail, DbObjectScope } from '@backend/contracts/db-workbench'
import type { DbDdlPreview, DbScalar, DbTableDesign, DbTablePage } from '@backend/contracts/db-table-operations'

export interface DriverHandle {
  id: DbDriverId
  raw: unknown
  config: DbConnectionConfig
  readOnly: boolean
  password?: string
  database?: string
  runtime?: Record<string, unknown>
  closed?: boolean
  controller?: AbortController
}

export interface DriverProcessRuntime {
  appExecPath: string
  trackProcess(pid: number): Promise<unknown>
  untrackProcess(pid: number): Promise<unknown>
}

export interface DriverExecuteOptions {
  maxRows?: number
  timeoutMs?: number
  params?: unknown[] | Record<string, unknown>
  signal?: AbortSignal
  executionId?: string
}

export interface DbDriver {
  id: DbDriverId
  label: string
  dialect: string
  defaultPort?: number
  isolatedReadOnly?: boolean
  clientTransport?: 'client pool' | 'client connection'
  canCloneReadOnly?(h: DriverHandle): boolean
  isStructuredRead?(query: string): boolean
  browseQuery?(h: DriverHandle, table: TableRef, limit: number): Promise<string> | string
  scanKeys?(h: DriverHandle, input: Omit<DbKeyScanInput, 'sessionKey' | 'count'> & { count: number }, signal: AbortSignal): Promise<DbKeyScanResult>
  tablePage?(h: DriverHandle, input: DbTablePage, columns: string[], primaryKey: string[]): { sql: string; params: DbScalar[]; limit: number; offset: number; stableOrder: boolean }
  tableDesign?(h: DriverHandle, input: DbTableDesign): Omit<DbDdlPreview, 'previewToken'>
  importPreview?(h: DriverHandle, change: Extract<RowChange, { type: 'insert' }>): string
  capabilities: {
    multiStatement: boolean
    explain: boolean
    schemas: boolean
    timeSeries: boolean
    fileBased: boolean
    updatableResult: boolean
    ddl: boolean
    import: boolean
  }
  test(config: DbConnectionConfig, password?: string, runtime?: DriverProcessRuntime): Promise<DbTestResult>
  open(config: DbConnectionConfig, password?: string, runtime?: DriverProcessRuntime): Promise<DriverHandle>
  close(h: DriverHandle): Promise<void>
  execute(
    h: DriverHandle,
    sql: string,
    opts?: DriverExecuteOptions
  ): Promise<QueryResult>
  cancel?(h: DriverHandle, executionId?: string): Promise<boolean>
  transaction?(h: DriverHandle, operation: 'begin' | 'commit' | 'rollback', signal?: AbortSignal): Promise<void>
  explain?(h: DriverHandle, sql: string, options?: DriverExecuteOptions): Promise<QueryResult>
  listDatabases(h: DriverHandle): Promise<(string | { name: string; comment?: string })[]>
  listSchemas(h: DriverHandle, database?: string): Promise<string[]>
  listTables(h: DriverHandle, scope: { database?: string; schema?: string }): Promise<SchemaObject[]>
  listObjects?(h: DriverHandle, scope: DbObjectScope, signal: AbortSignal): Promise<SchemaObject[]>
  describeObject?(h: DriverHandle, object: DbObjectScope & { name: string }, signal: AbortSignal): Promise<DbObjectDetail>
  describeTable(
    h: DriverHandle,
    scope: { database?: string; schema?: string },
    table: string
  ): Promise<TableDetail>
  getDdl?(h: DriverHandle, scope: { database?: string; schema?: string }, table: string): Promise<string>
  completionCatalog(
    h: DriverHandle,
    scope: { database?: string; schema?: string }
  ): Promise<CompletionCatalog>
  complete?(input: DbCompletionInput, catalog: CompletionCatalog | null): CompletionResponse | undefined
  inspect?(h: DriverHandle, kind: DbInspectionKind, signal: AbortSignal): Promise<QueryResult | undefined>
  isViewWrite?(viewId: string, operation: string): boolean | undefined
  invokeView?(h: DriverHandle, viewId: string, operation: string, input: unknown, signal: AbortSignal, viewToken: string): Promise<unknown>
  releaseView?(h: DriverHandle, viewToken: string): void | Promise<void>
  applyBatch?(h: DriverHandle, changes: RowChange[], mode: 'stop-on-error' | 'continue'): Promise<BatchResult>
}

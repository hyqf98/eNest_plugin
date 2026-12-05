/**
 * catalog.ts — CompletionCatalog 缓存（TTL 60s）与 DDL/写语句判定
 */
import type { CompletionCatalog } from '@backend/contracts/ssh-db'

const CATALOG_TTL_MS = 60_000

interface CacheEntry {
  catalog: CompletionCatalog
  ts: number
}

const catalogCache = new Map<string, CacheEntry>()

export function catalogCacheKey(sessionKey: string, database?: string, schema?: string): string {
  return `${sessionKey}\u0000${database ?? ''}\u0000${schema ?? ''}`
}

export function setCatalog(
  sessionKey: string,
  database: string | undefined,
  schema: string | undefined,
  catalog: CompletionCatalog
): void {
  catalogCache.set(catalogCacheKey(sessionKey, database, schema), {
    catalog,
    ts: Date.now()
  })
}

export function getCatalog(
  sessionKey: string,
  database?: string,
  schema?: string
): CompletionCatalog | null {
  const hit = catalogCache.get(catalogCacheKey(sessionKey, database, schema))
  if (!hit) return null
  if (Date.now() - hit.ts > CATALOG_TTL_MS) {
    catalogCache.delete(catalogCacheKey(sessionKey, database, schema))
    return null
  }
  return hit.catalog
}

/** DDL 检测后失效缓存（CREATE/ALTER/DROP/TRUNCATE） */
export function invalidateCatalog(sessionKey?: string): void {
  if (!sessionKey) {
    catalogCache.clear()
    return
  }
  for (const k of [...catalogCache.keys()]) {
    if (k.startsWith(`${sessionKey}\u0000`)) catalogCache.delete(k)
  }
}

export function isDdlSql(sql: string): boolean {
  return /^\s*(CREATE|ALTER|DROP|TRUNCATE|RENAME)\b/i.test(sql)
}

/** 是否为写/危险语句（readOnly 与 confirmed 策略用） */
export function isWriteSql(sql: string): boolean {
  return /^\s*(INSERT|UPDATE|DELETE|REPLACE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|CALL|MERGE|UPSERT|COPY|LOAD)\b/i.test(
    sql
  )
}

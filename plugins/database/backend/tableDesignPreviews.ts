import { createHash, randomBytes } from 'node:crypto'

export interface TableDesignPreviewGrant {
  pluginId: string
  sessionKey: string
  designHash: string
  sql: string
  scopeKey: string
  expiresAt: number
}

const TABLE_DESIGN_PREVIEW_TTL_MS = 5 * 60 * 1000
const MAX_PREVIEWS_PER_SESSION = 15
const grants = new Map<string, TableDesignPreviewGrant>()

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function hashTableDesign(design: unknown): string {
  return createHash('sha256').update(canonicalJson(design)).digest('hex')
}

function scopeOf(design: unknown): string {
  const table = design && typeof design === 'object' ? (design as { table?: unknown }).table : null
  return canonicalJson(table ?? null)
}

function prune(now = Date.now()): void {
  for (const [token, grant] of grants) {
    if (grant.expiresAt <= now) grants.delete(token)
  }
}

export function issueTableDesignPreview(pluginId: string, sessionKey: string, design: unknown, sql: string): string {
  prune()
  const scopeKey = scopeOf(design)
  // 新预览覆盖同一草稿目标的旧票据；不保留可被绕过的旧执行入口。
  for (const [token, grant] of grants) {
    if (grant.pluginId === pluginId && grant.sessionKey === sessionKey && grant.scopeKey === scopeKey) grants.delete(token)
  }
  let retained = 0
  for (const [token, grant] of [...grants].reverse()) {
    if (grant.sessionKey !== sessionKey) continue
    if (retained < MAX_PREVIEWS_PER_SESSION - 1) { retained++; continue }
    grants.delete(token)
  }
  const token = randomBytes(24).toString('base64url')
  grants.set(token, {
    pluginId,
    sessionKey,
    designHash: hashTableDesign(design),
    sql,
    scopeKey,
    expiresAt: Date.now() + TABLE_DESIGN_PREVIEW_TTL_MS
  })
  return token
}

export function tableDesignPreview(token: string): TableDesignPreviewGrant | null {
  prune()
  return grants.get(token) || null
}

export function deleteTableDesignPreview(token: string): void {
  grants.delete(token)
}

export function revokeTableDesignPreviews(sessionKey: string): void {
  for (const [token, grant] of grants) {
    if (grant.sessionKey === sessionKey) grants.delete(token)
  }
}

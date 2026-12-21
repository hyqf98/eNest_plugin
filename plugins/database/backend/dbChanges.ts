/**
 * dbChanges.ts — 行变更与 CSV 导入：applyChanges、importPreview/importRun
 */
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { HostDbImportPreviewInput as DbImportPreviewInput, HostDbImportRunInput as DbImportRunInput } from '@backend/hostDbConfig'
import type { BatchResult, DbApplyChangesInput, DbImportPreviewResult, DbImportRunResult, RowChange } from '@backend/contracts/ssh-db'
import { inSession, requireSession, assertWriteConfirmed, sessions } from './dbSessionCore'

// —— CSV 导入（Spec DB-G P0 最小）——

const MAX_IMPORT_BYTES = 64 * 1024 * 1024
const MAX_CSV_ROW_BYTES = 1024 * 1024

/** CSV is parsed in the utility process, one logical row at a time. */
async function* csvRows(input: { csvText?: string; filePath?: string; options?: { delimiter?: string } }): AsyncGenerator<string[]> {
  const delimiter = input.options?.delimiter || ','
  if (delimiter.length !== 1) throw new Error('CSV delimiter must be one character')
  let source: AsyncIterable<string>
  let file: ReturnType<typeof createReadStream> | undefined
  if (input.csvText !== undefined) {
    if (Buffer.byteLength(input.csvText) > MAX_IMPORT_BYTES) throw new Error('CSV input exceeds 64 MiB')
    source = (async function* () { yield input.csvText! })()
  } else if (input.filePath) {
    const path = resolve(input.filePath)
    if ((await stat(path)).size > MAX_IMPORT_BYTES) throw new Error('CSV input exceeds 64 MiB')
    file = createReadStream(path, { encoding: 'utf8' })
    source = file as AsyncIterable<string>
  } else throw new Error('csvText or filePath required')
  let cell = '', row: string[] = [], quoted = false, quotePending = false, skipLf = false, bytes = 0, rowBytes = 0
  let firstCharacter = true
  try {
    for await (const chunk of source) {
      bytes += Buffer.byteLength(chunk)
      if (bytes > MAX_IMPORT_BYTES) throw new Error('CSV input exceeds 64 MiB')
      for (const ch of chunk) {
        if (firstCharacter) {
          firstCharacter = false
          if (ch === '\uFEFF') continue
        }
        rowBytes += Buffer.byteLength(ch)
        if (rowBytes > MAX_CSV_ROW_BYTES) throw new Error('CSV row exceeds 1 MiB')
        if (skipLf) { skipLf = false; if (ch === '\n') continue }
        if (quotePending) {
          quotePending = false
          if (ch === '"') { cell += '"'; continue }
          quoted = false
        }
        if (quoted) { if (ch === '"') quotePending = true; else cell += ch; continue }
        if (ch === '"' && cell.length === 0) { quoted = true; continue }
        if (ch === delimiter) { row.push(cell); cell = ''; continue }
        if (ch === '\n' || ch === '\r') {
          if (row.length || cell.length) { row.push(cell); yield row }
          cell = ''; row = []; rowBytes = 0; skipLf = ch === '\r'; continue
        }
        cell += ch
      }
    }
    if (quoted && !quotePending) throw new Error('CSV contains an unterminated quoted field')
    if (row.length || cell.length) { row.push(cell); yield row }
  } finally { file?.destroy() }
}

function normalizeTargetColumns(sourceColumns: string[], requested?: string[]): string[] {
  if (requested === undefined) return [...sourceColumns]
  if (!Array.isArray(requested) || requested.length !== sourceColumns.length) throw new Error('映射字段数量与 CSV 列数不一致')
  const targets = requested.map((name) => String(name || '').trim())
  if (targets.some((name) => !name)) throw new Error('每个 CSV 列都必须选择目标字段')
  if (new Set(targets).size !== targets.length) throw new Error('一个目标字段不能被重复映射')
  return targets
}

async function importFingerprint(
  input: { csvText?: string; filePath?: string; table: DbImportPreviewInput['table']; options?: { delimiter?: string; hasHeader?: boolean } },
  targetColumns: string[]
): Promise<string> {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({
    table: input.table,
    delimiter: input.options?.delimiter || ',',
    hasHeader: input.options?.hasHeader !== false,
    targetColumns
  }))
  if (input.csvText !== undefined) hash.update(input.csvText)
  else if (input.filePath) {
    for await (const chunk of createReadStream(input.filePath)) hash.update(chunk)
  } else throw new Error('CSV input is unavailable')
  return hash.digest('hex')
}

export async function dbApplyChanges(pluginId: string, input: DbApplyChangesInput): Promise<BatchResult> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  if (!driver.applyBatch) throw new Error(`driver ${s.driverId} does not support applyChanges`)
  if (s.readOnly) throw new Error('read-only connection rejects applyChanges')
  assertWriteConfirmed(s, input.confirmed, 'applyChanges')
  const mode = input.mode === 'continue' ? 'continue' : 'stop-on-error'
  return inSession(s, 'row changes', () => driver.applyBatch!(s.handle, (input.changes ?? []) as RowChange[], mode))
}

export async function dbImportPreview(pluginId: string, input: DbImportPreviewInput): Promise<DbImportPreviewResult> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  if (!driver.capabilities.import || !driver.importPreview) throw new Error('Import preview is unavailable for this driver')
  const sampleN = Math.max(1, Math.min(100, input.options?.sampleRows || 20))
  let columns: string[] = [], count = 0
  const sampleRows: string[][] = []
  for await (const row of csvRows(input)) {
    if (sessions.get(s.sessionKey) !== s) throw new Error('database import cancelled')
    if (!columns.length) {
      columns = input.options?.hasHeader === false ? row.map((_, i) => `col_${i + 1}`) : row
      if (input.options?.hasHeader !== false) continue
    }
    count++
    if (count % 250 === 0) await new Promise<void>(resolve => setImmediate(resolve))
    if (sampleRows.length < sampleN) sampleRows.push(row)
  }
  const targetCols = normalizeTargetColumns(columns, input.options?.columns)
  return { columns, sampleRows, totalRowsEstimate: count,
    mappedColumns: columns.map((c, i) => ({ source: c, target: targetCols[i] })),
    sqlPreview: sampleRows.slice(0, 3).map(row => driver.importPreview!(s.handle, { type: 'insert', table: input.table, values: Object.fromEntries(targetCols.map((name, i) => [name, row[i]])) })),
    previewToken: await importFingerprint(input, targetCols) }
}

async function importRun(pluginId: string, input: DbImportRunInput, signal: AbortSignal): Promise<DbImportRunResult> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  if (s.readOnly) throw new Error('Read-only connection rejects import')
  if (!driver.capabilities.import || !driver.applyBatch) throw new Error('Import unavailable for this driver')
  if (input.options?.conflict && input.options.conflict !== 'insert') throw new Error('Only insert conflict policy is currently supported')
  if (!input.previewToken) throw new Error('请先预览导入内容，再确认导入')
  assertWriteConfirmed(s, input.confirmed, 'import')
  const started = Date.now(); let columns: string[] = [], target: string[] = [], inserted = 0, failed = 0
  let cancelled = false
  const errors: string[] = [], batch: RowChange[] = []
  const flush = async () => {
    if (!batch.length) return
    const result = await driver.applyBatch!(s.handle, batch.splice(0), 'continue')
    for (const row of result.results) { if (row.ok) inserted++; else { failed++; if (errors.length < 20) errors.push(row.error || 'Insert failed') } }
  }
  for await (const row of csvRows(input)) {
    if (sessions.get(s.sessionKey) !== s || s.handle.closed) throw new Error('database import cancelled')
    if (signal.aborted) { cancelled = true; break }
    if (!columns.length) {
      columns = input.options?.hasHeader === false ? row.map((_, i) => `col_${i + 1}`) : row
      target = normalizeTargetColumns(columns, input.options?.columns)
      if (await importFingerprint(input, target) !== input.previewToken) throw new Error('CSV 来源或字段映射在预览后发生变化，请重新预览')
      if (input.options?.hasHeader !== false) continue
    }
    if (row.length !== target.length) { failed++; if (errors.length < 20) errors.push('CSV column count does not match target'); continue }
    batch.push({ type: 'insert', table: input.table, values: Object.fromEntries(target.map((name, i) => [name, row[i] === '' ? null : row[i]])) })
    if (batch.length >= 200) {
      await flush()
      if (signal.aborted) { cancelled = true; break }
    }
  }
  if (signal.aborted) cancelled = true
  if (!cancelled) await flush()
  return {
    ok: !cancelled && failed === 0,
    inserted,
    failed,
    skipped: 0,
    processed: inserted + failed,
    cancelled,
    errors: errors.length ? errors : undefined,
    durationMs: Date.now() - started
  }
}

export async function dbImportRun(pluginId: string, input: DbImportRunInput): Promise<DbImportRunResult> {
  const session = requireSession(pluginId, input.sessionKey)
  const controller = new AbortController()
  let finish = () => {}
  const finished = new Promise<void>((resolve) => { finish = resolve })
  const token = { cancel: () => controller.abort(new Error('database import cancelled')), finished }
  session.busyCancel = token
  try {
    return await inSession(session, 'CSV import', () => importRun(pluginId, input, controller.signal))
  } finally {
    if (session.busyCancel === token) session.busyCancel = undefined
    finish()
  }
}

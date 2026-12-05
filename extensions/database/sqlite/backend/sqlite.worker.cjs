const { DatabaseSync, constants } = require('node:sqlite')

let database
process.once('disconnect', () => process.exit(0))

function wire(value) {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Uint8Array) return { $binary: Buffer.from(value).toString('base64') }
  return value
}

function openDatabase(path, readOnly) {
  if (database) throw new Error('SQLite connection already open')
  database = new DatabaseSync(path, { readOnly, allowExtension: false })
  if (typeof database.setAuthorizer !== 'function') throw new Error('SQLite host authorizer is unavailable')
  database.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY')
  database.setAuthorizer((action, first, second) => {
    if (action === constants.SQLITE_ATTACH || action === constants.SQLITE_DETACH) return constants.SQLITE_DENY
    if (action === constants.SQLITE_PRAGMA && ['temp_store_directory', 'data_store_directory', 'writable_schema', 'trusted_schema', 'temp_store'].includes(String(first).toLowerCase())) return constants.SQLITE_DENY
    if (action === constants.SQLITE_FUNCTION && ['load_extension', 'readfile', 'writefile', 'eval'].includes(String(second || first).toLowerCase())) return constants.SQLITE_DENY
    if (action === constants.SQLITE_CREATE_VTABLE && !['fts3', 'fts4', 'fts5', 'rtree', 'rtree_i32'].includes(String(second).toLowerCase())) return constants.SQLITE_DENY
    return constants.SQLITE_OK
  })
}

function execute(sql, params, maxRows) {
  const started = Date.now(), statement = database.prepare(sql)
  statement.setReadBigInts(true)
  if (statement.setReturnArrays) statement.setReturnArrays(true)
  const columns = statement.columns().map(column => ({ name: column.name, dataType: column.type }))
  const bindings = Array.isArray(params) ? params : params ? [params] : []
  const rows = []
  let affectedRows, truncated = false, bytes = 0
  if (!columns.length) affectedRows = Number(statement.run(...bindings).changes)
  else for (const row of statement.iterate(...bindings)) {
    if (rows.length >= maxRows) { truncated = true; break }
    const values = Array.isArray(row) ? row.map(wire) : columns.map(column => wire(row[column.name]))
    bytes += Buffer.byteLength(JSON.stringify(values))
    if (bytes > 6 * 1024 * 1024) throw new Error('Result exceeds 6 MiB; narrow the query')
    rows.push(values)
  }
  return { sql, columns, rows, rowCount: rows.length, affectedRows, truncated, durationMs: Date.now() - started }
}

process.on('message', ({ id, type, path, readOnly, sql, params, maxRows }) => {
  if (type === 'close') {
    try { database?.close() } finally { process.exit(0) }
  }
  try {
    if (type === 'open') { openDatabase(path, readOnly); process.send({ id }) }
    else process.send({ id, result: execute(sql, params, maxRows) })
  } catch (error) { process.send({ id, error: error.message }) }
})

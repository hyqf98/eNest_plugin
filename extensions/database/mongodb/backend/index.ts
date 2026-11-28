import { adapterBase, tableResult } from '@backend/adapterUtils'
import { jsonCompletion } from '@backend/nativeLanguage'
import { normalizeLimit, ResultBudget } from '@backend/queryPolicy'

const driver = adapterBase('mongodb', 'MongoDB', 'mongodb', 27017)
driver.isolatedReadOnly = true
driver.clientTransport = 'client pool'
driver.isStructuredRead = text => {
  const value = JSON.parse(text)
  return !!value && ['find', 'count', 'aggregate'].includes(value.operation) && !/"\$(out|merge)"\s*:/.test(JSON.stringify(value.pipeline || []))
}
driver.browseQuery = (_handle, table) => JSON.stringify({ collection: table.table, operation: 'find', filter: {} })
driver.open = async (config, password) => {
  const { MongoClient } = await import('mongodb')
  const uri = String(config.options?.uri || `mongodb://${config.host || '127.0.0.1'}:${config.port ?? 27017}`)
  const client = new MongoClient(uri, { auth: config.username ? { username: config.username, password: password || '' } : undefined,
    authSource: String(config.options?.authSource || config.database || 'admin'), tls: config.options?.ssl === true,
    serverSelectionTimeoutMS: 10000, maxPoolSize: Math.max(1, Math.min(20, Number(config.options?.poolSize) || 5)), promoteLongs: false, promoteValues: false })
  const runtime = { total: 0, active: 0, waiting: 0 }
  client.on('connectionCreated', () => runtime.total++)
  client.on('connectionClosed', () => runtime.total--)
  client.on('connectionCheckOutStarted', () => runtime.waiting++)
  client.on('connectionCheckedOut', () => { runtime.waiting--; runtime.active++ })
  client.on('connectionCheckOutFailed', () => runtime.waiting--)
  client.on('connectionCheckedIn', () => runtime.active--)
  try { await client.connect(); await client.db(config.database).command({ ping: 1 }) } catch (error) { await client.close(); throw error }
  return { id: 'mongodb', raw: client, config, password, database: config.database, readOnly: !!config.options?.readOnly, runtime }
}
driver.close = async handle => { await (handle.raw as import('mongodb').MongoClient).close(); handle.closed = true }
driver.execute = async (handle, text, opts) => {
  const { BSON } = await import('mongodb'), started = Date.now(), max = normalizeLimit(opts?.maxRows)
  const query = BSON.EJSON.parse(text, { relaxed: false }) as Record<string, unknown>
  if (!query.collection || !query.operation) throw new Error('MongoDB query requires {collection, operation, filter?/pipeline?/document?}')
  const collection = (handle.raw as import('mongodb').MongoClient).db(handle.database).collection(String(query.collection))
  const options = { signal: opts?.signal, maxTimeMS: opts?.timeoutMs || 30000 }
  const documents: unknown[] = []
  const budget = new ResultBudget()
  if (query.operation === 'find' || query.operation === 'aggregate') {
    let cursor: import('mongodb').AbstractCursor
    if (query.operation === 'find') {
      const find = collection.find((query.filter || {}) as import('mongodb').Filter<import('mongodb').Document>, { ...options,
        projection: query.projection as import('mongodb').Document | undefined }).limit(max + 1)
      if (query.sort) find.sort(query.sort as import('mongodb').Sort)
      cursor = find
    } else {
      if (!Array.isArray(query.pipeline)) throw new Error('pipeline must be an array')
      const plan = query.pipeline as import('mongodb').Document[]
      if (plan.some(stage => '$out' in stage || '$merge' in stage)) throw new Error('Writing aggregation stages are not supported; use explicit document operations')
      cursor = collection.aggregate([...plan, { $limit: max + 1 }], options)
    }
    try { for await (const doc of cursor) { const safe = BSON.EJSON.serialize(doc, { relaxed: false }); budget.add(safe); documents.push(safe) } }
    finally { await cursor.close() }
  } else if (query.operation === 'count') documents.push({ count: await collection.countDocuments((query.filter || {}) as import('mongodb').Document, options) })
  else {
    if (handle.readOnly) throw new Error('Read-only connection rejects document writes')
    if (query.operation === 'insertOne') documents.push(await collection.insertOne(query.document as import('mongodb').Document))
    else if (query.operation === 'updateOne') documents.push(await collection.updateOne(query.filter as import('mongodb').Document, query.update as import('mongodb').Document))
    else if (query.operation === 'deleteOne') documents.push(await collection.deleteOne(query.filter as import('mongodb').Document))
    else throw new Error('Supported MongoDB operations: find, aggregate, count, insertOne, updateOne, deleteOne')
  }
  return { ...tableResult(text, started, ['document'], documents.map(doc => [BSON.EJSON.serialize(doc, { relaxed: false })]), max), format: 'document' }
}
driver.listDatabases = async handle => (await (handle.raw as import('mongodb').MongoClient).db().admin().listDatabases({ nameOnly: true })).databases.map(database => database.name)
driver.listTables = async (handle, scope) => (await (handle.raw as import('mongodb').MongoClient).db(scope.database || handle.database).listCollections({}, { nameOnly: true }).toArray()).map(collection => ({ name: collection.name, type: 'collection', database: scope.database || handle.database }))
driver.describeTable = async (handle, scope, table) => {
  const collection = (handle.raw as import('mongodb').MongoClient).db(scope.database || handle.database).collection(table)
  const docs = await collection.find({}).limit(50).toArray()
  const names = [...new Set(docs.flatMap(doc => Object.keys(doc)))]
  return { table, columns: names.map(name => ({ name, dataType: 'sampled BSON', primaryKey: name === '_id' })), indexes: (await collection.indexes()).map(index => ({ name: index.name || '', columns: Object.keys(index.key), unique: !!index.unique })), comment: 'Fields inferred from at most 50 documents; documents may contain additional fields.' }
}
driver.inspect = async (handle, kind, signal) => {
  if (!['sessions','resources','queries'].includes(kind)) return undefined
  const { BSON } = await import('mongodb'), db = (handle.raw as import('mongodb').MongoClient).db('admin')
  const command = kind === 'resources' ? { serverStatus: 1 } : { currentOp: 1, $all: true }
  const value = await db.command(command, { signal, timeoutMS: 5000 })
  return tableResult('', Date.now(), ['document'], [[BSON.EJSON.serialize(value, { relaxed: false })]], 1)
}
const queryFields = 'collection operation filter projection sort pipeline document update'.split(' ')
const operations = 'find aggregate count insertOne updateOne deleteOne'.split(' ')
const operators = '$match $group $project $sort $limit $unwind $lookup $set $unset $inc $eq $ne $gt $gte $lt $lte $in $and $or'.split(' ')
driver.complete = jsonCompletion('MongoDB', [
  ['find documents', '{"collection":"collection_name","operation":"find","filter":{},"projection":{},"sort":{"_id":1}}'],
  ['aggregate documents', '{"collection":"collection_name","operation":"aggregate","pipeline":[{"$match":{}},{"$limit":100}]}']
], ({ before, after }, catalog) => {
  if (/"operation"\s*:$/.test(before)) return operations.map(label => ({ label }))
  if (/"collection"\s*:$/.test(before)) return (catalog?.tables || []).map(table => ({ label: table.name, kind: 'table' }))
  if (!/[{,]$/.test(before)) return []
  const fields = catalog?.tables.flatMap(table => table.columns.map(column => column.name)) || []
  return [...queryFields, ...operators, ...fields].map(label => ({ label, insertText: JSON.stringify(label) + (after.startsWith(':') ? '' : ': ') }))
})
export default driver

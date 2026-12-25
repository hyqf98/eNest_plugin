/* 临时假宿主：内存存储 + 固定后端返回。只给 __dbtest.html 用。用户正在看这个页面，清理前先问。 */
(() => {
  const kv = new Map(); const L = new Map(); const cap = (s) => ({ state: s }); const d = (ms) => new Promise((r) => setTimeout(r, ms))
  const mysql = { id: 'mysql', label: 'MySQL', family: 'relational', language: 'sql', transport: 'native', completion: true, capabilities: { connect: cap('available'), multiStatement: cap('available'), explain: cap('available'), updatableResult: cap('available'), tablePage: cap('available'), ddl: cap('available'), edit: cap('available'), crud: cap('available') }, objectDetails: { groups: ['view'] }, connectionFields: [], settings: [], views: [] }
  const pg = { ...mysql, id: 'postgres', label: 'PostgreSQL', capabilities: { ...mysql.capabilities, schemas: cap('available') } }
  const cols = [{ name: 'id', dataType: 'bigint', primaryKey: true, comment: '订单主键编号' }, { name: 'order_no', dataType: 'varchar', comment: '订单编号，对外展示给客户的唯一单号' }, { name: 'customer', dataType: 'varchar', comment: '客户姓名' }, { name: 'amount', dataType: 'decimal', comment: '订单总金额' }, { name: 'status', dataType: 'varchar', comment: '订单状态' }, { name: 'created_at', dataType: 'datetime', comment: '下单时间' }]
  const rows = Array.from({ length: 200 }, (_, i) => [i + 1, `SO2026${990001 - i}`, ['赵子昂', '钱若曦', '孙明远', '李思涵', '周嘉树'][i % 5], +((Math.sin(i) * 5000 + 5000).toFixed(2)), ['已支付', '待发货', '已完成', '已取消'][i % 4], `2026-12-${String((i % 22) + 1).padStart(2, '0')} 09:11:11`])
  const result = (n = 200, o = 0) => ({ columns: cols, rows: rows.slice(o, o + n), rowCount: Math.min(n, 200 - o), truncated: o + n < 200, rowIdentity: { keyColumns: ['id'], keys: rows.slice(o, o + n).map((r) => [r[0]]) }, editable: true, page: { offset: o, limit: n, hasMore: o + n < 200 } })
  const tables = ['orders', 'order_items', 'customers', 'customer_address', 'products', 'inventory', 'payments', 'refunds', 'coupons', 'reviews', 'favorites', 'sessions']
  let tick = 0
  const inspect = (kind) => { tick++; const w = (b, a, s = 1) => Math.max(0, Math.round(b + Math.sin(tick / 3 * s) * a + (Math.random() - 0.5) * a * 0.8)); const m = {
    client: { columns: ['metric', 'value'], rows: [['transport', 'mysql2'], ['total', w(24, 6)], ['active', w(9, 4)], ['idle', w(14, 5)], ['waiting', w(2, 2)]] },
    sessions: { columns: [{ name: 'id' }, { name: 'time', unit: 's' }, { name: 'state' }], rows: Array.from({ length: 6 }, (_, i) => [1000 + i, w(3 + i * 4, 2), i < 2 ? 'active' : 'idle']) },
    queries: { columns: [{ name: 'query' }, { name: 'time', unit: 'ms' }, { name: 'state' }], rows: [['SELECT …', w(420, 160), 'running'], ['UPDATE …', w(95, 30), 'running']] },
    resources: { columns: ['metric', 'value'], rows: [['threads_running', w(6, 3)], ['threads_connected', w(38, 8)], ['innodb_buffer_pool_wait', w(0, 1)], ['slow_queries', w(12, 9)]] },
    locks: { columns: [{ name: 'object' }, { name: 'status' }], rows: [['shop.orders', 'granted'], ['shop.inventory', 'waiting']] },
    jobs: { columns: [{ name: 'name' }, { name: 'status' }, { name: 'time', unit: 's' }], rows: [['vacuum', 'running', w(120, 20)], ['refresh', 'queued', 0]] } }
    return { kind, sampledAt: Date.now(), state: 'available', ...m[kind] } }
  const store = { 'db.connections': [
    { id: 'c1', name: '商城生产库', driver: 'mysql', host: '10.0.8.21', database: 'shop', env: 'prod', readOnly: true, favorite: true, secretRef: 'v://c1', options: {} },
    { id: 'c2', name: '商城预发库', driver: 'mysql', host: '10.0.9.15', database: 'shop', env: 'staging', options: {} },
    { id: 'c3', name: '报表仓库', driver: 'postgres', host: 'pg.internal', database: 'dw', env: 'prod', readOnly: true, options: {} },
    { id: 'c5', name: '本地开发库', driver: 'mysql', host: '127.0.0.1', database: 'shop_dev', env: 'dev', options: {} } ],
    'db.connectionGroups': [], 'db.sessions': [], 'db.activeSessionId': null,
    'db.queryHistory': [{ id: 'h1', connectionId: 'c1', sql: 'SELECT status, COUNT(*) AS n FROM orders GROUP BY status', rowCount: 4, durationMs: 42, ts: Date.now() - 3600e3 }], 'db.completionUsage': {}, 'db.ui': {} }
  const tableComments = { orders: '订单主表', order_items: '订单明细', customers: '客户资料', payments: '支付流水' }
  const tableNode = (n) => ({ name: n, type: 'table', comment: tableComments[n] || '' })
  const tree = (i) => { const p = i?.parent || i?.node?.type; if (!p || p === 'root') return [{ name: 'shop', type: 'database', comment: '商城业务库', children: tables.map(tableNode) }]; if (p === 'database' || p === 'schema') return tables.map(tableNode); return [] }
  let h; const on = (e, f) => { if (!L.has(e)) L.set(e, new Set()); L.get(e).add(f); return () => L.get(e)?.delete(f) }
  h = { backend: { call: async (m, a) => { await d(50); if (m === 'db.authorize') return true; if (m === 'db.workbench') { const { action, input = {} } = a[0]; if (action === 'drivers.list') return [mysql, pg]; if (action === 'table.page' || action === 'browse') return result(input.limit || 200, input.offset || 0); if (action === 'execute') return { results: [result(50, 0)] }; if (action === 'transaction') return { active: input.operation === 'begin' }; if (action === 'inspect') return inspect(input.kind); if (action === 'cancel') return true; throw new Error('not mocked: ' + action) } if (m === 'db.open') return { sessionKey: a[0]?.sessionKey || 'sk', transactionActive: false, dialect: 'mysql' }; if (m === 'db.close' || m === 'db.cancel') return true; if (m === 'db.listSessions') return []; if (m === 'db.schema.tree') return tree(a[0]); if (m === 'db.schema.describe') return { columns: cols, primaryKey: ['id'], indexes: [] }; if (m === 'db.schema.ddl') return ''; if (m === 'db.test') return { ok: true }; if (m === 'db.completion.suggest') return { items: [] }; if (m === 'db.explain') return []; throw new Error('not mocked: ' + m) }, stop: async () => true },
    storage: { get: async (k) => (kv.has(k) ? structuredClone(kv.get(k)) : store[k] === undefined ? null : structuredClone(store[k])), set: async (k, v) => { kv.set(k, structuredClone(v)); return true }, remove: async (k) => { kv.delete(k); return true }, flush: async () => true, commit: async (ops) => { for (const op of ops || []) { if (op.op === 'set') kv.set(op.key, structuredClone(op.value)); else if (op.op === 'remove') kv.delete(op.key) } return { ok: true } } },
    vault: { set: async () => 'v://n', has: async () => true, remove: async () => true }, ui: { toast: async () => true, setTitle: async () => true, dismissQuick: async () => true }, notify: async () => true, clipboard: { writeText: async () => true }, log: { write: async () => true },
    on: (e, f) => on(e, f), off: (e, f) => L.get(e)?.delete(f), onEnter: (f) => on('enter', f), onBeforeClose: (f) => on('beforeclose', f), theme: { tokens: async () => ({}) }, appearance: { get: async () => ({ mode: 'light' }) } }
  window.enest = h; window.zapi = h
})()

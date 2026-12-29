/**
 * sync-page.js — 数据同步任务页：选一个源 + 若干目标，把源表的数据同步到目标表。
 * 两种模式：覆盖（目标表清空后全量写入）/ 增量（按主键 upsert：有则更新，无则插入）。
 * 页面本身只做表单和进度；真正读写走 DbHost（源端分页读，目标端开事务批量写），不改后端。
 * 一个目标一条进度；目标之间串行，同一时间只写一个库。
 */

import { DbHost } from '../../api.js'
import { state, getConnection } from '../../store.js'
import { driverDescriptor } from '../../driverDirectory.js'
import { svg } from '../../icons.js'

const PAGE_SIZE = 500
const BATCH = 200

const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const q = (name, dialect) => {
  const quote = /postgres|sqlite|tdengine/i.test(dialect || '') ? '"' : '`'
  return `${quote}${String(name).replace(new RegExp(quote, 'g'), `${quote}${quote}`)}${quote}`
}

/** 可作为源或目标的连接：驱动能读写的；只读连接只能做源 */
function candidates() {
  return state.connections.filter((c) => driverDescriptor(c.driver))
}

export function mountSyncPage(root, { onClose, seed = {} }) {
  const form = { source: seed.connectionId || '', sourceDb: '', sourceTable: seed.table || '', targets: [], mode: 'incremental', batchSize: BATCH }
  let sessions = new Map()
  let running = false
  let disposed = false

  const paint = () => { root.innerHTML = markup(); bind() }
  const stop = () => { running = false }

  async function ensureSession(connectionId, { fresh = false } = {}) {
    if (!fresh && sessions.has(connectionId)) return sessions.get(connectionId)
    const conn = getConnection(connectionId)
    if (!conn) throw new Error('连接已删除')
    const key = `sync:${connectionId}:${Date.now()}`
    const r = await DbHost.open({ config: { connectionId: conn.id, driver: conn.driver, host: conn.host, port: conn.port, database: conn.database, username: conn.username, secretRef: conn.secretRef, options: { ...(conn.options || {}), readOnly: false } }, sessionKey: key })
    const sk = r?.sessionKey || r?.key || key
    sessions.set(connectionId, sk)
    return sk
  }

  async function listTables(connectionId) {
    const conn = getConnection(connectionId)
    const sk = await ensureSession(connectionId)
    const t = await DbHost.schema.tree({ sessionKey: sk, connectionId, parent: 'root', node: { type: 'root' } })
    const list = Array.isArray(t) ? t : []
    const out = []
    const walk = (nodes, database) => { for (const n of nodes || []) { if (n?.type === 'database') walk(n.children, n.name); else if (['table', 'view', 'materialized_view'].includes(n?.type)) out.push({ name: n.name, database: database || conn.database, type: n.type }) } }
    walk(list, conn.database)
    return out
  }

  async function describe(connectionId, table) {
    const sk = await ensureSession(connectionId)
    const d = await DbHost.schema.describe({ sessionKey: sk, table: table.name })
    return { columns: (d?.columns || []).map((c) => c.name), primaryKey: d?.primaryKey || (d?.columns || []).filter((c) => c.primaryKey || c.pk).map((c) => c.name) }
  }

  function markup() {
    const conns = candidates()
    const source = getConnection(form.source)
    const targetIds = new Set(form.targets.map((t) => t.connectionId))
    const targetsHtml = form.targets.map((t, i) => targetRow(t, i, conns)).join('')
    return `<div class="db-task-page db-sync-page" data-sync-page>
      <header class="db-task-head"><div><span class="db-task-eyebrow">数据同步</span><h1>同步到多个目标</h1><p>从一个源读取，写入一个或多个目标。覆盖会清空目标表，增量按主键合并。</p></div><div class="db-task-head-actions"><button type="button" class="btn" data-act="close">关闭</button></div></header>
      <section class="db-form-step">
        <header><span>1</span><div><h2>选择源</h2><p>读取数据的一方。</p></div></header>
        <div class="sync-grid">
          <label>源连接<select data-f="source"><option value="">选择连接</option>${conns.map((c) => `<option value="${esc(c.id)}" ${form.source === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label>源表<select data-f="sourceTable" ${form.source ? '' : 'disabled'}>${form.sourceTables?.length ? form.sourceTables.map((t) => `<option value="${esc(t.name)}" ${form.sourceTable === t.name ? 'selected' : ''}>${esc(t.name)}</option>`).join('') : '<option value="">先选择连接</option>'}</select></label>
        </div>
        ${form.sourceError ? `<p class="sync-note error">${esc(form.sourceError)}</p>` : ''}
      </section>
      <section class="db-form-step">
        <header><span>2</span><div><h2>选择目标</h2><p>可以多个，按顺序依次写入。</p></div></header>
        <div class="sync-targets">${targetsHtml || '<div class="pk-empty-state is-compact"><span>还没有目标，点下面「添加目标」。</span></div>'}</div>
        <div class="sync-target-actions"><button type="button" class="btn" data-act="add-target" ${conns.length <= 1 ? 'disabled' : ''}>+ 添加目标</button></div>
      </section>
      <section class="db-form-step">
        <header><span>3</span><div><h2>同步方式</h2><p>覆盖危险，会清空目标表。</p></div></header>
        <div class="sync-modes" role="radiogroup">
          <label class="sync-mode ${form.mode === 'incremental' ? 'active' : ''}"><input type="radio" name="sync-mode" value="incremental" ${form.mode === 'incremental' ? 'checked' : ''}><strong>增量</strong><small>按主键合并：有则更新，无则插入</small></label>
          <label class="sync-mode ${form.mode === 'overwrite' ? 'active' : ''}"><input type="radio" name="sync-mode" value="overwrite" ${form.mode === 'overwrite' ? 'checked' : ''}><strong>覆盖</strong><small>清空目标表后全量写入</small></label>
        </div>
        ${form.mode === 'overwrite' && form.targets.length ? '<p class="sync-note warn">覆盖模式会先清空每个目标表，请确认目标连接选对了。</p>' : ''}
      </section>
      <footer class="sync-foot">
        <div class="sync-progress" data-progress>
          ${running ? '<div class="enest-progress" role="progressbar" aria-label="同步数据" data-indeterminate="true"></div>' : ''}
          ${form.progressHtml || ''}
        </div>
        <div class="sync-foot-actions">
          <button type="button" class="btn" data-act="stop" ${running ? '' : 'disabled'}>停止</button>
          <button type="button" class="btn primary" data-act="run" ${running || !form.source || !form.sourceTable || !form.targets.length ? 'disabled' : ''}>${form.mode === 'overwrite' ? '开始覆盖同步' : '开始增量同步'}</button>
        </div>
      </footer>
    </div>`
  }

  function targetRow(t, i, conns) {
    const conn = getConnection(t.connectionId)
    const others = conns.filter((c) => c.id !== form.source)
    return `<div class="sync-target" data-target="${i}">
      <label>目标连接 ${i + 1}<select data-tf="connectionId">${others.map((c) => `<option value="${esc(c.id)}" ${t.connectionId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <label>目标表<select data-tf="table" ${t.tables?.length ? '' : 'disabled'}>${t.tables?.length ? t.tables.map((x) => `<option value="${esc(x.name)}" ${t.table === x.name ? 'selected' : ''}>${esc(x.name)}</option>`).join('') : '<option value="">先选连接</option>'}</select></label>
      <button type="button" class="btn icon" data-act="remove-target" title="移除" aria-label="移除">${svg('close')}</button>
    </div>`
  }

  function bind() {
    root.querySelector('[data-act=close]').onclick = () => onClose?.()
    root.querySelectorAll('[data-tf]').forEach((el) => el.onchange = () => {
      const i = Number(el.closest('[data-target]').dataset.target); form.targets[i][el.dataset.tf] = el.value
      if (el.dataset.tf === 'connectionId') { form.targets[i].table = ''; form.targets[i].tables = null; void loadTargetTables(i) }
      else paint()
    })
    root.querySelector('[data-f=source]').onchange = (e) => { form.source = e.target.value; form.sourceTable = ''; form.sourceTables = null; void loadSourceTables() }
    root.querySelector('[data-f=sourceTable]').onchange = (e) => { form.sourceTable = e.target.value; paint() }
    root.querySelector('[data-act=add-target]').onclick = () => {
      const others = candidates().filter((c) => c.id !== form.source && !form.targets.some((t) => t.connectionId === c.id))
      if (!others.length) return
      const t = { connectionId: others[0].id, table: '' }
      form.targets.push(t); paint(); void loadTargetTables(form.targets.length - 1)
    }
    root.querySelectorAll('[data-act=remove-target]').forEach((b) => b.onclick = () => { form.targets.splice(Number(b.closest('[data-target]').dataset.target), 1); paint() })
    root.querySelectorAll('input[name=sync-mode]').forEach((r) => r.onchange = () => { form.mode = root.querySelector('input[name=sync-mode]:checked').value; paint() })
    root.querySelector('[data-act=stop]').onclick = stop
    root.querySelector('[data-act=run]').onclick = () => void run()
  }

  async function loadSourceTables() {
    if (!form.source) { paint(); return }
    try { form.sourceTables = await listTables(form.source); form.sourceError = ''; if (!form.sourceTable && form.sourceTables.length) form.sourceTable = form.sourceTables[0].name } catch (e) { form.sourceTables = []; form.sourceError = e.message }
    if (!disposed) paint()
  }
  async function loadTargetTables(i) {
    const t = form.targets[i]; if (!t) return
    try { t.tables = await listTables(t.connectionId); if (!t.table && t.tables.length) t.table = t.tables.find((x) => x.name === form.sourceTable)?.name || t.tables[0].name } catch (e) { t.tables = []; t.error = e.message }
    if (!disposed) paint()
  }

  /**
   * 真正执行：逐目标串行。每个目标 = 一个事务：begin → 清空（覆盖时）→ 全部分批写入 → commit。
   * 中途任何失败、或用户点停止，都走同一个 finally 回滚，目标库不会留下写了一半的数据。
   * 同一时间只写一个库，读源和写目标共用一个取消标志；停止后等当前批次写完再退出。
   */
  let current = null
  function run() { const p = runInner(); current = p; p.finally(() => { if (current === p) current = null }); return p }
  async function runInner() {
    if (running) return
    running = true
    form.progressHtml = ''
    const source = getConnection(form.source)
    const targets = form.targets.filter((t) => t.connectionId && t.table)
    if (!source || !form.sourceTable || !targets.length) { running = false; paint(); return }
    const progress = targets.map((t) => ({ connectionId: t.connectionId, table: t.table, status: '等待', done: 0, error: '' }))
    form.progress = progress
    const renderProgress = () => { form.progressHtml = progress.map(progressRow).join(''); paint() }
    renderProgress()
    const begin = (key) => DbHost.workbench('transaction', { sessionKey: key, operation: 'begin' })
    const commit = async (key) => { try { await DbHost.workbench('transaction', { sessionKey: key, operation: 'commit' }) } catch (e) { await DbHost.workbench('transaction', { sessionKey: key, operation: 'rollback' }).catch(() => {}); throw e } }
    const rollback = (key) => DbHost.workbench('transaction', { sessionKey: key, operation: 'rollback' }).catch(() => {})
    try {
      const sourceKey = await ensureSession(form.source)
      const src = await describe(form.source, { name: form.sourceTable })
      const dialect = driverDescriptor(source.driver)?.language === 'mongodb' ? '' : source.driver
      for (let i = 0; i < targets.length && running; i++) {
        const t = targets[i], p = progress[i]
        p.status = '进行中'; renderProgress()
        let targetKey = '', inTx = false
        try {
          targetKey = await ensureSession(t.connectionId)
          const dst = await describe(t.connectionId, { name: t.table })
          const columns = src.columns.filter((c) => dst.columns.includes(c))
          if (!columns.length) throw new Error('源表和目标表没有同名列')
          if (form.mode === 'incremental' && !dst.primaryKey.length) throw new Error('目标表没有主键，不能做增量')
          await begin(targetKey); inTx = true
          if (form.mode === 'overwrite') await DbHost.execute({ sessionKey: targetKey, sql: `DELETE FROM ${q(t.table, dialect)}`, maxRows: 1, confirmed: true })
          let offset = 0, written = 0
          while (running) {
            const page = await DbHost.execute({ sessionKey: sourceKey, sql: `SELECT ${columns.map((c) => q(c, dialect)).join(', ')} FROM ${q(form.sourceTable, dialect)} ORDER BY ${src.primaryKey.map((c) => q(c, dialect)).join(', ') || q(columns[0], dialect)} LIMIT ${PAGE_SIZE} OFFSET ${offset}`, maxRows: PAGE_SIZE })
            // 驱动返回的是「列数组 + 行数组」，先按列名转成对象，写入时才能按名取值
            const names = (Array.isArray(page) ? [] : page?.columns || []).map((c) => c.name)
            const raw = Array.isArray(page) ? page : page?.rows || []
            const rows = raw.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]])))
            if (!rows.length) break
            for (let j = 0; j < rows.length && running; j += BATCH) {
              const chunk = rows.slice(j, j + BATCH)
              await DbHost.execute({ sessionKey: targetKey, sql: buildInsert(t.table, columns, chunk, dst.primaryKey, form.mode, dialect), maxRows: 1, confirmed: true })
              written += chunk.length; p.done = written; renderProgress()
            }
            offset += rows.length
          }
          if (!running) throw new Error('已停止')
          await commit(targetKey); inTx = false
          p.status = '完成'; p.done = written
        } catch (e) {
          if (inTx) await rollback(targetKey)
          p.status = running ? '失败' : '已停止'; p.error = running ? (e.message || String(e)) : ''
          if (!running) break
        }
        renderProgress()
      }
    } catch (e) {
      progress.forEach((p) => { if (p.status === '等待' || p.status === '进行中') { p.status = '失败'; p.error = e.message || String(e) } })
    } finally { running = false; renderProgress() }
  }

  function buildInsert(table, columns, rows, primaryKey, mode, dialect) {
    const head = `INSERT INTO ${q(table, dialect)} (${columns.map((c) => q(c, dialect)).join(', ')}) VALUES `
    const valuesSql = (row) => `(${columns.map((c) => literal(row[columns.indexOf(c)])).join(', ')})`
    const values = rows.map(valuesSql).join(', ')
    if (mode === 'incremental' && primaryKey.length) {
      const isMysql = /mysql/i.test(dialect)
      const isPg = /postgres/i.test(dialect)
      if (isMysql) return `${head}${values} ON DUPLICATE KEY UPDATE ${columns.filter((c) => !primaryKey.includes(c)).map((c) => `${q(c, dialect)}=VALUES(${q(c, dialect)})`).join(', ')}`
      if (isPg) return `${head}${values} ON CONFLICT (${primaryKey.map((c) => q(c, dialect)).join(', ')}) DO UPDATE SET ${columns.filter((c) => !primaryKey.includes(c)).map((c) => `${q(c, dialect)}=EXCLUDED.${q(c, dialect)}`).join(', ')}`
      return `${head}${values} ON CONFLICT (${primaryKey.map((c) => q(c, dialect)).join(', ')}) DO UPDATE SET ${columns.filter((c) => !primaryKey.includes(c)).map((c) => `${q(c, dialect)}=excluded.${q(c, dialect)}`).join(', ')}`
    }
    return `${head}${values}`
  }
  const literal = (v) => v == null ? 'NULL' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : `'${String(v).replace(/'/g, "''")}'`
  const progressRow = (p) => `<div class="sync-progress-row ${p.status === '失败' ? 'is-error' : p.status === '完成' ? 'is-done' : ''}" data-progress-row><i></i><span>${esc(getConnection(p.connectionId)?.name || p.connectionId)} · ${esc(p.table)}</span><em>${esc(p.status)}</em>${p.error ? `<small>${esc(p.error)}</small>` : `<small>${p.done} 行</small>`}</div>`

  paint()
  if (form.source) void loadSourceTables()
  // dispose：先停，等正在跑的批次退出（它会自己回滚），再逐个关会话；关不掉的不阻塞页面
  return {
    dispose: async () => { disposed = true; stop(); try { await current } catch {} ; await Promise.allSettled([...sessions.values()].map((sk) => DbHost.close(sk))); sessions.clear() },
    beforeClose: () => !running,
  }
}

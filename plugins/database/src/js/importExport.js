import { showLoading } from '@db/loading.js'
/**
 * importExport.js — 结果导出 CSV/JSON/SQL/Markdown + CSV 导入向导（DB-G）
 */
import { runDatabaseTask } from './operationTask.js'
import { saveTextFile, clipboardWrite, toast, DbHost } from './api.js'
import { escape } from './components/result-grid/model.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { openAssistantWithContext } from './ai/launcher.mjs'
import { rt } from './runtime.js'

import { toCsv, toJson, toSql, toMarkdown, toTsv, buildExport } from './exportFormats.js'
export { toCsv, toJson, toSql, toMarkdown, toTsv, buildExport } from './exportFormats.js'

export async function exportResult(format, cols, rows, tableRef, uiPrefs, { file = false } = {}) {
  if (!cols?.length && !rows?.length) {
    await toast('没有可导出的数据', 'warn')
    return { ok: false }
  }
  const { filename, content } = buildExport(format, cols, rows, tableRef, uiPrefs)
  if (format === 'tsv' && !file) {
    if (await clipboardWrite(content) === false) throw new Error('复制失败，请检查剪贴板权限后重试')
    await toast('已复制 TSV', 'success')
    return { ok: true, via: 'clipboard' }
  }
  return saveTextFile(filename, content)
}

export async function copyResult(format, cols, rows, tableRef, options = {}) {
  if (!cols?.length && !rows?.length) {
    await toast('没有可复制的数据', 'warn')
    return
  }
  let text
  if (format === 'tsv') text = toTsv(cols, rows, { headers: options.headers !== false })
  else if (format === 'json') text = toJson(cols, rows)
  else if (format === 'sql') text = toSql(cols, rows, tableRef, options)
  else if (format === 'md') text = toMarkdown(cols, rows)
  else text = toCsv(cols, rows, { bom: false })
  if (await clipboardWrite(text) === false) throw new Error('复制失败，请检查剪贴板权限后重试')
  await toast(`已复制 ${format.toUpperCase()}`, 'success')
}

/** 解析 CSV 文本（最小可用：引号/换行） */
export function parseCsv(text, { delimiter = ',', hasHeader = true } = {}) {
  const rows = []
  let row = []
  let field = ''
  let inQ = false
  const s = String(text || '').replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"'
          i++
        } else inQ = false
      } else field += ch
      continue
    }
    if (ch === '"') {
      inQ = true
      continue
    }
    if (ch === delimiter) {
      row.push(field)
      field = ''
      continue
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(field)
      field = ''
      rows.push(row)
      row = []
      continue
    }
    field += ch
  }
  if (field.length || row.length) {
    row.push(field)
    rows.push(row)
  }
  let header
  if (hasHeader) {
    header = rows.shift() || []
  } else {
    header = (rows[0] || []).map((_, i) => `col${i + 1}`)
  }
  return { header, rows: rows.filter((r) => r.some((c) => c !== '')) }
}

/** CSV 导入：来源 → 字段映射 → 写入 → 回执；预览令牌由后端绑定来源和映射。 */
export function mountImportWizard(host, ctx = {}) {
  if (!ctx.sessionKey) {
    host.innerHTML = '<div class="db-task-page"><div class="db-task-empty pk-empty-state"><strong>先连接数据库</strong><p>导入需要已连接的控制台。连接不会自动建立，请选择目标连接后再开始。</p><div class="db-task-empty-actions"><button type="button" class="btn primary" data-import-connect>打开连接</button><button type="button" class="btn" data-close-task>关闭</button></div></div></div>'
    host.querySelector('[data-import-connect]').onclick = () => {
      if (ctx.onNavigate) return ctx.onNavigate('connections')
      ctx.onClose?.()
      rt.workbench?.navigate('connections')
    }
    host.querySelector('[data-close-task]').onclick = () => ctx.onClose?.()
    return { close: () => ctx.onClose?.(), dispose: () => {}, root: host }
  }
  let closed = false
  host.innerHTML = `<div class="db-task-page db-import-page">
    <header class="db-task-head"><div><span class="db-task-eyebrow">数据导入</span><h1>CSV 导入</h1><p>${escape(ctx.defaultTable || '选择目标表和 CSV 来源')}</p></div><div class="db-task-head-actions"><button type="button" class="btn" data-close-task>关闭</button></div></header>
    <ol class="db-task-steps" aria-label="导入步骤">
      <li data-step="source" class="active"><span>1</span><strong>来源</strong><small>目标表与 CSV</small></li>
      <li data-step="mapping"><span>2</span><strong>字段映射</strong><small>核对目标字段</small></li>
      <li data-step="importing"><span>3</span><strong>导入</strong><small>写入阶段与取消范围</small></li>
      <li data-step="result"><span>4</span><strong>结果</strong><small>写入回执</small></li>
    </ol>
    <div class="db-task-card db-import-form">
      <section class="db-import-panel" data-panel="source">
        <div class="db-import-grid">
          <label>目标表<input data-el="table" placeholder="Schema.表名" value="${escape(ctx.defaultTable || '')}" /></label>
          <label>分隔符<select data-el="delim"><option value=",">逗号 ,</option><option value=";">分号 ;</option><option value="tab">制表符 Tab</option></select></label>
        </div>
        <div class="db-import-source"><label for="db-import-csv">来源数据</label>
          <div class="row"><button type="button" class="btn" data-act="pick-csv">选择 CSV 文件…</button><span class="muted sm" data-el="fileName" aria-live="polite"></span></div>
          <textarea id="db-import-csv" data-el="csv" rows="8" placeholder="粘贴 CSV 或选择文件"></textarea>
          <input type="hidden" data-el="fileHandleId" value="" />
        </div>
        <div class="db-import-options">
          <label class="check"><input type="checkbox" data-el="hasHeader" checked /> 首行是表头</label>
          <details><summary>导入规则</summary><p>仅执行插入。文件或字段映射变化后必须重新预览；已完成的批次不会因取消而回滚。</p></details>
        </div>
        <div class="db-task-actions"><button type="button" class="btn primary" data-act="preview">读取并检查映射</button></div>
        <p class="db-import-status" data-el="source-status" role="status"><strong>等待输入</strong><span>填写目标表并选择或粘贴 CSV。</span></p>
      </section>
      <section class="db-import-panel" data-panel="mapping" hidden>
        <div class="db-import-summary" data-el="mapping-summary"></div>
        <div class="db-import-mapping" data-el="mapping-table"></div>
        <datalist id="db-import-target-fields"></datalist>
        <div class="db-import-preview-grid">
          <div><h2>数据样例</h2><pre class="preview db-import-preview" data-el="preview" aria-label="导入预览"></pre></div>
          <div><h2>SQL 预览</h2><pre class="preview db-import-preview" data-el="sql-preview" aria-label="SQL 预览"></pre></div>
        </div>
        <p class="db-import-status" data-el="mapping-status" role="status"></p>
        <div class="db-task-actions"><button type="button" class="btn" data-act="back-source">返回来源</button><button type="button" class="btn" data-act="preview-map">重新预览映射</button><span class="spacer"></span><button type="button" class="btn primary" data-act="run" disabled>开始导入</button></div>
      </section>
      <section class="db-import-panel" data-panel="importing" hidden>
        <div class="db-import-progress-card">
          <div class="db-import-progress-head"><div><span class="db-task-eyebrow">导入进行中</span><h2 data-el="import-title">正在写入目标表</h2><p data-el="import-detail">当前驱动不提供实时批次百分比；结果返回后显示完整回执。</p></div></div>
          <div class="enest-progress" role="progressbar" aria-label="导入数据" data-indeterminate="true"></div>
          <div class="db-import-scope"><strong>取消范围</strong><span>只停止尚未写入的后续批次。当前批次会等待驱动返回，已经写入的行不会自动回滚。</span></div>
        </div>
        <p class="db-import-status" data-el="import-status" role="status"><strong>正在导入</strong><span>等待当前批次返回</span></p>
        <div class="db-task-actions"><span class="spacer"></span><button type="button" class="btn danger" data-act="cancel-import">取消后续批次</button></div>
      </section>
      <section class="db-import-panel" data-panel="result" hidden>
        <div class="db-import-result">
          <span class="db-import-result-icon" data-el="result-icon" aria-hidden="true"></span>
          <h2 data-el="result-title"></h2>
          <p data-el="result-detail"></p>
          <div class="db-import-receipts" data-el="result-receipts"></div>
          <div class="db-import-error-box" data-el="result-errors-wrap" hidden><div class="db-import-error-head"><strong>错误样例</strong><button type="button" class="btn sm" data-act="export-errors">导出错误行</button></div><pre class="preview" data-el="result-errors"></pre></div>
        </div>
        <div class="db-task-actions"><button type="button" class="btn" data-act="restart-import">再导入一个文件</button><button type="button" class="btn" data-act="back-mapping">返回映射</button><span class="spacer"></span><button type="button" class="btn" data-act="ask-import-ai" hidden>让助手分析失败</button><button type="button" class="btn primary" data-act="view-data" hidden>查看导入的数据</button></div>
      </section>
    </div>
  </div>`
  const root = host.querySelector('.db-import-page'), $ = (name) => root.querySelector(`[data-el=${name}]`)
  const sourcePanel = root.querySelector('[data-panel=source]'), mappingPanel = root.querySelector('[data-panel=mapping]'), importingPanel = root.querySelector('[data-panel=importing]'), resultPanel = root.querySelector('[data-panel=result]')
  const run = root.querySelector('[data-act=run]')
  let busy = false, cancelRequested = false, dirty = false, step = 'source'
  let sourceSignature = '', previewToken = '', previewData = null, mapping = [], targetFields = [], lastInput = null, lastResult = null
  const setStep = (next) => {
    step = next
    const order = ['source', 'mapping', 'importing', 'result']
    root.querySelectorAll('.db-task-steps li').forEach((item) => { item.classList.toggle('active', item.dataset.step === next); item.classList.toggle('done', order.indexOf(item.dataset.step) < order.indexOf(next)) })
    for (const [name, panel] of Object.entries({ source: sourcePanel, mapping: mappingPanel, importing: importingPanel, result: resultPanel })) panel.hidden = name !== next
  }
  const setStatus = (name, kind, title, detail) => {
    const target = $(name)
    if (!target) return
    target.dataset.state = kind
    target.innerHTML = `<strong>${escape(title)}</strong><span>${escape(detail || '')}</span>`
    if (kind === 'testing' && name !== 'import-status') showLoading(target.querySelector('strong'), title)
  }
  const read = () => ({ table: $('table').value.trim(), csvText: $('csv').value, fileHandleId: $('fileHandleId').value.trim(), delimiter: $('delim').value === 'tab' ? '\t' : $('delim').value, hasHeader: $('hasHeader').checked, conflict: 'insert' })
  const available = () => { if (!ctx.sessionKey || ctx.isCurrent?.() === false) throw new Error('连接已断开，请重新连接后打开导入') }
  const payloadFor = (input, columns) => ({
    sessionKey: ctx.sessionKey,
    table: parseTableRef(input.table),
    options: { delimiter: input.delimiter, hasHeader: input.hasHeader, conflict: 'insert', ...(columns ? { columns } : {}) },
    ...(input.csvText ? { csvText: input.csvText } : { fileHandleId: input.fileHandleId })
  })
  const sourceInvalidated = () => {
    if (previewToken || previewData) {
      previewToken = ''; previewData = null; mapping = []
      setStatus('source-status', 'warning', '内容已修改', '来源、目标表或格式已变化，请重新检查映射。')
    }
    sourceSignature = ''; run.disabled = true; dirty = true
  }
  const setPreviewBusy = (value) => {
    busy = value
    sourcePanel.querySelectorAll('input,textarea,select,button').forEach((element) => { element.disabled = value })
    root.querySelector('[data-close-task]').disabled = value
  }
  const fetchTargetFields = async (input) => {
    const ref = parseTableRef(input.table)
    try {
      const detail = await DbHost.schema.describe({
        sessionKey: ctx.sessionKey,
        database: ref.database || ctx.session?.database,
        schema: ref.schema || ctx.session?.schema,
        table: ref.table
      })
      targetFields = (detail?.columns || []).map((column) => column.name).filter(Boolean)
    } catch { targetFields = [] }
    root.querySelector('#db-import-target-fields').innerHTML = targetFields.map((name) => `<option value="${escape(name)}"></option>`).join('')
  }
  const renderMapping = () => {
    const samples = previewData?.sampleRows || []
    const options = [...new Set([...targetFields, ...mapping.map((item) => item.target).filter(Boolean)])]
    $('mapping-summary').innerHTML = `<strong>${escape(lastInput?.table || '')}</strong><span>${previewData?.totalRowsEstimate ?? '?'} 行 · ${mapping.length} 个来源字段 · 仅插入</span>`
    $('mapping-table').innerHTML = `<div class="db-import-map-head"><span>CSV 字段</span><span>示例值</span><span>目标字段</span><span>转换方式</span><span>状态</span></div>${mapping.map((item, index) => {
      const sample = samples.map((row) => row[index]).find((value) => value !== undefined && value !== '')
      const known = !targetFields.length || targetFields.includes(item.target)
      return `<div class="db-import-map-row" data-map-row="${index}"><code>${escape(item.source)}</code><span title="${escape(sample ?? '')}">${escape(sample ?? '—')}</span><input data-map-target="${index}" list="db-import-target-fields" value="${escape(item.target)}" aria-label="${escape(item.source)} 的目标字段"><span>原样导入</span><span class="db-import-map-state ${known ? 'ok' : 'warn'}">${known ? (previewToken ? '已核对' : '待重新预览') : `未知字段 ${escape(item.target || '')}`}</span></div>`
    }).join('')}`
    mappingPanel.querySelectorAll('[data-map-target]').forEach((input) => {
      input.oninput = () => {
        mapping[Number(input.dataset.mapTarget)].target = input.value.trim()
        previewToken = ''; run.disabled = true
        setStatus('mapping-status', 'warning', '映射已修改', '请点击“重新预览映射”，让数据库重新核对字段和 SQL。')
        const row = input.closest('[data-map-row]'), state = row?.querySelector('.db-import-map-state')
        const target = input.value.trim(), known = !targetFields.length || targetFields.includes(target)
        if (row) row.classList.add('changed')
        if (state) {
          state.className = `db-import-map-state ${known ? 'warn' : 'bad'}`
          state.textContent = known ? '待重新预览' : `未知字段 ${target || ''}`
        }
      }
    })
    const sampleLines = []
    if (previewData?.columns?.length) sampleLines.push(previewData.columns.join(' | '))
    sampleLines.push(...samples.slice(0, 20).map((row) => row.map((value) => value == null ? 'NULL' : String(value)).join(' | ')))
    $('preview').textContent = sampleLines.join('\n')
    $('sql-preview').textContent = (previewData?.sqlPreview || []).join('\n')
  }
  const runPreview = async ({ initial = false } = {}) => {
    if (busy || closed) return
    const input = read()
    const columns = initial ? undefined : mapping.map((item) => item.target)
    if (!input.table || (!input.csvText && !input.fileHandleId)) {
      setStatus('source-status', 'error', '信息不完整', '请填写目标表，并粘贴 CSV 或选择文件。')
      return
    }
    if (!initial && columns.some((name) => !name)) { setStatus('mapping-status', 'error', '映射不完整', '请为每个 CSV 字段选择目标字段。'); return }
    if (!initial && new Set(columns).size !== columns.length) { setStatus('mapping-status', 'error', '映射重复', '一个目标字段不能被重复映射。'); return }
    const signature = JSON.stringify(input)
    previewToken = ''; run.disabled = true
    setPreviewBusy(true)
    if (initial) setStatus('source-status', 'testing', '正在读取来源', '检查表头、样例和字段映射，不会写入数据库。')
    else setStatus('mapping-status', 'testing', '正在重新预览', '后端正在核对最新字段映射和来源指纹。')
    try {
      available()
      await fetchTargetFields(input)
      const payload = payloadFor(input, columns); payload.options.sampleRows = 20
      const result = await DbHost.importPreview(payload)
      if (closed || JSON.stringify(read()) !== signature) return
      available()
      if (!result?.columns?.length) throw new Error('CSV 没有可读取的字段')
      previewData = result; lastInput = input; sourceSignature = signature; previewToken = result.previewToken || ''
      const previousTargets = new Map(mapping.map((item) => [item.source, item.target]))
      mapping = result.columns.map((source, index) => ({
        source,
        target: columns?.[index] || previousTargets.get(source) || result.mappedColumns?.[index]?.target || source,
        rule: '原样导入'
      }))
      if (!previewToken) throw new Error('后端未返回预览令牌，请更新插件后重试')
      renderMapping(); setStep('mapping'); dirty = true
      setStatus('mapping-status', 'success', '映射已核对', `${result.totalRowsEstimate ?? '?'} 行 · 目标 ${input.table} · 可以开始导入`)
      run.disabled = false
    } catch (error) {
      setStatus(initial ? 'source-status' : 'mapping-status', 'error', '预览失败', String(error.message || error).slice(0, 220))
    } finally { setPreviewBusy(false) }
  }
  const renderResult = (result, input, error = null) => {
    const failed = result?.failed || 0, inserted = result?.inserted ?? 0, skipped = result?.skipped ?? 0, cancelled = !!result?.cancelled
    const errors = [...(result?.errors || [])]
    if (error) errors.unshift(String(error.message || error))
    const state = error ? 'error' : cancelled ? 'cancelled' : failed ? 'warning' : 'success'
    resultPanel.dataset.state = state
    $('result-title').textContent = error ? '导入失败' : cancelled ? '导入已取消' : failed ? '部分数据导入失败' : '导入完成'
    $('result-detail').textContent = error
      ? '本次任务没有完成；输入和映射仍保留，可返回映射后重试。'
      : cancelled
        ? `已停止后续批次。已写入的 ${inserted} 行不会自动回滚，请检查目标表。`
        : failed
          ? '失败行没有被计为成功；查看错误样例，修正来源后重新预览。'
          : `写入已经完成，结果保存在当前标签里。`
    $('result-icon').textContent = error ? '!' : cancelled ? '■' : failed ? '!' : '✓'
    $('result-receipts').innerHTML = [['成功', inserted], ['失败', failed], ['跳过', skipped], ['耗时', `${(result?.durationMs ?? 0) / 1000} 秒`]].map(([label, value]) => `<div><span>${label}</span><strong>${escape(value)}</strong></div>`).join('')
    $('result-errors-wrap').hidden = !errors.length
    $('result-errors').textContent = errors.slice(0, 20).join('\n')
    root.querySelector('[data-act=export-errors]').disabled = !errors.length
    root.querySelector('[data-act=ask-import-ai]').hidden = !(errors.length && ctx.connection?.id)
    root.querySelector('[data-act=view-data]').hidden = !(ctx.onViewData && inserted > 0 && !error)
    root.querySelector('[data-act=back-mapping]').hidden = !previewData || !previewToken
    resultPanel._errors = errors
    setStep('result')
  }
  const close = async () => {
    if (closed) return
    if (busy) {
      const active = step === 'importing'
      setStatus(active ? 'import-status' : 'mapping-status', 'warning', '任务进行中', active ? '请等待导入批次返回，或取消后续批次。' : '请等待预览返回。')
      return
    }
    if (dirty && step !== 'result') {
      const discard = await rt.ui.requestDialog({ title: '放弃导入草稿？', message: '当前导入的来源、字段映射和预览不会保留。', confirm: '放弃草稿' })
      if (!discard) return
    }
    dirty = false
    closed = true
    ctx.onClose?.()
  }
  root.querySelector('[data-close-task]').onclick = () => void close()
  sourcePanel.addEventListener('input', sourceInvalidated)
  sourcePanel.addEventListener('change', sourceInvalidated)
  root.querySelector('[data-act=pick-csv]').onclick = async () => {
    if (busy) return
    try {
      const picked = await DbHost.pickImportFile()
      if (!picked?.id || closed) return
      $('fileHandleId').value = picked.id; $('fileName').textContent = picked.name; $('csv').value = ''
      sourceInvalidated(); setStatus('source-status', 'idle', '已选择文件', `${picked.name} · 等待读取映射`)
    } catch (error) { setStatus('source-status', 'error', '无法选择文件', String(error.message || error)) }
  }
  root.querySelector('[data-act=preview]').onclick = () => void runPreview({ initial: true })
  root.querySelector('[data-act=preview-map]').onclick = () => void runPreview({ initial: false })
  root.querySelector('[data-act=back-source]').onclick = () => { setStep('source'); $('table').focus({ preventScroll: true }) }
  root.querySelector('[data-act=cancel-import]').onclick = async () => {
    if (!busy || cancelRequested || step !== 'importing') return
    cancelRequested = true
    const cancel = root.querySelector('[data-act=cancel-import]'); cancel.disabled = true
    setStatus('import-status', 'testing', '正在取消', '等待当前批次返回；不会启动后续批次。')
    try { await DbHost.cancel({ sessionKey: ctx.sessionKey }) } catch (error) { cancel.disabled = false; cancelRequested = false; setStatus('import-status', 'error', '无法取消', error.message) }
  }
  run.onclick = async () => {
    if (busy || closed) return
    const input = read(), targets = mapping.map((item) => item.target)
    if (!previewToken || sourceSignature !== JSON.stringify(input)) { setStatus('mapping-status', 'warning', '预览已失效', '来源已变化，请重新预览映射。'); return }
    busy = true; cancelRequested = false; setStep('importing'); resultPanel.dataset.state = 'testing'
    resultPanel.querySelectorAll('input,select,textarea').forEach((element) => { element.disabled = true })
    root.querySelector('[data-close-task]').disabled = true
    const cancel = root.querySelector('[data-act=cancel-import]'); cancel.disabled = false
    $('import-title').textContent = `正在导入 ${input.table}`
    $('import-detail').textContent = `来源映射已锁定；当前驱动没有实时百分比，返回后会显示成功、失败和取消回执。`
    setStatus('import-status', 'testing', '正在写入', `${previewData?.totalRowsEstimate ?? '?'} 行待处理 · 等待当前批次返回`)
    try {
      available()
      const payload = { ...payloadFor(input, targets), previewToken, confirmed: true }
      const result = await runDatabaseTask({ kind: 'import', sessionKey: ctx.sessionKey, consoleId: ctx.consoleId, editorId: ctx.editorId, tabId: ctx.tabId }, () => DbHost.importRun(payload))
      lastResult = result; dirty = false; lastInput = input
      await toast(result?.cancelled ? `已取消后续批次 · 已写入 ${result?.inserted ?? 0} 行` : `导入完成 · 成功 ${result?.inserted ?? 0}${result?.failed ? ` · 失败 ${result.failed}` : ''}`, result?.failed || result?.cancelled ? 'warn' : 'success')
      renderResult(result, input)
    } catch (error) {
      dirty = false; renderResult({ inserted: 0, failed: 0, durationMs: 0 }, input, error)
      setStatus('import-status', 'error', '导入失败', String(error.message || error).slice(0, 220))
    } finally {
      busy = false; cancelRequested = false
      root.querySelector('[data-close-task]').disabled = false
    }
  }
  root.querySelector('[data-act=restart-import]').onclick = () => {
    previewToken = ''; sourceSignature = ''; previewData = null; mapping = []; lastResult = null; lastInput = null; dirty = false
    $('csv').value = ''; $('fileHandleId').value = ''; $('fileName').textContent = ''; $('mapping-status').textContent = ''; $('mapping-status').dataset.state = ''
    sourcePanel.querySelectorAll('input,select,textarea,button').forEach((element) => { element.disabled = false })
    run.disabled = true; setStep('source'); setStatus('source-status', 'idle', '等待输入', '选择新的 CSV 来源并检查映射。'); $('table').focus({ preventScroll: true })
  }
  root.querySelector('[data-act=back-mapping]').onclick = () => { setStep('mapping'); run.disabled = !previewToken; setStatus('mapping-status', previewToken ? 'success' : 'warning', previewToken ? '映射仍有效' : '需要重新预览', previewToken ? '可以修改映射或再次开始导入。' : '来源或映射已修改，请重新预览。') }
  root.querySelector('[data-act=export-errors]').onclick = () => void saveTextFile(`import-errors-${Date.now()}.txt`, (resultPanel._errors || []).join('\n'), { successMsg: '导入错误已保存' })
  root.querySelector('[data-act=ask-import-ai]').onclick = () => void openAssistantWithContext({
    kind: 'import', connectionId: ctx.connection.id, prompt: '请分析这次 CSV 导入失败或取消的原因，并给出修正建议。',
    payload: { target: lastInput?.table, failed: lastResult?.failed || 0, inserted: lastResult?.inserted || 0, cancelled: !!lastResult?.cancelled, errors: (resultPanel._errors || []).slice(0, 20), sample: previewData?.sampleRows?.slice(0, 10) || [] }
  }, { mode: 'compose' }).catch((error) => setStatus('import-status', 'error', '无法发送到助手', error.message))
  root.querySelector('[data-act=view-data]').onclick = () => ctx.onViewData?.(parseTableRef(lastInput?.table || $('table').value))
  const beforeClose = async () => {
    if (closed) return true
    if (busy) return false
    if (dirty && step !== 'result') return !!(await rt.ui.requestDialog({ title: '放弃导入草稿？', message: '当前导入的来源、字段映射和预览不会保留。', confirm: '放弃草稿' }))
    return true
  }
  return { close, beforeClose, dispose: () => { closed = true }, root }
}

export function createImportWizard(_root, ctx = {}) {
  const modal = createDialog({ title: 'CSV 导入', className: 'wb-import-dialog', content: '<div data-import-host></div>' })
  const wizard = mountImportWizard(modal.body.querySelector('[data-import-host]'), { ...ctx, embedded: false, onClose: () => modal.close() })
  modal.dialog.addEventListener('close', () => wizard.close(), { once: true })
  return modal
}

export function parseTableRef(name) {
  const parts = String(name).split('.').filter(Boolean)
  if (parts.length === 3) return { database: parts[0], schema: parts[1], table: parts[2] }
  if (parts.length === 2) return { schema: parts[0], table: parts[1] }
  return { table: parts[0] || name }
}

export async function exportConnections(connections) {
  if (!connections?.length) {
    await toast('没有可导出的连接', 'warn')
    return { ok: false }
  }
  const safe = connections.map((c) => {
    const { secretRef, ...rest } = c
    void secretRef
    return { ...rest, secretRef: c.secretRef ? '(preserved)' : undefined }
  })
  return saveTextFile(
    `db-connections-${Date.now()}.json`,
    JSON.stringify(safe, null, 2),
    { successMsg: '连接配置已导出' }
  )
}

export async function exportSessions(sessions) {
  if (!sessions?.length) {
    await toast('没有可导出的会话', 'warn')
    return { ok: false }
  }
  return saveTextFile(`db-sessions-${Date.now()}.json`, JSON.stringify(sessions || [], null, 2), {
    successMsg: '会话已导出'
  })
}

export async function exportHistory(history) {
  if (!history?.length) {
    await toast('没有可导出的历史', 'warn')
    return { ok: false }
  }
  const cols = ['ts', 'connectionId', 'sessionName', 'durationMs', 'rowCount', 'error', 'sql']
  const rows = (history || []).map((h) => [
    new Date(h.ts).toISOString(),
    h.connectionId || '',
    h.sessionName || '',
    h.durationMs ?? '',
    h.rowCount ?? '',
    h.error || '',
    h.sql || ''
  ])
  return saveTextFile(`db-history-${Date.now()}.csv`, toCsv(cols, rows), { successMsg: '历史已导出' })
}

export { escape }

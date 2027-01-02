/**
 * workbench/dock.js — 右侧工具坞：进程 / 端口 / 服务 / Docker / 隧道 / 传输 / 历史
 *
 * 数据走 host.ssh.workbench 复合通道（request），列表按当前工具页懒加载，
 * 进程/服务/容器操作二次确认后带 confirmed:true。
 */
import { createDialog, escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { icon } from '../icons.js'
import { transferProgressHtml } from '../templates/sftp.js'

const bytes = n => n == null ? '—' : n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`
export const formatBytes = bytes

const pct = n => Number.isFinite(n) ? n.toFixed(1) + '%' : '采样中'
const PLATFORM = { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }
export const platformLabel = value => PLATFORM[value] || ''

/** 数据表：数值列右对齐，操作列加宽，单元格溢出用 title 提示 */
export function table(headers, rows) {
  const numeric = title => ['PID', 'CPU', '内存', '本地端口', '端口'].includes(title)
  const widths = headers.map(title => numeric(title) ? 90 : title === '操作' ? 260 : ['命令','来源 → 目标','说明','镜像','指纹'].includes(title) ? 280 : 160)
  const markup = document.createElement('template')
  markup.innerHTML = `<table class="wb-data-table" style="--table-width:${widths.reduce((sum, width) => sum + width, 0)}px"><colgroup>${widths.map(width => `<col style="width:${width}px">`).join('')}</colgroup><thead><tr>${headers.map(title => `<th scope="col" class="${numeric(title) ? 'numeric' : ''}">${esc(title)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
  for (const row of markup.content.querySelectorAll('tbody tr')) [...row.cells].forEach((cell, index) => { if (numeric(headers[index])) cell.classList.add('numeric'); if (headers[index] === '操作') cell.classList.add('actions'); else if (!cell.title) cell.title = cell.textContent })
  return markup.innerHTML
}

/**
 * @param {object} ctx { bridge, store, host, dock, mode, view, tool, setTool, toolData, setToolData, lastSample, setLastSample,
 *   bumpToolRevision, request, snapshotSession, safe, toast, connected, changeView, files, fillCommand }
 */
export function createDock(ctx) {
  const { bridge, store, host, dock, request, safe, toast, connected, changeView } = ctx
  const transferStatuses = new Map()
  function syncToolTabs() {
    dock.dataset.activeTool = ctx.tool
    for (const button of dock.querySelectorAll('[data-tool]')) {
      const selected = button.dataset.tool === ctx.tool
      button.classList.toggle('active', selected)
      button.setAttribute('aria-pressed', String(selected))
    }
  }
  syncToolTabs()

  function openTool(next) {
    ctx.tool = next
    syncToolTabs()
    changeView('resources')
  }
  /** 当前过滤词（quick 小窗禁用过滤输入） */
  const query = () => ctx.mode === 'quick' ? '' : dock.querySelector('input').value.trim().toLowerCase()

  async function loadTool(silent = false) {
    const revision = ++ctx.toolRevision, selectedTool = ctx.tool, sessionId = ctx.remoteSession()?.sessionId, body = dock.querySelector('.wb-tool-body'), scroll = body.scrollTop
    if (!silent) {
      ctx.toolData = []
      body.innerHTML = '<div class="pk-loading-state" role="status">正在读取…</div>'
    }
    let data, platform
    try {
      if (selectedTool === 'history') data = store.state.history.filter(h => !bridge.activeSession() || h.profileId === bridge.activeSession().profileId)
      else if (selectedTool === 'transfers') {
        data = await request('transfer.list')
        for (const task of data) {
          if (task.status === 'completed' && transferStatuses.get(task.id) !== 'completed' && task.sessionId === sessionId) void ctx.files.refresh()
          transferStatuses.set(task.id, task.status)
        }
      }
      else if (selectedTool === 'tunnels') data = await request('tunnel.list')
      else if (!connected()) { ctx.toolData = []; body.innerHTML = '<div class="pk-empty-state" role="status"><strong class="pk-empty-title">尚未连接服务器</strong></div>'; return }
      else {
        ;[data, platform] = await Promise.all([request(`system.${selectedTool}`, { sessionId }), ctx.lastSample || ctx.snapshotSession(sessionId).catch(() => null)])
      }
      if (revision === ctx.toolRevision) { ctx.toolData = data; if (platform) ctx.lastSample = platform; renderTool(); if (silent) body.scrollTop = scroll }
    } catch (error) {
      if (revision !== ctx.toolRevision) return
      const message = pluginErrorMessage(error, '读取失败，请检查当前账号权限及服务器工具是否可用。')
      body.innerHTML = `<div class="wb-inline-error">${esc(message)}</div>`
    }
  }

  const more = `<button type="button" class="wb-icon-action" data-row-menu aria-label="更多操作" title="更多操作" aria-haspopup="menu" aria-expanded="false">${icon('more', { size: 16 })}</button>`
  function renderTool() {
    const body = dock.querySelector('.wb-tool-body'), q = query(), data = q ? ctx.toolData.filter(item => JSON.stringify(item).toLowerCase().includes(q)) : ctx.toolData
    const noMatches = !!(ctx.toolData.length && q)
    if (ctx.tool === 'tunnels') {
      body.innerHTML = `<div class="wb-table-actions"><button data-create-tunnel ${connected() ? '' : 'disabled'}>新建隧道</button></div>` + (data.length ? table(['方向', '本地端口', '目标', '操作'], data.map(x => `<tr><td>${x.direction === 'local' ? '本地转发' : '远程转发'}</td><td>${x.localPort}</td><td>${esc(x.remoteHost)}:${x.remotePort}</td><td><button class="wb-icon-action" data-close-tunnel="${esc(x.id)}" title="关闭隧道" aria-label="关闭">${icon('close', { size: 14 })}</button></td></tr>`)) : `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${noMatches ? '没有匹配的隧道' : '暂无隧道'}</strong></div>`)
      body.querySelector('[data-create-tunnel]').onclick = newTunnel
      body.querySelectorAll('[data-close-tunnel]').forEach(b => b.onclick = safe(async () => { await request('tunnel.close', { id: b.dataset.closeTunnel }); await loadTool() })); return
    }
    if (!data.length) { body.innerHTML = `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${noMatches ? '没有匹配的记录' : '暂无记录'}</strong></div>`; return }
    const rows = data.slice(0, 2000)
    if (ctx.tool === 'processes') {
      // 进程名和身份共用一列，窄窗里保留两项资源数据和操作。
      body.innerHTML = table(['进程', 'CPU', '内存', '操作'], rows.map(item => {
        const identity = `PID ${item.pid} · ${item.user || '—'}`
        return `<tr>
          <td class="wb-process" title="${esc(item.name)} · ${esc(identity)}">${esc(item.name)}<small>${esc(identity)}</small></td>
          <td>${Number.isFinite(item.cpuPercent) ? pct(item.cpuPercent) : '—'}</td>
          <td>${bytes(item.memoryBytes)}</td>
          <td>${more}</td>
        </tr>`
      }))
    }
    if (ctx.tool === 'ports') body.innerHTML = table(['协议', '监听地址', '端口', 'PID / 进程', '操作'], rows.map(x =>
      `<tr><td>${esc(x.protocol)}</td><td>${esc(x.address)}</td><td>${x.port}</td><td>${x.pid || '无权读取'} ${esc(x.process || '')}</td><td>${more}</td></tr>`))
    if (ctx.tool === 'services') body.innerHTML = table(['服务', '状态', '说明', '操作'], rows.map(x =>
      `<tr><td>${esc(x.name)}</td><td>${esc(x.state)}</td><td>${esc(x.description || '')}</td><td>${more}</td></tr>`))
    if (ctx.tool === 'docker') body.innerHTML = table(['容器', '镜像', '状态', '端口', '操作'], rows.map(x =>
      `<tr><td>${esc(x.Names)}</td><td>${esc(x.Image)}</td><td>${esc(x.Status)}</td><td>${esc(x.Ports)}</td><td>${more}</td></tr>`))
    if (ctx.tool === 'history') body.innerHTML = table(['命令','时间','操作'], rows.map((x,i) => `<tr><td><code>${esc(x.command)}</code></td><td>${new Date(x.ts).toLocaleString()}</td><td><button data-history="${i}">填入终端</button></td></tr>`))
    if (ctx.tool === 'transfers') body.innerHTML = table(['传输','来源 → 目标','进度','状态','操作'], rows.map(x => {
      const message = x.error ? esc(pluginErrorMessage(x.error, '文件传输失败，请重试。')) : ''
      return `<tr>
        <td>${({ upload: '上传', download: '下载', copy: '服务器复制', move: '移动' })[x.direction] || x.direction}</td>
        <td title="${esc(x.source)} → ${esc(x.destination)}">${esc(x.source.split(/[\\/]/).pop())} → ${esc(x.destination)}</td>
        <td>${bytes(x.transferred)} / ${x.total ? bytes(x.total) : '计算中'}${x.status === 'running' ? transferProgressHtml(x.transferred, x.total) : ''}</td>
        <td title="${message}">${({ queued:'等待中',running:'传输中',completed:'完成',failed:'失败',cancelled:'已取消' })[x.status]}${message ? `<small>${message}</small>` : ''}</td>
        <td>${['running','queued'].includes(x.status) ? `<button data-cancel-transfer="${esc(x.id)}">取消</button>` : ['failed','cancelled'].includes(x.status) && x.canRetry !== false ? `<button data-retry-transfer="${esc(x.id)}">${x.resumable ? '校验并续传' : '重试'}</button>${x.resumable ? `<button data-restart-transfer="${esc(x.id)}">重新开始…</button>` : ''}${/已存在/.test(x.error || '') ? `<button data-overwrite-transfer="${esc(x.id)}">覆盖重试…</button>` : ''}` : ''}</td>
      </tr>`
    }))
    bindRowActions(body, rows)
  }

  // 右键、键盘菜单键和行尾按钮共用原来的确认与身份校验。切换会话或刷新列表后旧菜单失效。
  function bindRowActions(body, rows) {
    const sessionId = ctx.remoteSession()?.sessionId
    const tool = ctx.tool
    function showActions(event) {
      const row = event.target.closest('tbody tr')
      const button = row?.querySelector('[data-row-menu]')
      if (!button || event.type === 'click' && !button.contains(event.target)) return
      const item = rows[row.sectionRowIndex]
      const valid = () => !!sessionId && sessionId === ctx.remoteSession()?.sessionId && ctx.tool === tool && row.isConnected
      if (!item || !valid()) return
      event.preventDefault()
      const actions = []
      const add = (label, callback, options) => actions.push({ label, ...options, onAct: () => valid() && callback() })
      if (tool === 'processes' || tool === 'ports') {
        const pid = Number(item.pid)
        const port = tool === 'ports'
        const windows = ctx.lastSample?.platform === 'win32'
        const disabled = !(pid > 1 && (port || item.startTime))
        const signal = async force => {
          const process = port ? (await request('system.processes', { sessionId })).find(p => p.pid === pid) : item
          if (!valid()) return
          if (!process?.startTime) throw new Error('无法验证进程身份，请刷新列表')
          const warning = windows ? 'Windows 将终止该进程。' : force ? '发送 SIGKILL，进程无法保存未完成的工作。' : '发送 SIGTERM，请求进程退出。'
          const confirmed = await bridge.confirmDialog(`${warning}\nPID ${pid} · ${process.name}`, { title: '确认结束进程', okText: '结束进程', danger: true })
          if (!confirmed || !valid()) return
          await request('process.signal', { sessionId, pid, startTime: process.startTime, signal: force ? 'KILL' : 'TERM', confirmed: true })
          if (valid()) await loadTool()
        }
        if (pid > 0) add('复制进程编号', () => bridge.api.copyText(String(pid)))
        if (!port) add('复制进程名称', () => bridge.api.copyText(item.name))
        add(port ? '结束占用进程' : windows ? '终止进程' : '停止进程', () => signal(false), { disabled, danger: true })
        if (!port) add('强制终止', () => signal(true), { disabled, danger: true })
      } else {
        const docker = tool === 'docker'
        const name = docker ? item.Names : item.name
        const labels = { start: '启动', stop: '停止', restart: '重启', logs: '日志', inspect: '详情' }
        const operations = docker ? ['logs', 'inspect', 'start', 'stop', 'restart'] : ['start', 'stop', 'restart']
        for (const operation of operations) {
          const label = labels[operation]
          const readOnly = ['logs','inspect'].includes(operation)
          const danger = !readOnly && operation !== 'start'
          add(label, async () => {
            if (!readOnly && !await bridge.confirmDialog(`${label} ${name}？`, { title: '确认服务器操作', okText: label, danger })) return
            if (!valid()) return
            const result = await request(docker ? 'docker.action' : 'service.action', { sessionId, name: item.name, id: item.ID, operation, confirmed: true })
            if (!valid()) return
            if (readOnly) ctx.inspect(`${name} · ${label}`, result)
            else await loadTool()
          }, { danger })
        }
      }
      const rect = button.getBoundingClientRect()
      const pointer = event.type === 'contextmenu' && (event.clientX || event.clientY)
      bridge.showContextMenu(pointer ? event.clientX : rect.left, pointer ? event.clientY : rect.bottom + 4, actions, button)
    }
    const table = body.querySelector('table')
    if (table?.querySelector('[data-row-menu]')) {
      table.onclick = showActions
      table.oncontextmenu = showActions
    }
    body.querySelectorAll('[data-history]').forEach(button => button.onclick = safe(() => ctx.fillCommand(rows[Number(button.dataset.history)].command)))
    body.querySelectorAll('[data-restart-transfer]').forEach(button => button.onclick = safe(async () => { if (!await bridge.confirmDialog('删除该任务的临时断点文件并从头开始？已成功传输的文件会保留。', { title: '重新开始传输', okText: '重新开始' })) return; await request('transfer.retry', { id: button.dataset.restartTransfer, operation: 'restart' }); await loadTool() }))
    body.querySelectorAll('[data-retry-transfer],[data-overwrite-transfer]').forEach(button => button.onclick = safe(async () => { const overwrite = !!button.dataset.overwriteTransfer; if (overwrite && !await bridge.confirmDialog('覆盖目标目录中的同名文件？已有文件将被替换。', { title: '覆盖重试', okText: '覆盖', danger: true })) return; await request('transfer.retry', { id: button.dataset.retryTransfer || button.dataset.overwriteTransfer, overwrite, confirmed: overwrite }); await loadTool() }))
    body.querySelectorAll('[data-cancel-transfer]').forEach(button => button.onclick = safe(async () => { await request('transfer.cancel', { id: button.dataset.cancelTransfer }); await loadTool() }))
  }

  function newTunnel() {
    const sessionId = bridge.activeSession()?.sessionId
    const dialog = createDialog({ title: '新建 SSH 隧道', content: '<form class="wb-settings-form"><label>方向<select name="direction"><option value="local">本地 → 服务器</option><option value="remote">服务器 → 本地</option></select></label><label>本地端口<input name="localPort" type="number" min="1" max="65535" required value="13306"></label><label>远程目标主机<input name="remoteHost" value="127.0.0.1" required></label><label>远程端口<input name="remotePort" type="number" min="1" max="65535" required value="3306"></label><details class="ssh-inline-help"><summary>监听范围</summary><p>本地与远端监听均仅绑定 127.0.0.1；反向转发目标固定为本机 127.0.0.1。若转发被拒绝，请检查 sshd 配置。</p></details><button class="btn primary" type="submit">建立隧道</button></form>' })
    dialog.body.querySelector('form').onsubmit = event => { event.preventDefault(); void safe(async () => { const values = Object.fromEntries(new FormData(event.target)); await request('tunnel.open', { sessionId, ...values, localPort: Number(values.localPort), remotePort: Number(values.remotePort) }); dialog.close(); await loadTool() })() }
  }

  /** 过滤输入变化：只重渲染，不重新请求 */
  function filterChanged() { renderTool() }
  /** 工具坞收起：资源视图回文件页，终端重新适配 */
  function close() { dock.classList.remove('open'); if (ctx.view === 'resources') changeView(ctx.mode === 'quick' ? 'terminal' : 'files'); else bridge.activeSession()?.term?.fit() }
  const isOpen = () => dock.classList.contains('open')

  return { openTool, loadTool, renderTool, filterChanged, close, isOpen, pct }
}

/**
 * files.js — 工作台文件面板编排：SFTP 列表 / 上传 / 下载 / 新建 / 重命名 / 删除，远端与本地浏览共用选择模型
 */
import { SelectionModel } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { createSshHost } from '@enest/ssh-backend/client'
import { icon } from './icons.js'

const host = createSshHost(window.enest || window.zapi)

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const join = (path, name) => (path === '/' ? '/' : path.replace(/\/$/, '') + '/') + name
const size = n => n < 1024 ? `${n || 0} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`
function topLevelPaths(paths) {
  const unique = new Set(paths)
  return [...unique].filter(path => { for (let cut=path.lastIndexOf('/');cut>0;cut=path.lastIndexOf('/',cut-1)) if (unique.has(path.slice(0,cut))) return false; return true })
}

/** Remote explorer keeps selection, current paths and expanded folders per SSH session. */
export class RemoteFiles {
  constructor(element, context) {
    this.el = element; this.ctx = context; this.states = new Map(); this.clipboard = null; this.sequence = 0
    this.el.classList.add('wb-explorer'); this.el.tabIndex = 0
    this.el.addEventListener('keydown', event => this.keydown(event))
    this.el.addEventListener('dragover', event => {
      event.preventDefault(); event.dataTransfer.dropEffect = event.dataTransfer.types.includes('application/x-enest-remote') ? (event.ctrlKey || event.altKey ? 'copy' : 'move') : 'copy'; this.el.classList.add('drop-active')
      const list = this.el.querySelector('.wb-file-list'), rect = list?.getBoundingClientRect()
      if (rect && event.clientY >= rect.top && event.clientY <= rect.bottom) { if (event.clientY < rect.top + 28) list.scrollTop -= 24; else if (event.clientY > rect.bottom - 28) list.scrollTop += 24 }
      const target = event.target.closest('[data-path]'), path = target?.dataset.path
      if (path !== this.hoverPath) {
        clearTimeout(this.hoverTimer); this.hoverPath = path
        this.el.querySelector('.drop-target')?.classList.remove('drop-target')
        if (this.rows().some(row => row.path === path && row.type === 'dir')) {
          target.classList.add('drop-target')
          if (!this.state.expanded.has(path)) this.hoverTimer = setTimeout(() => { if (this.hoverPath === path) void this.expand(path) }, 650)
        }
      }
    })
    this.el.addEventListener('dragleave', event => { if (!this.el.contains(event.relatedTarget)) { this.el.classList.remove('drop-active'); clearTimeout(this.hoverTimer); this.hoverPath = null; this.el.querySelector('.drop-target')?.classList.remove('drop-target') } })
    this.el.addEventListener('drop', event => { event.preventDefault(); this.el.classList.remove('drop-active'); void this.drop(event).catch(error => this.ctx.error(error)) })
    this.el.addEventListener('contextmenu', event => { event.preventDefault(); this.menu(event) })
    this.el.addEventListener('dragend', () => { clearTimeout(this.hoverTimer); this.hoverPath = null; this.el.classList.remove('drop-active'); window.enest?.localFiles?.endDrag?.() })
  }
  get session() { return this.ctx.session() }
  get local(){return this.state.local||null} set local(handle){this.state.local=handle}
  get exportId(){return this.state.exportId||null} set exportId(id){this.state.exportId=id}
  get state() {
    const key = this.session?.sessionId || 'none'
    if (!this.states.has(key)) this.states.set(key, { path: '.', entries: [], expanded: new Set(), children: new Map(), selection: new SelectionModel(), view: 'tree', hidden: false, history: [], scrollTop: 0, filter: '', loading: false })
    return this.states.get(key)
  }
  request(action, values = {}) { return this.ctx.request(action, values) }
  sync(ids) { for (const id of this.states.keys()) if (!ids.has(id)) this.states.delete(id); if (this.clipboard && !ids.has(this.clipboard.sessionId)) this.clipboard=null }
  async refresh(path, record = true) {
    const session = this.session, state = this.state, sequence = ++this.sequence
    if (!session?.sessionId) { this.render(); return }
    // 切目录失败要能退回原目录：先留一份现场，失败时恢复并只发通知，不把报错画进文件列表
    const navigating = path !== undefined && path !== state.path
    const previous = navigating ? { path: state.path, entries: state.entries, expanded: new Set(state.expanded), children: new Map(state.children), history: [...state.history], scrollTop: state.scrollTop, filter: state.filter } : null
    if (navigating) { if(record) state.history.push(state.path); state.path = path; state.scrollTop = 0; state.filter = ''; state.expanded.clear(); state.children.clear() }
    state.loading = true; this.render()
    state.requestSequence = sequence
    try {
      const result = await host.ssh.sftp.list({ sessionId: session.sessionId, path: state.path })
      if (sequence !== state.requestSequence) return
      state.entries = result.map(x => ({ ...x, path: x.path || join(state.path, x.name) }))
      state.children.clear(); state.expanded.clear(); state.selection.retain(state.entries.map(x => x.path))
    } catch (error) {
      if (sequence === state.requestSequence) {
        if (previous) Object.assign(state, previous)
        this.ctx.error(error)
      }
    }
    finally { if (sequence === state.requestSequence) { state.loading = false; if (this.state === state) this.render() } }
  }
  rows(entries = this.state.entries, depth = 0) {
    const out = []
    for (const entry of entries) {
      if (!this.state.hidden && entry.name.startsWith('.')) continue
      out.push({ ...entry, depth })
      if (this.state.view === 'tree' && this.state.expanded.has(entry.path)) out.push(...this.rows(this.state.children.get(entry.path) || [], depth + 1))
    }
    const filter = depth === 0 && this.ctx.mode?.() !== 'quick' ? this.state.filter.trim().toLowerCase() : ''
    return filter ? out.filter(row => row.name.toLowerCase().includes(filter)) : out
  }
  selected() { const selection = this.state.selection.selected; return this.rows().filter(row => selection.has ? selection.has(row.path) : selection.includes(row.path)) }
  paintSelection() {
    const selection=this.state.selection.selected, count=selection.size
    for(const row of this.el.querySelectorAll('[data-path]')) { const active=selection.has(row.dataset.path); row.classList.toggle('selected',active);row.setAttribute('aria-selected',String(active)) }
    const countEl = this.el.querySelector('.wb-pane-count'); if (countEl) countEl.textContent = count ? `${count} 项已选` : ''
  }
  /** 行尾悬停动作：文件 = 下载 / 重命名 / 删除；文件夹多一个「上传到此文件夹」。超过 3 个时其余并入「更多」。 */
  rowActions(entry) {
    const actions = []
    if (entry.type === 'dir') actions.push({ kind: 'upload', icon: 'upload', label: '上传文件到此文件夹' })
    actions.push({ kind: 'download', icon: 'download', label: entry.type === 'dir' ? '下载整个文件夹' : '下载' })
    actions.push({ kind: 'rename', icon: 'edit', label: '重命名' })
    actions.push({ kind: 'delete', icon: 'trash', label: '删除' })
    return actions
  }
  rowActionsMarkup(entry) {
    const all = this.rowActions(entry), inline = all.slice(0, 3), overflow = all.slice(3)
    const button = (kind, glyph, label) => `<button type="button" class="wb-row-act" data-row-act="${kind}" title="${label}" aria-label="${label}" draggable="false">${icon(glyph, { size: 14 })}</button>`
    return `<span class="wb-file-row-actions" role="group" aria-label="文件操作">${inline.map(a => button(a.kind, a.icon, a.label)).join('')}${overflow.length ? `<button type="button" class="wb-row-act" data-row-act="more" title="更多操作" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false" draggable="false">${icon('more', { size: 14 })}</button>` : ''}</span>`
  }
  rowSnapshot(entry) {
    const state = this.state
    return { state, selected: [entry], directory: state.path, destination: entry.type === 'dir' ? entry.path : state.path }
  }
  async rowAction(kind, entry, anchor) {
    const snapshot = this.rowSnapshot(entry)
    if (kind !== 'more') return this.action(kind, snapshot)
    const overflow = this.rowActions(entry).slice(3)
    const item = (label, action, extra = {}) => ({ label, ...extra, onAct: () => this.action(action, snapshot).catch(error => this.ctx.error(error)) })
    const entries = []
    if (overflow.length) {
      for (const a of overflow) entries.push(item(a.kind === 'delete' ? '删除…' : a.label, a.kind, a.kind === 'delete' ? { danger: true } : {}))
      entries.push({ sep: true })
    }
    entries.push(entry.type === 'dir' ? item('进入文件夹', 'open') : item('打开 / 编辑', 'open'))
    if (entry.type !== 'dir') entries.push(item('只读预览', 'preview'))
    entries.push(item('准备拖到桌面', 'drag'), { sep: true }, item('复制', 'copy'), item('剪切', 'cut'), item('复制路径', 'path'), item('权限…', 'permissions'), item('属性', 'properties'))
    const bounds = anchor.getBoundingClientRect()
    this.ctx.menu(Math.max(8, bounds.right - 200), bounds.bottom + 4, entries, anchor)
  }
  render() {
    const state = this.state, connected = !!this.session?.sessionId, rows = this.rows();state.selection.retain(rows.map(row=>row.path));const selected=state.selection.selected
    const showFilter = this.ctx.mode?.() !== 'quick'
    const start = rows.length > 250 ? Math.max(0, Math.floor((state.scrollTop || 0) / 29) - 12) : 0, end = rows.length > 250 ? Math.min(rows.length, start + 100) : rows.length
    const visibleRows = rows.slice(start, end)
    const empty = `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${showFilter && state.filter.trim() ? '没有匹配的文件' : '目录为空'}</strong></div>`
    this.el.innerHTML = `<div class="wb-pane-title"><strong>远程文件</strong><span class="wb-pane-count">${selected.size ? selected.size + ' 项已选' : ''}</span><div class="wb-pane-tools"><button type="button" class="wb-icon-action" data-act="local" aria-pressed="${this.local ? 'true' : 'false'}" title="本地 / 远程双栏" aria-label="本地 / 远程双栏">${icon('splitHorizontal', { size: 15 })}</button><div class="wb-seg" role="group" aria-label="文件视图"><button type="button" data-act="view" data-view="tree" aria-pressed="${state.view === 'tree'}">树形</button><button type="button" data-act="view" data-view="list" aria-pressed="${state.view === 'list'}">列表</button></div></div></div>
      <div class="wb-file-path"><div class="wb-path-line"><button type="button" class="wb-icon-action" data-act="back" title="返回" aria-label="返回">${icon('back', { size: 14 })}</button><button type="button" class="wb-icon-action" data-act="up" title="上一级" aria-label="上一级">${icon('chevronUp', { size: 14 })}</button><span class="wb-path-icon" aria-hidden="true">${icon('files', { size: 13 })}</span><input aria-label="远程路径" placeholder="远程路径" title="当前远程路径，输入后回车跳转" spellcheck="false" autocomplete="off" value="${escape(state.path)}"><button type="button" class="wb-icon-action" data-act="refresh" title="刷新" aria-label="刷新">${icon('refresh', { size: 14 })}</button></div></div>
      <div class="wb-file-actions">${showFilter ? `<div class="wb-field wb-filter-field">${icon('search', { size: 13 })}<input type="search" data-file-filter placeholder="过滤目录" aria-label="过滤远程文件" value="${escape(state.filter)}"><button type="button" class="wb-icon-action" data-file-more title="远程文件更多操作" aria-label="远程文件更多操作" aria-haspopup="menu" aria-controls="ctx-menu" aria-expanded="false" ${connected ? '' : 'disabled'}>${icon('more', { size: 15 })}</button></div>` : `<button type="button" class="wb-icon-action wb-more-standalone" data-file-more title="远程文件更多操作" aria-label="远程文件更多操作" aria-haspopup="menu" aria-controls="ctx-menu" aria-expanded="false" ${connected ? '' : 'disabled'}>${icon('more', { size: 15 })}</button>`}</div>
      <div class="wb-file-list" role="tree" aria-label="远程目录" aria-multiselectable="true">${!connected ? '<div class="pk-empty-state"><strong class="pk-empty-title">尚未连接服务器</strong></div>' : state.loading ? '<div class="pk-loading-state" role="status">正在读取目录…</div>' : rows.length ? `<div style="height:${start * 29}px"></div>` + visibleRows.map(row => `<div class="wb-file-row ${selected.has(row.path) ? 'selected' : ''}" role="treeitem" tabindex="-1" aria-selected="${selected.has(row.path)}" ${row.type === 'dir' ? `aria-expanded="${state.expanded.has(row.path)}"` : ''} draggable="true" data-path="${escape(row.path)}" style="--depth:${row.depth}">${row.type === 'dir' ? `<button class="wb-file-expand" aria-label="展开目录" tabindex="-1">${icon(state.expanded.has(row.path) ? 'chevronDown' : 'chevronRight', { size: 12 })}</button>` : '<span class="wb-file-expand wb-file-leaf" aria-hidden="true"></span>'}<span class="wb-file-name" data-file-kind="${row.type}">${escape(row.name)}</span><span class="wb-file-size">${row.type === 'dir' ? '目录' : size(row.size)}</span><span class="wb-file-time">${row.mtime ? new Date(row.mtime).toLocaleDateString() : ''}</span>${this.rowActionsMarkup(row)}</div>`).join('') + `<div style="height:${(rows.length - end) * 29}px"></div>` : empty}</div>
      ${this.exportId ? '<div class="wb-export" draggable="true">文件已准备好 · 从这里拖到桌面<button data-act="export-dismiss">×</button></div>' : ''}
      ${this.local ? `<div class="wb-local-title"><strong>本地目录</strong><button data-act="local">更换</button><button data-act="local-close">×</button></div><div class="wb-local-path">${escape(this.local.displayPath)}</div><div class="wb-local-list" tabindex="0"><span>将远程所选文件拖到这里下载</span></div>` : ''}`
    this.el.querySelectorAll('[data-act]').forEach(button => button.onclick = () => { if (button.dataset.view) { state.view = button.dataset.view; this.render(); return } void this.action(button.dataset.act).catch(error => this.ctx.error(error)) })
    const more = this.el.querySelector('[data-file-more]'); more.onclick = () => this.directoryMenu(more)
    const list = this.el.querySelector('.wb-file-list'); list.scrollTop = state.scrollTop || 0; list.scrollLeft = state.scrollLeft || 0
    list.querySelectorAll('[data-path]').forEach(row => { row.title = row.dataset.path })
    list.onscroll = () => { state.scrollTop = list.scrollTop; state.scrollLeft = list.scrollLeft; if (rows.length > 250 && Math.abs(Math.max(0, Math.floor(list.scrollTop / 29) - 12) - start) > 8) this.render() }
    const filter = this.el.querySelector('[data-file-filter]'); if (filter) filter.oninput = () => { const position = filter.selectionStart; state.filter = filter.value; state.scrollTop = 0; this.render(); const next = this.el.querySelector('[data-file-filter]'); if (next) { next.focus(); next.setSelectionRange(position, position) } }
    this.el.querySelector('.wb-file-path input').onkeydown = event => { if (event.key === 'Enter') { event.stopPropagation(); void this.refresh(event.target.value.trim() || '.') } }
    const rendered = new Map(visibleRows.map(entry=>[entry.path,entry])), sessionId=this.session?.sessionId
    for (const row of this.el.querySelectorAll('[data-path]')) {
      const entry=rendered.get(row.dataset.path)
      row.onclick = event => { if (event.target.closest('button.wb-file-expand')) { void this.expand(entry.path); return }; const act=event.target.closest('[data-row-act]'); if (act) { void this.rowAction(act.dataset.rowAct, entry, act).catch(error => this.ctx.error(error)); return }; state.selection.select(entry.path,event.shiftKey ? rows.map(item=>item.path) : [], { additive: event.ctrlKey || event.metaKey, range: event.shiftKey }); this.paintSelection(); row.focus({preventScroll:true}) }
      row.ondblclick = event => { if (!event.target.closest('button,input') && this.session?.sessionId===sessionId) { if (entry.type === 'dir') void this.refresh(entry.path); else void this.ctx.edit(entry.path,{sessionId}) } }
      row.ondragstart = event => { if (!state.selection.selected.has(entry.path)) {state.selection.select(entry.path,[]);this.paintSelection()} event.dataTransfer.setData('application/x-enest-remote', JSON.stringify({ sessionId, paths:topLevelPaths([...state.selection.selected]) })); event.dataTransfer.effectAllowed = 'copyMove' }
    }
    const exportEl = this.el.querySelector('.wb-export')
    if (exportEl) exportEl.ondragstart = event => { event.preventDefault(); window.enest.localFiles.startDrag(this.exportId).catch(error => this.ctx.error(error)) }
    const local = this.el.querySelector('.wb-local-list')
    if (local) {
      local.ondragover = event => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy' }
      local.ondrop = event => { event.preventDefault(); event.stopPropagation(); const data = event.dataTransfer.getData('application/x-enest-remote'); if (data) { const payload = JSON.parse(data); if (payload.sessionId !== this.session?.sessionId) return this.ctx.error(new Error('请在来源服务器的文件管理器中下载')); void this.download(payload.paths, this.local).catch(error=>this.ctx.error(error)) } }
      void this.renderLocal(local)
    }
  }
  async renderLocal(element) {
    try {
      const data = await window.enest.localFiles.list({ handleId: this.local.id })
      if (!element.isConnected) return
      for (const entry of data.entries) {
        const row = document.createElement('button'); row.className = 'wb-local-row'; row.textContent = `${entry.kind === 'directory' ? '▸' : '·'} ${entry.name}`; row.draggable = true
        row.ondblclick = () => { if (entry.kind === 'directory') { this.local = entry; this.render() } else window.enest.localFiles.reveal(entry.id) }
        row.ondragstart = event => { event.dataTransfer.setData('application/x-enest-local', JSON.stringify({ id: entry.id, name: entry.name })); event.dataTransfer.effectAllowed = 'copy' }
        element.append(row)
      }
    } catch (error) {
      if (element.isConnected) element.textContent = pluginErrorMessage(error, '无法读取本机目录，请重新选择文件夹。')
    }
  }
  async expand(path) {
    const state = this.state, revision=state.requestSequence, entry = this.rows().find(x => x.path === path)
    if (entry?.type !== 'dir') return
    if (state.expanded.has(path)) state.expanded.delete(path)
    else {
      try { const entries = await host.ssh.sftp.list({ sessionId: this.session.sessionId, path }); if(this.state!==state || state.requestSequence!==revision)return; state.children.set(path, entries.map(x => ({ ...x, path: x.path || join(path, x.name) }))); state.expanded.add(path) }
      catch (error) { this.ctx.error(error) }
    }
    this.render()
  }
  async action(action, snapshot) {
    const state = this.state, selected = snapshot?.selected || this.selected(), sessionId = this.session?.sessionId, directory=state.path
    const valid=()=>this.session?.sessionId===sessionId && this.state===state && this.state.path===directory && (!snapshot || snapshot.state===state && snapshot.directory===directory)
    if (!valid()) return
    const request = (action, values = {}) => this.request(action, { sessionId, ...values })
    if (action === 'refresh') return this.refresh()
    if (action === 'up') return this.refresh(state.path.replace(/\/?[^/]+\/?$/, '') || '/')
    if (action === 'back') { const path = state.history.pop(); if (path != null) return this.refresh(path,false); return }
    if (action === 'view') { state.view = state.view === 'tree' ? 'list' : 'tree'; this.render(); return }
    if (action === 'hidden') { state.hidden = !state.hidden; this.render(); return }
    if (action === 'local-close') { this.local = null; this.render(); return }
    if (action === 'local') { const handles = await window.enest.localFiles.pick({ kind: 'directory', access: 'write' }); if (handles?.[0] && valid()) { this.local = handles[0]; this.render() } return }
    if (action === 'export-dismiss') { this.exportId = null; this.render(); return }
    if (action === 'upload' || action === 'upload-folder') { const handles = await window.enest.localFiles.pick({ kind: action==='upload'?'file':'directory',access:'read',multiple:true }); if(valid()) return this.upload(handles || [], snapshot?.destination||directory, sessionId); return }
    if (action === 'download') return this.download(selected.map(x => x.path))
    if (action === 'open' || action === 'preview') {const item=selected[0]; if(item?.type==='dir')return this.refresh(item.path);if(item)return this.ctx.edit(item.path,{sessionId,readOnly:action==='preview'});return}
    if (action === 'drag') { this.ctx.message('正在准备拖出，下载进度见传输面板'); const result = await request('files.prepareDrag', { paths: topLevelPaths(selected.map(x => x.path)) }); if(valid()){this.exportId = result.exportId; this.render()} return }
    if (action === 'new' || action === 'new-file') {
      const name = await this.ctx.prompt(action === 'new' ? '新建文件夹' : '新建文件', '名称', '')
      if (!name || !valid()) return
      if (name==='.' || name==='..' || /[/\\\0]/.test(name)) throw new Error('请输入文件名，不要包含路径')
      if (action === 'new') await host.ssh.sftp.mkdir(sessionId, join(state.path, name))
      else await request('files.write', { path: join(state.path, name), content: '' })
      return this.refresh()
    }
    if (action === 'copy' || action === 'cut') { this.clipboard = { sessionId: sessionId, paths: selected.map(x => x.path), mode: action === 'cut' ? 'move' : 'copy' }; this.ctx.message(`已${action === 'cut' ? '剪切' : '复制'} ${selected.length} 项`); return }
    if (action === 'paste') {
      if (!this.clipboard) return
      if (this.clipboard.sessionId !== sessionId) return this.copyAcross(this.clipboard.sessionId, this.clipboard.paths, state.path)
      const result = await request(`files.${this.clipboard.mode}`, { paths: this.clipboard.paths, destination: state.path }); this.checkResults(result); if (this.clipboard.mode === 'move') this.clipboard = null; return this.refresh()
    }
    if (action === 'rename') {
      if (selected.length === 1) return this.renameInline(selected[0])
      if (!selected.length) return
      const pattern = await this.ctx.prompt('批量重命名', '使用 {name} 原名、{n} 序号，例如 backup-{n}-{name}', '{name}')
      if (!pattern || !valid()) return
      const entries = selected.map((item, i) => ({ path: item.path, name: pattern.replaceAll('{name}', item.name).replaceAll('{n}', String(i + 1)) }))
      if (!await this.ctx.confirm(entries.map((x, i) => `${selected[i].name} → ${x.name}`).join('\n'), { title: '确认重命名', okText: '重命名' }) || !valid()) return
      this.checkResults(await request('files.renameBatch', { entries })); return this.refresh()
    }
    if (action === 'delete') {
      if (!selected.length || !await this.ctx.confirm(`将永久删除 ${selected.length} 项，文件夹中的内容也会删除。\n\n${selected.map(x => x.path).join('\n')}`, { title: '删除远程文件', okText: '删除', danger: true })) return
      if (!valid()) return
      const failures = []
      for (const item of selected) try { await host.ssh.sftp.delete(sessionId, item.path, item.type === 'dir') } catch (error) { failures.push(item.name + ': ' + error.message) }
      await this.refresh(); if (failures.length) throw new Error(failures.join('\n')); return
    }
    if (action === 'path') { await this.ctx.copy(selected.map(x => x.path).join('\n')); return }
    if (action === 'permissions') {
      const mode = await this.ctx.prompt('修改权限', '八进制，例如 0644。只修改所选项目，不递归目录。', '0644')
      if (!mode || !valid()) return
      for (const item of selected) await host.ssh.sftp.chmod(sessionId, item.path, mode)
      return this.refresh()
    }
    if (action === 'properties') {
      const items = await Promise.all(selected.map(x => request('files.stat', { path: x.path })))
      this.ctx.inspect('文件属性', items.map(x => `${x.path}\n${x.type} · ${size(x.size)} · ${new Date(x.mtime).toLocaleString()}\n权限 ${(x.mode & 0o7777).toString(8)} · uid ${x.uid ?? '—'} · gid ${x.gid ?? '—'}`).join('\n\n')); return
    }
  }
  renameInline(entry) {
    const row = [...this.el.querySelectorAll('[data-path]')].find(x => x.dataset.path === entry.path), label = row?.querySelector('.wb-file-name')
    if (!label) return
    const sessionId = this.session?.sessionId
    const input = document.createElement('input'); input.value = entry.name; label.replaceChildren(input); input.focus(); input.setSelectionRange(0, entry.type === 'dir' || !entry.name.includes('.') ? entry.name.length : entry.name.lastIndexOf('.'))
    input.onclick = event => event.stopPropagation()
    input.onkeydown = event => {
      event.stopPropagation()
      if (event.key === 'Escape') { this.render(); this.el.focus() }
      if (event.key === 'Enter') { event.preventDefault(); void this.request('files.renameBatch', { sessionId, entries: [{ path: entry.path, name: input.value }] }).then(result => { this.checkResults(result); return this.refresh() }).catch(error => this.ctx.error(error)) }
    }
  }
  checkResults(results) { const errors = results.filter(x => x.error); if (errors.length) throw new Error(errors.map(x => `${x.path}: ${x.error}`).join('\n')) }
  async copyAcross(sourceSessionId, paths, destination) {
    const sessionId = this.session?.sessionId
    if (!sessionId) return
    for (const path of paths) await this.request('transfer.remoteCopy', { sessionId, sourceSessionId, path, destination: join(destination, path.split('/').filter(Boolean).at(-1)) })
    this.ctx.transfers(); this.ctx.message(`已添加 ${paths.length} 项跨服务器复制任务，源文件保留`)
  }
  async upload(handles, destination, sessionId = this.session?.sessionId) {
    if (!sessionId || !handles.length || sessionId!==this.session?.sessionId) return
    for (const handle of handles) await this.request('transfer.upload', { sessionId, localHandleId: handle.id, destination: join(destination, handle.name) })
    if(sessionId===this.session?.sessionId)this.ctx.transfers(); this.ctx.message(`已添加 ${handles.length} 项上传任务`)
  }
  async download(paths, target = this.local) {
    const sessionId = this.session?.sessionId
    if (!paths.length || !sessionId) return
    if (!target) target = (await window.enest.localFiles.pick({ kind: 'directory', access: 'write' }))?.[0]
    if (!target || sessionId!==this.session?.sessionId) return
    const roots=topLevelPaths(paths)
    for (const path of roots) await this.request('transfer.download', { sessionId, path, localHandleId: target.id })
    if(sessionId===this.session?.sessionId)this.ctx.transfers(); this.ctx.message(`已添加 ${roots.length} 项下载任务`)
  }
  async drop(event) {
    if (!this.session?.sessionId) throw new Error('请先连接服务器')
    const sessionId = this.session.sessionId
    const row = event.target.closest('[data-path]'), entry = row ? this.rows().find(x => x.path === row.dataset.path) : null
    const destination = entry?.type === 'dir' ? entry.path : this.state.path
    const remote = event.dataTransfer.getData('application/x-enest-remote')
    if (remote) {
      const value = JSON.parse(remote)
      if (value.sessionId !== this.session.sessionId) return this.copyAcross(value.sessionId, value.paths, destination)
      this.checkResults(await this.request(event.ctrlKey || event.altKey ? 'files.copy' : 'files.move', { paths: value.paths, destination })); return this.refresh()
    }
    const local = event.dataTransfer.getData('application/x-enest-local')
    if (local) { const handle = JSON.parse(local); return this.upload([handle], destination) }
    const handles = await window.enest.localFiles.fromDrop(Array.from(event.dataTransfer.files || []))
    return this.upload(handles, destination, sessionId)
  }
  directoryActions(item) {
    return [item('上传文件夹…', 'upload-folder'), item('新建文件夹…', 'new'), item('新建文件…', 'new-file')]
  }
  directoryMenu(anchor) {
    const sessionId = this.session?.sessionId
    if (!sessionId) return
    const state = this.state, directory = state.path
    const snapshot = { state, selected: [], directory, destination: directory }
    const item = (label, action) => ({ label, onAct: async () => {
      try {
        if (this.session?.sessionId !== sessionId) return
        await this.action(action, snapshot)
        if (action === 'hidden' && this.session?.sessionId === sessionId) this.el.querySelector('[data-file-more]')?.focus({ preventScroll: true })
      } catch (error) { this.ctx.error(error) }
    } })
    const bounds = anchor.getBoundingClientRect()
    this.ctx.menu(bounds.left, bounds.bottom + 4, [...this.directoryActions(item), { sep: true }, item(state.hidden ? '不显示隐藏项' : '显示隐藏项', 'hidden')], anchor)
  }
  menu(event) {
    if (!this.session?.sessionId) return
    const row = event.target.closest('[data-path]'), state=this.state
    if (row) {if (!state.selection.selected.has(row.dataset.path)) state.selection.select(row.dataset.path,[]);row.focus({preventScroll:true})} else state.selection.clear()
    this.paintSelection()
    const selected = this.selected(), entries = [], snapshot={state,selected,directory:state.path,destination:selected.length===1&&selected[0].type==='dir'?selected[0].path:state.path}
    const item = (label, action, extra = {}) => ({ label, ...extra, onAct: () => this.action(action,snapshot).catch(error => this.ctx.error(error)) })
    if (selected.length) {
      if (selected.length === 1) { if(selected[0].type==='dir')entries.push(item('进入文件夹','open'),item('上传文件到此文件夹…','upload'),item('上传文件夹到此文件夹…','upload-folder'));else entries.push(item('打开 / 编辑','open'),item('只读预览','preview')) }
      entries.push(item(selected.length===1&&selected[0].type==='dir'?'下载整个文件夹…':`下载所选 (${selected.length})`, 'download'), item('准备拖到桌面', 'drag'), { sep: true }, item('复制', 'copy'), item('剪切', 'cut'), item(selected.length > 1 ? '批量重命名…' : '重命名', 'rename'), item('复制路径', 'path'), item('权限…', 'permissions'), item('属性', 'properties'), { sep: true }, item('删除…', 'delete', { danger: true }))
    } else entries.push(item('上传文件…', 'upload'), ...this.directoryActions(item))
    entries.push({ sep: true }, item('粘贴到当前目录', 'paste', { disabled: !this.clipboard }), item('刷新', 'refresh'))
    const bounds=(row||this.el).getBoundingClientRect();this.ctx.menu(event.clientX||bounds.left+8, event.clientY||bounds.top+8, entries)
  }
  keydown(event) {
    if (event.isComposing || event.defaultPrevented || event.target.closest('input,textarea,button')) return
    const mac = /Mac/.test(navigator.platform), meta = mac ? event.metaKey : event.ctrlKey
    let action
    if (meta && event.key.toLowerCase() === 'a') { event.preventDefault(); const paths=this.rows().map(row=>row.path);this.state.selection.selected=new Set(paths);this.state.selection.anchor=paths[0]||null;this.paintSelection();return }
    if (event.key===' ' && this.selected().length===1 && this.selected()[0].type!=='dir') action='preview'
    if (meta && event.key.toLowerCase() === 'c') action = event.shiftKey ? 'path' : 'copy'
    if (meta && event.key.toLowerCase() === 'x') action = 'cut'
    if (meta && event.key.toLowerCase() === 'v') { if (event.altKey && this.clipboard) this.clipboard.mode = 'move'; action = 'paste' }
    if (event.key === 'F2' || (mac && event.key === 'Enter' && !meta)) action = 'rename'
    if ((!mac && event.key === 'Delete') || (mac && meta && event.key === 'Backspace')) action = 'delete'
    if ((!mac && event.key === 'Backspace') || (mac && meta && event.key === 'ArrowUp')) action = 'up'
    if (event.key === 'F5') action = 'refresh'
    if (action) { event.preventDefault(); void this.action(action).catch(error => this.ctx.error(error)); return }
    if (event.key === 'Escape') { this.state.selection.clear(); this.render(); this.el.focus(); return }
    if ((!mac && event.key === 'Enter') || (mac && meta && event.key === 'ArrowDown')) { event.preventDefault(); const item = this.selected()[0]; if (item) { if (item.type === 'dir') void this.refresh(item.path); else void this.ctx.edit(item.path) } return }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); const rows = this.rows(), last = this.selected().at(-1), index = rows.findIndex(x => x.path === last?.path), next = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]
      if (next) { this.state.selection.select(next.path, rows.map(x => x.path), { range: event.shiftKey }); const list = this.el.querySelector('.wb-file-list'), y = rows.indexOf(next) * 29; if (list && (y < list.scrollTop || y + 29 > list.scrollTop + list.clientHeight)) this.state.scrollTop = Math.max(0, y - list.clientHeight / 2); this.render(); this.el.focus(); [...this.el.querySelectorAll('[data-path]')].find(x => x.dataset.path === next.path)?.scrollIntoView({ block: 'nearest' }) }
    }
  }
}

/**
 * packs/page.js — 工作台「命令库」管理页：列表、导入 / 导出、删除用户包
 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { icon } from '../icons.js'
import { BYTE_LIMIT, emptyPack, parsePack, SLOT_TYPES, templateParts } from './format.js'

const words = value => value.split(/[,，\n]+/).map(word => word.trim()).filter(Boolean)
const pageSize = 35
export function renderPackLibrary(container, { library, host, confirm, menu, copy }) {
  container.innerHTML = `<section class="ssh-packs"><h2>命令库</h2><div class="pack-toolbar"><label>命令包 <select data-packs></select></label><button data-new>新建包</button><button data-import>导入 JSON</button><button data-export>导出</button><button data-example>格式示例</button></div><p data-feedback role="status" aria-live="polite"></p><div data-body></div></section>`
  const root = container.firstElementChild, find = selector => root.querySelector(selector), body = find('[data-body]'), feedback = find('[data-feedback]'), pick = find('[data-packs]')
  let selected = library.list()[0]?.id, page = 0, filter = '', ticket = 0
  const current = () => library.get(selected)
  const schemaButton = document.createElement('button'); schemaButton.textContent = '导出 Schema'; find('[data-example]').after(schemaButton)
  const showError = error => {
    feedback.textContent = pluginErrorMessage(error, '命令库操作失败，请检查命令包内容后重试。')
    feedback.dataset.error = 'true'
  }
  const notify = message => { feedback.textContent = message; delete feedback.dataset.error }
  const safe = action => async event => { try { await action(event) } catch (error) { showError(error) } }
  root.addEventListener('keydown',event=>{const form=event.target.closest('form');if(form&&!event.isComposing&&(event.metaKey||event.ctrlKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='s'){event.preventDefault();event.stopPropagation();form.requestSubmit()}})
  schemaButton.onclick = safe(async () => { const {default:schema} = await import('./schema.json'); await host.shell.saveTextFile({defaultName:'enest.ssh.command-pack.schema.json',content:JSON.stringify(schema,null,2)}) })
  function refresh(id = selected) {
    selected = id; if (!current()) selected = library.list()[0]?.id
    pick.innerHTML = library.list().map(pack => `<option value="${esc(pack.id)}">${esc(pack.name)}${library.enabled(pack.id) ? '' : '（已停用）'}</option>`).join(''); pick.value = selected; const pack = current(); if (!pack) return
    body.innerHTML = `<div class="pack-meta"><strong>${esc(pack.name)}</strong><span>${library.builtin(selected) ? library.modified(selected) ? '内置 · 已修改' : '内置' : '自定义'} · v${esc(pack.version)} · ${esc(Object.values(pack.target).flat().join(' / ') || '所有已识别系统')}</span></div><div class="pack-toolbar"><button data-toggle>${library.enabled(selected) ? '停用' : '启用'}</button><button data-meta title="编辑包信息" aria-label="编辑包信息">${icon('edit', { size: 15 })}</button><button data-reset ${library.builtin(selected) && !library.modified(selected) ? 'disabled' : ''}>${library.builtin(selected) ? '恢复内置版本' : '删除包'}</button></div><div class="pack-toolbar"><input type="search" data-filter aria-label="筛选包内命令" placeholder="筛选包内命令"><button class="btn primary" data-add>＋ 添加命令</button></div><div data-list></div>`
    const search = find('[data-filter]'); search.value = filter; search.oninput = () => { filter = search.value; page = 0; list() }
    find('[data-toggle]').onclick = safe(async () => { await library.toggle(pack.id); refresh(); notify('启用状态已保存') })
    find('[data-reset]').onclick = safe(async () => { if (!await confirm(`确定${library.builtin(pack.id) ? '恢复内置命令' : '删除命令包'}「${pack.name}」？可先导出保留当前版本。`)) return; await library.reset(pack.id,pack); refresh(); notify('命令库已更新') })
    find('[data-meta]').onclick = () => meta(pack); find('[data-add]').onclick = () => edit(pack); list()
  }
  function list() {
    const pack = current(), needle = filter.trim().toLowerCase(), entries = needle ? pack.commands.filter(cmd => [cmd.name,cmd.template,...cmd.aliases,...Object.values(cmd.description)].some(text => text.toLowerCase().includes(needle))) : pack.commands
    page = Math.max(0,Math.min(page,Math.ceil(entries.length/pageSize)-1)); const slice = entries.slice(page*pageSize,(page+1)*pageSize)
    find('[data-list]').innerHTML = `<div class="pack-list">${slice.map((cmd,index) => `<button data-edit="${index}"><code>${esc(cmd.template)}</code><span>${esc(cmd.description.zh || cmd.description.en)}</span></button>`).join('') || '<p>没有匹配的命令。</p>'}</div><div class="pack-toolbar"><small>${entries.length} 条 · 第 ${page+1} / ${Math.max(1,Math.ceil(entries.length/pageSize))} 页</small><button data-prev title="上一页" aria-label="上一页" ${page ? '' : 'disabled'}>${icon('chevronUp', { size: 15 })}</button><button data-next title="下一页" aria-label="下一页" ${(page+1)*pageSize >= entries.length ? 'disabled' : ''}>${icon('chevronDown', { size: 15 })}</button></div>`
    root.querySelectorAll('[data-edit]').forEach(btn => {
      const command=slice[Number(btn.dataset.edit)], guarded=action=>()=>{if(btn.isConnected&&current()===pack)return action()}
      btn.onclick = () => edit(pack,command)
      if(menu)btn.oncontextmenu=event=>{event.preventDefault();btn.focus();const bounds=btn.getBoundingClientRect();menu(event.clientX||bounds.left,event.clientY||bounds.bottom,[{label:'编辑命令',onAct:guarded(btn.onclick)},{label:'复制为新命令…',onAct:guarded(()=>{const ids=new Set(pack.commands.map(item=>item.id)),base=command.id.slice(0,68)+'-copy';let id=base,number=2;while(ids.has(id))id=base+'-'+number++;edit(pack,null,{...command,id})})},{label:'复制命令模板',onAct:()=>copy(command.template)}])}
    }); find('[data-prev]').onclick = () => { page--; list() }; find('[data-next]').onclick = () => { page++; list() }
  }
  const field = (name,label,value,required = false,example = '') => `<label>${label}<input name="${name}" value="${esc(value || '')}" ${required ? 'required' : ''}${example ? ` placeholder="${esc(example)}"` : ''} autocomplete="off" spellcheck="false"></label>`
  function meta(pack) {
    const seed = pack || emptyPack('',''), target = seed.target
    body.innerHTML = `<h3>${pack ? '编辑包信息' : '新建命令包'}</h3><form class="wb-settings-form">${field('id','包 ID',seed.id,true)}${field('name','显示名称',seed.name,true)}${field('version','版本',seed.version,true)}${field('os','系统',target.os?.join(', '),false,'macos, linux')}${field('shell','Shell',target.shell?.join(', '),false,'zsh, bash')}${field('distro','发行版',target.distro?.join(', '),false,'ubuntu')}<details class="ssh-inline-help"><summary>适用范围填写说明</summary><p>多项用逗号分隔，留空不限。系统支持 macos、linux、windows；Shell 支持 zsh、bash、cmd、powershell、pwsh。</p></details><div><button class="btn primary">保存包</button><button type="button" data-cancel>取消</button></div></form>`
    const form = find('form'); form.elements.id.readOnly = !!pack; find('[data-cancel]').onclick = () => refresh(); form.onsubmit = safe(async event => {
      event.preventDefault(); const fields = Object.fromEntries(new FormData(form)), conditions = {}; for (const key of ['os','shell','distro']) if (fields[key].trim()) conditions[key] = words(fields[key]);
      const updated = parsePack({ ...seed, id:fields.id.trim(), name:fields.name, version:fields.version, target:conditions }); await library.save(updated,pack); refresh(updated.id); notify('命令包已保存')
    })
  }
  function edit(pack, original, seed) {
    const draft = original || seed || { id:'',name:'',template:'',description:{},aliases:[],placeholders:[] }
    body.innerHTML = `<h3>${original ? '编辑命令' : '添加命令'}</h3><form class="wb-settings-form">${field('id','命令 ID',draft.id,true)}${field('name','命令名',draft.name,true)}${field('template','单行命令模板',draft.template,true)}${field('zh','中文描述',draft.description.zh)}${field('en','英文描述',draft.description.en)}${field('aliases','匹配别名（逗号分隔）',draft.aliases.join(', '))}<fieldset><legend>占位符</legend><div data-slots></div><button type="button" data-slot-add>＋ 添加占位符</button></fieldset><label>预览（不会执行）<output data-preview></output></label><div class="pack-toolbar"><button class="btn primary">保存命令</button><button type="button" data-cancel>取消</button>${original ? `<button type="button" data-delete title="删除命令" aria-label="删除命令">${icon('trash', { size: 15 })}</button>` : ''}</div></form>`
    const form = find('form'), slotList = find('[data-slots]'); form.elements.id.readOnly = !!original
    const slots = () => [...slotList.children].map(row => ({ key:row.querySelector('input').value.trim(), type:row.querySelector('select').value, required:row.querySelector('[type=checkbox]').checked }))
    function preview() {
      const output = find('[data-preview]')
      try {
        output.replaceChildren(...templateParts(form.elements.template.value, slots()).map(part => {
          const el = document.createElement(typeof part === 'string' ? 'span' : 'em')
          el.textContent = typeof part === 'string' ? part : part.key
          return el
        }))
      } catch (error) {
        output.textContent = pluginErrorMessage(error, '无法预览，请检查命令模板和占位符。')
      }
    }
    function addSlot(slot = {key:'',type:'text',required:true}) { const row = document.createElement('div'); row.className = 'pack-slot'; row.innerHTML = `<input aria-label="占位符名" placeholder="例如 pid" value="${esc(slot.key)}" required><select aria-label="参数类型">${SLOT_TYPES.map(type => `<option ${slot.type === type ? 'selected' : ''}>${type}</option>`).join('')}</select><label><input type="checkbox" ${slot.required ? 'checked' : ''}>必填</label><button type="button" aria-label="移除占位符">×</button>`; row.querySelector('button').onclick = () => { row.remove(); preview() }; slotList.append(row) }
    draft.placeholders.forEach(addSlot); find('[data-slot-add]').onclick = () => { addSlot(); slotList.lastElementChild.querySelector('input').focus() }; form.oninput = preview; preview()
    find('[data-cancel]').onclick = () => refresh(); const remove = find('[data-delete]'); if (remove) remove.onclick = safe(async () => { if (await confirm(`删除命令「${draft.name}」？`)) { await library.save({...pack,commands:pack.commands.filter(cmd => cmd !== original)},pack); refresh(); notify('命令已删除') } })
    form.onsubmit = safe(async event => { event.preventDefault(); const fields = Object.fromEntries(new FormData(form)), description = {}; for (const lang of ['zh','en']) if (fields[lang].trim()) description[lang] = fields[lang].trim(); const cmd = { ...draft,id:fields.id.trim(),name:fields.name,template:fields.template,aliases:words(fields.aliases),description,placeholders:slots() }; await library.save({...pack,commands:original ? pack.commands.map(item => item === original ? cmd : item) : [...pack.commands,cmd]},pack); refresh(); notify('命令已保存，终端提示已更新') })
  }
  function review(pack) {
    const prior = library.get(pack.id), old = new Map(prior?.commands.map(cmd => [cmd.id,cmd])), changes = []
    for (const cmd of pack.commands) { const before = old.get(cmd.id); old.delete(cmd.id); if (JSON.stringify(before) !== JSON.stringify(cmd)) changes.push([before ? '修改' : '新增',cmd.id,before,cmd]) }
    for (const cmd of old.values()) changes.push(['移除',cmd.id,cmd,null])
    const header = value => value && { ...value,commands:undefined }, totals = kind => changes.filter(change => change[0] === kind).length
    body.innerHTML = `<h3>${prior ? '核对同 ID 包的替换差异' : '核对导入内容'}</h3><p>${esc(pack.name)} · ${esc(pack.id)} · ${pack.commands.length} 条命令</p><p>新增 ${totals('新增')} · 修改 ${totals('修改')} · 移除 ${totals('移除')}</p><details><summary>包信息与适用系统</summary><pre></pre></details><label>查看命令差异 <select data-diffs></select></label><pre data-diff></pre><div class="pack-toolbar"><button class="btn primary" data-apply>${prior ? '确认替换' : '确认导入'}</button><button data-cancel>取消</button></div>`
    body.querySelector('details pre').textContent = [prior && JSON.stringify(header(prior),null,2), JSON.stringify(header(pack),null,2)].filter(Boolean).join('\n→\n')
    const select = find('[data-diffs]'), previous = document.createElement('button'), next = document.createElement('button'); previous.textContent = '上一组'; next.textContent = '下一组'; select.parentElement.after(previous,next); let offset = 0
    select.onchange = () => { const change = changes[offset+select.selectedIndex]; find('[data-diff]').textContent = change ? [change[2] && '原：'+JSON.stringify(change[2],null,2),change[3] && '新：'+JSON.stringify(change[3],null,2)].filter(Boolean).join('\n') : '命令内容相同' }
    function group() { select.replaceChildren(...changes.slice(offset,offset+pageSize).map(([kind,id]) => new Option(`${kind} · ${id}`))); previous.hidden = next.hidden = changes.length <= pageSize; previous.disabled = !offset; next.disabled = offset+pageSize >= changes.length; select.onchange() }
    previous.onclick = () => { offset -= pageSize; group() }; next.onclick = () => { offset += pageSize; group() }; group()
    find('[data-cancel]').onclick = () => refresh(); find('[data-apply]').onclick = safe(async () => { await library.save(pack,prior); refresh(pack.id); notify('命令包已导入插件数据库') })
  }
  pick.onchange = () => { ticket++; page = 0; filter = ''; refresh(pick.value) }; find('[data-new]').onclick = () => meta(); find('[data-import]').onclick = safe(async () => {
    const attempt = ++ticket, [handle] = await host.localFiles.pick({kind:'file',access:'read'}); if (!handle) return
    const pack = parsePack(await host.localFiles.read({handleId:handle.id,encoding:'text',maxBytes:BYTE_LIMIT})); if (attempt === ticket && root.isConnected) { notify('已解析；确认前不会写入数据库'); review(pack) }
  }); find('[data-export]').onclick = safe(async () => { const pack = current(); if ((await host.shell.saveTextFile({ defaultName:pack.id+'.json',content:JSON.stringify(pack,null,2) }))?.ok) notify('命令包已导出') }); find('[data-example]').onclick = safe(async () => { const example = await import('./example.json'); review(parsePack(example.default)) }); refresh()
}

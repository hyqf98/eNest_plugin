/**
 * filePane.js — 工作台文件编辑器面板：Monaco 挂载、语法着色、脏状态与保存
 */
import { escapeHtml as esc, loadMonaco } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { darkSyntax } from './commandHighlight.js'

const nameOf = path => path.split('/').at(-1) || path
const language = path => ({json:'json',sh:'shell',bash:'shell',zsh:'shell',yaml:'yaml',yml:'yaml',js:'javascript',ts:'typescript',css:'css',html:'html',md:'markdown',py:'python'})[path.split('.').pop()] || 'plaintext'

export function createFilePane(element, { session, read, reveal, back, terminal, download, confirm, error, formatBytes, resumeButton }) {
  const documents = new Map(), button = (attr,title) => `<button type="button" ${attr}>${title}</button>`
  let active = null, generation = 0, opening = 0, lastUsed = 0, monacoApi
  const editorTheme=()=>darkSyntax()?'vs-dark':'vs',themeObserver=new MutationObserver(()=>monacoApi?.editor.setTheme(editorTheme()))
  themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-paper','data-theme','data-scheme']})
  const owns = doc => session()?.sessionId === doc.sessionId && documents.get(doc.key) === doc
  const visible = doc => owns(doc) && active === doc && element.classList.contains('open')
  function releaseMedia() {
    element.querySelectorAll('video,audio').forEach(media => { media.pause(); media.removeAttribute('src'); media.load() })
    if (active?.url) { URL.revokeObjectURL(active.url); active.url = null }
  }
  const tabsForSession=()=>[...documents.values()].filter(item=>item.sessionId===session()?.sessionId)
  function updateResume() { const docs=tabsForSession(),dirty=docs.filter(item=>item.dirty).length;resumeButton.hidden=!!active||!docs.length;resumeButton.textContent=`已打开的文件 (${docs.length})${dirty?' · '+dirty+' 未保存':''}` }
  resumeButton.onclick=()=>{const latest=tabsForSession().sort((left,right)=>right.lastUsed-left.lastUsed)[0];if(latest){opening++;reveal();void show(latest).catch(error)}}
  function hide() { opening++; generation++; releaseMedia(); active = null; element.replaceChildren(); element.classList.remove('open');updateResume() }
  function disposeDoc(doc) { const model = doc.editor?.getModel(); doc.editor?.dispose(); model?.dispose(); documents.delete(doc.key) }
  function sync(sessionIds) { if (active && !owns(active)) hide(); for (const doc of documents.values()) if (!sessionIds.has(doc.sessionId)) disposeDoc(doc);updateResume() }
  function syncDirty(doc) {
    doc.dirty = doc.content !== doc.saved
    if (!visible(doc)) return
    const tab = [...element.querySelectorAll('[data-doc]')].find(tab=>tab.dataset.doc===doc.key)
    if (tab) tab.textContent = nameOf(doc.path)+(doc.dirty ? ' •' : '')
    const save = element.querySelector('[data-save]'); if (save) save.disabled = !doc.dirty || doc.saving
  }
  async function save(doc) {
    if (!visible(doc) || doc.saving || !doc.dirty || doc.readOnly) return
    const value = doc.content; doc.saving = true; syncDirty(doc)
    try { const result = await read(doc,'files.write',{content:value,expectedHash:doc.hash}); if (!owns(doc)) return; doc.hash = result.hash; doc.saved = value; if (visible(doc)) element.querySelector('.wb-editor-message').textContent = '已保存' }
    catch (failure) {
      if (visible(doc)) element.querySelector('.wb-editor-message').textContent = pluginErrorMessage(failure, '文件保存失败，请检查写入权限后重试。')
      throw failure
    }
    finally { doc.saving = false; syncDirty(doc);updateResume() }
  }
  async function open(path,{readOnly=false,handleId,sessionId=session()?.sessionId,valid=()=>true}={}) {
    if (!sessionId || session()?.sessionId!==sessionId) return false
    const ticket = ++opening, key = JSON.stringify([sessionId,path]), current = () => opening===ticket && session()?.sessionId===sessionId && valid()
    let doc = documents.get(key)
    if (!doc) {
      if (documents.size>=24) throw Error('已打开 24 个文件，请先关闭不再使用的标签')
      doc = {key,sessionId,path,handleId,readOnly,dirty:false}
    } else if(handleId)doc.handleId=handleId
    if(!doc.dirty&&!doc.saving){
      const info=await read(doc,'files.preview');if(!current())return false
      const text=info.kind==='text'?await read(doc,'files.read'):null;if(!current())return false
      if(!doc.dirty&&!doc.saving){doc.info=info;if(text){const changed=doc.content!==text.content;Object.assign(doc,{content:text.content,saved:text.content,hash:text.hash});if(changed){doc.editor?.setValue(text.content);if(doc.input)doc.input.value=text.content}}}
    }
    if (!current()) return false
    doc.readOnly=readOnly;documents.set(key,doc);reveal(); await show(doc); return true
  }
  function bind(selector,run) { const control=element.querySelector(selector); if (control) control.onclick=()=>Promise.resolve().then(run).catch(error) }
  async function show(doc) {
    if (!owns(doc)) return
    releaseMedia(); active = doc; doc.lastUsed=++lastUsed;updateResume();const ticket = ++generation, current = () => visible(doc) && generation===ticket
    element.classList.add('open'); const info=doc.info, text=info.kind==='text', local=doc.sessionId.startsWith('local:')
    const tabs=[...documents.values()].filter(item=>item.sessionId===doc.sessionId)
    element.innerHTML=`<header class="wb-preview-bar">${button('data-back-files','← 文件列表')}<strong>${text && !doc.readOnly ? '文本编辑' : '文件预览'}</strong>${button('data-close aria-label="关闭当前文件"','关闭文件')}</header><nav class="wb-editor-tabs" aria-label="当前会话打开的文件">${tabs.map(item=>`<button type="button" data-doc="${esc(item.key)}" aria-current="${item===doc ? 'page' : 'false'}" title="${esc(item.path)}">${esc(nameOf(item.path))}${item.dirty?' •':''}</button>`).join('')}</nav><div class="wb-editor-path"></div><div class="wb-preview-actions">${text ? (doc.readOnly ? button('data-edit-file','编辑文本') : button('data-save aria-keyshortcuts="Control+S Meta+S"','保存'))+button('data-reload','重新加载') : ''}${button('data-download',local?'在访达中显示':'下载')}</div><div class="wb-editor-host" tabindex="-1"></div><div class="wb-editor-message" role="status"></div>`
    const location=element.querySelector('.wb-editor-path'),path=document.createElement('span'),label=document.createElement('bdi'),bytes=document.createElement('small');label.dir='ltr';label.textContent=doc.path;path.append(label);path.title=doc.path;bytes.textContent=formatBytes(info.size);location.append(path,bytes)
    const returnButton=document.createElement('button');returnButton.type='button';returnButton.className='wb-preview-terminal';returnButton.textContent='终端';returnButton.title='返回终端并保留文件';returnButton.onclick=terminal;element.querySelector('[data-close]').before(returnButton)
    const target=element.querySelector('.wb-editor-host'), status=element.querySelector('.wb-editor-message')
    element.querySelectorAll('[data-doc]').forEach(tab=>tab.onclick=()=>{ opening++; void show(documents.get(tab.dataset.doc)).catch(error) })
    bind('[data-back-files]',()=>{ hide(); back() }); bind('[data-download]',()=>download(doc)); bind('[data-save]',()=>save(doc))
    bind('[data-edit-file]',()=>{doc.readOnly=false;return show(doc)})
    bind('[data-close]',async()=>{ if (doc.saving || doc.dirty && !await confirm('放弃未保存的修改并关闭文件？',{title:'关闭文件',danger:true}) || !current()) return; hide(); disposeDoc(doc);updateResume(); const previous=tabs.filter(item=>item!==doc).at(-1); if (previous) await show(previous); else back() })
    bind('[data-reload]',async()=>{ if (doc.saving || doc.dirty && !await confirm('放弃未保存的修改并重新读取文件？',{title:'重新加载',danger:true}) || !current()) return; const initial=doc.content, result=await read(doc,'files.read'); if (!current() || doc.content!==initial || doc.saving) return; doc.saved=doc.content=result.content; doc.hash=result.hash; doc.editor?.setValue(result.content); if (doc.input) doc.input.value=result.content; syncDirty(doc); status.textContent='已重新加载' })
    if (text) {
      if (doc.readOnly) { const pre=document.createElement('pre'); pre.className='wb-text-preview'; pre.textContent=doc.content; target.append(pre);status.textContent=doc.dirty?'只读预览 · 当前会话尚未保存的草稿':'只读预览';target.focus(); return }
      if (!doc.node) {
        doc.node=document.createElement('div'); doc.node.className='wb-monaco-host'; target.append(doc.node)
        const fallback=document.createElement('textarea'); fallback.setAttribute('aria-label','文件文本编辑器'); fallback.className='wb-code-fallback'; fallback.spellcheck=false; fallback.value=doc.content; doc.node.append(fallback); doc.input=fallback
        fallback.oninput=()=>{doc.content=fallback.value;syncDirty(doc)};fallback.focus({preventScroll:true})
        void loadMonaco().then(({monaco})=>{
          if (!visible(doc) || !doc.node.isConnected || doc.readOnly || doc.dirty) return
          const host=document.createElement('div'); host.className='wb-monaco-host'; doc.node.append(host)
          try { const focused=document.activeElement===fallback,start=fallback.selectionStart,end=fallback.selectionEnd;monacoApi=monaco;doc.editor=monaco.editor.create(host,{value:doc.content,theme:editorTheme(),language:language(doc.path),automaticLayout:true,minimap:{enabled:false},scrollBeyondLastLine:false,wordWrap:'on'}); fallback.remove(); doc.input=null; if(focused){const model=doc.editor.getModel(),from=model.getPositionAt(start),to=model.getPositionAt(end);doc.editor.setSelection({startLineNumber:from.lineNumber,startColumn:from.column,endLineNumber:to.lineNumber,endColumn:to.column});doc.editor.focus()}doc.editor.onDidChangeModelContent(()=>{doc.content=doc.editor.getModel().getValue(undefined,true);syncDirty(doc)}) } catch { host.remove() }
        }).catch(()=>{})
      } else { target.append(doc.node); doc.editor?.layout(); if(doc.editor)doc.editor.focus();else doc.input?.focus({preventScroll:true}) }
      syncDirty(doc); return
    }
    target.focus({preventScroll:true});if (info.kind==='unsupported') { target.textContent=info.reason; target.classList.add('wb-preview-empty'); return }
    const parts=[]; let offset=0
    const progress = document.createElement('div')
    progress.className = 'enest-progress'
    progress.setAttribute('role', 'progressbar')
    progress.setAttribute('aria-label', '文件预览读取进度')
    target.append(progress)
    try {
      while (offset<info.size && current()) {
        const percent = Math.round(offset / info.size * 100)
        progress.setAttribute('aria-valuenow', String(percent))
        progress.style.setProperty('--enest-progress', `${percent}%`)
        status.textContent=`正在读取 ${formatBytes(offset)} / ${formatBytes(info.size)}`
        const encoded=await read(doc,'files.previewChunk',{stamp:{size:info.size,mtime:info.mtime},offset}); if (!current()) return
        const bytes=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0)); if (!bytes.length || offset+bytes.length>info.size) throw Error('媒体数据不完整'); parts.push(bytes); offset+=bytes.length
      }
      if (!current()) return
      const media=document.createElement(info.kind==='image'?'img':info.kind); media.className='wb-media-preview'
      if (info.kind==='image') media.alt=nameOf(doc.path); else {media.controls=true;media.preload='metadata'}
      media.onerror=()=>{if(current())status.textContent='此设备无法解码该媒体，可下载或在系统中打开'}
      doc.url=URL.createObjectURL(new Blob(parts,{type:info.mime})); media.src=doc.url; target.append(media); status.textContent=info.mime
    } catch (failure) {
      if (current()) status.textContent = pluginErrorMessage(failure, '文件预览失败，请重新打开文件。')
    }
    finally { progress.remove() }
  }
  element.addEventListener('keydown',event=>{ if (!event.isComposing && (event.metaKey||event.ctrlKey) && !event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='s' && active) { event.preventDefault(); event.stopPropagation(); void save(active).catch(error) } },true)
  return { open, hide, sync, hasDirty:id=>[...documents.values()].some(doc=>doc.sessionId===id&&(doc.dirty||doc.saving)), dispose(){themeObserver.disconnect();hide();for(const doc of documents.values())disposeDoc(doc)} }
}

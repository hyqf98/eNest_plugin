/**
 * localExplorer.js — 工作台本机文件浏览器（Mac 本机终端用）：目录列表、打开、右键菜单
 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'

export function createLocalExplorer(element,{host,session,open,menu,error,formatBytes}) {
  const states=new Map(); let generation=0
  const state=()=>states.get(session()?.sessionId)
  const current=(id,ticket)=>session()?.kind==='local' && session().sessionId===id && generation===ticket
  const act=run=>()=>Promise.resolve().then(run).catch(error)
  async function choose() {
    const id=session()?.sessionId,ticket=++generation
    if (!id || session()?.kind!=='local') return
    const [root]=await host.localFiles.pick({kind:'directory',access:'write'})
    if (!root || !current(id,ticket)) return
    states.set(id,{root,relative:'',entries:[],filter:''}); await refresh()
  }
  async function refresh(relative=state()?.relative || '') {
    const held=state(),id=session()?.sessionId,ticket=++generation
    if (!held) {render();return}
    const result=await host.localFiles.list({handleId:held.root.id,relativePath:relative || '.'})
    if (!current(id,ticket)) return
    Object.assign(held,{relative,directory:result.directory,entries:result.entries,selected:null});render()
  }
  function render() {
    if (session()?.kind!=='local') return
    const held=state(),id=session().sessionId
    element.innerHTML=`<div class="wb-pane-title"><strong>本机文件</strong><button data-choose-root>${held?'更换目录':'选择目录…'}</button></div>`
    element.querySelector('[data-choose-root]').onclick=act(choose)
    if (!held) { element.insertAdjacentHTML('beforeend','<div class="pk-empty-state" role="status"><strong>未选择目录</strong></div>');return }
    element.insertAdjacentHTML('beforeend',`<div class="wb-file-path"><button data-up ${held.relative?'':'disabled'} aria-label="上一级">↑</button><span class="wb-local-location">${esc(held.directory?.displayPath||held.root.displayPath)}</span><button data-refresh aria-label="刷新">↻</button></div><div class="wb-local-rows" role="list" aria-label="本机文件"></div>`)
    element.querySelector('[data-up]').onclick=act(()=>refresh(held.relative.split('/').slice(0,-1).join('/')));element.querySelector('[data-refresh]').onclick=act(()=>refresh())
    const list=element.querySelector('[role=list]')
    const entries=[...held.entries].sort((left,right)=>Number(right.kind==='directory')-Number(left.kind==='directory')||left.name.localeCompare(right.name))
    for (const entry of entries) {
      const row=document.createElement('button');row.type='button';row.className='wb-local-entry';row.dataset.localName=entry.name;row.title=entry.displayPath;row.innerHTML=`<span>${entry.kind==='directory'?'▸':'·'}</span><span>${esc(entry.name)}</span><small>${entry.kind==='directory'?'目录':formatBytes(entry.size)}</small>`
      const valid=()=>session()?.sessionId===id && state()===held && row.isConnected
      const activate=(readOnly=false)=>{if(!valid())return; return entry.kind==='directory'?refresh([held.relative,entry.name].filter(Boolean).join('/')):open(entry.displayPath,{handleId:entry.id,sessionId:id,readOnly,valid})}
      row.ondblclick=act(()=>activate());row.onkeydown=event=>{if(event.key==='Enter'||event.key===' '&&entry.kind==='file'){event.preventDefault();act(()=>activate(event.key===' '))()}else if(['ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();(event.key==='ArrowUp'?row.previousElementSibling:row.nextElementSibling)?.focus()}}
      row.oncontextmenu=event=>{event.preventDefault();row.focus();const rect=row.getBoundingClientRect();menu(event.clientX||rect.left,event.clientY||rect.bottom,[{label:entry.kind==='directory'?'进入目录':'打开 / 编辑',onAct:act(()=>activate())},...(entry.kind==='file'?[{label:'只读预览',onAct:act(()=>activate(true))}]:[]),{label:'在访达中显示',onAct:act(()=>valid()&&host.localFiles.reveal(entry.id))}])};list.append(row)
    }
    if (!entries.length) list.textContent='目录为空'
  }
  async function locate(path) {
    const id=session()?.sessionId; if(!state())await choose(); const held=state(); if(!held||session()?.sessionId!==id)return null
    const slash=path.lastIndexOf('/'),folder=path.slice(0,slash)||'/',name=path.slice(slash+1),root=held.root.displayPath
    const relative=folder===root?'.':folder.startsWith(root.replace(/\/$/,'')+'/')?folder.slice(root.replace(/\/$/,'').length+1):null
    if(relative===null)throw Error('文件不在已授权目录中，可在本机文件栏更换目录')
    const match=entries=>entries.find(entry=>entry.name===name&&entry.kind==='file'),cached=folder===held.directory?.displayPath&&match(held.entries);if(cached)return cached
    const result=await host.localFiles.list({handleId:held.root.id,relativePath:relative});if(session()?.sessionId!==id||state()!==held)return null
    const file=match(result.entries);if(!file)throw Error('未找到普通文件；可更换目录或使用原生终端命令')
    return file
  }
  return {render,refresh,locate,hasRoot:()=>!!state(),sync(ids){for(const id of states.keys())if(!ids.has(id))states.delete(id)} }
}

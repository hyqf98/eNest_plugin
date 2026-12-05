/**
 * commandHighlight.js — 命令行语法着色：词法分类、浅/深两套色板、终端与草稿两层高亮器
 */
export const syntaxLabels={command:'命令',option:'选项',string:'引号文本',variable:'变量',number:'数字',operator:'管道与运算符',comment:'注释',keyword:'自定义词'}
const light={command:'#185b80',option:'#804621',string:'#276343',variable:'#723982',number:'#885014',operator:'#67468e',comment:'#626968',keyword:'#9d3548'}
const dark={command:'#82cbef',option:'#f3b58c',string:'#93d6a8',variable:'#dbacf1',number:'#ecc77f',operator:'#c9b1f2',comment:'#a2ada9',keyword:'#ffabbd'}
const roles=Object.keys(syntaxLabels), hex=/^#[\da-f]{6}$/i
let current={enabled:true,colors:light,words:new Set()},revision=0
export function syntaxStyle(settings={},isDark=false) {
  const colors={...(isDark?dark:light)}
  if(settings?.palette==='custom')for(const key of roles)if(hex.test(settings.colors?.[key]))colors[key]=settings.colors[key]
  const words=new Set((Array.isArray(settings?.keywords)?settings.keywords:[]).slice(0,128).filter(word=>typeof word==='string'&&word.length>0&&word.length<=64))
  return {enabled:settings?.enabled!==false,colors,words}
}
export const darkSyntax=()=>{const {paper,theme,scheme}=document.documentElement.dataset;return ['dark','board'].includes(paper)||!['paper','cream'].includes(paper)&&(theme||scheme||'')==='dark'}
export function applySyntax(settings) {
  current=syntaxStyle(settings,darkSyntax());revision++
  for(const role of roles)document.documentElement.style.setProperty(`--ssh-syntax-${role}`,current.colors[role])
}
export function commandTokens(line,shell='zsh',keywords=new Set()) {
  const tokens=[];if(!line||line.length>12000)return tokens
  const cmd=shell==='cmd',ps=shell==='powershell'||shell==='pwsh',escape=cmd?'^':ps?'`':'\\'
  const punctuation=cmd?'|&<>()':'|&;()<>'
  let at=0,command=true,redirect=false
  const emit=(kind,start)=>{if(kind)tokens.push({kind,start,end:at})}
  while(at<line.length&&tokens.length<384){
    const start=at,char=line[at]
    if(/\s/.test(char)){at++;continue}
    if(!cmd&&char==='#'&&(start===0||/\s/.test(line[start-1]))){at=line.length;emit('comment',start);break}
    if(punctuation.includes(char)){at++;while(at<line.length&&line[at]===char)at++;redirect='<>'.includes(char);if(!redirect)command=true;emit('operator',start);continue}
    if(char==='"'||!cmd&&char==="'"){
      at++;while(at<line.length){if(line[at]===escape&&(char==='"'||ps)){at=Math.min(at+2,line.length);continue}if(line[at++]===char){if(ps&&line[at]===char){at++;continue}break}}
      emit('string',start);if(!redirect)command=false;redirect=false;continue
    }
    while(at<line.length){const next=line[at];if(next===escape&&at+1<line.length){at+=2;continue}if(/\s/.test(next)||punctuation.includes(next)||next==='"'||!cmd&&next==="'")break;at++}
    const word=line.slice(start,at),assignment=!cmd&&!ps&&/^\w+=/.test(word),kind=keywords.has(word)?'keyword':!cmd&&word.startsWith('$')||cmd&&/^%[^%]+%$/.test(word)?'variable':/^[-+]?\d+(?:\.\d+)?$/.test(word)?'number':command&&!redirect&&!assignment?'command':/^-{1,2}[^-]/.test(word)||cmd&&/^\/[\w?]/.test(word)?'option':assignment?'variable':null
    emit(kind,start);if(!redirect&&!assignment)command=false;redirect=false
  }
  return tokens
}

export function draftHighlighter() {
  let ranges=[]
  function clear(){for(const [group,range] of ranges)group.delete(range);ranges=[]}
  function paint(root,shell){
    clear();if(!current.enabled||!root||!globalThis.CSS?.highlights||typeof Highlight!=='function')return
    const nodes=[],walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node,length=0
    while((node=walk.nextNode())){if(node.length)nodes.push({node,start:length,end:length+node.length});length+=node.length}
    let index=0
    for(const token of commandTokens(root.textContent,shell,current.words)){
      while(index<nodes.length&&nodes[index].end<=token.start)index++
      if(!nodes[index])break
      const first=nodes[index];while(index+1<nodes.length&&nodes[index].end<token.end)index++
      const range=document.createRange();range.setStart(first.node,token.start-first.start);range.setEnd(nodes[index].node,token.end-nodes[index].start)
      const name=`ssh-syntax-${token.kind}`;let group=CSS.highlights.get(name);if(!group){group=new Highlight();CSS.highlights.set(name,group)}group.add(range);ranges.push([group,range])
    }
  }
  return {paint,clear}
}

export function terminalHighlighter(term) {
  let decorations=[],signature=''
  function clear(){for(const [marker,decoration] of decorations){decoration?.dispose();marker.dispose()}decorations=[];signature=''}
  function paint(shell){
    const command=current.enabled&&term.readCommand(),origin=command&&term.commandOrigin?.(),raw=term.raw
    if(!origin||!command.text||!raw?.registerDecoration){if(signature)clear();return}
    const key=JSON.stringify([revision,command.promptId,command.text,origin.line,origin.column,raw.cols]);if(key===signature)return;clear();signature=key
    const tokens=commandTokens(command.text,shell,current.words),buffer=raw.buffer.active,cursor=buffer.baseY+buffer.cursorY
    let offset=0,index=0
    const decorate=(line,column,width,kind)=>{const marker=raw.registerMarker(line-cursor);if(marker)decorations.push([marker,raw.registerDecoration({marker,x:column,width,foregroundColor:current.colors[kind]})])}
    for(let line=origin.line;line<=origin.line+20&&index<tokens.length;line++){
      const cells=buffer.getLine(line);if(!cells||line>origin.line&&!cells.isWrapped)break
      let start=-1,role='',last=0,end=raw.cols
      if(buffer.getLine(line+1)?.isWrapped)while(end>0&&cells.getCell(end-1)?.getWidth()===1&&!cells.getCell(end-1)?.getCode())end--
      for(let column=line===origin.line?origin.column:0;column<end&&offset<command.text.length;column++){
        const cell=cells.getCell(column);if(!cell||!cell.getWidth())continue
        while(index<tokens.length&&offset>=tokens[index].end)index++
        const kind=tokens[index]&&offset>=tokens[index].start?tokens[index].kind:''
        if(kind!==role){if(role)decorate(line,start,column-start,role);role=kind;start=column}
        offset+=(cell.getChars()||' ').length;last=column+cell.getWidth()
      }
      if(role)decorate(line,start,last-start,role)
    }
  }
  return {paint,clear}
}

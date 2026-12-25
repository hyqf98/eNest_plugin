/**
 * commandHighlight.js — 命令行语法着色：词法分类、浅/深两套色板、终端与草稿两层高亮器
 */
export const syntaxLabels = {
  command: '命令', subcommand: '子命令', option: '选项', string: '引号文本', variable: '变量',
  number: '数字', operator: '管道与运算符', comment: '注释', keyword: '自定义词'
}
const light = {
  command: '#164db3', subcommand: '#00716b', option: '#a03b08', string: '#167037', variable: '#8938a6',
  number: '#925000', operator: '#673ac0', comment: '#637185', keyword: '#be2853'
}
const dark = {
  command: '#8dbbff', subcommand: '#60dfcd', option: '#ffb378', string: '#97dc9c', variable: '#e2a6fd',
  number: '#ffcf73', operator: '#c2acff', comment: '#a7b2c1', keyword: '#ff98b5'
}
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
// 只读命令行。根据当前终端已启用的命令包辨认子命令，重定向后的路径按普通参数处理。
export function commandTokens(line, shell = 'zsh', keywords = new Set(), grammar) {
  const tokens = []
  if (!line || line.length > 12000) return tokens
  const cmd = shell === 'cmd'
  const ps = shell === 'powershell' || shell === 'pwsh'
  const escape = cmd ? '^' : ps ? '`' : '\\'
  const punctuation = cmd ? '|&<>()' : '|&;()<>'
  let at = 0
  let command = true
  let redirect = false
  let definition = null
  let optionValue = false
  let flags = true
  function emit(kind, start, end = at) {
    if (kind && end > start) tokens.push({ kind, start, end })
  }
  function literal(word) {
    if ((!cmd && word.startsWith('$')) || (cmd && /^%[^%]+%$/.test(word))) return 'variable'
    if (/^[-+]?\d+(?:\.\d+)?$/.test(word)) return 'number'
    return null
  }
  while (at < line.length && tokens.length < 384) {
    const start = at
    const char = line[at]
    if (/\s/.test(char)) { at++; continue }
    if (!cmd && char === '#' && (start === 0 || /\s/.test(line[start - 1]))) {
      emit('comment', start, line.length)
      break
    }
    if (punctuation.includes(char)) {
      at++
      while (line[at] === char) at++
      redirect = '<>'.includes(char)
      if (!redirect) { command = true; definition = null; flags = true; optionValue = false }
      emit('operator', start)
      continue
    }
    if (char === '"' || (!cmd && char === "'")) {
      at++
      while (at < line.length) {
        if (line[at] === escape && (char === '"' || ps)) { at = Math.min(at + 2, line.length); continue }
        if (line[at++] !== char) continue
        if (ps && line[at] === char) { at++; continue }
        break
      }
      emit('string', start)
      if (!redirect) command = false
      optionValue = false
      redirect = false
      continue
    }
    while (at < line.length) {
      const next = line[at]
      if (next === escape && at + 1 < line.length) { at += 2; continue }
      if (/\s/.test(next) || punctuation.includes(next) || next === '"' || (!cmd && next === "'")) break
      at++
    }
    const word = line.slice(start, at)
    const assignment = !cmd && !ps && /^\w+=/.test(word)
    let kind = literal(word)
    if (assignment) kind = 'variable'
    else if (redirect || optionValue) optionValue = false
    else if (command) {
      definition = grammar?.(word)
      kind ||= 'command'
    } else if (flags && !kind && (word.startsWith('-') || (cmd && /^\/[\w?]/.test(word)))) {
      if (word === '--') flags = false
      const equals = word.indexOf('=')
      if (equals > 0 && !keywords.has(word)) {
        emit('option', start, start + equals)
        emit('operator', start + equals, start + equals + 1)
        emit(literal(word.slice(equals + 1)), start + equals + 1)
        continue
      }
      optionValue = !!definition?.flags?.find(item => item.name === word)?.value
      kind = 'option'
    } else if (definition && flags) {
      definition = definition.subcommands?.find(entry => entry.name === word)
      if (definition) kind = 'subcommand'
    }
    emit(keywords.has(word) ? 'keyword' : kind, start)
    if (!redirect && !assignment) command = false
    redirect = false
  }
  return tokens
}

export function draftHighlighter(grammar) {
  let ranges=[]
  function clear(){for(const [group,range] of ranges)group.delete(range);ranges=[]}
  function paint(root,shell){
    clear();if(!current.enabled||!root||!globalThis.CSS?.highlights||typeof Highlight!=='function')return
    const nodes=[],walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node,length=0
    while((node=walk.nextNode())){if(node.length)nodes.push({node,start:length,end:length+node.length});length+=node.length}
    let index=0
    for(const token of commandTokens(root.textContent, shell, current.words, grammar)){
      while(index<nodes.length&&nodes[index].end<=token.start)index++
      if(!nodes[index])break
      const first=nodes[index];while(index+1<nodes.length&&nodes[index].end<token.end)index++
      const range=document.createRange();range.setStart(first.node,token.start-first.start);range.setEnd(nodes[index].node,token.end-nodes[index].start)
      const name=`ssh-syntax-${token.kind}`;let group=CSS.highlights.get(name);if(!group){group=new Highlight();CSS.highlights.set(name,group)}group.add(range);ranges.push([group,range])
    }
  }
  return {paint,clear}
}

export function terminalHighlighter(term, grammar) {
  let decorations=[],signature=''
  function clear(){for(const [marker,decoration] of decorations){decoration?.dispose();marker.dispose()}decorations=[];signature=''}
  function paint(shell){
    const command=current.enabled&&term.readCommand(),origin=command&&term.commandOrigin?.(),raw=term.raw
    if(!origin||!command.text||!raw?.registerDecoration){if(signature)clear();return}
    const key=JSON.stringify([revision,command.promptId,command.text,origin.line,origin.column,raw.cols]);if(key===signature)return;clear();signature=key
    const tokens=commandTokens(command.text, shell, current.words, grammar),buffer=raw.buffer.active,cursor=buffer.baseY+buffer.cursorY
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

/**
 * inlineDraft.js — 终端内联草稿层：跟随光标的候选槽位填充、语法高亮、与 xterm 的按键拦截和焦点管理
 */
import { templateParts, slotError } from './packs/format.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { draftHighlighter, terminalHighlighter } from './commandHighlight.js'

const unsafe = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u
const plain = value => typeof value === 'string' && !unsafe.test(value) && value.length <= 12000
function place(element, end = true) {
  element.focus({preventScroll:true})
  const selection = getSelection(), range = document.createRange(); range.selectNodeContents(element); range.collapse(!end); selection.removeAllRanges(); selection.addRange(range)
}
function offset(element) {
  const selection = getSelection(); if (!selection.rangeCount || !element.contains(selection.focusNode)) return element.textContent.length
  const range = document.createRange(); range.selectNodeContents(element); range.setEnd(selection.focusNode,selection.focusOffset); return range.toString().length
}
export function createInlineDraft(session, { current, foreground, grammar, suggest, keys, hide, refresh, confirm, intercept, preferFile, write, remember, warn }) {
  const term = session.term
  const syntax = draftHighlighter(grammar)
  const nativeSyntax = terminalHighlighter(term, grammar)
  let root, phase, origin, sid, revision = 0, busy = false, composing = false, suspendedPrompt = null, lastInput, savedSelection
  const pieces = () => root ? [...root.children] : [], value = () => pieces().map(el => el.textContent).join('')
  const trustworthy = () => { const state = term.readCommand(); return !!root && session.sessionId === sid && state?.promptId === origin?.promptId && state.text === '' && state.cursor === 0 }
  const owned = () => current() === session && trustworthy()
  function close(focus = false) {
    if (!root) return
    document.removeEventListener('selectionchange',rememberSelection);syntax.clear();root.remove(); root = lastInput = savedSelection = null; busy = composing = false; revision++; term.el.classList.remove('ssh-drafting'); hide(); refresh()
    if (focus && current() === session) term.focus()
  }
  function position() {
    if (!root) return
    const cursor = term.cursorRect(), screen = term.el.querySelector('.xterm-screen'), bounds = term.el.getBoundingClientRect()
    if (!cursor || !screen || !bounds.width) return
    const grid = screen.getBoundingClientRect(), bottom = Math.min(bounds.bottom,grid.bottom), top = cursor.top - cursor.cellHeight
    root.hidden = top < grid.top - 1 || top >= bottom
    Object.assign(root.style, { left:`${grid.left-bounds.left}px`, width:`${grid.width}px`, lineHeight:`${cursor.cellHeight}px`, fontFamily:term.raw.options.fontFamily, fontSize:`${term.raw.options.fontSize}px`, textIndent:`${Math.max(0,cursor.left-grid.left)}px`, maxHeight:`${grid.height}px` })
    root.style.top = `${Math.max(grid.top, Math.min(top,bottom-root.offsetHeight))-bounds.top}px`
  }
  function caretRect() {
    if (!root) return term.cursorRect()
    const input = root.querySelector(':focus') || root.firstElementChild, selection = getSelection()
    if (!input) return null
    let rect
    if (selection.rangeCount && root.contains(selection.focusNode)) { const range = selection.getRangeAt(0).cloneRange(); range.collapse(false); rect = range.getClientRects()[0] }
    rect ||= input.getClientRects()[0]
    return rect && { left:rect.left, top:rect.bottom, cellHeight:rect.height }
  }
  function segment(text, slot) {
    const el = document.createElement('span'); el.contentEditable = 'plaintext-only'; el.spellcheck = false; el.setAttribute('role','textbox'); el.setAttribute('aria-label',slot ? `${slot.key}，${slot.required ? '必填' : '可选'}` : '终端命令'); el.textContent = text
    if (slot) { el.slotSpec = slot; el.dataset.placeholder = slot.key; el.setAttribute('aria-placeholder',slot.key) }
    return el
  }
  function repaint(){if(root){nativeSyntax.clear();if(!composing)syntax.paint(root,session.target?.shell)}else nativeSyntax.paint(session.target?.shell)}
  const query = () => { revision++; position(); repaint(); if (!composing && phase === 'query') suggest(); else hide(); refresh() }
  function single(text, mode) {
    phase = mode
    const el = segment(text)
    root.replaceChildren(el)
    place(el)
    // 终端接收首键后可能在同一事件中重新请求焦点，早于 selectionchange。
    // 立即记住行尾，避免后续输入落到第一个字符之前。
    rememberSelection()
    revision++
    position()
    if (mode !== 'query') repaint()
  }
  function accept(item) {
    if (!owned() || phase !== 'query' || !plain(item.fullCommand)) return false
    hide()
    const parts = item.kind === 'pack' ? templateParts(item.fullCommand, item.placeholders) : [item.fullCommand]
    if (!parts.some(part => typeof part !== 'string')) {
      single(parts.join(''),item.directory ? 'query' : 'review'); if (item.directory) query(); else refresh(); return true
    }
    phase = 'slots'; root.replaceChildren(...parts.map(part => typeof part === 'string' ? segment(part) : segment('',part)))
    place(root.querySelector('[data-placeholder]'),false); revision++; position();repaint(); refresh(); return true
  }
  async function submit() {
    if (busy || !owned() || !foreground()) return
    const line = value(), ticket = revision, prompt = term.readCommand(), captured = sid, submittedRoot=root
    if (!plain(line)) { warn('只允许单行命令（最多 12000 字符）'); return }
    busy = true; hide(); let dispatched=false
    try {
      const unchanged=()=>foreground() && owned() && revision===ticket && value()===line
      const opening = intercept?.(line,session,unchanged)
      if (opening) { if (await opening && root===submittedRoot && sid===captured && revision===ticket && value()===line) close(false); return }
      if (!await confirm(line, session)) return
      if (!foreground() || !owned() || revision !== ticket || term.readCommand()?.revision !== prompt.revision || session.sessionId !== captured || value() !== line) { warn('命令或目标会话已变化，未执行'); return }
      close(true); term.noteInput(line+'\r'); dispatched=true; await write(captured,line+'\r'); if (line.trim()) remember(line,session)
    } catch (error) {
      if (dispatched) term.invalidateCommand()
      warn(pluginErrorMessage(error, '命令操作失败，请检查当前会话。'))
    }
    finally { busy = false; if (foreground() && owned()) focus() }
  }
  function advance(el) {
    const all = pieces().filter(piece => piece.slotSpec), index = all.indexOf(el)
    const invalid = piece => { const error = slotError(piece.slotSpec,piece.textContent); if (error) { place(piece); warn(error); piece.setAttribute('aria-invalid','true'); return true } return false }
    if (index >= 0 && invalid(el)) return
    if (index >= 0 && all[index+1]) { place(all[index+1],false); refresh(); return }
    if (!all.some(invalid)) { single(value().trimEnd(),'review'); hide(); refresh() }
  }
  function stepSlot(direction) {
    if (!owned() || phase!=='slots' || busy) return
    const all=pieces().filter(piece=>piece.slotSpec), currentSlot=root.contains(lastInput)?lastInput:all[0], index=all.indexOf(currentSlot)
    if(direction<0) {place(all[Math.max(0,index-1)]);refresh()} else advance(currentSlot)
  }
  function handoff(suffix, keepText = true) {
    if (!foreground()) return
    if (!owned()) return close(true)
    const text = keepText ? value() : '', sessionId = sid
    if (!plain(text)) return warn('终端输入过长或包含控制字符')
    suspendedPrompt = origin.promptId; close(true); term.noteInput(text+suffix)
    void write(sessionId, text + suffix).catch(error => {
      term.invalidateCommand()
      warn(pluginErrorMessage(error, '命令输入失败，请检查当前会话。'))
    })
  }
  function keydown(event) {
    if (event.isComposing || composing || event.keyCode === 229 || event.defaultPrevented) return
    if (!owned()) { event.preventDefault(); close(true); return }
    const el = event.target, key = event.key, plainKey = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    if (busy && key === 'Enter') { event.preventDefault(); return }
    if (key==='Enter' && plainKey && phase==='query' && preferFile?.(value(),session)) {event.preventDefault();if(!event.repeat)void submit();return}
    if (phase === 'query' && keys(event, session) === false) return
    if (key === 'Enter') { event.preventDefault(); if (event.repeat || event.metaKey || event.altKey || event.ctrlKey) return; if (phase === 'slots') stepSlot(event.shiftKey ? -1 : 1); else if (!event.shiftKey) void submit(); return }
    if (key === 'Escape') { event.preventDefault(); close(true); return }
    if (key === 'Tab' && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      if (phase === 'slots') { const unfinished = pieces().find(piece => piece.slotSpec && slotError(piece.slotSpec,piece.textContent)); if (unfinished) { place(unfinished); warn('请先填写命令参数，Enter 切换到下一项'); return } }
      if (el !== pieces().at(-1) || offset(el) !== el.textContent.length) { warn('请移到行尾后使用原生补全'); return }
      handoff(event.shiftKey ? '\x1b[Z' : '\t'); return
    }
    if (plainKey && (key === 'ArrowUp' || key === 'ArrowDown') && phase === 'query') { event.preventDefault(); handoff(key === 'ArrowUp' ? '\x1b[A' : '\x1b[B',false); return }
    if (phase === 'slots' && plainKey && ['ArrowLeft','ArrowRight','Home','End'].includes(key)) {
      const nodes = pieces(), left = key === 'ArrowLeft', right = key === 'ArrowRight', index = nodes.indexOf(el), pos = offset(el)
      const target = key === 'Home' ? nodes[0] : key === 'End' ? nodes.at(-1) : left && !pos ? nodes[index-1] : right && pos === el.textContent.length ? nodes[index+1] : null
      if (target) { event.preventDefault(); place(target,left || key === 'End'); return }
    }
    if (event.ctrlKey && !event.metaKey && !event.altKey && /^[a-z]$/i.test(key)) {
      const lower = key.toLowerCase()
      if (lower === 'a' || lower === 'e') { event.preventDefault(); place(lower === 'a' ? pieces()[0] : pieces().at(-1),lower === 'e'); return }
      if (['c','d','z','l','r'].includes(lower)) { event.preventDefault(); handoff(String.fromCharCode(lower.charCodeAt(0)-96),false) }
    }
  }
  function focus(bookmark) {
    if (!root) return term.focus()
    if (bookmark || !root.contains(document.activeElement)) {
      const selection=bookmark||savedSelection,input=selection?.input||lastInput; (root.contains(input) ? input : root.firstElementChild)?.focus({preventScroll:true})
      if (selection && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
        const limit=node=>node.nodeType===Node.TEXT_NODE?node.length:node.childNodes.length
        getSelection().setBaseAndExtent(selection.anchorNode,Math.min(selection.anchorOffset,limit(selection.anchorNode)),selection.focusNode,Math.min(selection.focusOffset,limit(selection.focusNode)))
      }
    }
  }
  function rememberSelection() { const selection=getSelection(); if (root?.contains(document.activeElement)&&root.contains(selection?.anchorNode) && root.contains(selection.focusNode)) savedSelection={input:document.activeElement,anchorNode:selection.anchorNode,anchorOffset:selection.anchorOffset,focusNode:selection.focusNode,focusOffset:selection.focusOffset};return savedSelection }
  function begin(data) {
    if (root || !plain(data) || !session.target || session.target.shell === 'other' || session.status !== 'connected' || current() !== session) return false
    const state = term.readCommand(); if (!state || state.text || state.cursor || state.promptId === suspendedPrompt) return false
    origin = state; sid = session.sessionId; phase = 'query'; root = document.createElement('div'); root.className = 'ssh-inline-draft'; root.setAttribute('role','group'); root.setAttribute('aria-label','行内命令编辑'); term.el.append(root); term.el.classList.add('ssh-drafting')
    root.addEventListener('keydown',keydown)
    document.addEventListener('selectionchange',rememberSelection)
    root.addEventListener('focusin',event => { lastInput = event.target; if(phase==='slots') refresh() })
    root.addEventListener('beforeinput',event => { if (['insertParagraph','insertLineBreak','insertFromDrop'].includes(event.inputType) || event.data && !plain(event.data)) event.preventDefault() })
    root.addEventListener('paste',event => { if (!plain(event.clipboardData.getData('text/plain'))) { event.preventDefault(); warn('行内编辑只接受单行文本，Esc 可退出到原生终端') } })
    root.addEventListener('input', event => {
      event.target.removeAttribute('aria-invalid')
      if (event.target.innerHTML === '<br>') event.target.replaceChildren()
      // 接纳后的第一处编辑重新进入查询，继续为子命令和选项提供建议。
      if (phase === 'review') phase = 'query'
      query()
    })
    root.addEventListener('compositionstart',() => { composing = true;syntax.clear(); hide() }); root.addEventListener('compositionend',() => { composing = false; query() })
    root.addEventListener('pointerup',() => { position(); if (phase === 'query') suggest() })
    single(data,'query'); query(); return true
  }
  term.el.addEventListener('focusin',event => { if (root && event.target.matches('.xterm-helper-textarea')) focus() })
  return { begin, accept, submit, close, caretRect, position, focus, rememberSelection, stepSlot,repaint,dispose(){close();syntax.clear();nativeSyntax.clear()},
    resumeQuery() { if (phase === 'review' && owned() && !composing && !busy) phase = 'query' },
    get active() { return !!root }, get phase() { return phase }, get text() { return root ? value() : '' },
    get slotLabel() {const all=pieces().filter(piece=>piece.slotSpec),index=all.indexOf(lastInput);return index<0?'':`${index+1}/${all.length} · ${lastInput.slotSpec.key}（${lastInput.slotSpec.required?'必填':'可选'}）`},
    get input() { return root?.querySelector(':focus') || root?.firstElementChild },
    snapshot() { if (!owned() || composing) return null; const text = value(); return { ...origin, text, cursor:phase === 'query' ? offset(root.firstElementChild) : text.length, revision } },
    check(reason) { if (!root) {if(['output','invalidated','composition','resize'].includes(reason))nativeSyntax.paint(session.target?.shell);return} if (reason === 'scroll' || reason === 'resize') { position(); return } if (['output','invalidated'].includes(reason)) { if (!trustworthy()) close(foreground() && term.el.contains(document.activeElement)); else position() } },
  }
}

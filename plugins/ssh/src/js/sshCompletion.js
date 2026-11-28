/** Caret-anchored, append-only command suggestions. Native terminal navigation is left intact. */
import { createRemoteCompletion, mergeSuggestions } from '@ssh/js/remoteCompletion.js'

;(function (global) {
  const engine = global.SshCommandCompletion
  const labels = { pack:'命令包', cmd: '命令', subcommand: '子命令', flag: '选项', value: '参数', custom: '自定', snippet: '片段', history: '历史', path: '文件', directory: '目录', 'remote-command': '远端' }
  let nextId = 0

  function create({ getSession, getSources, library, send, readDirectory, readCommands, onStatus, onError }) {
    const id = `ssh-completion-${++nextId}`
    let owner = null, snapshot = null, items = [], index = 0, box = null, frame = null, disposed = false, automatic = null, suppressNextInput = false
    let request = null, generation = 0, remoteStatus = '', remoteTimer = null
    let waiting = false, queuedEnter = null, redraw = null, chosen=false
    const read = session => session?.draft?.active ? session.draft.snapshot() : session?.term?.readCommand?.()
    const inputElement = () => currentOwner()?.draft?.input || owner?.term?.el?.querySelector('textarea')
    const remote = createRemoteCompletion({ list: readDirectory, exec: readCommands, commandContext: engine.context })
    const sessionIdentity = session => session && `${session.tabId || session.id || ''}:${session.sessionId || ''}`
    const currentOwner = () => {
      const session = getSession()
      return session?.sessionId && session.term === owner?.term && sessionIdentity(session) === owner.key ? session : null
    }
    const removeAria = () => {
      const input = inputElement()
      if (input?.getAttribute('aria-controls') === id) {
        input.removeAttribute('aria-controls'); input.removeAttribute('aria-activedescendant'); input.removeAttribute('aria-expanded')
      }
    }
    function hide({ keepAutomatic = false, keepRedraw = false,keepEnter=false } = {}) {
      generation++; request?.abort(); request = null; remoteStatus = ''
      waiting = false; if(!keepEnter)queuedEnter=null;chosen=false
      clearTimeout(remoteTimer); remoteTimer = null
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
      if (!keepAutomatic) automatic = null
      if (!keepRedraw) redraw = null
      removeAria(); box?.remove(); box = null; owner = null; snapshot = null; items = []; index = 0
      document.getElementById('fab')?.classList.remove('completion-over')
      onStatus?.()
    }
    const activeTerminal = () => {
      const session = getSession()
      return session?.term?.el?.contains(document.activeElement) ? session : null
    }
    function position() {
      const session = currentOwner(), cursor = session?.draft?.active ? session.draft.caretRect() : session?.term?.cursorRect?.()
      if (!box || !cursor) return hide()
      const bounds = session.term.el.getBoundingClientRect()
      if (cursor.top < bounds.top || cursor.top - cursor.cellHeight > bounds.bottom) return hide()
      const margin = 4, width = Math.max(0, Math.min(540, bounds.width - margin * 2))
      const bottomRoom = bounds.bottom - cursor.top - margin, topRoom = cursor.top - cursor.cellHeight - bounds.top - margin
      const rowHeight = Math.max(29, (Number(getSources()?.fontSize) || 13) * 2.25)
      const desired = Math.min(items.length * rowHeight + (remoteStatus ? 80 : 54), 330)
      const above = bottomRoom < Math.min(desired, 110) && topRoom > bottomRoom
      const available = Math.min(desired,above ? topRoom : bottomRoom,bounds.height - 2*margin)
      if (available < rowHeight + 8) return hide()
      box.style.setProperty('--ssh-completion-font', `${Number(getSources()?.fontSize) || 13}px`)
      box.style.width = `${width}px`
      box.style.maxHeight = `${available}px`
      box.style.left = `${Math.max(bounds.left + margin, Math.min(cursor.left, bounds.right - width - margin))}px`
      box.style.top = `${Math.max(bounds.top + margin, Math.min(bounds.bottom - box.offsetHeight, above ? cursor.top - cursor.cellHeight - box.offsetHeight : cursor.top))}px`
      box.dataset.placement = above ? 'above' : 'below'
    }
    function select(next,explicit=true) {
      if (!items.length) return
      if(explicit)chosen=true
      index = ((next % items.length) + items.length) % items.length
      box?.querySelectorAll('[role=option]').forEach((row, n) => row.setAttribute('aria-selected', String(n === index)))
      const row = box?.querySelector(`[data-index="${index}"]`)
      if (row) { const list = row.parentElement, offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top; if (offset < 0) list.scrollTop += offset; else if (offset + row.offsetHeight > list.clientHeight) list.scrollTop += offset + row.offsetHeight - list.clientHeight }
      inputElement()?.setAttribute('aria-activedescendant', `${id}-${index}`)
    }
    function render() {
      const sources = getSources() || {}
      box?.remove()
      box = document.createElement('div'); box.className = 'ssh-command-suggestions'; box.id = id
      box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', '命令与路径建议，上下键选择，回车填入')
      const list = document.createElement('div'); list.className = 'ssh-command-rows'
      items.forEach((item, n) => {
        const row = document.createElement('div'); row.className = 'ssh-command-option'; row.dataset.index = String(n)
        row.id = `${id}-${n}`; row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(n === index))
        if (item.source) row.dataset.source = item.source
        row.title = [item.label, item.arguments, item.detail].filter(Boolean).join(' · ')
        const kind = document.createElement('span'); kind.className = 'ssh-command-kind'; kind.textContent = labels[item.kind] || '命令'
        const name = document.createElement('span'); name.className = 'ssh-command-name'; name.textContent = item.label
        const args = document.createElement('span'); args.className = 'ssh-command-arguments'; args.textContent = item.arguments
        const detail = document.createElement('span'); detail.className = 'ssh-command-description'; detail.textContent = item.detail
        const danger = global.SshDict?.matchDanger?.(item.fullCommand, sources.environment)
        if (danger) { row.classList.add('is-destructive'); row.title += ` · ${danger.reason}`; kind.textContent = '需确认' }
        row.append(kind, name, args, detail); list.append(row)
      })
      const help = document.createElement('div'); help.className = 'ssh-command-keys'
      const choose = document.createElement('span'); choose.textContent = '↑ ↓ 选择 · Enter 填入，不执行'
      const mode = document.createElement('span'); mode.textContent = 'Esc 收起 · Tab 原生补全'
      help.append(choose, mode)
      if (remoteStatus) { const status = document.createElement('span'); status.className = 'ssh-remote-status'; status.role = 'status'; status.textContent = remoteStatus; help.prepend(status) }
      box.append(list, help); document.body.append(box)
      box.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault() })
      box.addEventListener('pointermove', event => {
        const row = event.target.closest('[data-index]'); if (row && Number(row.dataset.index) !== index) select(Number(row.dataset.index))
      })
      box.addEventListener('click', event => { const row = event.target.closest('[data-index]'); if (row) void accept(Number(row.dataset.index)) })
      const input = inputElement()
      input?.setAttribute('aria-controls', id); input?.setAttribute('aria-expanded', 'true')
      document.getElementById('fab')?.classList.add('completion-over')
      position(); select(index,false); onStatus?.()
    }
    async function run(force = false) {
      if (disposed) return
      const session = getSession()
      if (force) {
        if (session?.draft?.active) session.draft.input?.focus(); else session?.term?.focus?.()
        session?.term?.revealCommand?.()
      }
      const current = read(session), sources = getSources() || {}, inline = session?.draft?.active
      hide({keepEnter:!!current&&queuedEnter?.session===session&&queuedEnter.key===engine.snapshotKey(current)})
      if (!session?.sessionId || !current || current.cursor !== current.text.length || !force && !activeTerminal()) return
      const prefs = engine.preferences(sources.preferences)
      if (!prefs.enabled || !force && (!prefs.autoSuggest || current.text.trim().length < prefs.minChars)) return
      if (inline && session.draft.phase !== 'query') return
      owner = { term: session.term, key: sessionIdentity(session) }; snapshot = current
      const ticket = generation, captured = engine.snapshotKey(current)
      const valid = () => ticket === generation && currentOwner() && activeTerminal() === session && !document.hidden && engine.snapshotKey(read(session)) === captured
      const activeLibrary = library?.(), parsed = engine.context(current.text)
      const legacy = engine.suggest(current.text, { ...sources, dictionary: activeLibrary ? activeLibrary.grammar(session.target,parsed?.words[0],parsed?.current) : sources.dictionary, force })
      let packed = []
      if (inline && activeLibrary && prefs.commands && current.text.trim()) {
        waiting = true
        try { packed = await activeLibrary.search(current.text,session.target,prefs.maxItems) } catch (error) { if (ticket === generation) { hide(); onError?.(error) } return }
        if (!valid()) { if (ticket === generation) hide(); return }
        waiting = false
      }
      const byCommand = new Map()
      for (const item of [...legacy.filter(item => item.rank < 10),...packed,...legacy.filter(item => item.rank >= 10)]) if (!byCommand.has(item.fullCommand)) byCommand.set(item.fullCommand,item)
      const candidates = [...byCommand.values()].slice(0,prefs.maxItems)
      // Known subcommands and enum values own their slot; filesystem names add noise.
      const posix = session.kind !== 'local' && (!activeLibrary || ['bash','zsh'].includes(session.target?.shell))
      const semanticQuery = packed.length && !packed.some(item => item.fullCommand.toLowerCase().startsWith(current.text.toLowerCase()))
      const plan = !posix || semanticQuery || candidates.some(item => item.kind === 'value' || item.kind === 'subcommand') ? null : remote.plan(current, prefs)
      const fulfillEnter=()=>{if(queuedEnter?.session!==session||queuedEnter.key!==captured||!valid())return false;queuedEnter=null;if(items.length)void accept(index);else{hide();if(inline)void session.draft.submit()}return true}
      if (!candidates.length && !plan) { if(!fulfillEnter())hide();return }
      items = candidates
      remoteStatus = plan ? `正在读取${plan.kind === 'paths' ? '远端目录' : '远端 PATH'}…` : ''
      render()
      if (items.length && fulfillEnter()) return
      if (!plan) return
      const controller = new AbortController()
      request = controller
      const currentRequest = () => !disposed && !controller.signal.aborted && valid()
      remoteTimer = setTimeout(() => {
        remoteTimer = null
        // Check again at dispatch, including changes during the debounce with no UI event yet.
        if (!currentRequest()) { if (ticket === generation) hide(); return }
        void remote.load(session.sessionId, current, prefs, { signal: controller.signal }).then(result => {
          if (!currentRequest()) { if (ticket === generation) hide(); return }
          const selected = items[index]?.fullCommand
          items = mergeSuggestions(candidates, result.items, prefs.maxItems)
          index = Math.max(0, items.findIndex(item => item.fullCommand === selected))
          remoteStatus = result.status || (!items.length ? '当前前缀没有匹配的远端候选' : '')
          render();fulfillEnter()
        }).catch(error => { if (error.name !== 'AbortError' && currentRequest()) { remoteStatus = '远端读取暂不可用'; render() } })
      }, force ? 0 : 120)
    }
    async function accept(selected) {
      const session = currentOwner(), item = items[selected]
      if (session?.draft?.active) { const valid = item && engine.snapshotKey(snapshot) === engine.snapshotKey(read(session)); hide(); if (valid) session.draft.accept(item); return }
      const suffix = session && engine.suffixFor(item, snapshot, session.term.readCommand?.())
      hide()
      if (!suffix) return
      // Quotes close safely; the next directory suffix can concatenate outside that quote.
      // Request children only after the complete appended suffix has echoed back.
      if (item.directory) automatic = { term: session.term, key: sessionIdentity(session), force: true, expectedText: item.fullCommand }
      // Capture the session before dispatch; a later active-tab change cannot redirect this write.
      session.term.noteInput?.(suffix)
      try { await send(session, suffix); if (getSession()?.term === session.term) session.term.focus?.() }
      catch (error) { onError?.(error) }
    }
    function input(data, session) {
      hide()
      if (!session?.sessionId) return
      // Only a fresh echoed edit can reopen automatically. Paste, navigation and terminal control stay quiet.
      const eligible = [...data].length === 1 && (data === '\x7f' || !/[\x00-\x1f\x7f-\x9f]/.test(data))
      if (eligible && !suppressNextInput && engine.preferences(getSources()?.preferences).autoSuggest) automatic = { term: session.term, key: sessionIdentity(session) }
      suppressNextInput = false
    }
    function terminalState(session, event) {
      session?.draft?.check(event.reason)
      if (disposed || getSession()?.term !== session?.term) return
      if (session.draft?.active) {
        if (event.reason === 'output-pending') { if (waiting || box || queuedEnter) redraw = session; hide({keepRedraw:true,keepEnter:true}) }
        if (event.reason === 'output' && redraw === session) { redraw = null; if (session.draft.phase === 'query' && activeTerminal() === session) void run() }
        return
      }
      if (event.reason === 'paste') suppressNextInput = true
      if (event.reason === 'output-pending' || event.reason === 'input') return hide({ keepAutomatic: true })
      if (event.reason !== 'output') return hide()
      if (items.length) hide({ keepAutomatic: true })
      const current = session.term.readCommand?.()
      if (!automatic || automatic.term !== session.term || automatic.key !== sessionIdentity(session) || !current) return
      if (automatic.expectedText && automatic.expectedText !== current.text) return hide()
      if (frame !== null) cancelAnimationFrame(frame)
      const force = !!automatic.force
      frame = requestAnimationFrame(() => { frame = null; run(force) })
    }
    function keydown(event, session) {
      if (event.type !== 'keydown' || event.isComposing || event.keyCode === 229 || !session || getSession()?.term !== session.term) return true
      // Keep the list while a configurable chord is being pressed; the registry owns its final key.
      if (['Meta', 'Control', 'Alt', 'Shift'].includes(event.key)) return true
      if (event.key === 'Escape') {
        const dismissingList = !!box || waiting
        hide()
        // Dismissing a visible/loading list is local. Forwarding ESC would leave the
        // shell in an unknown input state and prevent an explicit reopen at this prompt.
        if (dismissingList) { event.preventDefault(); return false }
        return true
      }
      if ((items.length || waiting && event.key === 'Enter') && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && ['ArrowUp','ArrowDown','Enter'].includes(event.key)) {
        event.preventDefault()
        if (event.key === 'Enter') { if (!event.repeat) { if (waiting) queuedEnter={session,key:engine.snapshotKey(snapshot)}; else void accept(index) } }
        else select(index + (event.key === 'ArrowUp' ? -1 : 1))
        return false
      }
      if (!getSources()?.hasCommandRegistry && items.length && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        // An existing list owns its explicit keys even while a session-change notification is queued.
        // A stale accept closes silently; it must never become a remote Alt+Enter submission.
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { if (currentOwner()) select(index + (event.key === 'ArrowUp' ? -1 : 1)); else hide(); event.preventDefault(); return false }
        if (event.key === 'Enter') { event.preventDefault(); void accept(index); return false }
      }
      if (['Tab', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.ctrlKey || event.metaKey) hide()
      return true
    }
    const onPointer = event => { if (!box?.contains(event.target)) hide() }
    const onFocus = event => { if (!owner?.term?.el?.contains(event.target) && !box?.contains(event.target)) hide() }
    const onChange = () => hide()
    const onSize = () => {if(currentOwner()?.draft?.active){if(box)position()}else hide()}
    const onContextChange = () => { const session = currentOwner() || redraw; hide({keepEnter:!!session&&session===getSession()}); remote.invalidate(); if (session?.draft?.active && session.draft.phase === 'query' && activeTerminal() === session) void run() }
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('focusin', onFocus)
    window.addEventListener('resize', onSize)
    window.addEventListener('blur', onChange)
    window.addEventListener('ssh-workspace-change', onContextChange)
    window.addEventListener('ssh-completion-settings-change', onContextChange)
    return { run, hide, input, terminalState, keydown, isOpen: () => items.length > 0, hasSelection:()=>chosen&&!!currentOwner(), move: delta => { if (currentOwner()) select(index + delta); else hide() }, accept: () => accept(index), dispose() {
      disposed = true; hide(); remote.dispose(); document.removeEventListener('pointerdown', onPointer, true); document.removeEventListener('focusin', onFocus)
      window.removeEventListener('resize',onSize);window.removeEventListener('blur',onChange)
      for (const event of ['ssh-workspace-change', 'ssh-completion-settings-change']) window.removeEventListener(event, onContextChange)
    } }
  }
  global.SshCompletion = { create }
})(window)

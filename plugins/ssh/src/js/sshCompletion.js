/** 命令补全跟随当前终端光标。草稿可填入模板，原生输入仅追加匹配的后缀。 */
import { createRemoteCompletion, mergeSuggestions } from '@ssh/js/remoteCompletion.js'

;(function (global) {
  const engine = global.SshCommandCompletion
  const labels = { pack:'命令包', cmd: '命令', subcommand: '子命令', flag: '选项', value: '参数', custom: '自定', snippet: '片段', history: '历史', path: '文件', directory: '目录', 'remote-command': '远端' }
  // 所有来源都使用纯文本节点，路径、命令和说明中的特殊字符按原样展示。
  function highlighted(node, text, query) {
    const value = String(text || '')
    const needle = query.trim().toLowerCase()
    const start = needle ? value.toLowerCase().indexOf(needle) : -1
    if (start < 0) { node.textContent = value; return }
    const mark = document.createElement('mark')
    mark.textContent = value.slice(start, start + needle.length)
    node.append(value.slice(0, start), mark, value.slice(start + needle.length))
  }
  function sourceText(item) {
    if (item.packName) return item.packName
    if (item.kind === 'history') return '当前连接的历史'
    if (item.kind === 'snippet') return '常用命令'
    if (item.source === 'remote-path') return '远端路径'
    if (item.source === 'remote-command') return '远端可执行文件'
    return labels[item.kind] || '命令'
  }

  let nextId = 0

  function create({ getSession, getSources, library, send, readDirectory, readCommands, onStatus, onError }) {
    const id = `ssh-completion-${++nextId}`
    let owner = null, snapshot = null, items = [], index = 0, box = null, frame = null, disposed = false, automatic = null, suppressNextInput = false
    let request = null, generation = 0, remoteStatus = '', remoteTimer = null
    let remoteLoading = false
    let waiting = false, queuedEnter = null, redraw = null, chosen=false
    const read = session => session?.draft?.active ? session.draft.snapshot() : session?.term?.readCommand?.()
    const inputElement = () => owner?.input
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (box) position() }) : null
    const remote = createRemoteCompletion({ list: readDirectory, exec: readCommands, commandContext: engine.context })
    const sessionIdentity = session => session && `${session.tabId || session.id || ''}:${session.sessionId || ''}`
    const currentOwner = () => {
      const session = getSession()
      return owner && session?.sessionId && session.term === owner.term && sessionIdentity(session) === owner.key ? session : null
    }
    const removeAria = () => {
      const input = inputElement()
      if (input?.getAttribute('aria-controls') === `${id}-list`) {
        input.removeAttribute('aria-controls'); input.removeAttribute('aria-activedescendant'); input.removeAttribute('aria-expanded')
      }
    }
    function hide({ keepAutomatic = false, keepRedraw = false,keepEnter=false } = {}) {
      generation++; request?.abort(); request = null; remoteStatus = ''; remoteLoading = false
      waiting = false; if(!keepEnter)queuedEnter=null;chosen=false
      clearTimeout(remoteTimer); remoteTimer = null
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
      if (!keepAutomatic) automatic = null
      if (!keepRedraw) redraw = null
      resizeObserver?.disconnect()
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
      if (!box || !cursor || session !== activeTerminal() || document.hidden) return hide()
      const rect = session.term.el.getBoundingClientRect()
      const margin = 5
      const left = Math.max(0, rect.left) + margin
      const right = Math.min(window.innerWidth, rect.right) - margin
      const top = Math.max(0, rect.top) + margin
      const bottom = Math.min(window.innerHeight, rect.bottom) - margin
      if (cursor.top < rect.top || cursor.top - cursor.cellHeight > rect.bottom || right - left < 110) return hide()
      const width = Math.min(520, right - left)
      const bottomRoom = bottom - cursor.top - 2
      const topRoom = cursor.top - cursor.cellHeight - top - 2
      const rowHeight = Math.max(28, owner.fontSize * 2.25)
      const desired = Math.min(Math.max(items.length, 1) * rowHeight + 98, 340)
      const above = bottomRoom < desired && topRoom > bottomRoom
      const available = Math.min(desired, above ? topRoom : bottomRoom)
      if (available < rowHeight + 10) return hide()
      box.style.setProperty('--ssh-completion-font', `${owner.fontSize}px`)
      box.style.width = `${width}px`
      box.style.maxHeight = `${available}px`
      box.style.left = `${Math.max(left, Math.min(cursor.left, right - width))}px`
      box.dataset.compact = String(available < rowHeight + 94 || width < 255)
      box.dataset.tiny = String(available < rowHeight + 45 || width < 185)
      box.dataset.placement = above ? 'above' : 'below'
      box.style.top = `${above ? cursor.top - cursor.cellHeight - 2 : cursor.top + 2}px`
    }
    function select(next,explicit=true) {
      if (!items.length) return
      if(explicit)chosen=true
      index = ((next % items.length) + items.length) % items.length
      const selected = box?.querySelector('[aria-selected="true"]')
      const row = box?.querySelector(`[data-index="${index}"]`)
      if (!row) return
      if (selected !== row) {
        selected?.setAttribute('aria-selected', 'false')
        row.setAttribute('aria-selected', 'true')
      }
      const item = items[index]
      const detail = box.querySelector('.ssh-command-info')
      detail.querySelector('strong').textContent = sourceText(item)
      detail.querySelector('span').textContent = [item.arguments, item.detail, row.dataset.warning].filter(Boolean).join(' · ')
      detail.title = row.title
      detail.classList.toggle('is-destructive', !!row.dataset.warning)
      const list = row.parentElement
      const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
      if (offset < 0) list.scrollTop += offset
      else if (offset + row.offsetHeight > list.clientHeight) list.scrollTop += offset + row.offsetHeight - list.clientHeight
      inputElement()?.setAttribute('aria-activedescendant', row.id)
    }
    function render() {
      const current = engine.context(snapshot.text)?.current || ''
      const query = snapshot.text.trim()
      const lowerQuery = query.toLowerCase()
      if (!box) {
        box = document.createElement('div')
        box.className = 'ssh-command-suggestions'
        box.id = id
        box.innerHTML = `<div class="ssh-command-rows" role="listbox" aria-label="命令与路径建议"></div>
          <div class="ssh-command-info"><strong></strong><span></span></div>
          <div class="ssh-command-keys"><span>↑ ↓ 选择 · Tab / Enter 填入 · Esc 收起</span><span class="ssh-remote-status" role="status"></span></div>`
        document.body.append(box)
        box.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault() })
        box.addEventListener('pointermove', event => {
          const row = event.target.closest('[data-index]')
          if (row && Number(row.dataset.index) !== index) select(Number(row.dataset.index))
        })
        box.addEventListener('click', event => {
          const row = event.target.closest('[data-index]')
          if (row) void accept(Number(row.dataset.index))
        })
        resizeObserver?.observe(owner.term.el)
      }
      const list = box.querySelector('.ssh-command-rows')
      list.id = `${id}-list`
      const fragment = document.createDocumentFragment()
      items.forEach((item, n) => {
        const row = document.createElement('div')
        row.className = 'ssh-command-option'
        row.dataset.index = String(n)
        row.id = `${id}-${n}`
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', String(n === index))
        if (item.source) row.dataset.source = item.source
        row.title = [sourceText(item), item.label, item.arguments, item.detail].filter(Boolean).join(' · ')
        const kind = document.createElement('span')
        kind.className = 'ssh-command-kind'
        kind.textContent = labels[item.kind] || '命令'
        const name = document.createElement('span')
        name.className = 'ssh-command-name'
        const match = item.kind === 'value' ? current.split('=').at(-1)
          : item.source === 'remote-path' ? snapshot.text.split('/').at(-1).split(' ').at(-1)
          : item.label.toLowerCase().startsWith(lowerQuery) ? query : current
        highlighted(name, item.label, match)
        const detail = document.createElement('span')
        detail.className = 'ssh-command-description'
        highlighted(detail, item.detail || item.arguments, query)
        const danger = global.SshDict?.matchDanger?.(item.fullCommand, owner.environment)
        if (danger) {
          row.classList.add('is-destructive')
          row.dataset.warning = danger.reason
          row.title += ` · ${danger.reason}`
          kind.textContent = '需确认'
        }
        row.append(kind, name, detail)
        fragment.append(row)
      })
      list.replaceChildren(fragment)
      box.querySelector('.ssh-command-info').hidden = !items.length
      const status = box.querySelector('.ssh-remote-status')
      status.classList.toggle('pk-loading-state', remoteLoading)
      status.classList.toggle('is-compact', remoteLoading)
      status.textContent = remoteStatus
      box.querySelector('.ssh-command-keys span').hidden = !items.length
      const input = inputElement()
      input?.setAttribute('aria-controls', list.id)
      input?.setAttribute('aria-expanded', 'true')
      document.getElementById('fab')?.classList.add('completion-over')
      position()
      if (!box) return
      select(index, false)
      onStatus?.()
    }
    async function run(force = false) {
      if (disposed) return
      const session = getSession()
      if (force) {
        if (session?.draft?.active) {
          session.draft.input?.focus()
          session.draft.resumeQuery?.()
        } else session?.term?.focus?.()
        session?.term?.revealCommand?.()
      }
      const current = read(session), inline = session?.draft?.active
      hide({keepEnter:!!current&&queuedEnter?.session===session&&queuedEnter.key===engine.snapshotKey(current)})
      if (!session?.sessionId || !current || current.cursor !== current.text.length || !activeTerminal() || document.hidden) return
      const sources = getSources() || {}
      const prefs = engine.preferences(sources.preferences)
      if (!prefs.enabled || !force && (!prefs.autoSuggest || current.text.trim().length < prefs.minChars)) return
      if (inline && session.draft.phase !== 'query') return
      owner = {
        term: session.term, key: sessionIdentity(session), environment: sources.environment,
        input: session.draft?.input || session.term.el.querySelector('textarea'),
        fontSize: Math.max(12, Math.min(18, Number(sources.fontSize) || 13)),
      }
      snapshot = current
      const ticket = generation, captured = engine.snapshotKey(current)
      const valid = () => ticket === generation && currentOwner() && activeTerminal() === session && !document.hidden && engine.snapshotKey(read(session)) === captured
      const activeLibrary = library?.(), parsed = engine.context(current.text)
      // 明确的语法槽位先给本地结果，避免把参数、选项误当成整行模板替换。
      const legacy = engine.suggest(current.text, { ...sources, dictionary: activeLibrary ? activeLibrary.grammar(session.target,parsed?.words[0],parsed?.current) : sources.dictionary, force })
      let packed = []
      const hasGrammar = legacy.some(item => item.rank < 10)
      if (inline && activeLibrary && prefs.commands && current.text.trim() && !hasGrammar) {
        waiting = true
        try { packed = await activeLibrary.search(current.text,session.target,prefs.maxItems) } catch (error) { if (ticket === generation) { hide(); onError?.(error) } return }
        if (!valid()) { if (ticket === generation) hide(); return }
        waiting = false
      }
      const byCommand = new Map()
      for (const item of [...legacy.filter(item => item.rank < 10),...packed,...legacy.filter(item => item.rank >= 10)]) if (!byCommand.has(item.fullCommand)) byCommand.set(item.fullCommand,item)
      const candidates = [...byCommand.values()].filter(item => item.fullCommand !== current.text).slice(0, prefs.maxItems)
      // Known subcommands and enum values own their slot; filesystem names add noise.
      const posix = session.kind !== 'local' && (!activeLibrary || ['bash','zsh'].includes(session.target?.shell))
      const semanticQuery = packed.length && !packed.some(item => item.fullCommand.toLowerCase().startsWith(current.text.toLowerCase()))
      const plan = !posix || semanticQuery || candidates.some(item => item.kind === 'value' || item.kind === 'subcommand') ? null : remote.plan(current, prefs)
      const fulfillEnter = () => {
        if (queuedEnter?.session !== session || queuedEnter.key !== captured || !valid()) return false
        queuedEnter = null
        if (items.length) void accept(index)
        else hide()
        return true
      }
      if (!candidates.length && !plan) {
        hide()
        return
      }
      items = candidates
      remoteLoading = Boolean(plan)
      remoteStatus = plan ? `正在读取${plan.kind === 'paths' ? '远端目录' : '远端 PATH'}…` : ''
      render()
      if (items.length && fulfillEnter()) return
      if (!plan || !valid()) return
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
          remoteLoading = false
          remoteStatus = result.status || (!items.length ? '当前前缀没有匹配的远端候选' : '')
          render()
          fulfillEnter()
        }).catch(error => { if (error.name !== 'AbortError' && currentRequest()) { remoteLoading = false; remoteStatus = '远端读取暂不可用'; render() } })
      }, force ? 0 : 120)
    }
    async function accept(selected) {
      const session = currentOwner(), item = items[selected]
      if (!session || document.hidden || activeTerminal() !== session) return hide()
      if (session.draft?.active) {
        const valid = item && engine.snapshotKey(snapshot) === engine.snapshotKey(read(session))
        hide()
        if (valid) session.draft.accept(item)
        return
      }
      const suffix = engine.suffixFor(item, snapshot, session.term.readCommand?.())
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
        if (event.reason === 'scroll' || event.reason === 'resize') {
          if (box) position()
          return
        }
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
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      const acceptKey = event.key === 'Enter' || event.key === 'Tab'
      if (plain && acceptKey && (items.length || waiting)) {
        event.preventDefault()
        if (event.repeat) return false
        if (items.length) void accept(index)
        else queuedEnter = { session, key: engine.snapshotKey(snapshot) }
        return false
      }
      if (plain && items.length && ['ArrowUp', 'ArrowDown', 'PageDown', 'PageUp'].includes(event.key)) {
        event.preventDefault()
        if (event.key === 'PageUp') select(0)
        else if (event.key === 'PageDown') select(items.length - 1)
        else select(index + (event.key === 'ArrowUp' ? -1 : 1))
        return false
      }
      if (items.length && event.altKey && !getSources()?.hasCommandRegistry && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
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
    const onSize = () => {
      if (box && currentOwner()) position()
      else hide()
    }
    const onContextChange = () => {
      const session = currentOwner() || redraw
      hide()
      remote.invalidate()
      if (session?.draft?.active && session.draft.phase === 'query' && activeTerminal() === session) void run()
    }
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

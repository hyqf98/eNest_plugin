/**
 * workbench/commands.js — CommandRegistry 注册、全局快捷键路由与各命令的实现体
 *
 * 命令分成三类：纯导航（changeView / openTool / settings 由 index 注入）、本文件自带的
 * 对话框（palette / split / importConfig / broadcast）和依赖终端状态的终端命令。
 * 桌面端 macOS 的 Control 归远端终端，Mod 快捷键必须用 Command。
 */
import { sessionTitle } from '../services/display.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { CommandRegistry, createDialog, escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { normalizeShortcut } from '@enest/plugin-kit/workbench'
import { displaySshShortcut, isReservedSshShortcut } from '../shortcutPolicy.js'

/** IME 合成中的按键不应当作命令确认 */
export const isSshCompositionEvent = event => event.isComposing || event.keyCode === 229 || event.key === 'Process'

/** Terminal actions may be invoked from menus, but their keys belong to the focused terminal. */
export function canRouteSshShortcut(command, target, session) {
  return !command?.terminalShortcut || !!session?.term?.el?.contains(target)
}

/**
 * @param {object} ctx 共享上下文：{ registry, bridge, store, host, mac, prefs, toast, safe, connected, terminalReady,
 *   request, inspect, sshIndexedView, changeView, openTool, settings, openCommandFile, selectionCommand, toggleFocus }
 */
export function createWorkbenchCommands(ctx) {
  const { registry, bridge, store, host, mac, prefs, toast, safe, connected, terminalReady, request, inspect, changeView, openTool, settings, openCommandFile, selectionCommand } = ctx
  const command = (id, label, run, shortcut = '', options = {}) => registry.register({ id, label, run: safe(run), shortcut, ...options })

  /* —— 对话框型命令实现 —— */
  const canSplit = () => !!bridge.activeSession() && document.documentElement.dataset.launchMode !== 'quick'
  function splitTerminal(edge) {
    const direction = { left: '左', right: '右', top: '上', bottom: '下' }[edge]
    if (!direction || !canSplit()) return
    const original = bridge.activeSession()
    const others = [...bridge.sessions.values()].filter(session => session !== original)
    const options = others.map(session => {
      const name = sessionTitle(session, store.findProfile(session.profileId))
      return `<option value="${esc(session.tabId)}">${esc(name)}</option>`
    })
    const create = original.kind === 'local' ? '新建本机终端' : '为当前服务器新建会话'
    let choice = null
    const dialog = createDialog({
      title: '向' + direction + '分屏',
      content: `<label>另一侧会话<select class="wb-split-target"><option value="">${create}</option>${options.join('')}</select></label><button class="btn primary" data-split>分屏</button>`,
      // 对话框会把焦点还给旧终端。等它关闭后再激活目标分区，避免回跳。
      onClose: safe(async () => {
        if (choice === null || !canSplit() || bridge.activeSession() !== original) return
        if (choice) {
          const next = others.find(item => item.tabId === choice)
          if (!next || bridge.sessions.get(choice) !== next) return
          bridge.setTerminalLayout(edge, [original.tabId, choice])
          changeView('terminal')
          return
        }
        const placement = { targetId: original.tabId, edge }
        changeView('terminal')
        if (original.kind === 'local') await bridge.openLocal(null, placement)
        else await bridge.connectProfile(store.findProfile(original.profileId), { newSession: true, placement })
      }),
    })
    dialog.body.querySelector('[data-split]').onclick = () => {
      choice = dialog.body.querySelector('select').value
      dialog.close()
    }
  }
  bridge.chooseTerminalSplit = splitTerminal
  async function importConfig() {
    const handles = await host.localFiles.pick({ kind: 'file' }); if (!handles?.length) return
    const result = await request('config.import', { localHandleId: handles[0].id })
    if (!result.profiles.length) return toast('未找到明确命名的 Host；通配 Host 仅作为默认配置', 'warn')
    const dialog = createDialog({ title: '导入 OpenSSH 连接', content: `<p>将导入 ${result.profiles.length} 个连接。私钥文件需在连接时重新选择授权，密码在连接时输入。</p><div class="wb-import-hosts">${result.profiles.map((p,i) => `<label><input type="checkbox" value="${i}" checked><strong>${esc(p.name)}</strong><small>${esc(p.username)}@${esc(p.host)}:${p.port} · ${p.authType === 'agent' ? 'SSH Agent' : p.authType === 'key' ? '私钥' : '密码'}${p.jumps?.length ? ` · ${p.jumps.length} 级跳板` : ''}</small></label>`).join('')}</div>${result.warnings.map(w => `<p class="wb-inline-error">${esc(w)}</p>`).join('')}<button class="btn primary" data-import>导入所选</button>` })
    dialog.body.querySelector('[data-import]').onclick = safe(async () => {
      const selected = [...dialog.body.querySelectorAll('input:checked')].map(el => result.profiles[Number(el.value)])
      for (const profile of selected) {
        if (!await store.upsertProfile({ ...profile, id: store.uid('prof'), tags: ['OpenSSH'], groupId: '', env: 'dev' })) return
      }
      dialog.close(); bridge.renderLeft(); toast(`已导入 ${selected.length} 个连接`)
    })
  }
  function palette(kind = 'all') {
    let current = 0, items = []
    const dialog = createDialog({ title: kind === 'history' ? '命令历史' : '快捷命令', className: 'wb-palette', content: '<input class="wb-palette-search" placeholder="搜索操作、常用命令或历史" aria-label="搜索命令"><div class="wb-palette-items" role="listbox"></div><details class="ssh-inline-help"><summary>键盘操作</summary><p><kbd>↑</kbd> <kbd>↓</kbd> 循环选择，<kbd>Enter</kbd> 确认，<kbd>Esc</kbd> 关闭。历史与常用命令只填入，不自动执行。</p></details>' })
    const input = dialog.body.querySelector('input'), list = dialog.body.querySelector('[role=listbox]')
    function render() {
      const q = input.value.toLowerCase(), profileId = bridge.activeSession()?.profileId
      const commands = kind === 'history' ? [] : registry.list(q).filter(c => c.id !== 'palette').map(c => ({ label: c.label, detail: registry.shortcut(c.id), run: () => registry.run(c.id) }))
      const snippets = kind === 'history' ? [] : store.state.snippets.filter(s => `${s.title} ${s.command}`.toLowerCase().includes(q)).map(s => ({ label: s.title || s.command, detail: s.command, run: () => fillCommand(s.command) }))
      const history = store.state.history.filter(h => (!profileId || h.profileId === profileId) && h.command.toLowerCase().includes(q)).slice(0, 60).map(h => ({ label: h.command, detail: new Date(h.ts).toLocaleString(), run: () => fillCommand(h.command) }))
      items = [...commands, ...snippets, ...history]; current = Math.min(current, Math.max(0, items.length - 1))
      list.innerHTML = items.length ? items.map((x, i) => `<button role="option" aria-selected="${i === current}" data-index="${i}" class="${i === current ? 'selected' : ''}"><span>${esc(x.label)}</span><small>${esc(x.detail)}</small></button>`).join('') : '<div class="pk-empty-state is-compact" role="status"><span>没有匹配的命令</span></div>'
      list.querySelectorAll('button').forEach(button => button.onclick = () => choose(Number(button.dataset.index)))
      list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
    }
    function choose(index) { const item = items[index]; if (item) { dialog.close(); void safe(item.run)() } }
    input.oninput = () => { current = 0; render() }
    input.onkeydown = event => {
      if (isSshCompositionEvent(event)) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); current = (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % (items.length || 1); render() }
      else if (event.key === 'Enter') { event.preventDefault(); choose(current) }
    }
    render(); input.focus()
  }
  async function fillCommand(text) {
    const session = bridge.activeSession()
    if (!session?.sessionId) throw new Error('请先连接服务器')
    if (/[\x00-\x1f\x7f]/.test(text)) {
      const dialog = createDialog({ title: '多行命令', content: `<p>这段命令包含换行或控制字符，请复制后检查，或使用广播面板明确执行。</p><pre class="wb-inspect">${esc(text)}</pre><button class="btn primary" data-copy>复制命令</button>` })
      dialog.body.querySelector('[data-copy]').onclick = safe(async () => { await bridge.api.copyText(text); dialog.close(); toast('命令已复制') })
      return
    }
    changeView('terminal')
    await bridge.fillHint(text)
  }
  async function broadcast() {
    const sessions = [...bridge.sessions.values()].filter(s => s.kind !== 'local' && s.sessionId && s.status === 'connected')
    const dialog = createDialog({ title: '广播命令', content: `<div class="wb-broadcast-targets" role="group" aria-label="目标服务器">${sessions.map(s => `<label><input type="checkbox" value="${esc(s.sessionId)}">${esc(store.findProfile(s.profileId)?.name || s.profileId)}</label>`).join('')}</div><textarea class="wb-broadcast-command" rows="4" placeholder="输入要执行的命令" aria-label="广播命令"></textarea><button class="btn primary" data-run>执行到所选服务器</button><pre class="wb-inspect" data-result></pre>` })
    dialog.body.querySelector('[data-run]').onclick = safe(async () => {
      const targets = [...dialog.body.querySelectorAll('input:checked')].map(x => x.value), commandText = dialog.body.querySelector('textarea').value.trim()
      if (!targets.length || !commandText) throw new Error('请选择目标服务器并输入命令')
      if (!await bridge.confirmDialog(`将向 ${targets.length} 台服务器执行：\n${commandText}`, { title: '确认广播', okText: '执行', danger: true })) return
      const output = dialog.body.querySelector('[data-result]'); output.textContent = ''; dialog.body.querySelector('[data-run]').disabled = true
      await Promise.all(targets.map(async sessionId => {
        const session = sessions.find(s => s.sessionId === sessionId), name = store.findProfile(session.profileId)?.name || sessionId
        try { const result = await host.ssh.exec({ sessionId, command: commandText, timeoutMs: 30000 }); output.textContent += `${name} · exit ${result.exitCode}\n${result.stdout}${result.stderr}\n` }
        catch (e) { output.textContent += `${name} · ${pluginErrorMessage(e, '命令执行失败，请检查当前连接。')}\n` }
      })); dialog.body.querySelector('[data-run]').disabled = false
    })
  }

  /* —— 注册 —— */
  command('palette', '快捷命令列表', () => palette(), 'Mod+Shift+P', { inEditor: true })
  command('settings', 'SSH 插件设置', () => settings(), 'Mod+Shift+,', { inEditor: true })
  command('desktop', '在桌面展开', () => host.ui.openInShell())
  command('new', '新建连接', () => bridge.openProfileForm(null), 'Mod+Shift+N')
  command('import-ssh', '导入 OpenSSH config', importConfig)
  command('terminal', '返回终端', () => changeView('terminal'), 'Mod+Shift+T', { inEditor: true })
  command('focus-terminal','专注终端 / 恢复布局',() => ctx.toggleFocus(),'Mod+Shift+J',{inEditor:true,enabled:terminalReady})
  command('files', '打开文件侧栏', () => changeView('files'), 'Mod+Shift+E', { inEditor: true })
  command('open-file-intent','在侧栏打开命令中的文件',()=>openCommandFile(bridge.activeSession()),'Mod+Shift+O',{inEditor:true,terminalShortcut:true,enabled:terminalReady})
  command('transfers', '传输任务', () => openTool('transfers'))
  command('history', '命令历史', () => palette('history'), 'Mod+Shift+H', { inEditor: true })
  command('find', '查找终端内容', () => bridge.openTermSearch(), mac ? 'Mod+F' : 'Mod+Shift+F', { inEditor: true, terminalShortcut: true })
  command('completion', '显示命令补全', () => { if (!bridge.activeSession()?.term?.readCommand?.()) return toast('请回到已识别的空闲命令行；旧会话可重新连接'); return bridge.runCompletion(true) }, 'Mod+Shift+Space', { inEditor: true, terminalShortcut: true })
  command('completion-previous', '选择上一条补全候选', () => bridge.completionMove(-1), 'Alt+ArrowUp', { inEditor: true, terminalShortcut: true, enabled: () => bridge.completionVisible() })
  command('completion-next', '选择下一条补全候选', () => bridge.completionMove(1), 'Alt+ArrowDown', { inEditor: true, terminalShortcut: true, enabled: () => bridge.completionVisible() })
  command('completion-accept', '填入选中的补全候选', () => bridge.completionAccept(), 'Alt+Enter', { inEditor: true, terminalShortcut: true, enabled: () => bridge.completionVisible() })
  bridge.completionShortcuts = () => Object.fromEntries([['trigger','completion'],['previous','completion-previous'],['next','completion-next'],['accept','completion-accept']].map(([key, id]) => [key, displaySshShortcut(registry.shortcut(id), mac)]))
  command('insert-selection', '填入终端选中命令', () => selectionCommand(false), 'Mod+Shift+I', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('execute-selection', '执行终端选中命令', () => selectionCommand(true), 'Mod+Shift+R', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('history-previous', '上一条终端历史', () => bridge.navigateHistory(-1), '', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('history-next', '下一条终端历史', () => bridge.navigateHistory(1), '', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('library', '命令库', () => settings('library'))
  command('split-session', '同一服务器新会话', async () => { const s = bridge.activeSession(), profile = store.findProfile(s?.profileId); if (profile) await bridge.connectProfile(profile, { newSession: true }) }, '', { enabled: connected })
  command('split-horizontal', '左右分屏终端', () => splitTerminal('right'), 'Mod+Shift+\\', { enabled: canSplit, inEditor: true })
  command('split-vertical', '上下分屏终端', () => splitTerminal('bottom'), '', { enabled: canSplit })
  command('unsplit', '合并终端分屏', () => bridge.setTerminalLayout('single'), '', { enabled: bridge.canMergeTerminalSplit })
  command('broadcast', '广播命令到多个会话', broadcast, '', { enabled: connected })
  command('export-log', '导出当前终端日志', async () => {
    const session = bridge.activeSession(), buffer = session?.term?.raw?.buffer?.active
    const content = buffer ? Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) || '').join('\n') : session?.buffer || ''
    const result = await host.shell.saveTextFile({ defaultName: `ssh-${store.findProfile(session?.profileId)?.name || 'terminal'}.log`, content }); if (result?.ok) toast('终端日志已保存')
  }, '', { enabled: terminalReady })
  command('clear', '清空终端显示', () => bridge.activeSession()?.term?.clear(), '', { enabled: terminalReady })
  command('processes', '查看进程', () => openTool('processes'), '', { enabled: connected })
  command('ports', '查看监听端口', () => openTool('ports'), '', { enabled: connected })
  command('services', '管理服务', () => openTool('services'), '', { enabled: connected })
  command('docker', '管理 Docker 容器', () => openTool('docker'), '', { enabled: connected })
  for (const [id, key] of Object.entries(prefs.shortcuts || {})) try { if (!isReservedSshShortcut(key, mac, id)) registry.setBinding(id, key) } catch { /* invalid saved bindings retain their defaults */ }

  /* —— 全局键盘路由 —— */
  window.addEventListener('ssh-activate-terminal', () => { changeView('terminal'); if (!document.hidden && ctx.sshIndexedView.isForeground()) void host?.ui?.focus?.().catch(() => {}) })
  window.addEventListener('ssh-terminal-command', event => { void registry.run(event.detail) })
  document.addEventListener('keydown', event => {
    if (isSshCompositionEvent(event) || event.defaultPrevented || event.target.closest?.('[data-binding]') || document.querySelector('dialog[open],.modal-root.show')) return
    // macOS Control belongs to the remote terminal; Mod shortcuts require Command.
    if (mac && event.ctrlKey && !event.metaKey) return
    const chord = normalizeShortcut(event), bound = registry.list().find(command => registry.shortcut(command.id) === chord)
    if (!canRouteSshShortcut(bound, event.target, bridge.activeSession())) return
    const inEditor = !!event.target.closest?.('.xterm,.ssh-inline-draft,.wb-editor-pane,input,textarea')
    if (registry.handle(event, { inEditor })) event.stopImmediatePropagation()
  }, true)
  document.addEventListener('focusin', event => { void host?.ui?.setInputContext?.(event.target.closest('dialog,[role="dialog"]') ? 'overlay' : event.target.closest('.xterm,.term-fallback,.ssh-inline-draft') ? 'terminal' : event.target.closest('.wb-editor-pane,input,textarea') ? 'editor' : 'workbench') })

  /* —— 服务器认证（keyboard-interactive / 双因素）对话框 —— */
  const authDialogs = new Map()
  host?.on('ssh.auth', event => {
    let answered = false
    const dialog = createDialog({ title: `服务器认证 · ${event.host}`, content: `${event.instructions ? `<p>${esc(event.instructions)}</p>` : ''}<form class="wb-settings-form">${event.prompts.map((p,i) => `<label>${esc(p.prompt)}<input data-answer="${i}" type="${p.echo ? 'text' : 'password'}" autocomplete="off" required></label>`).join('')}<button class="btn primary">继续连接</button></form>`, onClose: () => { authDialogs.delete(event.sessionId); if (!answered) void request('auth.respond', { id: event.challengeId }).catch(() => {}) } })
    authDialogs.set(event.sessionId, dialog)
    dialog.body.querySelector('form').onsubmit = formEvent => { formEvent.preventDefault(); void safe(async () => { const answers = [...dialog.body.querySelectorAll('[data-answer]')].map(input => input.value); await request('auth.respond', { id: event.challengeId, answers }); answered = true; dialog.close() })() }
    dialog.body.querySelector('input')?.focus()
  })
  host?.on('ssh.error', event => { const dialog = authDialogs.get(event.sessionId); if (dialog) dialog.close() })

  return { palette, fillCommand }
}

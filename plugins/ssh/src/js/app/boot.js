/**
 * app/boot.js — 启动编排：绑定静态 DOM 事件、订阅宿主 ssh.* 事件、加载 store、装配 SshWorkbenchBridge
 *
 * SshWorkbenchBridge 是 app 层对 workbench 层暴露的唯一窗口（~40 个成员），
 * workbench/index.js 在 ssh-workbench-ready 后消费它。改成员名等于改跨层契约。
 */
import { mountPaper, watchPaperChanges } from '../paper-theme.js'
import { sshIndexedView, sshLaunchIndex, savedProfileId } from '../launch-index.js'
import { decodeTerminalData } from '../terminalData.js'
import {
  $, api, store, sessions, state, toast, err, library, foreground, activeSession,
  setThemeListener, initPluginTheme, persistFollowShellTheme, showContextMenu, showMenuFromEl, closeContextMenu, bindCtx,
  promptDialog, confirmDialog,
} from './core.js'
import {
  renderRight, renderCenterTabs, renderSessionTabs, attachSessionBarExtras, renderTopStatus, renderHintMeta, updateFab,
} from './render.js'
import { renderLeft } from './render-tree.js'
import { renderMetrics } from './render-metrics.js'
import { restoreWorkspace, setActiveTab, mountActiveTerminal, termFocus, openLocal, setTerminalLayout, canMergeTerminalSplit } from './sessions.js'
import { connectProfile, closeTab } from './connections.js'
import { commandActions, getCompletion, runCompletion } from './completion.js'
import { composeApp } from './composition.js'
import { startMetrics, stopMetrics, syncMetricsInterval, monitorIntervalMs, onMetricsPayload } from './monitor.js'
import { sftpRefresh, onTransferEvent, sftpMoreItems } from './sftp.js'
import { sessionTabMenuItems, historyItemMenuItems, snippetMenuItems, sideMoreItems, drawerMoreItems } from './handlers.js'
import { actions } from './actions.js'
import { setSidebarCollapsed, toggleSidebar, setDrawerOpen, openCollection, toggleDrawer, fabAction } from './drawers.js'
import { fillHint, runHint } from './commands.js'
import { openTermSearch } from './term-search.js'
import { openProfileForm, updateAuthFields, updateProxyFields, saveProfileForm, testConnection, closeProfileForm, browseLocalFile } from './profile-form.js'
import { updateJumpAuthFields, handleJumpSelect, jumpSelectItems } from './jump-form.js'
import { openDropdown, bindDropdownDismiss, syncSelectLabels, groupSelectItems, handleGroupSelect } from './dropdown.js'
import { setColorValue, syncWheelFromValue, renderColorSwatches, renderColorTrigger, bindColorPop, setColorPopOpen } from './color-picker.js'
import { SESSION_BUFFER_MAX } from '../constants.js'

/* ========== 旧 rail「更多」入口（工作台未接管时才可见） ========== */
function showRailMore(el) {
  if (state.ctxAnchor === el) return closeContextMenu(true)
  const bounds = el.getBoundingClientRect()
  showContextMenu(bounds.right + 6, bounds.top, sideMoreItems(), el)
}

/* ========== theme ========== */
function onTheme() {
  for (const s of sessions.values()) {
    if (s.term) s.term.setTheme()
  }
  renderMetrics()
}

/* ========== host events ========== */
function bindSshEvents() {
  api.on('ssh.data', (payload) => {
    const d = payload || {}
    const sid = d.sessionId || d.id
    const data = d.data != null ? d.data : d.chunk != null ? d.chunk : d.output
    if (!sid || data == null) return
      for (const s of sessions.values()) {
        if (s.sessionId === sid) {
          const text = decodeTerminalData(s, data)
          s.buffer += text
          if (s.buffer.length > SESSION_BUFFER_MAX) s.buffer = s.buffer.slice(-SESSION_BUFFER_MAX)
          if (s.term) s.term.write(text)
          // 结算「按键 → 回显」延迟：sendInput 在屏幕安静后才打的点，第一段回到的输出就是这次按键的回显。
          const now = performance.now()
          if (s.pendingEchoAt) { s.lastEchoMs = Math.round(now - s.pendingEchoAt); s.pendingEchoAt = 0 }
          s.lastDataAt = now
        }
      }
  })

  api.on('ssh.exit', (payload) => {
    const d = payload || {}
    const sid = d.sessionId || d.id
    for (const s of sessions.values()) {
      if (sid ? s.sessionId === sid : s.kind !== 'local' && s.sessionId && d.profileId && d.profileId === s.profileId) {
        s.status = 'exited'
        const code = d.code != null ? d.code : d.exitCode
        s.error = '已退出' + (code != null ? ' (' + code + ')' : '')
        if (s.term) s.term.writeln(`\r\n\x1b[31m[${s.kind === 'local' ? '本机' : 'SSH'}]\x1b[0m ${s.error}\r\n`)
        if (s.metricsOn) void stopMetrics(s)
        s.sessionId = null
        s.outputDecoder = null
      }
    }
    renderSessionTabs()
    mountActiveTerminal()
    renderTopStatus()
  })

  api.on('ssh.error', (payload) => {
    const d = payload || {}
    const sid = d.sessionId || d.id
    const message = d.message || d.error || 'SSH 错误'
    for (const s of sessions.values()) {
      if (sid ? s.sessionId === sid : s.kind !== 'local') {
        s.error = String(message)
        if (s.term) s.term.writeln('\r\n\x1b[31m[SSH]\x1b[0m ' + s.error + '\r\n')
      }
    }
    toast(message, 'error')
    mountActiveTerminal()
  })

  api.on('ssh.metrics', (payload) => onMetricsPayload(payload))

  // 传输进度：宿主推送 { sessionId, direction, path, transferred, total, done?, error? }
  api.onSshTransfer((payload) => onTransferEvent(payload))
}

/* ========== bind UI ========== */
function bindUi() {
  // 原生 select 的升级由 plugin-kit（view.js 引入）自动完成，这里无需再增强
  // rail 由 workspaceNavigation 接管重建（连接/文件/资源/历史/设置/更多），
  // 骨架里的旧 rail 按钮只在工作台未接管时存在，故一律空值安全。
  const on = (id, handler) => { const el = $(id); if (el) el.onclick = handler }
  on('btn-toggle-side', () => toggleSidebar())
  on('rail-new', () => openProfileForm(null))
  on('rail-search', () => {
    setSidebarCollapsed(false)
    setTimeout(() => $('search-input')?.focus(), 50)
  })
  on('rail-drawer', () => toggleDrawer())
  on('rail-more', (ev) => showMenuFromEl(ev.currentTarget, sideMoreItems()))
  on('btn-new-connection', () => openProfileForm(null))

  $('btn-drawer-close').onclick = () => setDrawerOpen(false)
  $('drawer-scrim').onclick = () => setDrawerOpen(false)
  $('btn-drawer-more').onclick = (ev) => showMenuFromEl(ev.currentTarget, drawerMoreItems())

  $('fab').onclick = () => void fabAction()

  $('search-input').addEventListener('input', (e) => {
    store.setUi({ search: e.target.value })
    renderLeft()
  })
  $('search-input').addEventListener('focus', () => renderLeft())
  $('search-input').addEventListener('blur', () => setTimeout(() => renderLeft(), 120))

  $('f-auth').addEventListener('change', updateAuthFields)
  const jumpAuthEl = $('f-jump-auth')
  if (jumpAuthEl) jumpAuthEl.addEventListener('change', updateJumpAuthFields)

  const groupBtn = $('f-group')
  if (groupBtn) {
    groupBtn.addEventListener('click', (ev) => {
      ev.preventDefault()
      openDropdown(groupBtn, groupSelectItems(), handleGroupSelect, groupBtn.dataset.value || '')
    })
  }
  const jumpBtn = $('f-jump-profile')
  if (jumpBtn) {
    jumpBtn.addEventListener('click', (ev) => {
      ev.preventDefault()
      openDropdown(jumpBtn, jumpSelectItems(), handleJumpSelect, jumpBtn.dataset.value || '')
    })
  }

  const keyBrowse = $('btn-keypath-browse')
  if (keyBrowse) {
    keyBrowse.addEventListener('click', async (ev) => {
      ev.preventDefault()
      await browseLocalFile($('f-keypath'))
    })
  }
  const jumpKeyBrowse = $('btn-jump-key-browse')
  if (jumpKeyBrowse) {
    jumpKeyBrowse.addEventListener('click', async (ev) => {
      ev.preventDefault()
      await browseLocalFile($('f-jump-keypath'))
    })
  }

  const colorHex = $('f-color')
  const colorClear = $('btn-color-clear')
  bindColorPop()
  if (colorHex) {
    colorHex.addEventListener('change', () => { setColorValue(colorHex.value); syncWheelFromValue() })
    colorHex.addEventListener('input', () => { renderColorSwatches(); renderColorTrigger() })
  }
  if (colorClear) {
    colorClear.addEventListener('click', (ev) => {
      ev.preventDefault()
      setColorValue('')
      syncWheelFromValue()
      setColorPopOpen(false)
    })
  }

  $('btn-form-cancel').onclick = () => closeProfileForm()
  $('f-proxy-type').onchange = () => updateProxyFields()
  $('btn-form-save').onclick = () => void saveProfileForm()
  $('btn-form-test').onclick = () => void testConnection()

  $('btn-view-back').onclick = () => {
    store.setUi({ centerTab: 'term' })
    renderCenterTabs()
  }
  $('btn-view-close').onclick = () => {
    store.setUi({ centerTab: 'term' })
    renderCenterTabs()
  }

  // Workbench command registry owns shortcuts; terminal Ctrl keys pass through.
  const metricsToggle = $('metrics-toggle')
  if (metricsToggle) {
    metricsToggle.onclick = async () => {
      const s = activeSession()
      if (!s) return
      if (s.metricsOn) {
        await stopMetrics(s)
        store.setUi({ monitorOn: false })
      } else {
        syncMetricsInterval()
        await startMetrics(s)
      }
      renderMetrics()
    }
  }
  $('metrics-interval').value = monitorIntervalMs()
  $('metrics-interval').addEventListener('change', (e) => {
    const v = Number(e.target.value) || monitorIntervalMs()
    store.setUi({ monitorIntervalMs: v })
    e.target.value = v
  })

  $('btn-sftp-refresh').onclick = () => void sftpRefresh()
  // F5：SFTP 面板可见时刷新目录（保留既有行为）
  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'F5') return
    const panel = $('panel-sftp')
    if (!panel || !panel.classList.contains('active')) return
    ev.preventDefault()
    void sftpRefresh()
  })
  $('btn-sftp-up').onclick = async () => {
    const s = activeSession()
    if (!s) return
    const cur = s.sftp.path || '.'
    const parts = cur.replace(/\/+$/, '').split('/')
    parts.pop()
    s.sftp.path = parts.join('/') || '/'
    $('sftp-path').value = s.sftp.path
    await sftpRefresh()
  }
  $('sftp-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void sftpRefresh()
  })
  on('btn-sftp-more', (ev) => showMenuFromEl(ev.currentTarget, sftpMoreItems()))

  document.querySelector('.drawer-tabs').onclick = (ev) => {
    const b = ev.target.closest('button[data-tab]')
    if (!b) return
    store.setUi({ rightTab: b.dataset.tab })
    renderRight()
  }
  $('right-search').addEventListener('input', () => {
    store.setUi({ historyQuery: $('right-search').value })
    renderRight()
  })
  $('right-scope').value = store.state.ui.historyScope || 'current'
  syncSelectLabels()
  $('right-scope').addEventListener('change', (e) => {
    store.setUi({ historyScope: e.target.value })
    renderRight()
  })

  $('right-body').onclick = async (ev) => {
    const hist = ev.target.closest('[data-hist]')
    if (hist) {
      const h = store.state.history.find((x) => x.id === hist.dataset.hist)
      if (h) await fillHint(h.command)
      return
    }
    const snip = ev.target.closest('[data-snip]')
    if (snip) {
      const s = store.state.snippets.find((x) => x.id === snip.dataset.snip)
      if (s) await fillHint(s.command)
    }
  }

  bindCtx($('right-body'), (ev) => {
    const hist = ev.target.closest('[data-hist]')
    if (hist) return historyItemMenuItems(hist.dataset.hist)
    const snip = ev.target.closest('[data-snip]')
    if (snip) return snippetMenuItems(snip.dataset.snip)
    return null
  })

  bindCtx($('session-tabs'), (ev) => {
    const tab = ev.target.closest('[data-tab]')
    if (tab) return sessionTabMenuItems(tab.dataset.tab)
    return [
      { primary: true, label: '新建连接', onAct: () => openProfileForm(null) },
      { label: '历史', onAct: () => toggleDrawer() },
    ]
  })

  bindDropdownDismiss()

  try {
    api.raw?.onBeforeClose?.(() => store.flushAll())
    api.raw?.onDestroy?.(() => { state.completionController?.dispose(); library.dispose() })
  } catch {
    /* ignore */
  }
}

/* ========== boot ========== */
export async function boot() {
  composeApp()
  setThemeListener(onTheme)
  if (window.EnestTips) window.EnestTips.bindIconTips()
  bindUi()
  bindSshEvents()
  await initPluginTheme()
  try {
    await api.setTitle('SSH')
  } catch {
    /* optional */
  }

  state.hostSshReady = api.hasHostSsh()

  try {
    await store.loadAll()
  } catch (e) {
    toast('加载失败：' + err(e), 'error')
    throw e
  }
  mountPaper(() => store.state.ui.paper)
  watchPaperChanges(() => store.state.ui.paper)

  // MCP 工具面：profiles 已加载即注册（不等页面可见——MCP 冷启动页面是隐藏的）。
  // mcp.js 把 registerSshMcp 挂到 window；宿主不支持 MCP 或握手失败时静默降级为纯 UI 插件。
  try {
    await import('../mcp.js')
    void window.SshMcp?.registerSshMcp?.().catch((e) => { void window.enest?.log?.write?.({ level: 'debug', source: 'mcp', message: 'MCP 工具注册失败（按设计降级为纯 UI）：' + err(e) }) })
  } catch (e) {
    void window.enest?.log?.write?.({ level: 'debug', source: 'mcp', message: 'MCP 模块加载失败（按设计降级为纯 UI）：' + err(e) })
  }

  setSidebarCollapsed(!!store.state.ui.sidebarCollapsed, false)
  setDrawerOpen(!!store.state.ui.drawerOpen, false)

  restoreWorkspace()
  try { await library.load(store.state.ui.completion?.userCommands) } catch (error) { toast('命令库加载失败：'+err(error),'error') }

  renderLeft()
  renderRight()
  renderSessionTabs()
  renderCenterTabs()
  mountActiveTerminal()
  renderHintMeta()
  renderTopStatus()
  updateFab()

  if (!api.raw) toast('预览模式：功能未就绪', 'warn')
  else if (!state.hostSshReady) toast('功能未就绪', 'warn')

  const openDefault = async () => {
    if (!state.defaultPending || state.defaultConsidered || !foreground()) return
    state.defaultConsidered = true; state.defaultPending = false
    if (!sessions.size) await openLocal()
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void openDefault() })
  api.raw?.onOut?.(() => { state.defaultPending = false; state.completionController?.hide() })
  sshIndexedView.setEnterHandler(async event => {
    if (event.code !== 'connect-profile') {
      state.defaultPending = !state.defaultConsidered && event.mode === 'shell'; await openDefault()
      return
    }
    state.defaultConsidered = true
    const payload = event.payload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length !== 1) throw new Error('连接入口只接受已保存的连接标识')
    const id = savedProfileId(payload.profileId)
    const saved = await sshLaunchIndex.readRecords()
    if (!saved.some(profile => profile.id === id) || !store.findProfile(id)) {
      void sshLaunchIndex.refresh().catch(() => {})
      throw new Error('连接已删除或不可用，请重新搜索')
    }
    await actions.connectProfileById(id)
  })
  window.SshWorkbenchBridge = { sessions, activeSession, setActiveTab, connectProfile, closeTab, openProfileForm, renderLeft, renderRight, renderSessionTabs, attachSessionBarExtras, setTerminalLayout, canMergeTerminalSplit, mountActiveTerminal, termFocus, runCompletion, fillHint, runHint, navigateHistory: (direction, target) => { getCompletion().hide(); return commandActions.history(direction, target) }, completionVisible: () => getCompletion().isOpen(), completionMove: delta => getCompletion().move(delta), completionAccept: () => getCompletion().accept(), openTermSearch, startMetrics, stopMetrics, promptDialog, confirmDialog, showContextMenu, showMoreMenu: showRailMore, toggleDrawer, openCollection, setDrawerOpen, setSidebarCollapsed, api, store, get followShellTheme() { return state.followShellTheme }, setFollowShellThemePref: (next) => persistFollowShellTheme(next) }
  Object.assign(window.SshWorkbenchBridge,{ openLocal, library })
  window.dispatchEvent(new Event('ssh-workbench-ready'))
  setInterval(renderTopStatus, 30000)
}

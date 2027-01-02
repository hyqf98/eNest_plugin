/**
 * app/connections.js — 连接生命周期：构造连接负载、补齐凭据（私钥句柄 / 一次性密码）、
 * connectProfile / connectActive / disconnectSession / closeTab
 *
 * 放在 app 层而非 services：连接过程中要同步会话标签、终端横幅、顶部状态与 FAB（全是 DOM）。
 * 凭据只传 secretRef / ephemeral password，绝不把明文写入 profile。
 */
import { api, store, sessions, state, toast, err, library, terminalClose, promptDialog, confirmDialog, activeSession } from './core.js'
import { ensureSession, setActiveTab, mountActiveTerminal, persistWorkspace, openLocal, removeTerminalPane, termFocus } from './sessions.js'
import { renderSessionTabs, renderTopStatus, renderHintMeta, updateFab } from './render.js'
import { renderMetrics } from './render-metrics.js'
import { renderSftp } from './render-sftp.js'
import { renderLeft } from './render-tree.js'
import { startMetrics, stopMetrics } from './monitor.js'
import { destination, serverHistory } from '../services/server-history.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

export function buildConnectPayload(profile, ephemeralPassword, jumpPassword, session = activeSession()) {
  const size = session?.term?.getSize?.() || { cols: 120, rows: 32 }
  const payload = {
    profileId: profile.id,
    host: profile.host,
    port: Number(profile.port) || 22,
    username: profile.username,
    authType: profile.authType || 'password',
    secretRef: profile.secretRef || undefined,
    privateKeyHandleId: profile.privateKeyHandleId || undefined,
    proxy: profile.proxy ? { ...profile.proxy } : undefined,
    keepAliveSec: Number(profile.keepAliveSec) || 30,
    timeoutMs: Number(profile.timeoutMs) || 20000,
    term: profile.term || 'xterm-256color',
    cols: size.cols || Number(profile.cols) || 120,
    rows: size.rows || Number(profile.rows) || 32,
    fingerprintPolicy: profile.fingerprintPolicy || 'tofu',
  }
  // 只传 secretRef / ephemeral password；绝不把明文写入 profile
  if (ephemeralPassword) payload.password = ephemeralPassword
  if (profile.jump && profile.jump.host) {
    payload.jump = {
      host: profile.jump.host,
      port: Number(profile.jump.port) || 22,
      username: profile.jump.username || profile.username,
      authType: profile.jump.authType || (profile.jump.privateKeyHandleId || profile.jump.privateKeyHint ? 'key' : 'password'),
      privateKeyHandleId: profile.jump.privateKeyHandleId || undefined,
      secretRef: profile.jump.secretRef || undefined,
    }
    if (jumpPassword) payload.jump.ephemeralSecret = jumpPassword
  }
  if (profile.jumps?.length) payload.jumps = profile.jumps.map(hop => ({ host: hop.host, port: hop.port, username: hop.username, authType: hop.authType, privateKeyHandleId: hop.privateKeyHandleId, secretRef: hop.secretRef }))
  return payload
}

/** 补齐连接负载里缺的凭据：私钥走宿主文件选择授权，密码走一次性输入框（仅本次使用）。返回 false 表示用户取消。 */
export async function completePayloadCredentials(payload) {
  const keyTargets = [payload, ...(payload.jumps?.length ? payload.jumps : payload.jump ? [payload.jump] : [])]
  for (const target of keyTargets) {
    delete target.privateKeyPath; delete target.agentPath
    if (target.authType !== 'key' || api.hasLocalFileHandle(target.privateKeyHandleId)) continue
    toast(`请选择并授权 ${target.username}@${target.host} 使用的私钥文件`)
    const picked = await api.pickLocalFile({ kind: 'file', access: 'read' })
    if (!picked?.id) return false
    target.privateKeyHandleId = picked.id
    const saved = store.state.profiles.find(p => p.id === target.profileId || (p.host === target.host && p.username === target.username && Number(p.port || 22) === Number(target.port || 22)))
    if (saved) { saved.privateKeyHandleId = picked.id; saved.privateKeyHint = picked.displayPath || picked.name }
  }
  if ((payload.authType || 'password') === 'password' && !payload.secretRef && !payload.password && !payload.ephemeralSecret) {
    const secret = await promptDialog('登录密码', payload.username + '@' + payload.host, '', { secret: true, note: '仅本次使用，不保存' })
    if (!secret) return false
    payload.ephemeralSecret = secret
  }
  for (const hop of payload.jumps?.length ? payload.jumps : payload.jump ? [payload.jump] : []) {
    if ((hop.authType || 'password') === 'password' && !hop.secretRef && !hop.ephemeralSecret) {
      const secret = await promptDialog('跳板密码', hop.username + '@' + hop.host, '', { secret: true, note: '仅本次使用，不保存' })
      if (!secret) return false
      hop.ephemeralSecret = secret
    }
  }
  if (payload.proxy?.username && !payload.proxy.secretRef && !payload.proxy.ephemeralSecret) {
    const secret = await promptDialog('代理密码', payload.proxy.username + '@' + payload.proxy.host, '', { secret: true, note: '仅本次使用，不保存' })
    if (!secret) return false
    payload.proxy.ephemeralSecret = secret
  }
  return true
}

export async function connectProfile(profile, opts) {
  if (!profile || !profile.host) {
    toast('连接配置无效', 'error')
    return null
  }
  state.hostSshReady = api.hasHostSsh()
  const chosen = opts?.tabId ? sessions.get(opts.tabId) : null
  if (opts?.tabId && chosen?.profileId !== profile.id) return null
  const background = !!opts?.background
  const s = chosen || ensureSession(profile.id, !!opts?.newSession, opts?.placement, background)
  if (chosen && !background && opts.activate !== false) setActiveTab(s.tabId)
  if (s.sessionId && s.status === 'connected') {
    if (!background && activeSession() === s) {
      if (document.querySelector('.workspace.has-overview')) window.SshWorkbenchBridge?.navigate('terminal')
      else termFocus()
    }
    return s
  }

  if (s.status === 'connecting') return s
  const revision = (s.connectRevision || 0) + 1
  s.connectRevision = revision
  const ownsConnection = () => sessions.get(s.tabId) === s && s.connectRevision === revision
  const payload = buildConnectPayload(profile, opts?.ephemeralPassword, opts?.jumpPassword, s)
  s.promptToken = crypto.randomUUID().replaceAll('-',''); payload.promptToken = s.promptToken; payload.attachTerminal = true
  s.status = 'connecting'
  s.error = ''
  s.failedAt = 0
  s.destination = destination(profile)
  renderSessionTabs()
  if (!background) mountActiveTerminal()
  renderTopStatus()
  window.dispatchEvent(new Event('ssh-workspace-change'))

  function cancelConnection(message) {
    s.status = 'disconnected'
    s.sessionId = null
    if (background && !chosen && !s.term && !s.pinned) {
      sessions.delete(s.tabId)
      persistWorkspace()
    }
    renderSessionTabs()
    mountActiveTerminal()
    window.dispatchEvent(new Event('ssh-workspace-change'))
    toast(message, 'warn')
    return s
  }

  try {
    const hasCredentials = await completePayloadCredentials(payload)
    if (!ownsConnection()) return null
    if (!hasCredentials) return cancelConnection('已取消连接')
    if (destination(store.findProfile(profile.id)) !== s.destination) return cancelConnection('连接地址已更改，请重新连接')
    // 登录进度显示在会话标签，终端从服务端发来的第一行开始。
    const res = await api.sshConnect(payload)
    const sessionId = res && (res.sessionId || res.id || res.sessionID)
    if (!sessionId) throw new Error('ssh.connect 未返回 sessionId')
    if (!ownsConnection()) { await api.sshDisconnect(sessionId).catch(() => {}); return null }
    s.sessionId = sessionId
    s.target = res.target
    if (s.target) library.prime(s.target)
    try { await api.raw.backend.call('ssh.attach',[sessionId]) } catch (error) {
      await api.sshDisconnect(sessionId).catch(() => {})
      if (ownsConnection() && s.sessionId === sessionId) s.sessionId = null
      throw error
    }
    if (!ownsConnection() || s.sessionId !== sessionId) return null
    const current = store.findProfile(profile.id)
    // 连接中仍能从侧栏编辑或删除档案，旧目标不能挂到修改后的卡片上。
    if (destination(current) !== s.destination) {
      await api.sshDisconnect(sessionId).catch(() => {})
      return ownsConnection() ? cancelConnection('连接地址已更改，请重新连接') : null
    }
    s.outputDecoder = null
    s.status = 'connected'
    s.restored = false
    s.error = ''
    const lastConnectedAt = Date.now()
    void store.upsertProfile({ ...current, lastConnectedAt })
    serverHistory.update(profile.id, { hour: previous => ({ count: (previous?.count || 0) + 1 }) }, lastConnectedAt)
    s.lastCommand = ''
    if (s.term) {
      const size = s.term.getSize()
      void api.sshResize(sessionId, size.cols, size.rows).catch(() => {})
      // Allow layout to settle, but never take focus back from a control the user chose meanwhile.
      const focusBeforeConnect = document.activeElement
      setTimeout(() => {
        if (!background && ownsConnection() && state.activeSessionId === s.tabId && document.activeElement === focusBeforeConnect) termFocus()
      }, 50)
    }
    if (!background && store.state.ui.monitorOn) void startMetrics(s)
    window.dispatchEvent(new CustomEvent('ssh-workspace-change', { detail: { connected: !background && state.activeSessionId === s.tabId, tabId: s.tabId } }))
    toast('已连接', 'success')
    renderLeft()
    renderHintMeta()
  } catch (e) {
    if (!ownsConnection()) return null
    s.status = 'disconnected'
    s.failedAt = Date.now()
    const message = api.friendlyConnectError(e)
    s.error = pluginErrorMessage(message, '连接失败，请检查地址和登录信息。')
    window.dispatchEvent(new Event('ssh-workspace-change'))
    s.term?.writeln('\x1b[31m[SSH]\x1b[0m ' + s.error)
    toast(message, 'error')
  }
  renderSessionTabs()
  mountActiveTerminal()
  renderTopStatus()
  updateFab()
  return s
}

export async function connectActive(reconnect) {
  const s = activeSession()
  if (!s) return
  if (s.kind === 'local') return openLocal(s)
  const profile = store.findProfile(s.profileId)
  if (!profile) {
    toast('连接配置不存在', 'error')
    return
  }
  if (reconnect) {
    const revision = (s.connectRevision || 0) + 1
    s.connectRevision = revision
    if (s.sessionId) {
      try {
        await api.sshDisconnect(s.sessionId)
      } catch {
        /* ignore */
      }
    }
    if (s.connectRevision !== revision) return
    s.sessionId = null
    s.status = 'disconnected'
  }
  if (sessions.get(s.tabId) !== s) return
  // 断开旧连接期间用户可能已切换分区，重连只更新原会话。
  await connectProfile(profile, { tabId: s.tabId, activate: false })
}

export async function disconnectSession(s, silent) {
  if (!s) return
  s.draft?.close(); s.term?.invalidateCommand?.()
  const revision = (s.connectRevision || 0) + 1
  const sid = s.sessionId
  s.connectRevision = revision
  if (s.metricsOn) await stopMetrics(s)
  if (sid) {
    try {
      await terminalClose(sid)
    } catch (e) {
      if (!silent) {
        const msg = err(e)
        toast(msg.includes('not found') ? '会话已断开' : pluginErrorMessage(e, '断开连接失败，请稍后重试。'), 'warn')
      }
    }
  }
  if (sessions.get(s.tabId) !== s || s.connectRevision !== revision) return
  s.sessionId = null
  s.outputDecoder = null
  s.status = 'disconnected'
  s.failedAt = 0
  renderSessionTabs()
  mountActiveTerminal()
  renderTopStatus()
  updateFab()
  if (!silent) window.dispatchEvent(new Event('ssh-workspace-change'))
  return true
}

export async function closeTab(tabId) {
  const s = sessions.get(tabId)
  if (!s) return
  const revision = s.connectRevision
  if (s.pinned && !(await confirmDialog('关闭这个固定标签？', { title: '关闭固定标签', okText: '关闭' }))) return
  if (sessions.get(tabId) !== s || s.connectRevision !== revision) return
  if (s.status === 'connected' || s.status === 'connecting') {
    const ok = await confirmDialog(window.SshWorkbenchBridge?.hasDirtyFile?.(s.sessionId) ? '文件编辑器中还有未保存的修改。放弃修改并关闭会话？' : '断开并关闭？', {
      title: '关闭会话',
      okText: '关闭',
      danger: true,
    })
    if (!ok || sessions.get(tabId) !== s || s.connectRevision !== revision) return
    const disconnected = await disconnectSession(s, true)
    if (!disconnected) return
  }
  // 关 Tab 必停监控（Spec SSH-F8）
  if (s.metricsOn) await stopMetrics(s)
  if (s.sessionId) {
    try {
      await terminalClose(s.sessionId)
    } catch {
      /* ignore */
    }
    s.sessionId = null
  }
  if (s.term) {
    try {
      s.draft?.dispose()
      s.term.dispose()
    } catch {
      /* ignore */
    }
  }
  sessions.delete(tabId)
  const closedActive = state.activeSessionId === tabId
  removeTerminalPane(tabId)
  persistWorkspace()
  renderSessionTabs()
  mountActiveTerminal()
  renderMetrics()
  renderSftp()
  renderTopStatus()
  updateFab()
  window.dispatchEvent(new CustomEvent('ssh-workspace-change'))
  if (closedActive && !document.hidden) termFocus()
}

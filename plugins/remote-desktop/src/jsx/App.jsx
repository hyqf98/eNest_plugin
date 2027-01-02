/** 远程桌面连接库与会话控制。会话挂在独立节点上，切窗和打开资料时复用原画布。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { logWarn } from '@enest/plugin-kit/log'
import { confirmAction, releaseInput, suspendInputs, syncInput } from '../js/sessionControl.js'
import { MoreMenu } from '../ui/index.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { createNativeSurfaces } from '@enest/native-surfaces'
import '../js/novnc-loader.js'
import '../js/store.js'
import '../js/connection.js'
import '../js/vnc-session.js'
import '../js/rdp-session.js'

const host = createNativeSurfaces(window.enest || window.zapi || null)
const store = window.RdpStore.createStore()
const { esc } = window.RdpStore
const { testConnection, friendlyError, parseUri } = window.RdpConnection

const PHASE_TEXT = { idle: '待连接', connecting: '连接中', connected: '已连接', reconnecting: '重连中', error: '连接失败', closed: '已断开' }
const phaseText = (phase) => PHASE_TEXT[phase] || phase
const COMPACT_TOOLS_QUERY = '(max-width: 740px)'

function formatDuration(ms) {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m${s % 60}s`
  return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`
}

export function App() {
  const kitRef = useRef(null)
  const [mode, setMode] = useState(host?.getLaunchMode?.() === 'quick' ? 'quick' : 'shell')
  const [compactViewport, setCompactViewport] = useState(() => window.matchMedia(COMPACT_TOOLS_QUERY).matches)
  const compactTools = mode === 'quick' || compactViewport
  const [loaded, setLoaded] = useState(false)
  const [tick, setTick] = useState(0)
  const [activeId, setActiveId] = useState(null)
  const [hasSessions, setHasSessions] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [notice, setNotice] = useState(null) // { text, type }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState({ quality: 'auto' })

  const sessionsRef = useRef(new Map()) // sessionId → { id, profile, session, input?, wrap, overlay, infoPop, stateEl, zoom, startedAt, connectedAt }
  const collapsedGroupsRef = useRef(new Set())
  const noticeTimerRef = useRef(0)
  const sessionsElRef = useRef(null)
  const dialogRef = useRef(null)
  const searchRef = useRef(null)
  const modeRef = useRef(mode)
  modeRef.current = mode
  const compactSessionActionsRef = useRef([])

  useEffect(() => {
    const query = window.matchMedia(COMPACT_TOOLS_QUERY)
    const sync = () => setCompactViewport(query.matches)
    query.addEventListener('change', sync)
    sync()
    return () => query.removeEventListener('change', sync)
  }, [])

  const bump = useCallback(() => setTick((n) => n + 1), [])

  /* ── 通知 ── */
  const toast = useCallback((message, type = 'info') => {
    setNotice({ text: String(message), type })
    clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = setTimeout(() => setNotice(null), type === 'error' ? 6500 : 2400)
  }, [])
  const safely = useCallback((fn) => (...args) => Promise.resolve().then(() => fn(...args)).catch((err) => toast(friendlyError(err), 'error')), [toast])

  const releaseAll = useCallback(() => {
    for (const entry of sessionsRef.current.values()) releaseInput(entry)
  }, [])

  /* ── 模式 ── */
  const applyMode = useCallback((next) => {
    if (next && typeof next === 'object') next = next.mode
    const m = next === 'quick' ? 'quick' : 'shell'
    if (modeRef.current !== m) {
      for (const entry of sessionsRef.current.values()) releaseInput(entry)
    }
    setMode(m)
    if (m === 'quick') host?.ui?.setHeight?.(480).catch?.(() => {})
    bump()
  }, [bump])

  /* ── 资产树（原 renderTree 等价） ── */
  const filteredProfiles = useCallback(() => {
    const { profiles, ui } = store.state
    const q = (ui.search || '').trim().toLowerCase()
    return profiles.filter((p) => {
      if (ui.selectedGroupId && p.groupId !== ui.selectedGroupId) return false
      if (!q) return true
      return (p.name + ' ' + p.host + ' ' + p.tags.join(' ')).toLowerCase().includes(q)
    })
  }, [])

  const renderTreeBuckets = useCallback(() => {
    const profiles = filteredProfiles()
    const buckets = new Map([['', []]])
    for (const group of store.state.groups) buckets.set(group.id, [])
    for (const p of profiles) {
      if (!buckets.has(p.groupId)) buckets.set('', [...(buckets.get('') || []), p])
      else buckets.get(p.groupId).push(p)
    }
    return buckets
  }, [filteredProfiles])

  const toggleGroup = useCallback((groupId) => {
    const collapsed = collapsedGroupsRef.current
    if (collapsed.has(groupId)) collapsed.delete(groupId)
    else collapsed.add(groupId)
    bump()
  }, [bump])

  const onTreeItemKeyDown = useCallback((event, p) => {
    if (event.target !== event.currentTarget || event.isComposing || !['Enter', ' '].includes(event.key)) return
    event.preventDefault()
    void openSession(p)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const onTreeItemClick = useCallback((event, p) => {
    const act = event.target?.dataset?.act
    if (act === 'edit') { event.stopPropagation(); openProfileDialog(p) }
    else if (act === 'remove') { event.stopPropagation(); safely(() => removeProfileFlow(p))() }
    else if (act === 'test') { event.stopPropagation(); safely(() => runTest(p))() }
    else void openSession(p)
  }, [safely]) // eslint-disable-line react-hooks/exhaustive-deps

  function profileMenuItems(p) {
    return [
      { key: 'connect', label: '连接', onSelect: safely(() => openSession(p)) },
      { key: 'test', label: '连接测试', onSelect: safely(() => runTest(p)) },
      { key: 'edit', label: '编辑', onSelect: () => openProfileDialog(p) },
      { key: 'copy', label: '复制地址', hint: `${p.host}:${p.port}`, onSelect: safely(async () => {
        await host.clipboard.writeText(`${p.host}:${p.port}`)
        toast('已复制地址', 'success')
      }) },
      { sep: true },
      { key: 'remove', label: '删除配置', danger: true, onSelect: safely(() => removeProfileFlow(p)) },
    ]
  }

  /** 右键与可点击菜单都绑定当前资产，保留真实连接测试。 */
  const onTreeItemMenu = (event, p) => {
    event.preventDefault()
    event.stopPropagation()
    const items = profileMenuItems(p)
    window.PluginKit.openMenu(event, items, key => {
      void items.find(item => item.key === key)?.onSelect?.()
    }, { align: 'end' })
  }

  /* ── 最近列表（原 renderRecent / reconnectRecent 等价） ── */
  const reconnectRecent = useCallback(async (entry) => {
    const profile = store.state.profiles.find(p => p.id === entry.profileId)
    if (!profile || profile.host !== entry.host || profile.port !== entry.port || profile.protocol !== entry.protocol) {
      openProfileDialog(null, entry)
      return
    }
    await openSession(profile)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── 会话（画布区命令式，原 openSession / activateSession / closeSession 等价） ── */
  const openSession = useCallback(async (profile, options = {}) => {
    const sessions = sessionsRef.current
    const existing = [...sessions.values()].find((s) => s.profile.id === profile.id)
    if (existing) { activateSession(existing.id); return existing.id }
    if (profile.tunnel.enabled && !profile.tunnel.connection?.secretRef && !options.sshSessionId) {
      openProfileDialog(profile)
      return null
    }
    if (sessions.size >= 4) { toast('最多同时保持 4 个会话', 'error'); return null }
    const id = 's_' + profile.id
    const saved = store.state.profiles.includes(profile)
    // 会话单独持有目标快照。重连前复核原资料，禁止对新主机复用旧凭据或悄悄直连。
    profile = { ...profile }
    const checkProfile = () => {
      if (!saved) return
      const latest = store.state.profiles.find(p => p.id === profile.id)
      if (!latest || latest.host !== profile.host || latest.port !== profile.port || latest.protocol !== profile.protocol ||
        latest.username !== profile.username || JSON.stringify(latest.tunnel) !== JSON.stringify(profile.tunnel)) {
        throw new Error('连接资料已删除或目标已修改，请断开后从连接簿重新核对。')
      }
      profile.viewOnly = latest.viewOnly
    }
    const wrap = document.createElement('div')
    wrap.className = 'session'
    wrap.dataset.id = id
    wrap.innerHTML = `
      <div class="statusbar">
        <span class="state">连接中</span>
        <span class="input-status" role="status">本地控制</span>
        <span class="metric latency mono"></span>
        <span class="metric fps mono"></span>
        <span class="metric res mono"></span>
        <span class="spacer"></span>
        <div class="zoom-seg" role="group" aria-label="缩放">
          <button data-zoom="fit">适应</button><button data-zoom="1:1">1:1</button><button data-zoom="stretch">拉伸</button>
        </div>
        <button class="pk-btn pk-btn-ghost" data-cmd="input" disabled>启用远程输入</button>
        <button class="pk-btn pk-btn-ghost" data-cmd="more" aria-label="会话更多操作" aria-haspopup="menu">更多</button>
        <button class="pk-btn pk-btn-danger pk-btn-sm" data-cmd="close" title="断开">断开</button>
      </div>
      <div class="canvas-wrap" data-zoom="fit">
        <div class="canvas-viewport" role="region" aria-label="远程桌面视口" title="1:1 时可用滚动条移动视口；滚轮仍发送到远端">
          ${profile.protocol === 'rdp' ? '<canvas tabindex="0" aria-label="远程桌面画布" inert></canvas>' : '<div class="vnc-screen" inert></div>'}
        </div>
        <div class="session-overlay">
          <div class="pk-loading-state" role="status">正在建立${profile.protocol === 'rdp' ? ' RDP' : ' VNC'} 连接…</div>
          <div class="hint">${esc(profile.host)}:${profile.port}${profile.tunnel.enabled ? ' · SSH 隧道' : ''}</div>
        </div>
        <dl class="info-pop"></dl>
      </div>`
    sessionsElRef.current.append(wrap)
    setHasSessions(true)

    const canvas = wrap.querySelector('canvas, .vnc-screen')
    const overlay = wrap.querySelector('.session-overlay')
    const infoPop = wrap.querySelector('.info-pop')
    const stateEl = wrap.querySelector('.state')

    const entry = {
      id, profile, canvas, wrap, overlay, infoPop, stateEl, local: false, restricted: false,
      session: null, input: null, zoom: 'fit', startedAt: Date.now(), connectedAt: 0
    }
    sessions.set(id, entry)

    const viewport = wrap.querySelector('.canvas-viewport')

    const factory = profile.protocol === 'rdp' ? window.RdpSession : window.VncSession
    const session = factory.create(profile, {
      canvas,
      checkProfile,
      sshSessionId: options.sshSessionId,
      password: options.password,
      quality: kitRef.current?.settings.quality ?? 'auto',
      zoom: 'fit'
    })
    entry.session = session
    if (profile.protocol === 'rdp') {
      entry.input = window.RdpSession.attachRdpInput(canvas, session)
    } else {
      // noVNC 自带键盘处理；画布容器声明 overlay 输入上下文
      canvas.addEventListener('focusin', () => host?.ui?.setInputContext?.('overlay')?.catch?.(() => {}))
    }

    const inputButton = wrap.querySelector('[data-cmd="input"]')
    inputButton.onclick = () => {
      entry.local = !canvas.inert
      syncInput(entry)
      if (!canvas.inert) {
        if (session.focus) session.focus()
        else canvas.focus({ preventScroll: true })
      }
    }
    canvas.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.shiftKey || (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        releaseInput(entry)
      }
    }, true)
    session.on('state', (payload) => {
      if (sessions.get(id) !== entry) return
      syncInput(entry)
      const { phase, reason } = payload
      stateEl.textContent = phaseText(phase)
      stateEl.className = 'state ' + phase
      if (phase === 'connected') {
        entry.connectedAt = Date.now()
        overlay.hidden = true
        if (!canvas.inert) {
          if (session.focus) session.focus()
          else canvas.focus({ preventScroll: true })
        }
      } else if (phase === 'error') {
        overlay.hidden = false
        overlay.innerHTML = `<div class="reason">${esc(reason || '连接失败')}</div>
          <div class="session-actions">
            <button class="pk-btn pk-btn-primary" data-retry>重试</button>
            <button class="pk-btn pk-btn-ghost" data-back>返回</button>
          </div>`
        overlay.querySelector('[data-retry]').onclick = () => session.reconnectNow()
        overlay.querySelector('[data-back]').onclick = () => void closeSession(id)
      } else if (phase === 'reconnecting') {
        overlay.hidden = false
        overlay.innerHTML = `<div class="pk-loading-state" role="status">${esc(reason || '重连中…')}</div><div class="hint">重连不清屏，画面保留</div>`
      } else if (phase === 'closed') {
        overlay.hidden = false
        overlay.innerHTML = `<div>${esc(reason || '已断开')}</div><button class="pk-btn pk-btn-ghost" data-back>返回</button>`
        overlay.querySelector('[data-back]').onclick = () => void closeSession(id)
      }
      bump()
    })
    session.on('stats', (stats) => {
      wrap.querySelector('.latency').textContent = stats.latencyMs ? `${stats.latencyMs}ms` : ''
      wrap.querySelector('.fps').textContent = stats.fps ? `${stats.fps}fps` : ''
      wrap.querySelector('.res').textContent = stats.resolution || ''
      entry.infoPop.innerHTML = `
        <dt>协议</dt><dd>${profile.protocol.toUpperCase()}</dd>
        <dt>分辨率</dt><dd class="mono">${esc(stats.resolution || '—')}</dd>
        <dt>帧率</dt><dd class="mono">${stats.fps || '—'} fps</dd>
        <dt>延迟</dt><dd class="mono">${stats.latencyMs ? stats.latencyMs + ' ms' : '—'}</dd>
        <dt>编码</dt><dd>${esc(stats.encoding || '—')}</dd>
        <dt>时长</dt><dd class="mono">${formatDuration(entry.connectedAt ? Date.now() - entry.connectedAt : 0)}</dd>`
    })
    session.on('disconnect', async (payload) => {
      if (saved && !store.state.profiles.some(p => p.id === profile.id)) return
      await store.pushRecent({
        profileId: profile.id, name: profile.name, host: profile.host, port: profile.port,
        protocol: profile.protocol, when: Date.now(),
        durationMs: entry.connectedAt ? Date.now() - entry.connectedAt : 0,
        ok: false
      })
      bump()
      if (!payload?.wasConnected) toast(`${profile.name}：${friendlyError(payload?.reason)}`, 'error')
      else logWarn('session', `${profile.name}（${profile.host}:${profile.port}）连接断开：${payload?.reason || '未知原因'}`)
    })

    // 状态条命令
    wrap.querySelector('[data-cmd="close"]').onclick = async () => {
      const restore = suspendInputs(sessions)
      try {
        if (await confirmAction(profile, '断开', '结束当前会话，保留连接配置。') && sessions.get(id) === entry) await closeSession(id)
      } finally { restore() }
    }
    wrap.querySelector('[data-cmd="more"]').onclick = (event) => {
      releaseInput(entry)
      window.PluginKit.openMenu(event.currentTarget, [
        { key: 'info', label: '会话信息', checked: infoPop.classList.contains('show'), onSelect: () => infoPop.classList.toggle('show') },
        { key: 'reconnect', label: '重新连接', onSelect: () => session.reconnectNow() },
        'sep',
        { key: 'shot', label: '截图保存', onSelect: safely(() => saveScreenshot(entry)) },
        { key: 'pin', label: '贴图到桌面', onSelect: safely(() => pinScreenshot(entry)) },
        ...(compactSessionActionsRef.current.length ? ['sep', ...compactSessionActionsRef.current] : []),
      ], null, { align: 'end', ariaLabel: '会话更多操作' })
    }
    for (const btn of wrap.querySelectorAll('.zoom-seg button')) {
      btn.onclick = () => {
        entry.zoom = btn.dataset.zoom
        wrap.querySelector('.canvas-wrap').dataset.zoom = entry.zoom
        if (entry.zoom !== '1:1') viewport.scrollTo(0, 0)
        wrap.querySelectorAll('.zoom-seg button').forEach((b) => b.classList.toggle('active', b === btn))
        session.setZoom?.(entry.zoom)
      }
      if (btn.dataset.zoom === 'fit') btn.classList.add('active')
    }

    activateSession(id)
    void session.connect()
    return id
  }, [bump, safely, toast]) // eslint-disable-line react-hooks/exhaustive-deps

  const activateSession = useCallback((id) => {
    setLibraryOpen(false)
    for (const [key, entry] of sessionsRef.current) {
      entry.wrap.inert = key !== id
      entry.wrap.classList.toggle('active', key === id)
      if (key !== id) releaseInput(entry)
      else syncInput(entry)
    }
    setActiveId(id)
  }, [])

  const closeSession = useCallback(async (id) => {
    const sessions = sessionsRef.current
    const entry = sessions.get(id)
    if (!entry) return
    releaseInput(entry)
    sessions.delete(id)
    try { await entry.session.disconnect() } catch { /* 已断 */ }
    entry.input?.destroy?.()
    entry.wrap.remove()
    const next = [...sessions.keys()][0]
    if (next) activateSession(next)
    else {
      setActiveId(null)
      setHasSessions(false)
      if (modeRef.current === 'quick') host?.ui?.setHeight?.(480).catch?.(() => {})
    }
    bump()
  }, [activateSession, bump])

  /* ── 截图 ── */
  const saveScreenshot = async (entry) => {
    const dataUrl = entry.session.screenshot?.()
    if (!dataUrl) { toast('画布尚未就绪', 'error'); return }
    const result = await host?.shell?.saveFile?.({ defaultName: `${entry.profile.name}-${Date.now()}.png`, dataUrl })
    if (result?.ok) toast('截图已保存', 'success')
  }
  const pinScreenshot = async (entry) => {
    const dataUrl = entry.session.screenshot?.()
    if (!dataUrl) { toast('画布尚未就绪', 'error'); return }
    await host?.pin?.open?.({ dataUrl, title: entry.profile.name })
  }

  /* ── 资产对话框（原 openProfileDialog 等价；dialog 内容保持命令式模板） ── */
  const openProfileDialog = useCallback((profile, recent) => {
    const dialog = dialogRef.current
    if (dialog.open) return
    const isEdit = !!profile
    const value = profile || { name: recent?.name || '', host: recent?.host || '', port: recent?.port || 5901, protocol: recent?.protocol || 'vnc', username: '', groupId: '', tags: [], tunnel: { enabled: false, sshProfileId: '' }, viewOnly: !!recent }
    const groups = store.state.groups
    const tunnelProfiles = store.state.profiles.filter(p => p.tunnel.connection?.secretRef)
    const initial = value.tunnel?.connection
    dialog.innerHTML = `
      <form method="dialog">
        <div class="dlg-head"><h3>${isEdit ? '编辑连接' : recent ? '核对最近连接' : '新建连接'}</h3><button type="button" class="pk-btn pk-btn-ghost pk-btn-sm" data-close aria-label="关闭">关闭</button></div>
        <div class="dlg-body">
          ${recent ? '<div class="form-hint">原资料已缺失或目标已变化，请核对地址、隧道和只读。保存后从连接簿连接。</div>' : ''}
          <div class="form-grid">
            <div class="form-row"><label for="f-name">名称</label><input id="f-name" name="name" value="${esc(value.name)}" placeholder="如：办公机" required maxlength="80" pattern=".*\\S.*" title="请填写连接名称" data-input-context="editor" /></div>
            <div class="form-row"><label for="f-group">分组</label>
              <select id="f-group" name="groupId">
                <option value="">未分组</option>
                ${groups.map((g) => `<option value="${esc(g.id)}" ${g.id === value.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-row"><label for="f-protocol">协议</label>
              <select id="f-protocol" name="protocol">
                <option value="vnc" ${value.protocol === 'vnc' ? 'selected' : ''}>VNC</option>
                <option value="rdp" ${value.protocol === 'rdp' ? 'selected' : ''}>RDP</option>
              </select>
            </div>
            <div class="form-row"><label for="f-username">用户名</label><input id="f-username" name="username" value="${esc(value.username)}" autocomplete="off" data-input-context="editor" /></div>
            <div class="form-row"><label for="f-host">主机</label><input id="f-host" name="host" value="${esc(value.host)}" placeholder="host 或 IP" required maxlength="200" pattern=".*\\S.*" title="请填写主机地址" data-input-context="editor" /></div>
            <div class="form-row"><label for="f-port">端口</label><input id="f-port" name="port" type="number" min="1" max="65535" value="${value.port}" class="mono" required data-input-context="editor" /></div>
            <div class="form-row form-row-full"><label for="f-password">密码 ${isEdit && value.hasPassword ? '（已保存，留空 = 不修改）' : ''}</label><input id="f-password" name="password" type="password" autocomplete="new-password" placeholder="${isEdit && value.hasPassword ? '••••••（不修改请留空）' : '无密码可留空'}" data-input-context="editor" /></div>
            <div class="form-row form-row-full"><label for="f-tags">标签（逗号分隔）</label><input id="f-tags" name="tags" value="${esc((value.tags || []).join(', '))}" placeholder="生产, 内网" data-input-context="editor" /></div>
            <label class="form-check"><input type="checkbox" name="tunnelEnabled" ${value.tunnel?.enabled ? 'checked' : ''} />经 SSH 隧道连接</label>
            <label class="form-check"><input type="checkbox" name="viewOnly" ${value.viewOnly ? 'checked' : ''} />只读，禁止远程输入</label>
            <fieldset class="form-grid form-row-full" id="ssh-options">
              <legend>本插件的隧道资料</legend>
              <div class="form-row form-row-full"><label for="ssh-source">选择资料</label>
                <select id="ssh-source"><option value="">手动填写</option>
                  ${tunnelProfiles.map(p => `<option value="${esc(p.id)}" ${p.id === profile?.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.tunnel.connection.host)}</option>`).join('')}
                </select>
              </div>
              <div class="form-row"><label for="ssh-host">隧道主机</label><input id="ssh-host" required maxlength="200" pattern=".*\\S.*" /></div>
              <div class="form-row"><label for="ssh-port">隧道端口</label><input id="ssh-port" required type="number" min="1" max="65535" /></div>
              <div class="form-row"><label for="ssh-user">隧道用户名</label><input id="ssh-user" required maxlength="80" pattern=".*\\S.*" /></div>
              <div class="form-row"><label for="ssh-pass">隧道密码</label><input id="ssh-pass" type="password" autocomplete="new-password" /></div>
              <div class="form-hint form-row-full" id="ssh-note"></div>
            </fieldset>
          </div>
          <div class="form-hint">密码由系统密钥库保存。保存后可从连接簿发起连接。</div>
        </div>
        <div class="dlg-foot">
          ${isEdit ? '<button type="button" class="pk-btn pk-btn-ghost f-delete" id="f-delete">删除配置</button>' : ''}
          <span class="form-error" role="alert"></span>
          <button type="button" class="pk-btn pk-btn-ghost" data-close>取消</button>
          <button type="submit" class="pk-btn pk-btn-primary">保存</button>
        </div>
      </form>`
    dialog.showModal()
    dialog.addEventListener('close', suspendInputs(sessionsRef.current), { once: true })
    const protocolSel = dialog.querySelector('#f-protocol')
    const portInput = dialog.querySelector('#f-port')
    let customPort = value.port !== (value.protocol === 'rdp' ? 3389 : 5901)
    portInput.oninput = () => { customPort = true }
    protocolSel.onchange = () => { if (!customPort) portInput.value = protocolSel.value === 'rdp' ? 3389 : 5901 }
    const toggle = dialog.querySelector('[name="tunnelEnabled"]')
    const fields = dialog.querySelector('#ssh-options')
    const source = dialog.querySelector('#ssh-source')
    const sshHost = dialog.querySelector('#ssh-host')
    const sshPort = dialog.querySelector('#ssh-port')
    const sshUser = dialog.querySelector('#ssh-user')
    const sshPass = dialog.querySelector('#ssh-pass')
    let selected
    const updateTunnel = () => {
      fields.hidden = fields.disabled = !toggle.checked
      const reuse = selected?.secretRef && sshHost.value.trim() === selected.host &&
        Number(sshPort.value) === selected.port && sshUser.value.trim() === selected.username
      sshPass.required = !reuse
      dialog.querySelector('#ssh-note').textContent = reuse ? '密码留空沿用所选隧道凭据。' : '请补齐本插件独立的隧道资料后再保存。'
    }
    const fillTunnel = connection => {
      selected = connection
      sshHost.value = connection?.host || ''
      sshPort.value = connection?.port || 22
      sshUser.value = connection?.username || ''
      sshPass.value = ''
      updateTunnel()
    }
    toggle.onchange = updateTunnel
    fields.oninput = updateTunnel
    source.onchange = () => fillTunnel(tunnelProfiles.find(p => p.id === source.value)?.tunnel.connection)
    fillTunnel(initial)
    dialog.querySelectorAll('[data-close]').forEach(button => { button.onclick = () => dialog.close() })
    const errorText = dialog.querySelector('.form-error')
    const buttons = dialog.querySelectorAll('.dlg-head button, .dlg-foot button')
    let pending = false
    dialog.oncancel = event => { if (pending) event.preventDefault() }
    const commit = async (operation, success, failure) => {
      if (pending) return
      pending = true
      errorText.textContent = ''
      buttons.forEach(button => { button.disabled = true })
      try {
        if (await operation() === false) return
        dialog.close()
        bump()
        toast(success, 'success')
      } catch {
        errorText.textContent = failure
      } finally {
        pending = false
        buttons.forEach(button => { button.disabled = false })
      }
    }
    const deleteBtn = dialog.querySelector('#f-delete')
    if (deleteBtn) deleteBtn.onclick = () => commit(() => removeProfileFlow(profile), '已删除配置', '删除失败，请重试。')
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault()
      const values = Object.fromEntries(new FormData(event.target))
      const next = {
        ...profile,
        id: profile?.id || store.uid('rdp'),
        name: String(values.name || '').trim() || String(values.host),
        host: String(values.host || '').trim(),
        port: Number(values.port),
        protocol: values.protocol === 'rdp' ? 'rdp' : 'vnc',
        username: String(values.username || ''),
        groupId: String(values.groupId || ''),
        tags: String(values.tags || '').split(/[,，]/).map((t) => t.trim()).filter(Boolean),
        hasPassword: (isEdit && profile.hasPassword) || String(values.password || '').length > 0,
        tunnel: { enabled: toggle.checked, sshProfileId: source.value },
        viewOnly: values.viewOnly === 'on'
      }
      const password = String(values.password || '')
      const tunnelSecret = sshPass.value
      if (toggle.checked) next.tunnel.connection = {
        host: sshHost.value.trim(), port: Number(sshPort.value), username: sshUser.value.trim(),
        secretRef: sshPass.required ? '' : selected.secretRef
      }
      void commit(async () => {
        if (next.tunnel.enabled && tunnelSecret) {
          const result = await host.vault.set(store.uid('rdp-ssh'), tunnelSecret)
          next.tunnel.connection.secretRef = result.secretRef
        }
        await store.upsertProfile(next, password || undefined)
        const active = sessionsRef.current.get('s_' + next.id)
        if (active && next.viewOnly) { active.profile.viewOnly = true; syncInput(active) }
      }, isEdit ? '已保存' : '已创建', '保存失败，请重试。')
    }
  }, [bump, toast])

  const removeProfileFlow = useCallback(async (profile) => {
    const active = sessionsRef.current.get('s_' + profile.id)
    const restore = suspendInputs(sessionsRef.current)
    const message = active ? '删除配置和最近记录。已打开的会话将保留，断开后需重新配置。' : '删除这份连接配置及其最近记录。'
    try {
      if (!await confirmAction(profile, '删除配置', message)) return false
      await store.removeProfile(profile.id)
      if (active && sessionsRef.current.get(active.id) === active) releaseInput(active)
    } finally { restore() }
    bump()
    if (!dialogRef.current.open) toast('已删除配置', 'success')
    return true
  }, [bump, toast])

  /* ── 连接测试 ── */
  const runTest = useCallback(async (profile) => {
    if (profile.tunnel.enabled && !profile.tunnel.connection?.secretRef) return openProfileDialog(profile)
    toast(`正在测试 ${profile.name} …`)
    const result = await testConnection(profile)
    const ok = result.ok ? '成功' : '失败'
    toast(`${profile.name}：连接${ok}${result.reason ? ' — ' + result.reason : ''}`, result.ok ? 'success' : 'error')
    if (!store.state.profiles.some(p => p.id === profile.id)) return
    await store.pushRecent({
      profileId: profile.id, name: profile.name, host: profile.host, port: profile.port,
      protocol: profile.protocol, when: Date.now(), durationMs: 0, ok: result.ok
    })
    bump()
  }, [bump, toast])

  /* ── 导入导出 / URI ── */
  const exportFlow = useCallback(async () => {
    const json = store.exportJson()
    const result = await host?.shell?.saveTextFile?.({ defaultName: `rdp-profiles-${new Date().toISOString().slice(0, 10)}.json`, content: json })
    if (result?.ok) toast('已导出（密码不包含）', 'success')
  }, [toast])

  const importFlow = useCallback(async () => {
    const pasted = await host?.clipboard?.readText?.() || ''
    const uri = parseUri(pasted)
    if (uri) {
      await store.upsertProfile({
        name: uri.name || uri.host, host: uri.host, port: uri.port, protocol: uri.protocol,
        username: uri.username, hasPassword: false, viewOnly: uri.viewOnly, tunnel: { enabled: false }
      }, uri.password || undefined)
      bump()
      toast('已从 URI 新建资产', 'success')
      return
    }
    // 非 URI：尝试 JSON 导入（粘贴）
    try {
      const imported = await store.importJson(pasted)
      bump()
      toast(`已导入 ${imported.profiles} 个连接、${imported.groups} 个分组（密码需重录）`, 'success')
    } catch (err) {
      toast('粘贴内容不是 vnc:// rdp:// URI 或有效 JSON', 'error')
    }
  }, [bump, toast])

  const uriGo = useCallback(async () => {
    const input = document.getElementById('uri-input')
    const uri = parseUri(input.value)
    if (!uri) { toast('格式：vnc://host:5901 或 rdp://user@host:3389', 'error'); return }
    const profile = {
      id: 'rdp_' + Math.random().toString(36).slice(2, 10),
      name: uri.name || uri.host, host: uri.host, port: uri.port, protocol: uri.protocol,
      username: uri.username, hasPassword: false, viewOnly: uri.viewOnly,
      tunnel: { enabled: false }, tags: []
    }
    if (input.value.includes('@')) input.value = ''
    await openSession(profile, { password: uri.password })
  }, [openSession, toast]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── 顶层接线（原底部 onclick 绑定 + 启动装配等价） ── */
  useEffect(() => {
    // 偏好自存（storage prefs）：撤出壳设置页后仍即改即存
    const kit = PluginKit.create({
      title: '远程桌面',
      prefs: true,
      defaults: { quality: 'auto' },
    })
    kitRef.current = kit
    kit.onSettings((next) => setSettings({ ...next }))
    return () => { kit.destroy?.() }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      await store.loadAll()
      if (!alive) return
      if (searchRef.current) searchRef.current.value = store.state.ui.search || ''
      applyMode(modeRef.current)
      setLoaded(true)
      host?.ui?.setTitle?.('远程桌面')?.catch?.(() => {})
    })()
    window.addEventListener('blur', releaseAll)
    const offMode = host?.onModeChange?.(applyMode)
    const offEnter = host?.onEnter?.((event) => applyMode(event?.mode || modeRef.current))
    const offClose = host?.onBeforeClose?.(async () => {
      releaseAll()
      await Promise.allSettled([...sessionsRef.current.values()].map((entry) => entry.session.disconnect()))
    })
    return () => {
      alive = false
      window.removeEventListener('blur', releaseAll)
      offMode?.(); offEnter?.(); offClose?.()
    }
  }, [applyMode, releaseAll])

  /* ── 渲染派生（原 renderTree / renderRecent / renderTabs 等价的视图层投影） ── */
  const buckets = loaded ? renderTreeBuckets() : null
  const recent = store.state.recent
  const recentHidden = recent.length === 0

  const treeGroups = []
  if (buckets) {
    const pushGroup = (label, items, groupId) => {
      if (groupId != null && items.length === 0 && store.state.ui.selectedGroupId) return
      treeGroups.push({ label, items, groupId })
    }
    pushGroup('未分组', buckets.get('') || [], '')
    for (const group of store.state.groups) pushGroup(group.name, buckets.get(group.id) || [], group.id)
  }
  const treeEmpty = buckets && treeGroups.every((g) => g.items.length === 0)
  const isQuick = mode === 'quick'
  const showLibrary = !hasSessions || libraryOpen
  const showSaved = !isQuick || store.state.profiles.length > 0
  const continueInShell = safely(async () => {
    releaseAll()
    if (!await host?.ui?.openInShell?.()) toast('切换失败，已交还本地控制。请重试。', 'error')
  })
  const newProfile = () => openProfileDialog(null)
  const settingsAction = { key: 'settings', label: '设置', onSelect: () => { releaseAll(); setSettingsOpen(true) } }
  const profileMenu = [
    { key: 'import', label: '导入 JSON / 粘贴 URI', onSelect: safely(importFlow) },
    ...(isQuick ? [] : [{ key: 'export', label: '导出 JSON（密码为空）', onSelect: safely(exportFlow) }]),
  ]
  compactSessionActionsRef.current = compactTools ? [
    { key: 'new', label: '新建连接', onSelect: newProfile },
    ...profileMenu,
    'sep',
    settingsAction,
  ] : []
  const profileTools = (
    <div className="connection-actions">
      <button type="button" className="pk-btn pk-btn-ghost" aria-label="新建连接" title="新建连接" onClick={newProfile}>新建</button>
      <MoreMenu label="更多" ariaLabel="连接更多操作" items={profileMenu} />
      <button type="button" className="pk-btn pk-btn-ghost" onClick={settingsAction.onSelect}>设置</button>
    </div>
  )

  return (
    <div className="app" id="app" data-mode={mode} data-saved={showSaved || undefined}>
      {hasSessions && <header className="topbar" id="topbar">
        <button type="button" className="pk-btn library-toggle" aria-pressed={showLibrary} onClick={() => { releaseAll(); setLibraryOpen(open => !open) }}>
          {showLibrary ? '返回会话' : '连接簿'}
        </button>
        <nav className="tabs" id="tabs" aria-label="会话">
          {[...sessionsRef.current.values()].map((entry) => {
            const phase = entry.session?.state?.phase || 'connecting'
            return (
              <div key={entry.id} className={'tab' + (!showLibrary && entry.id === activeId ? ' active' : '')}>
                <button type="button" className="tab-select" aria-pressed={!showLibrary && entry.id === activeId} onClick={() => activateSession(entry.id)}>
                  <span className={`dot ${phase}`}></span>
                  <span className="label">{entry.profile.name}</span>
                  <span className="proto">{entry.profile.protocol.toUpperCase()}</span>
                </button>
              </div>
            )
          })}
        </nav>
        {!compactTools && !showLibrary && profileTools}
      </header>}

      <div className="workspace" id="workspace" data-library={showLibrary || undefined}>
        {/* 连接簿只在浏览或选择连接时显示，已开的远程会话继续复用原画布。 */}
        <section className="side" id="side" aria-label="已保存的连接" hidden={!showLibrary || !showSaved} data-empty={!store.state.profiles.length || undefined}>
          <div className="side-tools">
            <h2>已保存的连接</h2>
            <input
              hidden={!store.state.profiles.length} id="search" ref={searchRef} type="search" placeholder="搜索连接"
              aria-label="搜索连接资产" title="按名称、主机或标签搜索" data-input-context="editor"
              onInput={safely(async (event) => { await store.setUi({ search: event.target.value }); bump() })}
            />
          </div>
          <div className="tree" id="tree">
            {!loaded ? <div className="pk-loading-state" role="status">正在读取连接…</div> : treeEmpty ? (
              <div className="pk-empty-state is-compact">
                <strong className="pk-empty-title">{store.state.profiles.length ? '没有匹配的连接' : '暂无连接'}</strong>
                {store.state.profiles.length ? <p className="pk-empty-hint">试试其他关键词，或切回全部分组。</p> : (
                  !hasSessions && <p className="pk-empty-hint">点「新建」保存常用连接。</p>
                )}
              </div>
            ) : treeGroups.map(group => (
              <GroupBlock
                key={group.groupId || '__ungrouped'} label={group.label} items={group.items} groupId={group.groupId}
                collapsed={collapsedGroupsRef.current.has(group.groupId)}
                onToggle={toggleGroup} onItemClick={onTreeItemClick} onItemKeyDown={onTreeItemKeyDown}
                onItemMenu={onTreeItemMenu} menuItems={profileMenuItems}
              />
            ))}
          </div>
          {store.state.profiles.length > 0 && <div className="side-foot">
            <select
              id="group-jump" aria-label="分组筛选" value={store.state.ui.selectedGroupId}
              onChange={event => { void store.setUi({ selectedGroupId: event.target.value }); bump() }}
            >
              <option value="">全部分组</option>
              {store.state.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          </div>}
        </section>

        {/* 主区：未连接=欢迎/最近；连接后=会话画布 */}
        <main className="main" id="main">
          <section className="welcome" id="welcome" hidden={!showLibrary}>
            <div className="hero">
              <div className="quick-connect-head">
                <h2>快速连接</h2>
                {showLibrary && profileTools}
              </div>
              <div className="quick-uri">
                <input
                  id="uri-input" type="text" placeholder="粘贴 vnc://host:5901 或 rdp://user@host:3389"
                  aria-label="快速连接 URI" data-input-context="editor"
                  onKeyDown={(event) => { if (event.key === 'Enter') safely(uriGo)() }}
                />
                <button className="pk-btn pk-btn-primary" id="btn-uri-go" onClick={safely(uriGo)}>连接</button>
              </div>
            </div>
            {isQuick && loaded && recentHidden && !showSaved && (
              <div className="pk-empty-state is-compact"><span>暂无最近连接</span></div>
            )}
            <div className="recent" id="recent-panel" hidden={recentHidden}>
              <div className="panel-head"><h3>最近连接</h3><MoreMenu label="更多" buttonClassName="pk-btn-sm" ariaLabel="最近连接更多操作" items={[
                { key: 'clear', label: '清空最近记录', danger: true, onSelect: safely(async () => { await store.clearRecent(); bump() }) },
              ]} /></div>
              <div className="recent-list" id="recent-list">
                {recent.slice(0, 10).map((r, index) => {
                  const when = new Date(r.when)
                  const hhmm = `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
                  const dur = r.durationMs > 0 ? formatDuration(r.durationMs) : ''
                  return (
                    <div key={`${r.profileId}-${r.when}-${index}`} className="recent-row" data-index={index} role="button" tabIndex={0}
                      onClick={safely(() => reconnectRecent(r))}
                      onKeyDown={event => {
                        if (event.isComposing || !['Enter', ' '].includes(event.key)) return
                        event.preventDefault(); safely(() => reconnectRecent(r))()
                      }}>
                      <span className="proto-badge">{r.protocol.toUpperCase()}</span>
                      <span className="name" title={`${r.name} · ${r.host}:${r.port}`}>{r.name} <span className="mono recent-addr">{r.host}:{r.port}</span></span>
                      <span className="dur">{dur}</span>
                      <span className="when mono">{hhmm}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </section>
          <div className="sessions" id="sessions" ref={sessionsElRef} hidden={showLibrary}></div>
        </main>
      </div>

      {isQuick && <footer className="quick-footer">
        <span>{hasSessions ? '已打开 ' + sessionsRef.current.size + ' 个会话' : '尚未连接'}</span>
        <button className="pk-btn pk-btn-ghost" type="button" onClick={continueInShell}>桌面继续</button>
      </footer>}
      <dialog id="profile-dialog" ref={dialogRef}></dialog>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        count={sessionsRef.current.size}
        restricted={[...sessionsRef.current.values()].filter(entry => entry.restricted).length}
        onChange={(key, value) => {
          if (key === 'viewOnly') {
            for (const entry of sessionsRef.current.values()) {
              entry.restricted = value
              syncInput(entry)
            }
            bump()
            return
          }
          kitRef.current?.setPref(key, value)
          if (key === 'quality') for (const entry of sessionsRef.current.values()) entry.session?.setQuality?.(value)
        }}
      />
      <div className="notice" id="notice" role="status" aria-live="polite" hidden={!notice} data-type={notice?.type}>
        {notice?.text ?? ''}
      </div>
    </div>
  )
}

/* 资产树分组块：group-head + 展开的 tree-item 列表。
   行内更多菜单与右键共用连接 / 测试 / 编辑 / 复制地址 / 删除动作。 */
function GroupBlock({ label, items, groupId, collapsed, onToggle, onItemClick, onItemKeyDown, onItemMenu, menuItems }) {
  return (
    <section className="connection-group">
      <button type="button" className="group-head" aria-expanded={!collapsed} onClick={() => onToggle(groupId)}>
        <span>{collapsed ? '展开' : '收起'}</span><span className="group-label" title={label}>{label}</span><span className="count mono">{items.length}</span>
      </button>
      {!collapsed && items.map((p) => (
        <div
          key={p.id} className="tree-item" tabIndex={0} role="group" aria-label={p.name} data-row-actions
          onClick={(e) => onItemClick(e, p)}
          onKeyDown={(e) => onItemKeyDown(e, p)}
          onContextMenu={(e) => onItemMenu(e, p)}
        >
          <span className="proto-badge">{p.protocol.toUpperCase()}</span>
          <span className="name" title={p.name}>{p.name}</span>
          {p.tunnel.enabled ? <span className="tunnel" title="经 SSH 隧道">隧道</span> : null}
          <span className="meta mono" title={`${p.host}:${p.port}`}>{p.host}:{p.port}</span>
          <span className="pk-row-actions" onClick={event => event.stopPropagation()}>
            <MoreMenu label="更多" buttonClassName="pk-btn-sm" ariaLabel={p.name + ' 的更多操作'} items={menuItems(p)} />
          </span>
        </div>
      ))}
    </section>
  )
}

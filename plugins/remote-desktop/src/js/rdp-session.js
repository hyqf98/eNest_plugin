/**
 * com.github.eNest.remote-desktop — RDP 会话（ironrdp-wasm）
 * vendored：assets/vendor/rdp-wasm/（rdp_client.js + rdp_client_bg.wasm，
 * wasm-pack --target web，MIT；构建说明见 CHANGELOG）。
 * 链路：SessionBuilder.proxyAddress(桥 ws url) —— 本插件 backend 的 RDP 桥
 * 完成 RDCleanPath ASN.1 + TLS 终止，明文 RDP 流直通 wasm 客户端。
 * 键盘：quick/shell 输入策略由容器 data-input-context 控制；
 * mac Cmd → 远端 Ctrl 映射；Esc 等壳子键遵循 ui-standard（quick 下 Esc 不吞）。
 */
;(function (global) {
  'use strict'

  const api = () => global.enest || global.zapi || null
  const { openTransport, friendlyError } = global.RdpConnection

  const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent)
  /** mac 修饰键 → 远端 Ctrl：Cmd/CmdLeft/CmdRight 统一映射 Control */
  function mapModifiers(event) {
    let ctrl = event.ctrlKey
    let alt = event.altKey
    let shift = event.shiftKey
    let meta = false
    if (IS_MAC && event.metaKey) { ctrl = true; meta = false }
    return { ctrl, alt, shift, meta }
  }

  let wasmModule = null
  let scanCodes = null
  async function loadWasm() {
    if (wasmModule) return wasmModule
    // 本文件位于 assets/js/ → 上两级即插件根；显式相对路径，避免 baseURI 差异
    const base = new URL('assets/vendor/rdp-wasm/', document.baseURI).href
    wasmModule = await import(base + 'rdp_client.js')
    await wasmModule.default(base + 'rdp_client_bg.wasm')
    try { wasmModule.setup?.('warn') } catch { /* 日志初始化失败可容忍 */ }
    return wasmModule
  }

  function createRdpSession(profile, options = {}) {
    const host = api()
    let viewOnly = true
    let clipboardTimer = null
    options.canvas.dataset.viewOnly = '1'
    let session = null
    let transport = null
    let activityToken = null
    let runPromise = null
    let disposed = false
    let reconnectTimer = null
    let reconnectAttempts = 0
    let lastStats = { fps: 0, latencyMs: 0, encoding: 'RDP', resolution: '' }
    let lastClipboard = ''

    const listeners = { state: [], stats: [], connected: [], disconnect: [] }
    const emit = (name, payload) => { for (const fn of listeners[name]) { try { fn(payload) } catch { /* listener fault */ } } }
    let stateValue = { phase: 'idle', reason: '' }
    const setState = (phase, reason = '') => { stateValue = { phase, reason }; emit('state', { ...stateValue }) }

    async function connect({ reconnect = true } = {}) {
      if (disposed) return
      cleanupLink()
      setState(reconnectAttempts > 0 ? 'reconnecting' : 'connecting')
      try {
        options.checkProfile?.()
        if (!activityToken) {
          try { activityToken = await host?.runtime?.acquireActivity?.('rdp:rdp-session') } catch { /* 可选 */ }
        }
        if (disposed) return disconnect()
        const wasm = await loadWasm()
        scanCodes ??= await global.NovncLoader.scanCodes()
        if (disposed) return
        transport = await openTransport(profile, options)
        if (disposed) return cleanupLink()
        const builder = new wasm.SessionBuilder()
        let linkedSession
        builder.username(options.username ?? profile.username ?? '')
        builder.password(options.password ?? '')
        builder.destination(`${profile.host}:${profile.port}`)
        builder.proxyAddress(transport.wsUrl)
        builder.authToken('none')
        builder.desktopSize(new wasm.DesktopSize(1280, 720))
        builder.renderCanvas(options.canvas)
        // CredSSP 扩展：域账号密码认证路径（绝大多数场景需要）
        try { builder.extension(new wasm.Extension('enable_credssp', true)) } catch { /* 版本缺扩展可容忍 */ }
        try {
          builder.setCursorStyleCallbackContext(options.canvas)
          builder.setCursorStyleCallback(function (style) { options.canvas.style.cursor = style || 'default' })
        } catch { /* 光标回调可选 */ }
        try {
          builder.remoteClipboardChangedCallback(async function (data) {
            if (disposed || viewOnly || linkedSession !== session) return
            const text = data?.parseText?.() ?? ''
            if (text && text !== lastClipboard && host?.clipboard?.writeText) {
              lastClipboard = text
              try { await host.clipboard.writeText(text) } catch { /* 权限拒绝 */ }
            }
          })
        } catch { /* 剪贴板回调可选 */ }

        const current = await builder.connect()
        if (disposed) return current.shutdown()
        linkedSession = session = current
        const size = session.desktopSize()
        options.canvas.width = size.width
        options.canvas.height = size.height
        lastStats.resolution = `${size.width}×${size.height}`
        reconnectAttempts = 0
        setState('connected')
        emit('connected', { transport, resolution: lastStats.resolution })
        // 本地剪贴板 → 远端（本地变更后主动同步）
        hookLocalClipboard()
        runPromise = session.run()
        runPromise.then(info => {
          if (current !== session) return
          const reason = safeReason(info)
          stopRun()
          setState('error', reason || '会话已结束')
          emit('disconnect', { reason, wasConnected: true })
          cleanupLink()
          if (reconnect && !disposed) scheduleReconnect()
        }).catch(err => {
          if (current !== session) return
          stopRun()
          setState('error', friendlyError(err))
          emit('disconnect', { reason: String(err?.message || err), wasConnected: true })
          cleanupLink()
          if (reconnect && !disposed) scheduleReconnect()
        })
      } catch (err) {
        cleanupLink()
        if (disposed) return
        setState('error', friendlyError(err))
        emit('disconnect', { reason: String(err?.message || err), wasConnected: false })
        if (reconnect && !disposed && reconnectAttempts === 0 && options.autoRetry !== false) scheduleReconnect()
      }
    }

    function safeReason(info) {
      try { return typeof info?.reason === 'function' ? info.reason() : String(info?.reason ?? '') } catch { return '' }
    }

    async function hookLocalClipboard() {
      if (clipboardTimer || !host?.clipboard?.readText) return
      clipboardTimer = setInterval(async () => {
        const current = session
        if (disposed || !current || viewOnly || document.hidden) return
        try {
          const text = await host.clipboard.readText()
          if (!viewOnly && current === session && text && text !== lastClipboard) {
            lastClipboard = text
            const content = new wasmModule.ClipboardData()
            content.addText('text/plain', text)
            await current.onClipboardPaste(content)
          }
        } catch { /* 读取权限拒绝：静默 */ }
      }, 1000)
    }

    function scheduleReconnect() {
      if (reconnectTimer || disposed) return
      reconnectAttempts += 1
      const delay = Math.min(15_000, 1000 * Math.pow(2, reconnectAttempts - 1))
      setState('reconnecting', `第 ${reconnectAttempts} 次重连（${Math.round(delay / 1000)}s 后）`)
      reconnectTimer = setTimeout(() => { reconnectTimer = null; void connect({ reconnect: true }) }, delay)
    }

    function stopRun() { runPromise = null }

    // 键鼠、锁定键和剪贴板共用同一只读状态。仅当前在线且资料允许的会话可恢复输入。
    function setViewOnly(value) {
      const wasWritable = !viewOnly
      viewOnly = value !== false || !!profile.viewOnly || disposed || !session || stateValue.phase !== 'connected'
      if (viewOnly) {
        options.canvas.dataset.viewOnly = '1'
        if (wasWritable) session?.releaseAllInputs()
      } else {
        delete options.canvas.dataset.viewOnly
      }
      return viewOnly
    }

    function cleanupLink() {
      clearInterval(clipboardTimer)
      clipboardTimer = null
      try { setViewOnly(true) } catch { /* 链路可能已断开，继续释放传输 */ }
      if (session) { try { session.shutdown() } catch { /* 已停 */ } ; session = null }
      if (transport) { const t = transport; transport = null; void t.close() }
    }

    async function disconnect() {
      disposed = true
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
      cleanupLink()
      if (activityToken) { try { await host?.runtime?.releaseActivity?.(activityToken) } catch {} ; activityToken = null }
      setState('closed', '用户断开')
    }

    return {
      connect: () => connect({ reconnect: false }),
      reconnectNow: () => {
        if (stateValue.phase === 'connecting' || stateValue.phase === 'reconnecting' && !reconnectTimer) return
        clearTimeout(reconnectTimer)
        reconnectTimer = null
        void connect()
      },
      disconnect,
      applyInputs(transaction) { try { if (!viewOnly) session?.applyInputs(transaction) } catch { /* 会话未就绪 */ } },
      synchronizeLockKeys(caps, num, scroll) { try { if (!viewOnly) session?.synchronizeLockKeys(scroll, num, caps, false) } catch { /* 可选 */ } },
      resize(w, h) { try { session?.resize(w, h) } catch { /* 可选 */ } },
      screenshot() {
        try { return options.canvas.toDataURL('image/png') } catch { return null }
      },
      setQuality() { /* RDP 编码由服务端协商，画质档仅 UI 占位 */ },
      setZoom() { /* 缩放由容器 data-zoom 控制，canvas 不缩放位面 */ },
      setViewOnly,
      get stats() { return { ...lastStats } },
      get state() { return { ...stateValue } },
      get protocol() { return 'rdp' },
      on(name, fn) { if (listeners[name]) { listeners[name].push(fn); return () => { listeners[name] = listeners[name].filter(f => f !== fn) } } return () => {} }
    }
  }

  /** canvas 键鼠事件 → ironrdp DeviceEvent + InputTransaction（mac Cmd→Ctrl） */
  function attachRdpInput(canvas, sessionApi) {
    const listeners = []
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); listeners.push(() => target.removeEventListener(type, fn, opts)) }
    // 输入上下文：canvas 获焦即接管（overlay），Esc 等壳子键不吞（quick 模式）
    const focusIn = () => { api()?.ui?.setInputContext?.('overlay') }
    on(canvas, 'focusin', focusIn)

    const send = events => {
      if (!events.length || canvas.dataset.viewOnly === '1') return
      try {
        const wasm = wasmModule
        const txn = new wasm.InputTransaction()
        for (const event of events) txn.addEvent(event)
        sessionApi.applyInputs(txn)
      } catch { /* wasm 未就绪 */ }
    }

    const mouseEvent = (type, event) => {
      if (canvas.dataset.viewOnly === '1') return
      const rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height || !canvas.width || !canvas.height) return
      // The live rect already includes local scroll offsets; do not add scrollLeft/Top again.
      const x = Math.max(0, Math.min(canvas.width - 1, Math.round((event.clientX - rect.left) * (canvas.width / rect.width))))
      const y = Math.max(0, Math.min(canvas.height - 1, Math.round((event.clientY - rect.top) * (canvas.height / rect.height))))
      const wasm = wasmModule
      if (!wasm) return
      const events = [wasm.DeviceEvent.mouseMove(x, y)]
      if (type === 'down') events.push(wasm.DeviceEvent.mouseButtonPressed(event.button))
      if (type === 'up') events.push(wasm.DeviceEvent.mouseButtonReleased(event.button))
      send(events)
    }
    on(canvas, 'mousemove', e => mouseEvent('move', e))
    on(canvas, 'mousedown', e => { e.preventDefault(); canvas.focus({ preventScroll: true }); mouseEvent('down', e) })
    on(canvas, 'mouseup', e => mouseEvent('up', e))
    on(canvas, 'contextmenu', e => e.preventDefault())

    const wheelEvent = event => {
      event.preventDefault()
      const wasm = wasmModule
      if (!wasm) return
      if (event.deltaY) send([wasm.DeviceEvent.wheelRotations(true, -event.deltaY, event.deltaMode)])
    }
    on(canvas, 'wheel', wheelEvent, { passive: false })

    const keyEvent = (down, event) => {
      // 壳子键保留：quick 下 Esc 交给壳子；⌘Enter（展开桌面）不吞
      if (canvas.dataset.viewOnly === '1') return
      const quick = document.documentElement.dataset.mode === 'quick' || document.querySelector('#app[data-mode="quick"]')
      if (event.key === 'Escape' && quick && !event.shiftKey) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') return
      event.preventDefault()
      event.stopPropagation()
      const wasm = wasmModule
      if (!wasm) return
      const code = IS_MAC && /^(Meta|OS)/.test(event.code) ? 'ControlLeft' : event.code
      const scanCode = scanCodes?.[code]
      if (scanCode) send([down ? wasm.DeviceEvent.keyPressed(scanCode) : wasm.DeviceEvent.keyReleased(scanCode)])
    }
    on(canvas, 'keydown', e => keyEvent(true, e))
    on(canvas, 'keyup', e => keyEvent(false, e))

    return { destroy: () => { for (const off of listeners) off() } }
  }

  global.RdpSession = { create: createRdpSession, attachRdpInput, loadWasm, mapModifiers }
})(window)

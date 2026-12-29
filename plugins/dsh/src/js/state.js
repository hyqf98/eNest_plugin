/* DSH 运行状态由宿主拥有；插件偏好仅保存快速对话的模型与会话选择。 */
;(() => {
  const { call, onDshEvent } = window.DshApi
  const listeners = new Set()
  const state = {
    ready: false,
    runtime: null,
    status: null,
    settings: null,
    statusError: null,
    settingsError: null,
    sessions: [],
    currentSessionId: null,
    events: [],
    liveStatus: {},
    sdkError: null,
    webBooting: false,
    webTail: '',
    upgrading: null,
    prefs: {
      provider: 'deepseek-official',
      model: 'deepseek-chat',
      webProfile: 'web',
      sdkProfile: 'sdk',
      webPortPolicy: 'auto',
      webPort: 3000,
      quickSessionId: null
    }
  }

  function subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }

  function commit(patch) {
    Object.assign(state, patch)
    for (const listener of listeners) listener(state)
  }

  const errorText = (error) => String(error?.message || error)
  let statusRequest = null
  let statusRevision = 0
  async function refreshStatus({ fresh = false } = {}) {
    if (!fresh && statusRequest) return statusRequest
    // 安装、卸载或停止完成后必须重新读取，避免旧轮询结果覆盖最新状态。
    const revision = ++statusRevision
    statusRequest = (async () => {
      try {
        const status = await call('runtime.status')
        if (revision !== statusRevision) return state.status
        const web = status?.web
        commit({
          status,
          statusError: null,
          webBooting: Boolean(web?.running && !web?.readyUrl && !web?.lastError)
        })
        return status
      } catch (error) {
        if (revision === statusRevision) commit({ statusError: errorText(error) })
        throw error
      } finally {
        if (revision === statusRevision) statusRequest = null
      }
    })()
    return statusRequest
  }

  let detectRevision = 0
  async function detect() {
    const revision = ++detectRevision
    let runtime
    try {
      runtime = await call('runtime.detect')
    } catch (error) {
      runtime = { available: false, error: errorText(error) }
    }
    if (revision === detectRevision) commit({ runtime, ready: true })
    return runtime
  }

  async function loadSettings() {
    try {
      const settings = await call('settings.get')
      commit({ settings, settingsError: null, prefs: { ...state.prefs, ...settings } })
      return settings
    } catch (error) {
      commit({ settingsError: errorText(error) })
      throw error
    }
  }

  let scanTimer = null
  let scanRequest = null
  let scanRevision = 0
  let sessionRead = 0
  async function clearSessions() {
    sessionRead++
    scanRevision++
    clearTimeout(scanTimer)
    scanTimer = null
    scanRequest = null
    commit({ currentSessionId: null, events: [], sessions: [], liveStatus: {}, sdkError: null, prefs: { ...state.prefs, quickSessionId: null } })
    await window.DshApi.setPref('quickSessionId', null)
  }
  function scheduleSessionScan() {
    if (scanTimer) return
    scanTimer = setTimeout(() => {
      scanTimer = null
      void scanSessions()
    }, 1200)
  }

  async function scanSessions() {
    if (scanRequest) return scanRequest
    const revision = scanRevision
    scanRequest = (async () => {
      try {
        const result = await call('sessions.list', { limit: 60 })
        if (revision !== scanRevision) return state.sessions
        const sessions = Array.isArray(result) ? result : []
        for (const session of sessions) session.live = state.liveStatus[session.sessionId] === 'running'
        commit({ sessions })
        if (!state.currentSessionId && sessions.length) void loadSession(sessions[0].sessionId)
        return sessions
      } catch (error) {
        // 扫描失败时静默返回旧列表，用户看到的是「会话没更新」；记一条便于排查。
        try {
          void window.enest?.log?.write?.({ level: 'debug', source: 'session', message: `会话列表扫描失败：${error?.message || error}` })?.catch?.(() => {})
        } catch { /* 旧宿主无日志桥 */ }
        return state.sessions
      } finally {
        if (revision === scanRevision) scanRequest = null
      }
    })()
    return scanRequest
  }

  async function loadSession(sessionId) {
    const request = ++sessionRead
    commit({ currentSessionId: sessionId, events: [] })
    try {
      const dump = await call('sessions.read', { sessionId, maxEvents: 300 })
      if (request === sessionRead) commit({ events: Array.isArray(dump?.events) ? dump.events : [] })
    } catch (error) {
      if (request === sessionRead) commit({ sdkError: `读取会话失败：${errorText(error)}` })
    }
  }

  function handleNotify(event) {
    const params = event.params || {}
    const sessionId = String(params.sessionId ?? '')
    if (event.method === 'session.event') {
      const patch = {}
      if (sessionId && sessionId === state.currentSessionId) patch.events = [...state.events.slice(-400), params.event || {}]
      if (sessionId && !state.sessions.some((session) => session.sessionId === sessionId)) {
        patch.sessions = [{ sessionId, title: '快速对话', live: true }, ...state.sessions]
      }
      commit(patch)
      scheduleSessionScan()
    } else if (event.method === 'session.status' && sessionId) {
      commit({ liveStatus: { ...state.liveStatus, [sessionId]: params.status === 'running' ? 'running' : 'idle' } })
    }
  }

  function refreshAfterEvent() {
    void refreshStatus().catch(() => {})
  }

  onDshEvent((event) => {
    switch (event.type) {
      case 'web-ready':
        commit({ webBooting: false, webTail: '' })
        refreshAfterEvent()
        break
      case 'web-port':
      case 'web-exit':
        refreshAfterEvent()
        break
      case 'web-stderr':
        if (state.webBooting) commit({ webTail: String(event.tail || '') })
        break
      case 'sdk-exit':
        commit({ sdkError: event.lastError || null, liveStatus: {} })
        refreshAfterEvent()
        break
      case 'sdk-notify':
        handleNotify(event)
        break
      case 'runtime-progress':
        commit({ upgrading: event })
        break
      default:
        break
    }
  })

  let webRequest = null
  async function ensureWeb() {
    if (webRequest) return webRequest
    webRequest = (async () => {
      try {
        const status = await refreshStatus()
        if (status?.web?.running) return status
        commit({ webBooting: true, webTail: '' })
        await call('web.start', {})
        return await refreshStatus({ fresh: true })
      } catch (error) {
        commit({ webBooting: false, webTail: errorText(error) })
        throw error
      } finally {
        webRequest = null
      }
    })()
    return webRequest
  }

  async function restartWeb() {
    commit({ webBooting: true, webTail: '' })
    try {
      await call('web.restart', {})
      return await refreshStatus({ fresh: true })
    } catch (error) {
      commit({ webBooting: false, webTail: errorText(error) })
      throw error
    }
  }

  async function stopWeb() {
    await call('web.stop', {})
    commit({ webBooting: false })
    return refreshStatus({ fresh: true })
  }

  async function waitForSdk() {
    const deadline = Date.now() + 65000
    while (Date.now() < deadline) {
      const status = await refreshStatus({ fresh: true })
      if (status?.sdk?.initialized) return status
      if (status?.sdk?.lastError || !status?.sdk?.running) {
        throw new Error(status?.sdk?.lastError || 'SDK 进程未运行，请重启后重试')
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error('SDK 初始化超时，请查看诊断日志后重启')
  }

  function sdkInput() {
    return { provider: state.prefs.provider, model: state.prefs.model }
  }

  let sdkRequest = null
  async function ensureSdk() {
    if (sdkRequest) return sdkRequest
    sdkRequest = (async () => {
      try {
        const status = await refreshStatus()
        if (!status?.sdk?.running) await call('sdk.start', sdkInput())
        const ready = await waitForSdk()
        commit({ sdkError: null })
        return ready
      } catch (error) {
        commit({ sdkError: errorText(error) })
        throw error
      } finally {
        sdkRequest = null
      }
    })()
    return sdkRequest
  }

  async function restartSdk() {
    try {
      await call('sdk.restart', sdkInput())
      const status = await waitForSdk()
      commit({ sdkError: null })
      return status
    } catch (error) {
      commit({ sdkError: errorText(error) })
      throw error
    }
  }

  async function stopSdk() {
    await call('sdk.stop', {})
    commit({ liveStatus: {}, sdkError: null })
    return refreshStatus({ fresh: true })
  }

  function newQuickId() {
    return `quick-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }

  async function newQuickSession() {
    const sessionId = newQuickId()
    await window.DshApi.setPref('quickSessionId', sessionId)
    sessionRead++
    commit({ prefs: { ...state.prefs, quickSessionId: sessionId }, currentSessionId: sessionId, events: [] })
    return sessionId
  }

  async function sendPrompt(text, canSend = () => true) {
    const target = state.prefs.quickSessionId
    await ensureSdk()
    if (!canSend() || target !== state.prefs.quickSessionId) return null
    const sessionId = target || await newQuickSession()
    if (!canSend() || sessionId !== state.prefs.quickSessionId) return null
    commit({ currentSessionId: sessionId })
    await call('rpc.write', {
      method: 'session/prompt',
      params: { sessionId, contentBlocks: [{ type: 'text', text: String(text) }] }
    })
    return sessionId
  }

  async function loadPrefs() {
    const keys = ['provider', 'model', 'quickSessionId']
    const values = await Promise.all(keys.map((key) => window.DshApi.getPref(key, state.prefs[key])))
    const prefs = { ...state.prefs }
    keys.forEach((key, index) => { if (values[index] != null) prefs[key] = values[index] })
    commit({ prefs })
  }

  let pollTimer = null
  function startPolling() {
    if (pollTimer) return
    pollTimer = setInterval(() => {
      refreshAfterEvent()
      void scanSessions()
    }, 4000)
  }

  function stopPolling() {
    clearInterval(pollTimer)
    clearTimeout(scanTimer)
    pollTimer = null
    scanTimer = null
  }

  let bootRequest = null
  async function boot() {
    if (bootRequest) return bootRequest
    bootRequest = (async () => {
      await loadPrefs()
      await Promise.allSettled([loadSettings(), detect(), refreshStatus()])
      if (state.prefs.quickSessionId) commit({ currentSessionId: state.prefs.quickSessionId })
      await scanSessions()
    })()
    return bootRequest
  }

  window.DshState = {
    state, subscribe, commit, detect, refreshStatus, loadSettings,
    scanSessions, clearSessions, loadSession, ensureSdk, ensureWeb,
    restartWeb, restartSdk, stopWeb, stopSdk,
    sendPrompt, newQuickSession, boot, startPolling, stopPolling,
    setNotify() {}
  }
})()

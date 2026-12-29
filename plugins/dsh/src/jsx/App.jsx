import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import '@dsh/js/api.js'
import '@dsh/js/state.js'
import { Button, Input, MoreMenu } from '@dsh/ui/index.jsx'
import { SettingsView } from './SettingsView.jsx'
import { KernelSetupDialog } from './KernelSetupDialog.jsx'
import { KernelWelcome } from './KernelWelcome.jsx'
import { IconPower, IconPulse } from './icons.jsx'

const api = window.enest || window.zapi
const errorText = (error) => String(error?.message || error)

function pickText(value) {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(pickText).filter(Boolean).join('\n')
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text
    if (typeof value.content === 'string') return value.content
    if (value.content) return pickText(value.content)
    if (typeof value.summary === 'string') return value.summary
  }
  return ''
}

function renderEvent(event, index) {
  if (!event || typeof event !== 'object') return null
  const type = String(event.type ?? event.kind ?? '')
  const timestamp = event.timestamp || event.ts || event.time
  const meta = timestamp ? new Date(Number(timestamp) || timestamp).toTimeString().slice(0, 8) : type
  let body
  let className = 'evt'
  if (type === 'user/message') {
    className += ' evt-user'
    body = pickText(event.message ?? event)
  } else if (type === 'assistant/message') {
    className += ' evt-assistant'
    body = pickText(event.message ?? event)
  } else if (type === 'tool/call' || type === 'tool/result') {
    const name = String(event.name || event.tool || event.toolName || 'tool')
    const result = type === 'tool/result' ? event.ok === false || event.error != null ? ' 失败' : ' 完成' : ''
    body = <span className="tool-line">{name}{result}</span>
  } else if (type === 'turn/start' || type === 'turn/end') {
    body = <span className="tool-line">{type === 'turn/start' ? '开始处理' : '处理结束'}</span>
  } else if (!type || type === 'step/start' || type === 'step/end') {
    return null
  } else {
    body = <span className="tool-line">{type}</span>
  }
  return (
    <div key={index} className={className}>
      <span className="evt-meta">{type === 'user/message' ? '我' : type === 'assistant/message' ? '助手' : '任务'}{timestamp && <time>{meta}</time>}</span>
      <div className="evt-body">{body || '…'}</div>
    </div>
  )
}

function sessionStatus({ liveStatus, ready, runtime }) {
  const running = Object.values(liveStatus).filter(status => status === 'running').length
  if (running) return { dot: 'dot-run', label: `${running} 个会话运行中` }
  if (!ready) return { dot: '', label: '正在检测内核' }
  if (!runtime?.available) return { dot: 'dot-err', label: '待选择内核' }
  return { dot: 'dot-ok', label: runtime.version ? `v${runtime.version}` : '内核就绪' }
}

function CockpitView({ state, draftRef, scrollPositions, sending, onGoSettings, onModelSettings, onVersions, onGoShell, onNewSession, onPickSession, onReturn, onSend }) {
  const status = sessionStatus(state)
  const inputRef = useRef(null)
  const activityRef = useRef(null)
  const [hasNewContent, setHasNewContent] = useState(false)
  const [chatOnly, setChatOnly] = useState(false)
  const [query, setQuery] = useState('')
  const keyword = query.trim().toLowerCase()
  const sessions = state.sessions.filter(session => (session.title || session.sessionId).toLowerCase().includes(keyword))
  const readingHistory = state.currentSessionId && state.currentSessionId !== state.prefs.quickSessionId
  const visibleEvents = chatOnly
    ? state.events.filter(event => ['user/message', 'assistant/message'].includes(event?.type ?? event?.kind))
    : state.events
  // 提示词只填入草稿，已有输入作为正文保留。
  const insertPrompt = (prompt) => {
    const input = inputRef.current
    if (!input || input.value.startsWith(prompt)) return input?.focus()
    input.value = prompt + input.value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.focus()
  }

  useEffect(() => {
    if (draftRef.current) inputRef.current?.dispatchEvent(new Event('input', { bubbles: true }))
  }, [draftRef])

  const scrollKey = state.currentSessionId || 'quick'
  const savedPosition = () => scrollPositions.current.get(scrollKey) ?? { top: 0, follow: !readingHistory }
  useLayoutEffect(() => {
    if (!state.events.length) return
    const activity = activityRef.current
    if (!activity) return
    const position = savedPosition()
    if (position.follow) activity.scrollTop = activity.scrollHeight
    else activity.scrollTop = position.top
  }, [scrollKey, state.events, state.sdkError, chatOnly])

  const scrollLatest = () => {
    const activity = activityRef.current
    if (!activity) return
    activity.scrollTop = activity.scrollHeight
    scrollPositions.current.set(scrollKey, { top: activity.scrollTop, follow: true })
    setHasNewContent(false)
  }

  const send = () => {
    if (readingHistory || sending || !state.runtime?.available) return
    void onSend(inputRef.current)
  }

  return (
    <div className="cockpit dsh-enter">
      <header className="cockpit-head">
        <span aria-hidden="true" className={`dot ${status.dot}`} />
        <span className="cockpit-sub" role="status">{status.label}</span>
        <span className="dsh-spacer" />
        {state.events.length > 0 && <Button size="sm" variant="ghost" className="chat-filter" aria-pressed={chatOnly} onClick={() => setChatOnly(!chatOnly)}>仅对话</Button>}
        <Button size="sm" onClick={onNewSession} disabled={sending}>新会话</Button>
        <Button size="sm" onClick={onGoShell}>工作区</Button>
        <Button size="sm" onClick={onGoSettings}>管理中心</Button>
      </header>
      {state.sessions.length > 0 && <div className="sessions" aria-label="会话列表">
        {(state.sessions.length > 3 || query) && <Input type="search" aria-label="查找会话" placeholder="查找会话" value={query} onChange={event => setQuery(event.target.value)} />}
        {!sessions.length && <span className="no-session pk-empty-state is-compact"><span>没有匹配的会话</span></span>}
        {sessions.map((session) => (
          <button
            key={session.sessionId}
            className={`session-chip${session.sessionId === state.currentSessionId ? ' active' : ''}`}
            aria-pressed={session.sessionId === state.currentSessionId}
            disabled={sending} onClick={() => onPickSession(session.sessionId)}
          >
            <span className={`dot${state.liveStatus[session.sessionId] === 'running' ? ' dot-run' : ''}`} />
            <span className="chip-title">{session.title || session.sessionId}</span>
          </button>
        ))}
      </div>}
      <main className="activity" ref={activityRef} onScroll={event => {
        const node = event.currentTarget
        if (!state.events.length) return
        const follow = node.scrollHeight - node.clientHeight - node.scrollTop < 36
        scrollPositions.current.set(scrollKey, { top: node.scrollTop, follow })
        setHasNewContent(!follow)
      }}>
        {visibleEvents.length ? visibleEvents.map(renderEvent) : !state.ready ? (
          <div className="pk-loading-state" role="status">正在检测 DSH 内核…</div>
        ) : !state.runtime?.available ? (
          <KernelWelcome onVersions={onVersions} onRefresh={() => void window.DshState.detect()} />
        ) : !state.sdkError && (
          <section className="conversation-start">
            <IconPulse />
            <h1>{state.events.length ? '还没有对话消息' : '想让助手帮你做什么？'}</h1>
            {state.events.length ? <Button onClick={() => setChatOnly(false)}>显示任务记录</Button> : (
              <div className="prompt-choices">
                <Button onClick={() => insertPrompt('请提炼以下内容的要点，列出待办事项：\n')}>整理要点</Button>
                <Button onClick={() => insertPrompt('请结合上下文解释这段代码：\n')}>解释代码</Button>
                <Button onClick={() => insertPrompt('请保留原意，把这段话改得简洁自然：\n')}>润色文字</Button>
              </div>
            )}
          </section>
        )}
        {state.sdkError && state.runtime?.available && (
          <div className="dsh-error" role="alert">
            <p>{state.sdkError}</p>
            <Button size="sm" onClick={() => onGoSettings('sdk-logs')}>查看快速对话日志</Button>
          </div>
        )}
      </main>
      <footer className="composer">
        {(readingHistory || hasNewContent) && <div className="composer-context">
          {readingHistory && <><span>正在查看历史会话</span><Button size="sm" onClick={onReturn} disabled={sending}>回到当前</Button></>}
          {hasNewContent && <Button size="sm" onClick={scrollLatest}>回到最新</Button>}
        </div>}
        <div className="composer-row">
          <textarea
            id="composer-input" ref={inputRef} defaultValue={draftRef.current} aria-label="快速对话内容"
            placeholder="发往快速对话" rows={1} readOnly={readingHistory}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && !event.repeat) {
                event.preventDefault()
                void send()
              }
            }}
            onInput={() => {
              const input = inputRef.current
              if (!input) return
              draftRef.current = input.value
              input.style.height = 'auto'
              input.style.height = `${Math.min(120, input.scrollHeight)}px`
            }}
          />
          <Button variant="primary" disabled={readingHistory || sending || !state.runtime?.available} onClick={() => void send()}>{sending ? '发送中' : '发送'}</Button>
        </div>
        <div className="composer-hint">
          <span>{readingHistory ? '已保留快速对话草稿' : '发往快速对话 · ' + state.prefs.model}</span>
          <Button size="sm" className="composer-settings" onClick={onModelSettings}>模型设置</Button>
        </div>
      </footer>
    </div>
  )
}

function ShellView({ state, onGoSettings, onVersions, autoStartRef, kernelGuide }) {
  const web = state.status?.web
  const ready = Boolean(web?.running && web?.readyUrl)
  const [pending, setPending] = useState('')
  const run = async (action, operation) => {
    if (pending) return
    setPending(action)
    try { await operation() } catch (error) { window.DshApi.notice(errorText(error), 'error') } finally { setPending('') }
  }

  useEffect(() => {
    if (!state.ready || !autoStartRef.current) return
    autoStartRef.current = false
    // 仅自动启动现有内核。版本列表和安装流程必须由用户打开。
    if (kernelGuide) return
    if (state.runtime?.available) void run('start', () => window.DshState.ensureWeb())
  }, [state.ready, kernelGuide]) // eslint-disable-line react-hooks/exhaustive-deps

  const error = web?.lastError || state.webTail || state.statusError
  const missing = state.ready && !state.runtime?.available && !web?.running
  // 首次打开时 source=none 表示尚未安装，只在真正的检测错误时展示诊断。
  const detectionError = state.runtime?.source === 'none' ? '' : state.runtime?.error
  const startWorkspace = () => error
    ? run('restart', window.DshState.restartWeb)
    : run('start', window.DshState.ensureWeb)
  const booting = Boolean(state.webBooting || pending === 'start' || pending === 'restart')
  return (
    <div className="dsh-shell dsh-enter">
      <header className="shellbar">
        <span className={`dot${ready ? ' dot-ok' : booting ? ' dot-run' : error ? ' dot-err' : ''}`} />
        <span className="port" role="status">{!state.ready ? '检测中' : web?.running ? (web?.profile || '运行中') : booting ? '启动中' : missing ? '待选择内核' : '已停止'}</span>
        <span className="sep" />
        {state.ready && !missing && <button
          className="icon-btn" title={web?.running ? '停止服务' : '启动服务'} aria-label={web?.running ? '停止服务' : '启动服务'} disabled={Boolean(pending)}
          onClick={() => void run(web?.running ? 'stop' : 'start', () => web?.running ? window.DshState.stopWeb() : window.DshState.ensureWeb())}
        ><IconPower /></button>}
        <Button size="sm" onClick={() => onGoSettings()}>管理中心</Button>
        {state.ready && !missing && <MoreMenu label="更多" ariaLabel="服务更多操作" items={[
          { key: 'restart', label: '重启服务', disabled: Boolean(pending), onSelect: () => void run('restart', () => window.DshState.restartWeb()) },
          { key: 'browser', label: '在浏览器打开', disabled: !ready, onSelect: () => void window.DshApi.openExternal(web.readyUrl) },
        ]} />}
      </header>
      {ready ? <iframe className="web-frame" title="DeepSeek Harness Web UI" src={web.readyUrl} allow="clipboard-read; clipboard-write" /> : (
        <main className="guide">
          {!state.ready || booting ? (
            <div className="pk-loading-state" role="status">{booting ? '正在启动 DSH…' : '正在检测 DSH 内核…'}</div>
          ) : (
            <KernelWelcome
              busy={Boolean(pending)} version={state.runtime?.version} profile={state.prefs.webProfile}
              error={missing ? detectionError : error}
              onVersions={state.runtime?.available ? () => onGoSettings('versions') : onVersions}
              onSettings={onGoSettings} onRefresh={() => void run('detect', () => window.DshState.detect())}
              onStart={state.runtime?.available ? startWorkspace : undefined}
            />
          )}
        </main>
      )}
    </div>
  )
}

export function App({ activation }) {
  const initialCode = activation?.code ?? api.getEnterCode?.()
  const [route, setRoute] = useState(initialCode === 'manage' ? 'settings' : 'main')
  const [mode, setMode] = useState(api.getLaunchMode?.() || 'shell')
  const [kernelGuide, setKernelGuide] = useState(false)
  const [initialForm, setInitialForm] = useState('launch')
  const draftRef = useRef('')
  const scrollPositions = useRef(new Map())
  const [sending, setSending] = useState(false)
  const mainMode = useRef(mode)
  mainMode.current = mode
  const setupOpen = useRef(kernelGuide)
  setupOpen.current = kernelGuide
  const [, setRevision] = useState(0)
  const kitRef = useRef(null)
  const routeRef = useRef(route)
  const autoStartRef = useRef(initialCode !== 'manage')
  const inputSendingRef = useRef(false)
  routeRef.current = route
  const state = window.DshState.state

  useEffect(() => {
    if (activation?.mode) setMode(activation.mode)
    if (activation?.code === 'manage') {
      setInitialForm('launch')
      setKernelGuide(false)
      autoStartRef.current = false
      setRoute('settings')
    } else if (activation?.code === 'cockpit' || activation?.code === 'tray.card') {
      if (routeRef.current !== 'main') autoStartRef.current = true
      setKernelGuide(false)
      setRoute('main')
    }
  }, [activation])

  const sendComposer = useCallback(async (input) => {
    const text = input?.value?.trim()
    const canSend = () => {
      const current = window.DshState.state
      return routeRef.current === 'main' && mainMode.current === 'quick' && !setupOpen.current && current.runtime?.available
        && (!current.currentSessionId || current.currentSessionId === current.prefs.quickSessionId)
    }
    if (!text || inputSendingRef.current || !canSend()) return
    inputSendingRef.current = true
    setSending(true)
    try {
      if (!await window.DshState.sendPrompt(text, canSend)) return
      if (draftRef.current.trim() === text) {
        draftRef.current = ''
        const activeInput = document.getElementById('composer-input')
        if (activeInput) {
          activeInput.value = ''
          activeInput.style.height = 'auto'
        }
      }
    } catch (error) {
      window.DshApi.notice(`发送失败：${errorText(error)}`, 'error')
    } finally {
      inputSendingRef.current = false
      setSending(false)
    }
  }, [])

  useEffect(() => {
    const kit = window.PluginKit.create({
      title: 'DSH 驾驶舱',
      quickPlaceholder: '快速对话',
      height: 560,
      onQuery: (value) => {
        const input = document.getElementById('composer-input')
        const current = window.DshState.state
        if (input && !setupOpen.current && (!current.currentSessionId || current.currentSessionId === current.prefs.quickSessionId)) {
          input.value = String(value ?? '').slice(0, 4000)
          input.dispatchEvent(new Event('input', { bubbles: true }))
          if (value) input.focus()
        }
      },
      onAction: (action) => {
        if (action === 'submit' && routeRef.current === 'main') void sendComposer(document.getElementById('composer-input'))
      }
    })
    kitRef.current = kit
    const disposers = [window.DshState.subscribe(() => setRevision((revision) => revision + 1))]
    const offMode = api.onModeChange?.((next) => setMode(next))
    if (offMode) disposers.push(offMode)
    const offClose = api.onBeforeClose?.(() => window.DshState.stopPolling())
    if (offClose) disposers.push(offClose)
    let disposed = false
    void window.DshState.boot().then(async () => {
      if (disposed) return
      window.DshState.startPolling()
      if (state.runtime?.available && routeRef.current === 'main' && api.getLaunchMode?.() === 'quick') {
        void window.DshState.ensureSdk().catch((error) => window.DshApi.notice(errorText(error), 'error'))
      }
    }).catch((error) => window.DshApi.notice(errorText(error), 'error'))
    return () => {
      disposed = true
      disposers.forEach((dispose) => dispose?.())
      window.DshState.stopPolling()
      kit.destroy?.()
    }
  }, [sendComposer])

  const goSettings = (form = 'launch') => {
    autoStartRef.current = false
    setInitialForm(form)
    setRoute('settings')
  }
  const closeKernelGuide = () => {
    setKernelGuide(false)
    autoStartRef.current = false
    void Promise.allSettled([window.DshState.detect(), window.DshState.refreshStatus()])
  }
  const goVersions = () => {
    autoStartRef.current = false
    setKernelGuide(true)
  }
  const overlay = kernelGuide && route === 'main' ? <KernelSetupDialog state={state} onClose={closeKernelGuide} /> : null
  if (route === 'settings') return <SettingsView state={state} initialForm={initialForm} quick={mode === 'quick'} onBack={() => setRoute('main')} />
  if (mode === 'quick') return (
    <>
      {overlay}
      <CockpitView
        state={state} draftRef={draftRef} scrollPositions={scrollPositions} sending={sending} onGoSettings={goSettings} onModelSettings={() => goSettings('model')} onVersions={goVersions}
        onGoShell={() => void Promise.resolve(api.ui.openInShell()).catch((error) => window.DshApi.notice(errorText(error), 'error'))}
        onNewSession={() => void window.DshState.newQuickSession().catch((error) => window.DshApi.notice(errorText(error), 'error'))}
        onPickSession={(sessionId) => void window.DshState.loadSession(sessionId)}
        onReturn={() => {
          const current = window.DshState.state.prefs.quickSessionId
          void (current ? window.DshState.loadSession(current) : window.DshState.newQuickSession())
            .catch(error => window.DshApi.notice(errorText(error), 'error'))
        }}
        onSend={sendComposer}
      />
    </>
  )
  return (
    <>
      {overlay}
      <ShellView state={state} onGoSettings={goSettings} onVersions={goVersions} autoStartRef={autoStartRef} kernelGuide={kernelGuide} />
    </>
  )
}

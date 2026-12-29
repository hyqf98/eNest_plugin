/**
 * 取色器主界面 —— 单页：当前色大色块 + 吸管取色 + RGB/HSL 数值行。
 * 吸管在桌面任意位置取色：主页面截当前显示器全屏图，交给全屏透明覆盖层
 * （assets/vendor/color-picker/picker.html）实时放大取点，确认后回传 HEX/RGB。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

const math = globalThis.ColorMath
const host = window.enest || window.zapi

/** 全屏截图 dataUrl 经 auxiliary.open 初始数据传给覆盖层；宿主单条初始数据上限 32 MB，留出余量。 */
const MAX_TRANSFER = 30 * 1024 * 1024
/** 覆盖层入口：public/assets/vendor 构建后进入 dist/assets/vendor。 */
const PICKER_ENTRY = 'assets/vendor/color-picker/picker.html'
const HISTORY_KEY = 'color-picker.history.v1'

export function App() {
  const supportsCapture = Boolean(host?.screen?.capture && host?.auxiliary?.open && host?.auxiliary?.send)
  const [format, setFormat] = useState('hex')
  const kitRef = useRef(null)
  const pickRef = useRef(null)
  const [currentColor, setCurrentColor] = useState(() => math.parse('#447766'))
  const quickValue = useRef('')
  const formatRef = useRef(format)
  formatRef.current = format
  const clearDialog = useRef(null)
  const historyQueue = useRef(Promise.resolve([]))
  const [colorInput, setColorInput] = useState('#447766')
  const [inputError, setInputError] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [picking, setPicking] = useState(false)

  const status = useCallback((text) => setStatusText(text), [])
  const [history, setHistory] = useState([])
  useEffect(() => {
    historyQueue.current = Promise.resolve(host?.storage?.get?.(HISTORY_KEY)).then(list => (
      Array.isArray(list) ? list.filter(item => item && typeof item.hex === 'string' && math.parse(item.hex)).slice(0, 8) : []
    ))
    void historyQueue.current.then(setHistory).catch(() => {})
  }, [])
  /** 最近复制成功的色值键：hex / rgb / hsl，驱动对应控件的行内反馈。 */
  const [copiedKey, setCopiedKey] = useState('')
  const copiedTimer = useRef(0)
  const flashCopied = useCallback((key, text) => {
    setCopiedKey(key)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopiedKey(''), 1400)
    status(text)
  }, [status])
  const fail = useCallback((error) => {
    const text = String(error?.message || error)
    setStatusText(text)
    kitRef.current?.toast(text, 'error')
  }, [])
  const run = useCallback((fn) => Promise.resolve().then(fn).catch(fail), [fail])

  /** 历史操作按顺序提交，读取失败时避免覆盖旧记录。 */
  const changeHistory = useCallback(update => {
    let previous = []
    const pending = historyQueue.current.then(async rows => {
      previous = rows
      const next = update(rows)
      if (!host?.storage?.commit) throw new Error('无法保存最近取色')
      await host.storage.commit([{ op: 'set', key: HISTORY_KEY, value: next }])
      setHistory(next)
      return next
    })
    historyQueue.current = pending.catch(async () => {
      const stored = await host?.storage?.get?.(HISTORY_KEY)
      return Array.isArray(stored) ? stored : previous
    })
    void historyQueue.current.catch(() => {})
    return pending
  }, [])

  /** 统一入口：更新当前色并同步输入框。 */
  /** record：是否写入历史。取色与回车确认要记；逐字符输入和历史回点不记，避免刷屏与自循环。 */
  const setCurrent = useCallback((color, record = false) => {
    const normalized = math.normalized(color)
    setCurrentColor(normalized)
    setColorInput(math.hex(normalized))
    setInputError(false)
    if (record) {
      const hex = math.hex(normalized)
      void run(() => changeHistory(rows => [{ hex, rgb: math.rgb(normalized), hsl: math.hsl(normalized) },
        ...rows.filter(item => item.hex !== hex)].slice(0, 8)))
    }
  }, [changeHistory, run])

  /** 复制并回显；取色后自动复制依赖此函数。 */
  const copyText = useCallback(async (text, key, label) => {
    // 宿主桥不弹全局 toast，行内反馈已经说明结果；没有宿主桥时退回 kit.copy，它自带提示。
    if (host?.clipboard?.writeText) {
      if (await host.clipboard.writeText(text) === false) throw new Error('复制失败，请重试')
    }
    else await kitRef.current.copy(text)
    flashCopied(key, `已复制 ${label}`)
  }, [flashCopied])

  function openSettings(event) {
    const options = ['hex', 'rgb', 'hsl'].map(key => [key, '吸管取色后复制 ' + key.toUpperCase(), { checked: format === key }])
    window.PluginKit.openMenu(event.currentTarget, options, key => {
      formatRef.current = key
      setFormat(key)
      void kitRef.current.setPref('copyFormat', key)
    }, { align: 'end', ariaLabel: '吸管取色后自动复制' })
  }

  useEffect(() => () => clearTimeout(copiedTimer.current), [])
  async function clearHistory() {
    if (clearing) return
    setClearing(true)
    try {
      await changeHistory(() => [])
      clearDialog.current?.close()
      status('已清空最近取色')
    } catch (error) { fail(error) }
    finally { setClearing(false) }
  }
  const applyHistory = useCallback((item) => {
    const color = math.parse(item.hex)
    if (!color) return
    setCurrent(color)
    status(`已切换到 ${item.hex}`)
  }, [setCurrent, status])

  // ---------- 吸管取色 ----------
  const finishPick = useCallback(async (session, closeWindow = true) => {
    if (!session) return
    if (pickRef.current === session) {
      pickRef.current = null
      setPicking(false)
    }
    session.ready?.(false)
    const windowId = session.windowId
    session.windowId = null
    if (closeWindow && windowId) await host.auxiliary.close(windowId).catch(() => {})
  }, [])

  const startPick = useCallback(async (request) => {
    if (!host?.screen?.capture || !host?.auxiliary?.open || !host.auxiliary.send) throw new Error('吸管取色需在 eNest 中使用')
    request?.signal.throwIfAborted()
    if (pickRef.current) return
    const session = { windowId: null, ready: null }
    const check = () => {
      request?.signal.throwIfAborted()
      if (pickRef.current !== session) throw new Error('已退出取色')
    }
    pickRef.current = session
    setPicking(true)
    status('正在取屏幕…')
    const offCancel = request?.onCancel(() => {
      if (pickRef.current === session) status('已退出取色')
      void finishPick(session)
    })
    try {
      const displayId = request?.shortcutDisplayId
      if (request && !Number.isSafeInteger(displayId)) throw new Error('无法确认快捷键所在屏幕，请重新取色')
      if (!request) await host.ui.dismissQuick()
      check()
      const shot = displayId === undefined ? await host.screen.capture() : await host.screen.capture({ displayId })
      check()
      const dataUrl = String(shot?.dataUrl || '')
      if (!dataUrl) throw new Error('屏幕截图不可用')
      if (displayId !== undefined && shot.displayId !== undefined && shot.displayId !== displayId) throw new Error('显示器已变化，请重新取色')
      // 原分辨率直接传：实测 2560×1440 约 4 MB，5K 满屏噪点约 26 MB，均在 32 MB 初始上限内。
      if (dataUrl.length > MAX_TRANSFER) throw new Error('当前显示器分辨率过高，截图超出覆盖层传输上限')
      const { windowId } = await host.auxiliary.open({
        entry: PICKER_ENTRY,
        placement: 'display',
        displayId: shot.displayId ?? displayId,
        visible: false,
        focus: false,
        transparent: true,
        alwaysOnTop: true,
        interaction: 'capture',
        data: { dataUrl, width: shot.width, height: shot.height, displayId: shot.displayId ?? displayId }
      })
      session.windowId = windowId
      check()
      const ready = new Promise(resolve => { session.ready = resolve })
      const timer = setTimeout(() => session.ready(false), 8000)
      try {
        await host.auxiliary.send(windowId, { type: 'attached' })
        if (!await ready) throw new Error('取色底图未能加载，请重新取色')
      } finally {
        clearTimeout(timer)
        session.ready = null
      }
      check()
      await host.auxiliary.send(windowId, { type: 'present' }, { visible: true, focus: false })
      request?.signal.throwIfAborted()
      if (pickRef.current === session) status('移动鼠标取色，点击确认，右键取消')
    } catch (error) {
      const active = pickRef.current === session
      await finishPick(session)
      if (active) throw error
    } finally {
      offCancel?.()
    }
  }, [finishPick, status])

  // 覆盖层消息：确认取色后写回当前色并自动复制；关闭（含 Esc）复位状态。
  useEffect(() => {
    if (!host?.on) return undefined
    const onMessage = (event) => {
      const session = pickRef.current
      if (!session?.windowId || event?.windowId !== session.windowId) return
      const message = event?.data
      if (message?.type === 'ready') { session.ready?.(true); return }
      if (message?.type !== 'picked') return
      const color = math.parse(message.hex)
      if (!color) return
      void finishPick(session)
      setCurrent(color, true)
      status(`已取色 ${math.hex(color)}`)
      const selectedFormat = formatRef.current
      const value = math[selectedFormat](color)
      void run(() => copyText(value, selectedFormat, value))
    }
    const onClosed = (event) => {
      const session = pickRef.current
      if (!session?.windowId || event?.windowId !== session.windowId) return
      void finishPick(session, false)
      status('已退出取色')
    }
    host.on('auxiliary.message', onMessage)
    host.on('auxiliary.closed', onClosed)
    const offClose = host.onBeforeClose?.(() => finishPick(pickRef.current))
    return () => {
      host.off?.('auxiliary.message', onMessage)
      host.off?.('auxiliary.closed', onClosed)
      offClose?.()
      void finishPick(pickRef.current)
    }
  }, [copyText, finishPick, run, setCurrent, status])

  useEffect(() => {
    if (!host?.launch?.registerHandlers) return
    void host.launch.registerHandlers({
      async command(request) {
        if (request.reason !== 'shortcut' || request.code !== 'main') throw new Error('请通过取色快捷键启动吸管')
        await startPick(request)
        return { type: 'done' }
      }
    }).catch(fail)
  }, [fail, startPick])

  const previewInput = useCallback(raw => {
    setColorInput(raw)
    const color = math.parse(raw)
    setInputError(false)
    if (color) setCurrentColor(color)
  }, [])

  const submitInput = useCallback(raw => {
    const color = math.parse(raw)
    if (!color) { setInputError(true); return }
    setCurrent(color, true)
    const hex = math.hex(color)
    void run(() => copyText(hex, 'hex', hex))
  }, [copyText, run, setCurrent])

  useEffect(() => {
    const kit = PluginKit.create({
      title: '取色器', prefs: true, prefsKey: 'color-picker.settings.v1', defaults: { copyFormat: 'hex' }, height: 320,
      quickPlaceholder: '输入色值，回车复制十六进制色值',
      onQuery: value => { quickValue.current = value; previewInput(value) },
      onAction: action => { if (action === 'submit') submitInput(quickValue.current) },
    })
    kitRef.current = kit
    let mode = kit.mode
    const offMode = kit.onMode(next => {
      if (next === mode) return
      mode = next
      if (pickRef.current) {
        void finishPick(pickRef.current)
        status('已退出取色')
      }
    })
    void kit.ready.then(values => {
      if (['hex', 'rgb', 'hsl'].includes(values?.copyFormat)) setFormat(values.copyFormat)
    })
    return () => { offMode(); kit.destroy?.() }
  }, [finishPick, previewInput, status, submitInput])

  return (
    <main className="color-app">
      <header className="cp-toolbar">
        <h1>当前色</h1>
        <div className="cp-actions">
          {supportsCapture && <button id="capture" type="button" className="eyedropper pk-btn primary"
            onClick={() => {
              if (pickRef.current) { void finishPick(pickRef.current); status('已退出取色') }
              else void run(() => startPick())
            }}>{picking ? '取消' : '屏幕取色'}</button>}
          <button type="button" className="pk-btn" aria-haspopup="menu" aria-expanded={false} aria-label="取色设置" onClick={openSettings}>设置</button>
        </div>
      </header>
      <div id="swatch" className="swatch" role="img" aria-label={'当前色样 ' + math.hex(currentColor)}>
        <span className="swatch-fill" style={{ backgroundColor: math.rgb(currentColor) }} />
      </div>
      <div className="values" role="group" aria-label="颜色数值">
        {['hex', 'rgb', 'hsl'].map(key => {
          const value = math[key](currentColor)
          return <div className="value" key={key}>
            <span>{key.toUpperCase()}</span><code className="pk-mono">{value}</code>
            <button type="button" className="pk-btn" aria-label={'复制 ' + key.toUpperCase()}
              onClick={() => void run(() => copyText(value, key, value))}>{copiedKey === key ? '已复制' : '复制'}</button>
          </div>
        })}
      </div>
      <label className="color-field">
        <span>输入色值</span>
        <input id="color-input" value={colorInput} spellCheck={false} autoComplete="off"
          placeholder="HEX、RGB(A) 或 HSL(A)" aria-invalid={inputError || undefined} aria-describedby="status"
          onChange={event => previewInput(event.target.value)} onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return
            event.preventDefault()
            submitInput(event.currentTarget.value)
          }} />
      </label>

      <section className="cp-ramp" aria-label="同色系深浅变化">
        {[0.8, 0.6, 0.4, 0.2, 0, -0.2, -0.4, -0.6, -0.8].map(amount => {
          const mix = channel => channel + ((amount > 0 ? 255 : 0) - channel) * Math.abs(amount)
          const { r, g, b, a } = currentColor
          const shade = math.normalized({ r: mix(r), g: mix(g), b: mix(b), a })
          const hex = math.hex(shade)
          return <button key={amount} type="button" title={hex} aria-label={'使用 ' + hex} aria-pressed={amount === 0}
            style={{ backgroundColor: math.rgb(shade) }} onClick={() => setCurrent(shade)} />
        })}
      </section>

      {history.length > 0 && (
        <section className="cp-history" aria-label="最近取色">
          <div className="cp-history-head">
            <span>最近取色</span>
            <button type="button" className="pk-btn pk-btn-sm pk-btn-danger" onClick={() => clearDialog.current?.showModal()}>清空</button>
          </div>
          <div className="cp-history-list">
            {history.map(item => (
              <button key={item.hex} type="button" className="cp-history-item"
                style={{ '--swatch': item.rgb }}
                onClick={() => applyHistory(item)} aria-label={`使用 ${item.hex}`}
                title={item.hex}>
                <span className="cp-history-chip" />
                <code className="pk-mono">{item.hex}</code>
              </button>
            ))}
          </div>
        </section>
      )}

      <footer id="status" role="status" className={statusText ? '' : 'is-hint'}>
        {inputError ? '请输入完整色值，例如 #447766' : statusText || '回车复制十六进制色值'}
      </footer>
      <dialog ref={clearDialog} className="cp-confirm" aria-labelledby="cp-confirm-title" onCancel={event => { if (clearing) event.preventDefault() }}>
        <h2 id="cp-confirm-title">清空最近取色</h2>
        <p>将移除 {history.length} 条取色记录。</p>
        <div>
          <button type="button" className="pk-btn" autoFocus disabled={clearing} onClick={() => clearDialog.current?.close()}>取消</button>
          <button type="button" className="pk-btn pk-btn-danger" disabled={clearing} onClick={() => void clearHistory()}>{clearing ? '清空中…' : '清空'}</button>
        </div>
      </dialog>
    </main>
  )
}

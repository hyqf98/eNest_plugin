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

export function App() {
  const kitRef = useRef(null)
  const pickRef = useRef(null)
  const [currentColor, setCurrentColor] = useState(() => math.parse('#447766'))
  const colorRef = useRef(currentColor)
  colorRef.current = currentColor
  const [colorInput, setColorInput] = useState('#447766')
  const [inputError, setInputError] = useState(false)
  const [statusText, setStatusText] = useState('输入色值，或点「吸管取色」')
  const [picking, setPicking] = useState(false)

  const status = useCallback((text) => setStatusText(text), [])
  const fail = useCallback((error) => {
    const text = String(error?.message || error)
    setStatusText(text)
    kitRef.current?.toast(text, 'error')
  }, [])
  const run = useCallback((fn) => Promise.resolve().then(fn).catch(fail), [fail])

  /** 统一入口：更新当前色并同步输入框。 */
  const setCurrent = useCallback((color) => {
    const normalized = math.normalized(color)
    setCurrentColor(normalized)
    setColorInput(math.hex(normalized))
    setInputError(false)
  }, [])

  /** 复制并回显；取色后自动复制依赖此函数。 */
  const copyText = useCallback(async (text, label) => {
    await kitRef.current.copy(text)
    status(`已复制 ${label}`)
  }, [status])

  const copyHex = useCallback(() => void run(() => {
    const value = math.hex(colorRef.current)
    return copyText(value, value)
  }), [copyText, run])
  const copyRgb = useCallback(() => void run(() => copyText(math.rgb(currentColor), math.rgb(currentColor))), [copyText, currentColor, run])
  const copyHsl = useCallback(() => void run(() => copyText(math.hsl(currentColor), math.hsl(currentColor))), [copyText, currentColor, run])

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
      if (pickRef.current === session) status('未能启动取色，请重试')
      await finishPick(session)
      throw error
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
      setCurrent(color)
      status(`已取色 ${math.hex(color)}`)
      void run(() => copyText(math.hex(color), math.hex(color)))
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

  // ---------- 手动输入 ----------
  const onInputChange = (event) => {
    const value = event.target.value
    setColorInput(value)
    const color = math.parse(value)
    setInputError(!color)
    if (color) setCurrentColor(color)
  }
  const onInputKeyDown = (event) => {
    if (event.key !== 'Enter' || event.isComposing) return
    const color = math.parse(event.currentTarget.value)
    if (color) void run(() => copyText(math.hex(color), math.hex(color)))
  }

  // ---------- Quick 输入联动：键入色值即预览，回车复制 ----------
  useEffect(() => {
    const kit = PluginKit.create({
      title: '取色器',
      height: 320,
      quickPlaceholder: '输入 HEX、RGB 或 HSL…',
      onQuery: (value) => {
        const color = math.parse(value)
        if (color) setCurrent(color)
      },
      onAction: (action) => {
        if ((typeof action === 'string' ? action : action?.action) === 'submit') copyHex()
      }
    })
    kitRef.current = kit
    // 切换主窗 / Quick 时不保留取色中的状态：覆盖层属于上一种挂载，退出即关。
    kit.onMode(() => { void finishPick(pickRef.current) })
    void kit.ready
    return () => kit.destroy?.()
  }, [copyHex, finishPick, setCurrent])

  return (
    <main className="color-app">
      <button id="swatch" className="swatch"
        onClick={copyHex} aria-label={`复制 ${math.hex(currentColor)}`}>
        <span className="swatch-fill" style={{ backgroundColor: math.rgb(currentColor) }}></span>
        <span className="swatch-chip pk-mono">{math.hex(currentColor)}</span>
      </button>

      <button id="capture" className="eyedropper pk-btn primary" onClick={() => void run(() => startPick())} disabled={picking}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M4 20l3.2-.7 9.4-9.4-2.5-2.5-9.4 9.4L4 20z" strokeLinejoin="round" />
          <path d="M14.1 5.6l1.7-1.7a2 2 0 0 1 2.8 0l1.5 1.5a2 2 0 0 1 0 2.8l-1.7 1.7" strokeLinecap="round" />
        </svg>
        {picking ? '取色中…' : '吸管取色'}
      </button>

      <div className="values" role="group" aria-label="点击复制颜色数值">
        <button className="value" onClick={copyRgb}><span>RGB</span><code className="pk-mono">{math.rgb(currentColor)}</code></button>
        <button className="value" onClick={copyHsl}><span>HSL</span><code className="pk-mono">{math.hsl(currentColor)}</code></button>
      </div>

      <input id="color-input" value={colorInput} spellCheck={false} autoComplete="off"
        placeholder="HEX、RGB(A) 或 HSL(A)" aria-invalid={inputError ? 'true' : undefined}
        aria-label="输入色值" onChange={onInputChange} onKeyDown={onInputKeyDown} />

      <footer id="status" role="status">{statusText}</footer>
    </main>
  )
}

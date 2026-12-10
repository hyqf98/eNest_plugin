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
  /** 取色会话：覆盖层窗口 id 与「已结束」标记；open() 返回前就可能收到确认消息。 */
  const pickRef = useRef({ windowId: null, done: false })
  const [currentColor, setCurrentColor] = useState(() => math.parse('#447766'))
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

  const copyHex = useCallback(() => void run(() => copyText(math.hex(currentColor), math.hex(currentColor))), [copyText, currentColor, run])
  const copyRgb = useCallback(() => void run(() => copyText(math.rgb(currentColor), math.rgb(currentColor))), [copyText, currentColor, run])
  const copyHsl = useCallback(() => void run(() => copyText(math.hsl(currentColor), math.hsl(currentColor))), [copyText, currentColor, run])

  // ---------- 吸管取色 ----------
  const startPick = useCallback(() => void run(async () => {
    if (!host?.screen?.capture || !host?.auxiliary?.open) throw new Error('吸管取色需在 eNest 中使用')
    if (pickRef.current.windowId) return
    pickRef.current = { windowId: null, done: false }
    setPicking(true)
    status('正在取屏幕…')
    try {
      const shot = await host.screen.capture()
      const dataUrl = String(shot?.dataUrl || '')
      if (!dataUrl) throw new Error('屏幕截图不可用')
      // 原分辨率直接传：实测 2560×1440 约 4 MB，5K 满屏噪点约 26 MB，均在 32 MB 初始上限内。
      if (dataUrl.length > MAX_TRANSFER) throw new Error('当前显示器分辨率过高，截图超出覆盖层传输上限')
      const { windowId } = await host.auxiliary.open({
        entry: PICKER_ENTRY,
        placement: 'display',
        displayId: shot.displayId,
        transparent: true,
        alwaysOnTop: true,
        interaction: 'capture',
        data: { dataUrl, width: shot.width, height: shot.height, displayId: shot.displayId }
      })
      pickRef.current.windowId = windowId
      // 用户在窗口创建期间就已确认取色：这里补一次关闭，避免留下已无用的覆盖层。
      if (pickRef.current.done) void host.auxiliary.close(windowId).catch(() => {})
      else status('移动鼠标取色，点击确认，Esc 取消')
    } catch (error) {
      pickRef.current = { windowId: null, done: true }
      setPicking(false)
      throw error
    }
  }), [run, status])

  // 覆盖层消息：确认取色后写回当前色并自动复制；关闭（含 Esc）复位状态。
  // auxiliary 事件只发给本插件的页面，取色期间收到的 auxiliary 消息都来自我们自己的覆盖层，
  // 所以不比对 windowId——覆盖层可能在 open() 的 await 返回前就 post 了确认消息。
  useEffect(() => {
    if (!host?.on) return undefined
    const onMessage = (event) => {
      if (pickRef.current.done) return
      const message = event?.data
      if (message?.type !== 'picked') return
      const color = math.parse(message.hex)
      if (!color) return
      pickRef.current.done = true
      const windowId = pickRef.current.windowId
      pickRef.current.windowId = null
      setPicking(false)
      if (windowId) void host.auxiliary?.close?.(windowId).catch(() => {})
      setCurrent(color)
      status(`已取色 ${math.hex(color)}`)
      void run(() => copyText(math.hex(color), math.hex(color)))
    }
    const onClosed = () => {
      if (!pickRef.current.windowId) return
      pickRef.current = { windowId: null, done: true }
      setPicking(false)
      status('已退出取色')
    }
    host.on('auxiliary.message', onMessage)
    host.on('auxiliary.closed', onClosed)
    return () => {
      host.off?.('auxiliary.message', onMessage)
      host.off?.('auxiliary.closed', onClosed)
      const windowId = pickRef.current.windowId
      pickRef.current = { windowId: null, done: true }
      if (windowId) void host.auxiliary?.close?.(windowId).catch(() => {})
    }
  }, [copyText, run, setCurrent, status])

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
    kit.onMode(() => { setPicking(false) })
    void kit.ready
    return () => kit.destroy?.()
  }, [copyHex, setCurrent])

  return (
    <main className="color-app">
      <button id="swatch" className="swatch"
        onClick={copyHex} aria-label={`复制 ${math.hex(currentColor)}`}>
        <span className="swatch-fill" style={{ backgroundColor: math.rgb(currentColor) }}></span>
        <span className="swatch-chip pk-mono">{math.hex(currentColor)}</span>
      </button>

      <button id="capture" className="eyedropper pk-btn primary" onClick={startPick} disabled={picking}>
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

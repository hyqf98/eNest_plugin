const clients = new WeakMap()
const ASSETS = 'assets/vendor/native-surfaces/'
const defer = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  void promise.catch(() => {})
  return { promise, resolve, reject }
}
const overlayBounds = ({ x: left, y: top, width, height }) => {
  const originX = Math.round(left), originY = Math.round(top)
  return {
    x: originX, y: originY,
    width: Math.max(1, Math.round(left + width) - originX),
    height: Math.max(1, Math.round(top + height) - originY)
  }
}

/** Plugin-owned presentation and recording policy; the host transports only opaque messages. */
export function createNativeSurfaces(host) {
  if (!host || typeof host !== 'object') return host
  if (clients.has(host)) return clients.get(host)
  const facade = Object.create(host), handlers = new Map(), early = new Map(), recordings = new Map(), finished = new Map()
  let opening = 0, selection = null
  const check = () => { if (!host.auxiliary?.open) throw new Error('此功能需要 eNest 0.0.1 或更新版本的辅助窗口能力') }
  const receive = event => {
    const { windowId, type } = event
    const handler = handlers.get(windowId)
    if (handler) {
      if (type === 'auxiliary.closed') handlers.delete(windowId)
      handler(event)
    } else if (opening && (early.has(windowId) || early.size < 24)) {
      const queued = early.get(windowId) || []
      if (queued.at(-1)?.type === 'auxiliary.closed') return
      if (queued.length < 4 || type === 'auxiliary.closed') queued.push(event)
      early.set(windowId, queued)
    }
  }
  host.on?.('auxiliary.message', event => receive({ ...event, type: 'auxiliary.message' }))
  host.on?.('auxiliary.closed', event => receive({ ...event, type: 'auxiliary.closed' }))
  const open = async (options, handler) => {
    check(); opening++
    try {
      const result = await host.auxiliary.open(options)
      if (handler) handlers.set(result.windowId, handler)
      const queued = early.get(result.windowId) || []
      early.delete(result.windowId)
      for (const event of queued) receive(event)
      return result.windowId
    } finally { if (!--opening) early.clear() }
  }
  const close = async id => { handlers.delete(id); try { return await host.auxiliary.close(id) } catch { return false } }
  const capture = options => host.screen.capture({ ...options, displayId: options?.displayId ?? options?.bounds?.displayId })
  const selectRegion = async () => {
    check()
    if (selection) { selection.resolve(null); if (selection.id) await close(selection.id) }
    const result = defer(), token = { ...result, id: null }
    selection = token
    // 先开采集面：选区窗口可在真实拖拽手势里拉起整屏实时流（光标闪烁等动态可见），确认时直接从视频帧裁剪。
    // screen.record 未授权或插件不可见时宿主拒绝 capture，自动降级为普通窗口 + 静态底图 + 宿主二次截屏。
    const shot = await capture()
    if (selection !== token) return null
    const openRegion = live => {
      let frame = null  // 选区窗口分块回传的视频帧：header + chunks 拼回 dataUrl
      return open({ entry: ASSETS + 'region.html', placement: 'display', displayId: shot.displayId,
        transparent: true, alwaysOnTop: true, movable: false,
        ...(live ? { capture: { displayId: shot.displayId } } : {}),
        data: { dataUrl: shot.dataUrl, width: shot.width, height: shot.height, displayId: shot.displayId } }, event => {
        const message = event.data
        if (event.type === 'auxiliary.closed' || message?.type === 'cancel') { frame = null; result.resolve(null); return }
        if (message?.type === 'confirm') {
          const b = message.bounds
          if (b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 3 && b.height > 3) result.resolve({ ...b, displayId: shot.displayId })
          return
        }
        if (message?.type === 'confirm-frame' && Number.isInteger(message.pieces) && message.pieces > 0 && message.pieces <= 64
          && message.bounds && [message.bounds.x, message.bounds.y, message.bounds.width, message.bounds.height].every(Number.isFinite)) {
          frame = { bounds: message.bounds, parts: new Array(message.pieces).fill('') }
          return
        }
        if (message?.type === 'confirm-frame-chunk' && frame && Number.isInteger(message.index) && message.index >= 0 && message.index < frame.parts.length) {
          frame.parts[message.index] = String(message.data ?? '')
          if (frame.parts.every(part => part.length > 0)) {
            const dataUrl = frame.parts.join('')
            const frameBounds = frame.bounds
            frame = null
            if (/^data:image\/png;base64,/.test(dataUrl)) {
              // WYSIWYG：选区窗口已从视频帧裁好图，直接带回，省掉宿主二次截屏。
              result.resolve({ ...frameBounds, displayId: shot.displayId, dataUrl })
            } else {
              // 帧数据异常：按普通确认走，宿主二次截屏兜底。
              result.resolve({ ...frameBounds, displayId: shot.displayId })
            }
          }
        }
      })
    }
    try {
      token.id = await openRegion(true)
    } catch (error) {
      // 采集面被拒（权限收回/隐藏激活）：降级为普通透明窗口重开，选区仍可用。
      token.id = await openRegion(false)
    }
    try {
      return await result.promise
    } finally { if (token.id) await close(token.id); if (selection === token) selection = null }
  }
  // pin.html 是旧版贴图页，仅用于认出升级前已打开的贴图，新的贴图一律使用 pin-text.html。
  const PIN_ENTRIES = [ASSETS + 'pin-text.html', ASSETS + 'pin.html']
  /** 文字层是宿主之外生成的不可信数据：只保留定位所需的有限字段，并受初始数据上限约束。 */
  const textLayer = value => {
    if (!Array.isArray(value)) return null
    const box = item => item && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(item[key])) && item.width > 0 && item.height > 0
      ? { x: item.x, y: item.y, width: item.width, height: item.height } : null
    let bytes = 0
    const lines = []
    for (const line of value.slice(0, 400)) {
      if (!Array.isArray(line)) continue
      const items = []
      for (const item of line.slice(0, 200)) {
        const rect = box(item)
        const text = typeof item?.text === 'string' ? item.text.slice(0, 500) : ''
        if (!rect || !text) continue
        bytes += text.length * 3 + 64
        if (bytes > 512 * 1024) return { lines, truncated: true }
        items.push({ text, ...rect })
      }
      if (items.length) lines.push(items)
    }
    return { lines, truncated: false }
  }
  const pin = {
    /**
     * 打开贴图。图片立即上屏；文字层可以后补：
     * `input.ocrPending` 为 true 时贴图页先显示图片与「正在识别文字…」，
     * 之后调用 `pin.setText(pinId, lines)`（识别到）或 `pin.setTextFailed(pinId)`（没识别到）。
     */
    async open(input) {
      check()
      const dataUrl = String(input?.dataUrl || '')
      if (dataUrl.length > 32 * 1024 * 1024 || !/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(dataUrl)) throw new Error('贴图仅支持不超过 32 MB 的图片')
      const width = Math.max(80, Math.min(2048, Number(input.width) || 360))
      const placed = ['x', 'y', 'width', 'height'].every(key => Number.isFinite(input?.bounds?.[key])) && input.bounds.width > 0 && input.bounds.height > 0
      const text = textLayer(input?.text)
      const bounds = placed
        ? overlayBounds(input.bounds)
        : { x: input.x, y: input.y, width, height: Math.round(width * .75) }
      // 统一使用带工具条的贴图页：没有文字层时它同样提供复制图片、标注、保存与关闭。
      const windowId = await open({ entry: ASSETS + 'pin-text.html', title: input.title || '贴图', transparent: true, alwaysOnTop: true,
        resizable: true, movable: true, bounds, displayId: input.displayId, ...(placed || input.focus === false ? { focus: false } : {}),
        ...(placed ? { placement: 'overlay' } : {}),
        data: { dataUrl, title: input.title || '贴图', ...(placed ? { placed: true } : {}), ...(text ? { text } : {}), ...(input.ocrPending ? { ocrPending: true } : {}) } },
        event => input?.onMessage?.(event))
      return { pinId: windowId }
    },
    /** 识别完成后把文字层补进已打开的贴图；找不到窗口时静默忽略（用户可能已关闭）。 */
    async setText(pinId, lines) {
      const text = textLayer(lines)
      if (!pinId || !text) return false
      try { await host.auxiliary.send(pinId, { type: 'text', lines: text.lines }); return true } catch { return false }
    },
    async setTextFailed(pinId) {
      if (!pinId) return false
      try { await host.auxiliary.send(pinId, { type: 'text-failed' }); return true } catch { return false }
    },
    async list() { check(); return (await host.auxiliary.list()).filter(value => PIN_ENTRIES.includes(value.entry)).map(value => ({ pinId: value.windowId })) },
    async close(id) { const own = await pin.list(); return own.some(value => value.pinId === id) ? close(id) : false },
    async closeAll() { const own = await pin.list(); await Promise.all(own.map(value => close(value.pinId))); return own.length }
  }
  const abortRecording = (record, error = new Error('录制已取消')) => {
    if (record.done) return record.cleanup || Promise.resolve()
    record.done = true
    record.error = error
    clearTimeout(record.timer)
    recordings.delete(record.id)
    record.ready.reject(error); record.result.reject(error)
    record.cleanup = (async () => {
      if (record.windowId) await close(record.windowId)
      if (record.streamId) { try { await host.files.stream.abort(record.streamId) } catch {} }
    })()
    return record.cleanup
  }
  const record = {
    async start(options = {}) {
      check()
      if (!host.files?.stream) throw new Error('此版本不支持有界文件流')
      if (!['list', 'get', 'remove', 'export'].every(method => typeof host.storage?.files?.[method] === 'function')) throw new Error('此版本缺少私有录制文件管理，请升级 eNest 后录制')
      if (recordings.size) throw new Error('已有录制正在进行')
      const id = crypto.randomUUID(), state = { id, ready: defer(), result: defer(), done: false, startedAt: 0, windowId: null, streamId: null, timer: null }
      recordings.set(id, state)
      state.timer = setTimeout(() => { void abortRecording(state, new Error('等待录制确认超时')) }, 120_000)
      try {
        state.streamId = (await host.files.stream.open({ extension: 'webm' })).streamId
        if (state.done) { await host.files.stream.abort(state.streamId); throw state.error || new Error('录制已取消') }
        const displayId = options.displayId ?? options.bounds?.displayId
        // selectRegion 的结果可能带选区视频帧 dataUrl（WYSIWYG 裁剪）；录屏只要几何，剥掉数据字段。
        const crop = options.bounds ? { x: options.bounds.x, y: options.bounds.y, width: options.bounds.width, height: options.bounds.height } : null
        state.windowId = await open({ entry: ASSETS + 'recorder.html', title: '开始录制', bounds: { width: 340, height: 180 }, alwaysOnTop: true,
          capture: { displayId, withAudio: options.withAudio === true }, data: { crop, withAudio: options.withAudio === true } }, event => {
          if (state.done) return
          const message = event.data
          if (event.type === 'auxiliary.closed') { void abortRecording(state, new Error('录制窗口已关闭')); return }
          if (message?.type === 'started') {
            if (state.startedAt) return
            state.startedAt = Date.now(); clearTimeout(state.timer)
            state.ready.resolve()
            void host.auxiliary.send(event.windowId, { type: 'ack-start' }, { visible: false }).catch(error => abortRecording(state, error))
          } else if (message?.type === 'chunk') {
            void host.files.stream.write(state.streamId, message.sequence, message.bytes).then(() => {
              if (!state.done) return host.auxiliary.send(event.windowId, { type: 'ack', sequence: message.sequence })
            }).catch(error => abortRecording(state, error))
          } else if (message?.type === 'stopped') {
            const stoppedAt = Date.now()
            void host.files.stream.finish(state.streamId).then(async result => {
              if (state.done) return
              state.done = true; clearTimeout(state.timer); recordings.delete(id)
              const saved = { id: result.id, path: result.path, size: result.size, durationMs: Math.max(0, stoppedAt - state.startedAt) }
              if (!state.stopping) {
                finished.set(id, saved)
                while (finished.size > 8) finished.delete(finished.keys().next().value)
              }
              state.result.resolve(saved)
              if (state.windowId) await close(state.windowId)
            }).catch(error => abortRecording(state, error))
          } else if (message?.type === 'failed' || message?.type === 'cancel') void abortRecording(state, new Error(String(message.message || '录制已取消')))
        })
        if (state.done) { await close(state.windowId); throw state.error || new Error('录制已取消') }
        await state.ready.promise
        return { sessionId: id }
      } catch (error) { await abortRecording(state, error); throw error }
    },
    async stop(id) {
      if (finished.has(id)) { const saved = finished.get(id); finished.delete(id); return saved }
      const state = recordings.get(id)
      if (!state || !state.startedAt) throw new Error('录制会话不可用')
      if (!state.stopping) {
        state.stopping = true
        state.timer = setTimeout(() => { void abortRecording(state, new Error('录制收尾超时')) }, 10_000)
        try { await host.auxiliary.send(state.windowId, { type: 'stop' }) }
        catch (error) { await abortRecording(state, error); throw error }
      }
      return state.result.promise
    },
    async cancel(id) { const state = recordings.get(id); if (!state) return false; await abortRecording(state); return true }
  }
  Object.defineProperties(facade, { pin: { value: pin }, screen: { value: { ...host.screen, capture, selectRegion, record } } })
  clients.set(host, facade)
  return facade
}

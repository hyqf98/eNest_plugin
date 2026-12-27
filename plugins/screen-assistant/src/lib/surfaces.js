/** 插件自有辅助窗口：选区、范围框、录制/长截图控制条。 */
import { host } from './env.js'
import { loadImageElement } from './blobs.js'
import { base64ToBytes, StreamSink } from './files.js'

const handlers = new Map()
let installed = false

function ensureEvents() {
  if (installed) return
  installed = true
  host.on?.('auxiliary.message', event => {
    if (!event?.windowId) return
    handlers.get(event.windowId)?.(event.data)
  })
  host.on?.('auxiliary.closed', event => {
    if (!event?.windowId) return
    const handler = handlers.get(event.windowId)
    handlers.delete(event.windowId)
    handler?.({ __closed: true })
  })
}

function attach(windowId, handler) {
  ensureEvents()
  handlers.set(windowId, handler)
  return () => handlers.delete(windowId)
}

export async function send(windowId, data, options) {
  if (!windowId) return false
  try {
    const result = options
      ? await host.auxiliary.send(windowId, data, options)
      : await host.auxiliary.send(windowId, data)
    return result !== false
  } catch { return false }
}

export async function closeWindow(windowId) {
  handlers.delete(windowId)
  if (!windowId) return false
  return host.auxiliary.close(windowId).catch(() => false)
}

export async function loadDisplays() {
  return host.screen.displays()
}

export async function captureDisplay({ displayId, bounds } = {}) {
  return host.screen.capture({ ...(displayId != null ? { displayId } : {}), ...(bounds ? { bounds } : {}) })
}

/**
 * 选区吸附候选：目标屏上各窗口的可见矩形（相对屏左上角 DIP），按叠放顺序从前到后返回。
 * 老宿主没有这个方法、或平台不支持枚举时都当没有候选，选区退回手动框选。
 */
export async function loadWindowCandidates(displayId) {
  if (typeof host.screen?.windows !== 'function') return []
  try {
    const list = await host.screen.windows(displayId)
    return Array.isArray(list) ? list : []
  } catch { return [] }
}

export function physicalDisplayBounds(display) {
  const scale = Number(display?.scaleFactor) || 1
  return {
    x: 0,
    y: 0,
    width: Math.max(1, Math.round((display?.bounds?.width || 0) * scale)),
    height: Math.max(1, Math.round((display?.bounds?.height || 0) * scale))
  }
}

/** 把显示器内的设备像素矩形换算为桌面全局 DIP 矩形，供贴图窗口回到截图原位置。 */
export function toDesktopBounds(bounds, display) {
  const scale = Number(display?.scaleFactor) || 1
  return {
    x: (display?.bounds?.x || 0) + bounds.x / scale,
    y: (display?.bounds?.y || 0) + bounds.y / scale,
    width: bounds.width / scale,
    height: bounds.height / scale
  }
}

/** 控制条位置：优先选区右下外侧，放不下再依次上方/右侧/左侧，最后才重叠。 */
export function barPosition(display, bounds) {
  const area = display.workArea || display.bounds
  const pixels = physicalDisplayBounds(display)
  const logical = display.bounds
  const left = logical.x + bounds.x * logical.width / pixels.width
  const top = logical.y + bounds.y * logical.height / pixels.height
  const right = logical.x + (bounds.x + bounds.width) * logical.width / pixels.width
  const bottom = logical.y + (bounds.y + bounds.height) * logical.height / pixels.height
  const width = Math.min(344, area.width), height = Math.min(60, area.height), gap = 10
  const marginX = Math.min(6, Math.floor((area.width - width) / 2))
  const marginY = Math.min(6, Math.floor((area.height - height) / 2))
  const clampX = x => Math.max(area.x + marginX, Math.min(area.x + area.width - width - marginX, Math.round(x)))
  const clampY = y => Math.max(area.y + marginY, Math.min(area.y + area.height - height - marginY, Math.round(y)))
  const fits = ({ x, y }) => x === clampX(x) && y === clampY(y)
  const candidates = [
    { x: clampX(right - width), y: Math.ceil(bottom + gap) },
    { x: clampX(right - width), y: Math.floor(top - height - gap) },
    { x: Math.ceil(right + gap), y: clampY(bottom - height) },
    { x: Math.floor(left - width - gap), y: clampY(bottom - height) }
  ]
  const position = candidates.find(fits) || { x: clampX(right - width - gap), y: clampY(bottom - height - gap) }
  return { ...position, width, height }
}

const REGION_ACTIONS = ['image', 'longshot', 'record']
const SHOT_ACTIONS = ['pin', 'save', 'confirm']
const FRAME_INITIAL = 30 * 1024 * 1024
const FRAME_LIMIT = 224 * 1024 * 1024
const FRAME_CHUNK = 768 * 1024
const FRAME_BATCH = 8 * FRAME_CHUNK

function selectionBounds(message, pixels) {
  const { x, y, width, height } = message.bounds || {}
  if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width < 1 || height < 1
    || x + width > pixels.width || y + height > pixels.height) throw new Error('选区已失效，请重新框选')
  return { x, y, width, height }
}

/** 初始数据之外每批 6 MiB，给双向交互消息留出 8 MiB/s 配额中的余量。 */
async function sendFrameTail(windowId, png) {
  for (let offset = FRAME_INITIAL; offset < png.byteLength; offset += FRAME_CHUNK) {
    if (!handlers.has(windowId)) return
    await host.auxiliary.send(windowId, { type: 'frame-chunk', offset, data: png.slice(offset, offset + FRAME_CHUNK) })
    if (offset + FRAME_CHUNK < png.byteLength && (offset + FRAME_CHUNK - FRAME_INITIAL) % FRAME_BATCH === 0) {
      await new Promise(resolve => setTimeout(resolve, 1050))
    }
  }
  if (handlers.has(windowId)) await host.auxiliary.send(windowId, { type: 'frame-end' })
}

async function cropOriginal(still, pixels, bounds, layerUrl) {
  const left = Math.round(bounds.x * still.width / pixels.width)
  const top = Math.round(bounds.y * still.height / pixels.height)
  const width = Math.round((bounds.x + bounds.width) * still.width / pixels.width) - left
  const height = Math.round((bounds.y + bounds.height) * still.height / pixels.height) - top
  if (!width || !height) throw new Error('选区过小，请扩大范围')
  const [image, layer] = await Promise.all([loadImageElement(still.dataUrl), layerUrl && loadImageElement(layerUrl)])
  if (image.naturalWidth !== still.width || image.naturalHeight !== still.height
    || layer && (layer.naturalWidth !== width || layer.naturalHeight !== height)) throw new Error('标注与截图尺寸不匹配，请重新截图')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法合成截图，请重试')
    context.drawImage(image, left, top, width, height, 0, 0, width, height)
    if (layer) context.drawImage(layer, 0, 0)
    const dataUrl = canvas.toDataURL('image/png')
    if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('图片编码失败，请重试')
    return { width, height, dataUrl }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

export async function openRegion({ display, withAudio = false, prefer = 'image', full = false, signal, onPresented, onPin }) {
  if (!REGION_ACTIONS.includes(prefer)) throw new Error('选区动作无效')
  signal?.throwIfAborted()
  ensureEvents()
  const image = prefer === 'image'
  const recording = prefer === 'record'
  const pixels = physicalDisplayBounds(display)
  const capture = image ? captureDisplay({ displayId: display.id }) : null
  // 窗口吸附是可选项。并行查询，但选区首帧只等目标屏截图。
  const candidates = image && !full ? loadWindowCandidates(display.id) : null
  const still = await capture
  signal?.throwIfAborted()
  if (image && (!still || still.displayId !== display.id || ![still.width, still.height].every(size => Number.isSafeInteger(size) && size > 0)
    || still.width * still.height > 40_000_000 || !still.dataUrl?.startsWith('data:image/png;base64,') || still.dataUrl.length > FRAME_LIMIT)) {
    throw new Error('未取得目标屏幕的完整画面，请重新截图')
  }
  // 普通图片直接交给 img 解码。超过初始载荷时才还原 PNG 字节，避免为 Base64 的额外体积等待分片限流。
  let png = image && still.dataUrl.length > FRAME_INITIAL ? base64ToBytes(still.dataUrl).buffer : null
  const remaining = png ? Math.max(0, png.byteLength - FRAME_INITIAL) : 0
  const { windowId } = await host.auxiliary.open({
    entry: 'assets/vendor/screen-assistant/region.html',
    title: '选择区域',
    placement: 'display',
    displayId: display.id,
    transparent: true,
    visible: false,
    focus: false,
    alwaysOnTop: true,
    interaction: 'capture',
    contentProtection: true,
    data: {
      action: prefer, display,
      ...(image ? { full, width: still.width, height: still.height } : {}),
      ...(image && !png ? { bytes: still.dataUrl.length, dataUrl: still.dataUrl } : {}),
      ...(png ? { bytes: png.byteLength, png: remaining ? png.slice(0, FRAME_INITIAL) : png } : {}),
      ...(recording ? { withAudio: withAudio === true } : {})
    }
  })
  let readyTimer
  let keepFrame = false
  let offCancel
  try {
    signal?.throwIfAborted()
    const result = await new Promise((resolve, reject) => {
      let ready = false
      let presenting = false
      let frame = null
      offCancel = signal?.onAbort(() => reject(new Error('已取消拍摄')))
      readyTimer = setTimeout(() => reject(new Error('选区窗口未就绪，请重试')), 12000 + Math.ceil(remaining / FRAME_BATCH) * 1200)
      attach(windowId, message => {
        if (message?.__closed || message?.type === 'cancel') { resolve(null); return }
        if (message?.type === 'failed') { reject(new Error(message.message || '选区不可用')); return }
        if (message?.type === 'request-frame' && remaining && !ready && png) {
          void sendFrameTail(windowId, png).catch(reject)
          png = null
          return
        }
        if (message?.type === 'ready' && !presenting) {
          png = null
          presenting = true
          void host.auxiliary.send(windowId, { type: 'present' }, { visible: true, focus: false }).then(() => {
            if (!handlers.has(windowId)) return
            signal?.throwIfAborted()
            clearTimeout(readyTimer)
            ready = true
            onPresented?.()
            offCancel?.()
            offCancel = null
            void candidates?.then(windows => {
              if (windows.length && handlers.has(windowId)) void send(windowId, { type: 'windows', windows })
            })
          }).catch(reject)
          return
        }
        if (!ready || typeof message?.type !== 'string' || !message.type.startsWith('confirm')) return
        try {
          if (message.type === 'confirm-frame-chunk') {
            if (!frame || message.index !== frame.parts.length || typeof message.data !== 'string'
              || message.data.length !== Math.min(FRAME_CHUNK, frame.bytes - message.index * FRAME_CHUNK)) {
              throw new Error('截图分片不完整，请重新截图')
            }
            frame.parts.push(message.data)
            if (frame.parts.length !== frame.pieces) return
            const dataUrl = frame.parts.join('')
            if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('截图格式无效，请重新截图')
            resolve({ ...frame.head, dataUrl })
            return
          }
          const bounds = selectionBounds(message, pixels)
          if (!image) {
            if (message.type !== 'confirm' || message.action !== prefer) throw new Error('选区动作不匹配，请重新选择')
            resolve({ action: prefer, bounds, ...(recording ? { withAudio: withAudio === true } : {}) })
            return
          }
          if (!SHOT_ACTIONS.includes(message.action)) throw new Error('选区操作无效，请重新截图')
          const head = { action: prefer, shotAction: message.action, bounds }
          if (message.type === 'confirm-original' && bounds.width === pixels.width && bounds.height === pixels.height) {
            resolve({ ...head, width: still.width, height: still.height, dataUrl: still.dataUrl })
            return
          }
          if (message.type === 'confirm-crop') {
            resolve({ ...head, crop: true })
            return
          }
          const { width, height, bytes, pieces } = message
          if (message.type !== 'confirm-frame' || ![width, height, bytes].every(size => Number.isSafeInteger(size) && size > 0)
            || width > still.width || height > still.height || bytes > FRAME_LIMIT || pieces !== Math.ceil(bytes / FRAME_CHUNK)) {
            throw new Error('未收到完整的标注截图，请重新截图')
          }
          frame = { head: { ...head, width, height, ...(message.layer === true ? { crop: true } : {}) }, bytes, pieces, parts: [] }
        } catch (error) { reject(error) }
      })
      host.auxiliary.send(windowId, { type: 'attached' }).catch(reject)
    })
    if (!result) return null
    if (image) {
      if (result.crop) {
        const shot = await cropOriginal(still, pixels, result.bounds, result.dataUrl)
        Object.assign(result, shot)
        delete result.crop
      }
      if (result.shotAction === 'pin' && onPin) {
        try {
          await host.auxiliary.send(windowId, { type: 'pinning' }, { interaction: 'passthrough' })
          await onPin(result)
        } catch (error) { result.pinError = error?.message || '贴图未能显示，请从媒体库重试' }
      }
      return result
    }
    await host.auxiliary.send(windowId, { type: 'frame', bounds: result.bounds }, { interaction: 'passthrough' })
    if (!handlers.has(windowId)) throw new Error('采集范围框已关闭，请重新框选')
    keepFrame = true
    return { ...result, frameId: windowId }
  } finally {
    offCancel?.()
    clearTimeout(readyTimer)
    handlers.delete(windowId)
    if (!keepFrame) await closeWindow(windowId)
  }
}

export async function openFrame({ display, bounds, recording = false }) {
  const area = selectionBounds({ bounds }, physicalDisplayBounds(display))
  ensureEvents()
  try {
    const result = await host.auxiliary.open({
      entry: 'assets/vendor/screen-assistant/frame.html',
      title: '录制范围',
      placement: 'display',
      displayId: display.id,
      transparent: true,
      alwaysOnTop: true,
      interaction: 'passthrough',
      focus: false,
      contentProtection: true,
      data: { bounds: area, recording }
    })
    if (!result?.windowId) throw new Error('未收到窗口标识')
    return result.windowId
  } catch (error) {
    throw new Error(`采集范围框未能打开，未开始采集：${error?.message || error}`)
  }
}

export function setFrameState(windowId, recording) {
  void send(windowId, { type: 'state', recording })
}

/** 录制 / 长截图控制条（capture 窗口，必须由真实点击启动取流）。 */
export async function openBar({ mode, display, bounds, frameId, withAudio = false, onMessage, signal }) {
  if (mode !== 'record' && mode !== 'longshot') throw new Error('控制条模式无效')
  if (!frameId) throw new Error('采集范围框不可用，请重新选择范围')
  signal?.throwIfAborted()
  const position = barPosition(display, bounds)
  const audio = mode === 'record' ? { withAudio: withAudio === true } : {}
  let pendingBarId = ''
  const monitorFrame = message => {
    if (!message?.__closed) return
    if (pendingBarId) void closeWindow(pendingBarId)
    onMessage?.({ type: 'frame-closed' })
  }
  const requireFrame = () => {
    if (handlers.get(frameId) !== monitorFrame) throw new Error('采集范围框已关闭，请重新选择范围')
    signal?.throwIfAborted()
  }
  const verifyFrame = async () => {
    requireFrame()
    if (!await send(frameId, { type: 'state', recording: false })) throw new Error('采集范围框不可用，请重新选择范围')
  }
  attach(frameId, monitorFrame)
  await verifyFrame()
  requireFrame()
  const { windowId } = await host.auxiliary.open({
    entry: 'assets/vendor/screen-assistant/bar.html',
    title: mode === 'record' ? '录屏控制' : '长截图控制',
    bounds: position,
    displayId: display.id,
    transparent: true,
    alwaysOnTop: true,
    contentProtection: true,
    movable: true,
    focus: true,
    // 用户已经在选区页亲手确认了范围，这里直接开录，不再要求窗口内点第二个「开始」。
    capture: { displayId: display.id, autoStart: true, ...audio },
    data: { mode, bounds, display, ...audio }
  })
  attach(windowId, message => {
    if (message?.__closed) onMessage?.({ type: 'closed' })
    else onMessage?.(message)
  })
  pendingBarId = windowId
  try {
    await verifyFrame()
    requireFrame()
    await host.auxiliary.send(windowId, { type: 'attached' })
    requireFrame()
  } catch (error) {
    if (handlers.has(windowId)) await closeWindow(windowId)
    throw error
  } finally {
    pendingBarId = ''
  }
  return {
    windowId,
    send: (data, options) => send(windowId, data, options),
    close: () => closeWindow(windowId),
    position
  }
}

/** 录屏标注覆盖层：压在目标显示器上绘制，标注按选区归一化后交给控制条合成进录屏。 */
export async function openRecordAnnotate({ display, bounds, marks = [], paused = false, onMessage, signal }) {
  ensureEvents()
  signal?.throwIfAborted()
  const area = selectionBounds({ bounds }, physicalDisplayBounds(display))
  const opened = await host.auxiliary.open({
    entry: 'assets/vendor/screen-assistant/record-annotate.html',
    title: '录屏标注',
    placement: 'display',
    displayId: display.id,
    transparent: true,
    visible: true,
    focus: true,
    alwaysOnTop: true,
    interaction: 'capture',
    contentProtection: true,
    data: { bounds: area, display, marks, paused: paused === true }
  })
  const windowId = opened?.windowId
  if (!windowId) throw new Error('未收到标注窗口标识')
  attach(windowId, message => {
    if (message?.__closed) onMessage?.({ __closed: true }, windowId)
    else onMessage?.(message, windowId)
  })
  try {
    await host.auxiliary.send(windowId, { type: 'attached' })
  } catch (error) {
    handlers.delete(windowId)
    void closeWindow(windowId)
    throw error
  }
  return {
    windowId,
    send: (data, options) => send(windowId, data, options),
    close: () => closeWindow(windowId)
  }
}

export async function openAnnotate({ display, shotDataUrl, preview = false, onSaved }) {
  ensureEvents()
  const area = display.workArea || display.bounds
  const width = Math.floor(Math.min(960, area.width * 0.75))
  const height = Math.floor(Math.min(660, area.height * 0.75))
  const opened = await host.auxiliary.open({
    entry: 'assets/vendor/screen-assistant/annotate.html',
    title: preview ? '截图预览' : '截图标注',
    placement: 'window',
    displayId: display.id,
    bounds: { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height },
    movable: true,
    resizable: true,
    visible: false,
    contentProtection: true,
    data: { shot: shotDataUrl, preview }
  })
  const windowId = opened.windowId
  let sink = null
  let phase = 'loading'
  let expectedBytes = 0
  let receivedBytes = 0
  let nextSequence = 0
  let resolveDone
  let rejectDone
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject })
  let chain = Promise.resolve()

  const settle = value => {
    if (phase === 'done') return
    phase = 'done'
    resolveDone(value)
  }
  const fail = error => {
    if (phase === 'done') return
    phase = 'done'
    rejectDone(error)
  }

  const startupTimer = setTimeout(() => fail(new Error('图片编辑窗未能就绪，请从媒体库打开原图')), 12_000)
  const detach = attach(windowId, message => {
    if (!message || typeof message !== 'object' || phase === 'done') return
    if (message.type === 'cancel') { settle(null); return }
    if (message.__closed) {
      if (phase === 'editing') settle(null)
      else if (phase !== 'finishing') fail(new Error(phase === 'loading' ? '图片编辑窗未能启动' : '标注保存中断，原图仍在媒体库'))
      return
    }
    if (message.type === 'failed') {
      if (phase !== 'finishing') fail(new Error(message.message || '图片编辑窗不可用'))
      return
    }
    if (message.type === 'ready' && phase === 'loading') {
      phase = 'editing'
      void host.auxiliary.send(windowId, { type: 'present' }, { visible: true, focus: true })
        .then(() => clearTimeout(startupTimer), fail)
      return
    }
    if (message.type === 'saving' && phase === 'editing') { phase = 'saving'; return }
    if (message.type === 'image-start') {
      if (phase !== 'saving' || !Number.isSafeInteger(message.bytes) || message.bytes <= 0) { fail(new Error('标注图片数据无效')); return }
      phase = 'writing'
      expectedBytes = message.bytes
      sink = new StreamSink('png')
      return
    }
    if (message.type === 'image-chunk') {
      const length = message.bytes?.byteLength
      if (phase !== 'writing' || message.seq !== nextSequence || !Number.isSafeInteger(length) || length <= 0 || receivedBytes + length > expectedBytes) {
        fail(new Error('标注图片分片不完整')); return
      }
      receivedBytes += length
      nextSequence++
      chain = chain.then(async () => {
        await sink.write(message.bytes)
        await host.auxiliary.send(windowId, { type: 'ack', seq: message.seq })
      }).catch(fail)
      return
    }
    if (message.type === 'image-end') {
      if (phase !== 'writing' || receivedBytes !== expectedBytes) { fail(new Error('标注图片传输不完整')); return }
      phase = 'finishing'
      chain = chain.then(async () => {
        if (phase !== 'finishing') return
        const file = await sink.finish()
        sink = null
        await send(windowId, { type: 'saved', ok: true })
        settle({ fileId: file.id, bytes: file.size, width: message.width, height: message.height })
      }).catch(fail)
    }
  })

  let result
  void host.auxiliary.send(windowId, { type: 'attached' }).catch(fail)
  try {
    result = await done
  } finally {
    clearTimeout(startupTimer)
    detach()
    await Promise.all([closeWindow(windowId), sink?.abort().catch(() => {})])
  }
  if (result && onSaved) await onSaved(result)
  return result
}

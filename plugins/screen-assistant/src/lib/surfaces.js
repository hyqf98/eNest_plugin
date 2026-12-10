/** 插件自有辅助窗口：选区、范围框、录制/长截图控制条。 */
import { logWarn } from '@enest/plugin-kit/log'
import { host } from './env.js'
import { StreamSink } from './files.js'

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

export async function send(windowId, data) {
  if (!windowId) return false
  try { await host.auxiliary.send(windowId, data); return true } catch { return false }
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
 * 选区吸附候选：目标屏上各窗口的可见矩形（相对屏左上角 DIP）。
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

/** 选区动作：区域截图的手势先落在选区内，由工具栏按钮决定后续；录制与长截图按确认即开始。
 *  选区页自己裁图并分块回传，因此截图不必再由宿主二次抓取。
 *  工具栏动作：confirm（保存文件 + 复制剪贴板）、save（只存文件）、pin（钉到桌面，选区不关闭）、
 *  close（取消）。选区页在 pin 时带 sticky，其余动作都会自己关窗。 */
const REGION_ACTIONS = ['image', 'longshot', 'record']
const SHOT_ACTIONS = ['pin', 'save', 'confirm', 'close']

export async function openRegion({ display, withAudio = false, prefer = 'image', beforeShow, onShot, holdUntil }) {
  if (!['image', 'longshot', 'record'].includes(prefer)) throw new Error('选区动作无效')
  ensureEvents()
  const recording = prefer === 'record'
  /**
   * 录屏与长截图要在选区关闭后由控制条接手采集。如果先关选区再开控制条，
   * 用户会看到选框消失一下又出来。所以这两类先不关窗：把这边的 resolve 交给
   * holdUntil，由调用方在采集窗口就绪后调它的 release，选区页才收到 handed 并关闭。
   */
  const handoffUntil = prefer === 'record' || prefer === 'longshot'
  // 区域截图顺带取一次窗口候选，让用户点一下就能吸附到某个窗口；取不到就当没有候选。
  // 录屏与长截图不走吸附，省掉这次枚举。
  const windows = prefer === 'image' ? await loadWindowCandidates(display.id) : []
  // 置顶选区页只认用户亲手操作；后台或 MCP 调用会被宿主拒绝，原样抛出它写的中文原因。
  const { windowId } = await host.auxiliary.open({
    entry: 'assets/vendor/screen-assistant/region.html',
    title: '选择区域',
    placement: 'display',
    displayId: display.id,
    transparent: true,
    visible: false,
    alwaysOnTop: true,
    interaction: 'capture',
    contentProtection: true,
    data: { action: prefer, ...(windows.length ? { windows } : {}), ...(recording ? { withAudio: withAudio === true } : {}) }
  })
  let readyTimer
  let frame = null
  let tail = Promise.resolve()
  // 延迟关闭模式下，finally 不立刻关窗，等 release 或超时。
  let handed = false
  let releaseHold = null
  const holdDone = handoffUntil ? new Promise(resolve => { releaseHold = resolve }) : null
  try {
    return await new Promise((resolve, reject) => {
      let ready = false
      readyTimer = setTimeout(() => reject(new Error('选区窗口未就绪，请重试')), 8000)
      // 选区页自己裁好图再回传：头信息带按钮动作与钉屏开关，分片按 index 拼回 dataUrl。
      // 分块大小和限速由选区页控制，这边只校验结构与范围。
      const accept = message => {
        const action = SHOT_ACTIONS.includes(message.action) ? message.action : 'pin'
        const { bounds } = message
        const full = physicalDisplayBounds(display)
        if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger)
          || bounds.x < 0 || bounds.y < 0 || bounds.width < 1 || bounds.height < 1
          || bounds.x + bounds.width > full.width || bounds.y + bounds.height > full.height) {
          throw new Error('选区已失效，请重新框选')
        }
        return {
          action: REGION_ACTIONS.includes(prefer) ? prefer : 'image',
          // 只有区域截图才由工具栏按钮决定后续；录制与长截图确认即开始采集。
          shotAction: prefer === 'image' ? action : 'pin',
          sticky: message.sticky === true,
          bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
          ...(Number.isSafeInteger(message.width) && message.width > 0 ? { width: message.width } : {}),
          ...(Number.isSafeInteger(message.height) && message.height > 0 ? { height: message.height } : {}),
          ...(recording ? { withAudio: message.withAudio === true } : {})
        }
      }
      // 钉屏选区可以连续取图：每次成图串行交付，选区继续等下一次操作。
      // 串行是必须的——每次交付都会写媒体库并可能贴图，并发会互相覆盖索引。
      // 只有 pin 会保持选区（选区页带 sticky）；确认与保存都被选区页自己关窗。
      const deliver = shot => {
        if (!shot.sticky || typeof onShot !== 'function') { resolve(shot); return }
        tail = tail.then(() => onShot(shot)).catch(error => reject(error))
      }
      const takeFrame = message => {
        if (message.type === 'confirm-frame') {
          if (!Number.isInteger(message.pieces) || message.pieces < 1 || message.pieces > 64) return null
          frame = { head: accept(message), parts: new Array(message.pieces).fill('') }
          return null
        }
        if (message.type !== 'confirm-frame-chunk' || !frame) return null
        if (!Number.isInteger(message.index) || message.index < 0 || message.index >= frame.parts.length) return null
        frame.parts[message.index] = String(message.data ?? '')
        if (!frame.parts.every(part => part.length > 0)) return null
        const dataUrl = frame.parts.join('')
        const head = frame.head
        frame = null
        // 帧数据异常时按普通确认走：不给 dataUrl，宿主按 bounds 二次截屏兜底。
        return { ...head, ...(/^data:image\/png;base64,/.test(dataUrl) ? { dataUrl } : {}) }
      }
      attach(windowId, message => {
        if (message?.__closed || message?.type === 'cancel') { frame = null; resolve(null); return }
        if (message?.type === 'failed') { reject(new Error(message.message || '选区不可用')); return }
        if (message?.type === 'ready' && !ready) {
          ready = true
          Promise.resolve().then(beforeShow).then(() => {
            if (handlers.has(windowId)) return host.auxiliary.send(windowId, { type: 'present' }, { visible: true, focus: true })
          }).then(() => clearTimeout(readyTimer)).catch(reject)
          return
        }
        if (!ready) return
        if (message?.type === 'confirm-frame' || message?.type === 'confirm-frame-chunk') {
          try { const shot = takeFrame(message); if (shot) deliver(shot) } catch (error) { reject(error) }
          return
        }
        if (message?.type !== 'confirm') return
        try {
          const shot = accept(message)
          // 录屏/长截图把关闭权交给调用方：先交付结果，等它开好采集窗口再放行，避免选框闪一下。
          // release 先通知选区页「已交接」，再放开 finally 里的关窗等待，两边顺序一致。
          if (handoffUntil && holdDone) {
            resolve({
              ...shot,
              release: () => {
                if (handed) return
                handed = true
                void host.auxiliary.send(windowId, { type: 'handed' }).catch(() => {})
                releaseHold?.()
              }
            })
            return
          }
          deliver(shot)
        } catch (error) { reject(error) }
      })
      host.auxiliary.send(windowId, { type: 'attached' }).catch(reject)
    })
  } finally {
    clearTimeout(readyTimer)
    // 延迟关闭：等调用方把采集窗口接上再放行，同时兜一个超时，避免异常时选区页一直挂着。
    if (holdDone && !handed) await Promise.race([holdDone, new Promise(resolve => setTimeout(resolve, 6000))])
    handlers.delete(windowId)
    await host.auxiliary.close(windowId)
  }
}

/** 纯视觉范围框；失败时返回空串（录制仍可继续）。 */
export async function openFrame({ display, bounds, recording = false }) {
  const full = physicalDisplayBounds(display)
  if (bounds.x === 0 && bounds.y === 0 && bounds.width === full.width && bounds.height === full.height) return ''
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
      data: { bounds, recording }
    })
    ensureEvents()
    handlers.set(result.windowId, message => {
      if (message?.__closed) handlers.delete(result.windowId)
    })
    return result.windowId
  } catch (error) {
    void logWarn('capture', `范围框窗口打开失败（${recording ? '录制' : '长截图'}将在无范围框下继续）：${error instanceof Error ? error.message : String(error)}`)
    return ''
  }
}

export function setFrameState(windowId, recording) {
  void send(windowId, { type: 'state', recording })
}

/** 录制 / 长截图控制条（capture 窗口，必须由真实点击启动取流）。 */
export async function openBar({ mode, display, bounds, withAudio = false, quickOrigin = null, onMessage }) {
  if (mode !== 'record' && mode !== 'longshot') throw new Error('控制条模式无效')
  ensureEvents()
  const position = barPosition(display, bounds)
  const audio = mode === 'record' ? { withAudio: withAudio === true } : {}
  const options = {
    entry: 'assets/vendor/screen-assistant/bar.html',
    title: mode === 'record' ? '录屏控制' : '长截图控制',
    bounds: position,
    transparent: true,
    alwaysOnTop: true,
    contentProtection: true,
    movable: true,
    focus: true,
    // 用户已经在选区页亲手确认了范围，这里直接开录，不再要求窗口内点第二个「开始」。
    capture: { displayId: display.id, autoStart: true, ...audio },
    data: { mode, bounds, display, ...audio }
  }
  const createBar = async () => {
    const { windowId } = await host.auxiliary.open(options)
    attach(windowId, message => {
      if (message?.__closed) onMessage?.({ type: 'closed' })
      else onMessage?.(message)
    })
    return {
      windowId,
      send: data => send(windowId, data),
      close: () => closeWindow(windowId),
      position
    }
  }
  let bar
  try {
    bar = await createBar()
  } catch (error) {
    if (quickOrigin !== 'dismissed' || !String(error?.message || error).includes('Capture requires a visible plugin')
      || host.getLaunchMode() !== 'quick') throw error
    let leftShell = false
    const stopWatching = host.onOut(() => { if (host.getLaunchMode() === 'shell') leftShell = true })
    const hideTemporaryShell = () => !leftShell && host.getLaunchMode() === 'shell' ? host.ui.hide() : Promise.resolve(false)
    try {
      if (!await host.ui.openInShell()) throw error
      try {
        bar = await createBar()
      } catch (openingError) {
        await hideTemporaryShell().catch(() => false)
        throw openingError
      }
      if (!await hideTemporaryShell()) throw new Error('窗口已切换，请重新开始采集')
      return bar
    } catch (handoffError) {
      if (bar) await bar.close()
      throw handoffError
    } finally { stopWatching() }
  }
  if (quickOrigin === 'visible' || quickOrigin === 'dismissed') {
    try { await host.ui.dismissQuick() }
    catch (error) { await bar.close(); throw error }
  }
  return bar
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

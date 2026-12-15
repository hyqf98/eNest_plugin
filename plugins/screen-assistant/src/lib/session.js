/** 完整截图 / 长截图 / 录屏会话：连接悬浮层与媒体库。 */
import { base64ToBytes, StreamSink } from './files.js'
import { stampName } from './format.js'
import { thumbFromDataUrl } from './media.js'
import { closeWindow, loadDisplays, openBar, openFrame, openRecordAnnotate, physicalDisplayBounds, setFrameState } from './surfaces.js'

function safeError(error) {
  return new Error(String(error?.message || error || '操作失败'))
}

const positiveInteger = value => Number.isSafeInteger(value) && value > 0

const shortcutActions = new Map([
  ['capture', 'image'], ['full', 'full'], ['record', 'record'], ['longshot', 'longshot'], ['record-full', 'record-full']
])

export async function runCaptureCommand(request, runCapture, onError) {
  const { reason, code, shortcutDisplayId, signal } = request
  signal.throwIfAborted()
  if (reason === 'quick') return { type: 'view', target: 'quick' }
  if (['workspace', 'open-with', 'settings', 'launcher'].includes(reason)) return { type: 'view', target: 'shell' }
  if (reason !== 'shortcut') return { type: 'done' }
  const action = shortcutActions.get(code)
  if (!action) return { type: 'view', target: 'shell' }
  if (!Number.isSafeInteger(shortcutDisplayId)) throw new Error('无法确认快捷键所在屏幕，请重新按下快捷键')
  const pending = Promise.withResolvers()
  let presented = false
  const onPresented = () => {
    signal.throwIfAborted()
    presented = true
    pending.resolve()
  }
  void runCapture(action, { shortcutDisplayId, signal, onPresented }).then(() => {
    if (!presented) pending.reject(new Error('拍摄窗口已关闭，请重新拍摄'))
  }, error => {
    if (presented) onError(error)
    else pending.reject(error)
  })
  await pending.promise
  signal.throwIfAborted()
  return { type: 'done' }
}

function reportTiming(message, onState) {
  if (Number.isSafeInteger(message.elapsedMs) && message.elapsedMs >= 0) onState?.(message.type, { elapsedMs: message.elapsedMs })
}

function sessionControls(bar, done, settling, finish) {
  return {
    done,
    stop: async () => {
      if (!settling() && !await bar.send({ type: 'stop' }) && !settling()) throw new Error('停止命令未送达，请在悬浮控制条点击「停止」以保存')
    },
    cancel: async () => {
      if (settling()) return
      await Promise.all([bar.send({ type: 'cancel' }), finish(null)])
    },
    close: () => settling() ? done : finish(null)
  }
}

async function releaseCapture(bar, frameId, sink, keepFile, annotationId = '') {
  await Promise.allSettled([
    bar?.windowId && closeWindow(bar.windowId),
    frameId && closeWindow(frameId),
    annotationId && closeWindow(annotationId),
    !keepFile && sink.abort()
  ])
}

async function writeScreenshot(dataUrl, width, height) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,iVBORw0KGgo')
    || ![width, height].every(positiveInteger) || width * height > 40_000_000) throw new Error('未收到完整截图，请重新截图')
  const bytes = base64ToBytes(dataUrl)
  const header = new DataView(bytes.buffer)
  if (bytes.length < 45 || header.getUint32(12) !== 0x49484452 || header.getUint32(16) !== width || header.getUint32(20) !== height
    || header.getUint32(bytes.length - 8) !== 0x49454e44) throw new Error('截图内容不完整，请重新截图')
  const sink = new StreamSink('png')
  try {
    await sink.write(bytes)
    return await sink.finish()
  } catch (error) {
    await sink.abort()
    throw error
  }
}

export async function captureStill({ display, bounds, library, dataUrl, width, height, name }) {
  const current = (await loadDisplays()).find(entry => entry.id === display.id)
  if (!current || current.scaleFactor !== display.scaleFactor ||
    ['x', 'y', 'width', 'height'].some(axis => current.bounds[axis] !== display.bounds[axis])) {
    throw new Error('显示器已变化，请重新框选')
  }
  const pixels = physicalDisplayBounds(display)
  const full = bounds?.x === 0 && bounds.y === 0 && bounds.width === pixels.width && bounds.height === pixels.height
  const file = await writeScreenshot(dataUrl, width, height)
  const thumb = await thumbFromDataUrl(dataUrl).catch(() => '')
  const item = await library.addSaved({
    kind: 'image',
    fileId: file.id,
    ext: 'png',
    thumb,
    name: name || stampName(full ? '全屏截图' : '截图'),
    width,
    height,
    bytes: file.size,
    source: full ? 'fullscreen' : 'capture'
  })
  return { item, shotDataUrl: dataUrl, bounds }
}

/** 长截图：frame 显示范围，bar 取流拼接并回传 PNG 分片。 */
export async function startLongshot({ display, bounds, library, onProgress, onState, frameId = '' }) {
  let finished = false
  let resolveDone
  let rejectDone
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject })
  void done.catch(() => {})
  const sink = new StreamSink('png')
  let chain = Promise.resolve()
  let bar = null
  let header = null
  let receivedBytes = 0
  let nextSequence = 0
  let finalizing = false

  const fail = async error => {
    if (finished) return
    finished = true
    await releaseCapture(bar, frameId, sink, false)
    onState?.('error', error)
    rejectDone(safeError(error))
  }

  const finish = async item => {
    if (finished) return
    finished = true
    await releaseCapture(bar, frameId, sink, Boolean(item))
    onState?.('done', item)
    resolveDone(item)
  }

  try {
    if (!frameId) frameId = await openFrame({ display, bounds })
    const opening = openBar({
      mode: 'longshot',
      frameId,
      display,
      bounds,
      onMessage: message => {
        if (finished || !message || typeof message !== 'object') return
        if (message.type === 'frame-closed') {
          frameId = ''
          if (!finalizing) void fail(new Error('长截图范围框已关闭，已停止采集，请重新框选'))
          return
        }
        if (finalizing) return
        // 宿主在系统权限或交互资格不足时会单独发一条原因：getDisplayMedia 只会折叠成 NotAllowedError。
        if (message.type === 'enest:capture-failed') { void fail(new Error(message.message || '采集失败')); return }
        if (message.type === 'image-start') {
          if (header || ![message.bytes, message.width, message.height].every(positiveInteger)) { void fail(new Error('长截图数据无效')); return }
          header = { bytes: message.bytes, width: message.width, height: message.height, thumb: message.thumb }
          return
        }
        if (message.type === 'image-chunk') {
          const size = message.bytes?.byteLength
          if (!header || message.seq !== nextSequence || !positiveInteger(size) || receivedBytes + size > header.bytes) {
            void fail(new Error('长截图分片不完整，文件未保存')); return
          }
          nextSequence++
          receivedBytes += size
          chain = chain.then(async () => {
            if (finished) return
            await sink.write(message.bytes)
            if (finished) return
            if (!await (await opening).send({ type: 'ack', sequence: message.seq })) throw new Error('长截图传输中断，文件未保存')
          }).catch(error => { void fail(error) })
          return
        }
        if (message.type === 'image-end') {
          if (!header || receivedBytes !== header.bytes || message.width !== header.width || message.height !== header.height) {
            void fail(new Error('长截图未完整传输，文件未保存')); return
          }
          finalizing = true
          chain = chain.then(async () => {
            if (finished) return
            if (sink.bytes !== header.bytes) throw new Error('长截图未完整写入')
            const file = await sink.finish()
            const item = await library.addSaved({
              kind: 'image',
              fileId: file.id,
              ext: 'png',
              thumb: header.thumb,
              name: stampName('长截图'),
              width: message.width,
              height: message.height,
              bytes: file.size,
              source: 'longshot'
            })
            await bar?.send({ type: 'saved', ok: true })
            await finish(message.interruption ? { ...item, interruption: message.interruption } : message.limitReached ? { ...item, limitReached: true } : item)
          }).catch(error => { void fail(error) })
          return
        }
        if (message.type === 'progress') {
          onProgress?.(message)
          onState?.('progress', message)
          return
        }
        if (message.type === 'started') { onState?.('running'); return }
        if (message.type === 'saving') { reportTiming(message, onState); return }
        if (message.type === 'failed') { void fail(new Error(message.message || '长截图失败')); return }
        if (message.type === 'cancel') { void finish(null); return }
        if (message.type === 'closed') void fail(new Error('长截图控制条已提前关闭，未能保存长图'))
      }
    })
    bar = await opening
    if (finished) await closeWindow(bar.windowId)
    else onState?.('preparing')
  } catch (error) {
    if (!finished) await fail(error)
    throw safeError(error)
  }

  return sessionControls(bar, done, () => finished || finalizing, finish)
}

/** 录屏：frame 显示范围，bar 取流/编码并回传 WebM 分片。 */
export async function startRecorder({ display, bounds, withAudio = false, library, onState, frameId = '', signal, onPresented }) {
  let finished = false
  let resolveDone
  let rejectDone
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject })
  void done.catch(() => {})
  const sink = new StreamSink('webm')
  let chain = Promise.resolve()
  let bar = null
  let nextSequence = 0
  let finalizing = false
  let annotation = null
  let annotationOpening = false
  let annotationClosed = false
  let annotationMarks = []
  let pendingAnnotationPreview = ''
  const pendingAnnotationMessages = []
  let forwardedMarks = Promise.resolve()
  let paused = false
  let saving = false
  const started = onPresented ? Promise.withResolvers() : null

  const sendAnnotationPaused = () => {
    if (annotation) void annotation.send({ type: 'paused-state', paused })
  }

  const restoreBarFromAnnotation = async focusBar => {
    if (!bar || finished || finalizing) return
    const message = { type: 'annotation-state', active: false }
    if (focusBar) {
      const focused = await bar.send(message, { visible: true, focus: true })
      if (focused) return
    }
    await bar.send(message)
  }

  const closeAnnotation = async ({ focusBar = false } = {}) => {
    const current = annotation
    annotation = null
    pendingAnnotationPreview = ''
    if (!current) return
    await forwardedMarks.catch(() => {})
    await restoreBarFromAnnotation(focusBar)
    await closeWindow(current.windowId)
  }

  const handleAnnotationMessage = (message, windowId) => {
    if (finished || !message || typeof message !== 'object') return
    if (message.__closed) {
      annotationClosed = true
      if (annotation?.windowId === windowId) {
        annotation = null
        pendingAnnotationPreview = ''
        if (!finalizing) void restoreBarFromAnnotation(false)
      }
      return
    }
    if (!annotation || annotation.windowId !== windowId) return
    if (message.type === 'annotations') {
      const next = Array.isArray(message.marks) ? message.marks.slice(0, 200) : []
      annotationMarks = next
      forwardedMarks = forwardedMarks.then(() => {
        if (finished) return null
        return bar?.send({ type: 'annotations', marks: next })
      }).catch(() => {})
      return
    }
    if (message.type === 'preview-request') {
      void bar?.send({ type: 'annotate-preview-request' })
      return
    }
    if (message.type === 'annotate-close') {
      void closeAnnotation({ focusBar: true })
      return
    }
    if (message.type === 'control') {
      if (message.action === 'pause' || message.action === 'resume') {
        void bar?.send({ type: message.action })
        return
      }
      if (message.action === 'stop') {
        void (async () => {
          await closeAnnotation({ focusBar: true })
          if (!finished && !finalizing) await bar?.send({ type: 'stop' })
        })().catch(error => { void fail(error) })
      }
      return
    }
    if (message.type === 'failed') {
      const text = String(message.message || '录屏标注不可用')
      void closeAnnotation().then(() => bar?.send({ type: 'annotation-error', message: text })).catch(() => {})
    }
  }

  const openAnnotation = async () => {
    if (finished || finalizing || saving || annotation || annotationOpening || !bar || !frameId) return
    annotationOpening = true
    annotationClosed = false
    try {
      const opened = await openRecordAnnotate({
        display,
        bounds,
        marks: annotationMarks,
        paused,
        signal,
        onMessage: (message, windowId) => {
          if (finished || !message || typeof message !== 'object') return
          if (!message.__closed && !annotation && annotationOpening) {
            pendingAnnotationMessages.push({ message, windowId })
            return
          }
          handleAnnotationMessage(message, windowId)
        }
      })
      if (finished || finalizing || saving || annotationClosed) {
        await closeWindow(opened.windowId)
        if (!finished && !finalizing) await restoreBarFromAnnotation(false)
        return
      }
      annotation = opened
      await bar?.send({ type: 'annotation-state', active: true })
      if (annotationMarks.length) {
        forwardedMarks = forwardedMarks.then(() => bar?.send({ type: 'annotations', marks: annotationMarks })).catch(() => {})
      }
      if (pendingAnnotationPreview) {
        const dataUrl = pendingAnnotationPreview
        pendingAnnotationPreview = ''
        void annotation.send({ type: 'preview', dataUrl })
      }
      sendAnnotationPaused()
      const queued = pendingAnnotationMessages.splice(0)
      for (const entry of queued) handleAnnotationMessage(entry.message, entry.windowId)
    } catch (error) {
      if (!finished && !finalizing) {
        if (saving) await bar?.send({ type: 'annotation-state', active: false })
        else await bar?.send({ type: 'annotation-error', message: String(error?.message || error || '标注窗口未能打开') })
      }
    } finally {
      annotationOpening = false
      pendingAnnotationMessages.length = 0
    }
  }

  const fail = async error => {
    if (finished) return
    finished = true
    const annotationId = annotation?.windowId || ''
    annotation = null
    await releaseCapture(bar, frameId, sink, false, annotationId)
    onState?.('error', error)
    rejectDone(safeError(error))
  }

  const finish = async item => {
    if (finished) return
    finished = true
    const annotationId = annotation?.windowId || ''
    annotation = null
    await releaseCapture(bar, frameId, sink, Boolean(item), annotationId)
    onState?.('done', item)
    resolveDone(item)
  }

  try {
    signal?.throwIfAborted()
    if (!frameId) frameId = await openFrame({ display, bounds })
    const opening = openBar({
      mode: 'record',
      frameId,
      signal,
      display,
      bounds,
      withAudio: withAudio === true,
      onMessage: message => {
        if (finished || !message || typeof message !== 'object') return
        if (message.type === 'frame-closed') {
          frameId = ''
          if (!finalizing) void fail(new Error('录屏范围框已关闭，已停止录制，请重新选择范围'))
          return
        }
        if (finalizing) return
        if (message.type === 'annotate-toggle') { void openAnnotation(); return }
        if (message.type === 'annotate-preview') {
          const dataUrl = message.dataUrl
          if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') && dataUrl.length <= 900_000) {
            if (annotation) void annotation.send({ type: 'preview', dataUrl })
            else if (annotationOpening) pendingAnnotationPreview = dataUrl
          }
          return
        }
        // 宿主在系统权限或交互资格不足时会单独发一条原因：getDisplayMedia 只会折叠成 NotAllowedError。
        if (message.type === 'enest:capture-failed') { void fail(new Error(message.message || '采集失败')); return }
        if (message.type === 'started') {
          if (frameId) setFrameState(frameId, true)
          paused = false
          sendAnnotationPaused()
          onState?.('recording')
          started?.resolve()
          return
        }
        if (message.type === 'paused' || message.type === 'recording') {
          paused = message.type === 'paused'
          sendAnnotationPaused()
          reportTiming(message, onState)
          return
        }
        if (message.type === 'saving') {
          saving = true
          if (annotation) void closeAnnotation()
          reportTiming(message, onState)
          return
        }
        if (message.type === 'chunk') {
          if (message.sequence !== nextSequence || !positiveInteger(message.bytes?.byteLength)) {
            void fail(new Error('录屏分片不完整，文件未保存')); return
          }
          nextSequence++
          chain = chain.then(async () => {
            if (finished) return
            await sink.write(message.bytes)
            if (finished) return
            if (!await (await opening).send({ type: 'ack', sequence: message.sequence })) throw new Error('录屏分片传输中断，文件未保存')
          }).catch(error => { void fail(error) })
          return
        }
        if (message.type === 'stopped') {
          finalizing = true
          chain = chain.then(async () => {
            if (finished) return
            try {
              if (!positiveInteger(sink.bytes) || message.bytes !== sink.bytes || message.chunks !== nextSequence) throw new Error('录屏分片未完整写入，文件未保存')
              if (message.audio !== (withAudio === true)) throw new Error('录屏音轨与所选设置不符，未能保存录屏')
              const file = await sink.finish()
              const item = await library.addSaved({
                kind: 'video',
                fileId: file.id,
                ext: 'webm',
                thumb: message.thumb,
                name: stampName('录屏'),
                width: message.width,
                height: message.height,
                bytes: file.size,
                durationMs: message.durationMs,
                source: 'record'
              })
              await bar?.send({ type: 'saved', ok: true })
              await finish(message.interruption ? { ...item, interruption: message.interruption } : item)
            } catch (error) {
              await bar?.send({ type: 'saved', ok: false }).catch(() => {})
              throw error
            }
          }).catch(error => { void fail(error) })
          return
        }
        if (message.type === 'failed') { void fail(new Error(message.message || '录制失败')); return }
        if (message.type === 'cancel') { void finish(null); return }
        if (message.type === 'closed') { void fail(new Error('录屏控制条已提前关闭，未能生成完整的录屏文件')); return }
        if (message.type === 'progress') onState?.('progress', message)
      }
    })
    bar = await opening
    if (finished) await closeWindow(bar.windowId)
    else onState?.('preparing')
    if (started) {
      const timer = setTimeout(() => started.reject(new Error('未能取得屏幕画面，请重新录屏')), 20_000)
      const offCancel = signal?.onAbort(() => started.reject(new Error('已取消录屏')))
      try {
        await Promise.race([started.promise, done.then(() => { throw new Error('录屏已取消') })])
        if (finished) { await done; throw new Error('录屏已结束') }
        signal?.throwIfAborted()
        onPresented()
      } finally {
        clearTimeout(timer)
        offCancel?.()
      }
    }
  } catch (error) {
    if (!finished) await fail(error)
    throw safeError(error)
  }

  return {
    ...sessionControls(bar, done, () => finished || finalizing, finish),
    setPaused: async paused => {
      if (finished || finalizing) return
      if (!await bar.send({ type: paused ? 'pause' : 'resume' }) && !finished && !finalizing) throw new Error('指令未送达，请使用录屏悬浮控制条')
    }
  }
}

/* 录制 / 长截图控制条：自身持有 capture 流，页面只负责写私有文件。 */
import { projectRect, rasterSize, sameDisplay } from './geometry.js'

const api = window.enestAux
const ownerAttached = new Promise(resolve => {
  const detach = api.onMessage(message => {
    if (message?.type !== 'attached') return
    detach()
    resolve()
  })
})
const context = await api.getContext()
const data = context.data || {}
const mode = data.mode
const displaySize = rasterSize(context.display)
const bounds = data.bounds
const withAudio = mode === 'record' && data.withAudio === true

const bar = document.getElementById('bar')
const label = document.getElementById('label')
const sub = document.getElementById('sub')
const preview = document.getElementById('preview')
const video = document.getElementById('video')
const crop = document.getElementById('crop')
const cropContext = crop.getContext('2d')
const buttons = {
  annotate: document.getElementById('annotate'),
  pause: document.getElementById('pause'),
  resume: document.getElementById('resume'),
  stop: document.getElementById('stop'),
  cancel: document.getElementById('cancel')
}

const CHUNK = 512 * 1024
const CHUNK_INTERVAL_MS = 80
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
let frameWidth = 0, frameHeight = 0, frameCrop = null
let cropW = 0, cropH = 0, maxHeight = 0

let stream = null
let output = null
let recorder = null
let raf = 0
let videoFrame = 0
let timerId = 0
let startedAt = 0
let pausedAt = 0
let pausedTotal = 0
let manualPaused = false
let stopping = false
let savingRecording = false
let sequence = 0
let writtenBytes = 0
let pendingBytes = 0
let writeChain = Promise.resolve()
const transfer = new AbortController()
let nextChunkAt = 0
let pendingReply = null
let committing = false
let recorderStopped = null
let longshot = null
let loopId = 0
let marks = []
let annotating = false
let annotateTimer = 0
let annotationNotice = null

function setState(name, nextLabel, nextSub) {
  bar.dataset.state = name
  if (nextLabel !== undefined) label.textContent = nextLabel
  if (nextSub !== undefined) { sub.textContent = nextSub; sub.title = nextSub }
}

function controls(names) {
  for (const [key, element] of Object.entries(buttons)) element.hidden = !names.includes(key)
}

function setAnnotating(active) {
  annotating = active === true
  clearTimeout(annotateTimer)
  annotateTimer = 0
  bar.hidden = annotating
}

function scheduleAnnotateTimeout() {
  clearTimeout(annotateTimer)
  annotateTimer = setTimeout(() => {
    if (!annotating || stopping) return
    annotating = false
    bar.hidden = false
    annotationNotice = { text: '标注窗口未响应，请重试', until: Date.now() + 2400 }
  }, 5000)
}

/* ---------- 录屏标注合成 ----------
 * 标注坐标按选区宽高归一化存储，这里换算到裁切后的输出像素；马赛克直接采样当前视频帧，
 * 文字/形状和截图选区使用同一套配色。bar 页面保持自包含，不引入额外模块。 */
const MARK_COLOR = '#f2483f'
const MARK_FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
const markScratch = document.createElement('canvas')
const clamp01 = value => clamp(Number(value) || 0, 0, 1)
const finiteNumber = value => typeof value === 'number' && Number.isFinite(value)

function paintArrow(ctx, from, to, width) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const head = Math.max(10, width * 3.2)
  ctx.strokeStyle = MARK_COLOR
  ctx.fillStyle = MARK_COLOR
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(to.x, to.y)
  ctx.lineTo(to.x - head * Math.cos(angle - Math.PI / 7), to.y - head * Math.sin(angle - Math.PI / 7))
  ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 7), to.y - head * Math.sin(angle + Math.PI / 7))
  ctx.closePath()
  ctx.fill()
}

function paintPen(ctx, points, width) {
  if (points.length < 2) return
  ctx.strokeStyle = MARK_COLOR
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y)
  ctx.stroke()
}

function paintOutline(ctx, item, width, height) {
  const x = clamp01(item.x) * width, y = clamp01(item.y) * height
  const w = clamp01(item.width) * width, h = clamp01(item.height) * height
  const stroke = Math.max(1, (finiteNumber(item.strokeWidth) ? item.strokeWidth : 3 / height) * height)
  const inset = stroke / 2
  const w2 = Math.max(0, w - stroke), h2 = Math.max(0, h - stroke)
  ctx.strokeStyle = MARK_COLOR
  ctx.lineWidth = stroke
  ctx.lineJoin = 'round'
  ctx.beginPath()
  if (item.type === 'rect') ctx.rect(x + inset, y + inset, w2, h2)
  else ctx.ellipse(x + w / 2, y + h / 2, w2 / 2, h2 / 2, 0, 0, Math.PI * 2)
  ctx.stroke()
}

function paintMosaic(ctx, item, width, height, rect) {
  const nx = clamp01(item.x), ny = clamp01(item.y)
  const nw = clamp(Number(item.width) || 0, 0, 1 - nx), nh = clamp(Number(item.height) || 0, 0, 1 - ny)
  const x = nx * width, y = ny * height, w = nw * width, h = nh * height
  if (w < 1 || h < 1) return
  const block = Math.max(4, (finiteNumber(item.block) ? item.block : 12 / height) * height)
  const bw = Math.max(1, Math.round(w / block)), bh = Math.max(1, Math.round(h / block))
  markScratch.width = bw
  markScratch.height = bh
  const small = markScratch.getContext('2d')
  if (!small) return
  try {
    small.drawImage(
      video,
      rect.x + nx * rect.width, rect.y + ny * rect.height,
      nw * rect.width, nh * rect.height,
      0, 0, bw, bh
    )
  } catch {
    small.fillStyle = 'rgb(122 128 138 / .85)'
    small.fillRect(0, 0, bw, bh)
  }
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(markScratch, 0, 0, bw, bh, x, y, w, h)
  ctx.restore()
}

function paintMarkText(ctx, item, width, height) {
  const value = String(item.text || '')
  if (!value) return
  const size = Math.max(8, (finiteNumber(item.size) ? item.size : 16 / height) * height)
  const color = /^#[0-9a-f]{3,8}$/i.test(String(item.color || '')) ? String(item.color) : MARK_COLOR
  ctx.font = `600 ${size}px ${MARK_FONT}`
  ctx.textBaseline = 'top'
  ctx.lineWidth = Math.max(2, size / 6)
  ctx.strokeStyle = 'rgba(0, 0, 0, .45)'
  ctx.fillStyle = color
  const x = clamp01(item.x) * width, y = clamp01(item.y) * height
  value.slice(0, 200).split(/\r?\n/).forEach((line, index) => {
    const lineY = y + index * size * 1.35
    ctx.strokeText(line, x, lineY)
    ctx.fillText(line, x, lineY)
  })
}

function paintAnnotations(ctx, width, height, rect) {
  if (!marks.length || !width || !height) return
  for (const item of marks.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'arrow') {
      if (!item.from || !item.to) continue
      const from = { x: clamp01(item.from.x) * width, y: clamp01(item.from.y) * height }
      const to = { x: clamp01(item.to.x) * width, y: clamp01(item.to.y) * height }
      const stroke = Math.max(1, (finiteNumber(item.width) ? item.width : 3 / height) * height)
      paintArrow(ctx, from, to, stroke)
    } else if (item.type === 'pen') {
      if (!Array.isArray(item.points) || item.points.length < 2) continue
      const stroke = Math.max(1, (finiteNumber(item.width) ? item.width : 4 / height) * height)
      paintPen(ctx, item.points.slice(0, 400).map(point => ({
        x: clamp01(point?.x) * width, y: clamp01(point?.y) * height
      })), stroke)
    } else if (item.type === 'rect' || item.type === 'ellipse') paintOutline(ctx, item, width, height)
    else if (item.type === 'mosaic') paintMosaic(ctx, item, width, height, rect)
    else if (item.type === 'text') paintMarkText(ctx, item, width, height)
  }
}

function snapshotPreview() {
  if (video.readyState < 2) return ''
  let rect
  try { rect = videoRect() } catch { return '' }
  const maxEdge = 480
  const scale = Math.min(1, maxEdge / Math.max(rect.width, rect.height))
  const width = Math.max(1, Math.round(rect.width * scale))
  const height = Math.max(1, Math.round(rect.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    canvas.getContext('2d').drawImage(video, rect.x, rect.y, rect.width, rect.height, 0, 0, width, height)
    let dataUrl = canvas.toDataURL('image/jpeg', 0.68)
    if (dataUrl.length > 850_000) dataUrl = canvas.toDataURL('image/jpeg', 0.42)
    return dataUrl.length <= 950_000 ? dataUrl : ''
  } catch {
    return ''
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

async function postPreview() {
  const dataUrl = snapshotPreview()
  if (!dataUrl) return
  try { await api.post({ type: 'annotate-preview', dataUrl }) } catch { /* 标注窗可能已关闭 */ }
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function videoRect() {
  const width = video.videoWidth, height = video.videoHeight
  if (frameCrop && frameWidth === width && frameHeight === height) return frameCrop
  if (!width || !height) throw new Error('未收到屏幕画面')
  const fit = Math.min(width / displaySize.width, height / displaySize.height)
  if (width - displaySize.width * fit > 2 || height - displaySize.height * fit > 2) {
    throw new Error('采集画面与所选显示器比例不符，请重新选择范围')
  }
  const rect = projectRect(bounds, displaySize, { width, height })
  const pixels = projectRect(bounds, displaySize, { width, height }, true)
  if (pixels.width < 1 || pixels.height < 1) throw new Error('当前采集分辨率下选区过小，请扩大范围')
  frameWidth = width
  frameHeight = height
  frameCrop = { ...rect, outputWidth: pixels.width, outputHeight: pixels.height }
  return frameCrop
}

function endCapture(error) {
  if (stopping) return
  if (mode === 'record' && startedAt) void stopRecording(error.message)
  else if (mode === 'longshot' && longshot?.totalH) void stopLongshot(false, error.message)
  else fail(error)
}

function drawCropFrame() {
  if (video.readyState < 2) return false
  let rect
  try { rect = videoRect() } catch (error) { endCapture(error); return false }
  try {
    cropContext.save()
    cropContext.drawImage(video, rect.x, rect.y, rect.width, rect.height, 0, 0, cropW, cropH)
    if (mode === 'record' && marks.length) paintAnnotations(cropContext, cropW, cropH, rect)
    cropContext.restore()
    return true
  } catch (error) { endCapture(error); return false }
}

function cancelTransfer() {
  transfer.abort()
  pendingReply?.reject(transfer.signal.reason)
}

async function postTransfer(message) {
  transfer.signal.throwIfAborted()
  try { await api.post(message) } catch (error) {
    if (!String(error?.message || error).includes('Auxiliary message rate limit reached')) throw error
    await delay(1050)
    transfer.signal.throwIfAborted()
    await api.post(message)
  }
}

async function postAndWait(message, sequenceId = null) {
  transfer.signal.throwIfAborted()
  const final = sequenceId === null
  if (final) {
    committing = true
    controls([])
    setState('saving', '正在存入媒体库…', '')
  }
  const reply = Promise.withResolvers()
  pendingReply = { sequenceId, ...reply }
  const timeout = setTimeout(() => reply.reject(new Error(final ? '保存确认超时，请查看媒体库' : '文件写入确认超时')), final ? 15_000 : 12_000)
  try {
    const [response] = await Promise.all([reply.promise, postTransfer(message)])
    if (final && !response.ok) throw new Error(response.message || '无法写入媒体库，请检查可用空间')
  } finally {
    clearTimeout(timeout)
    pendingReply = null
  }
}

async function sendChunk(blob, offset, sequenceId) {
  const wait = nextChunkAt - performance.now()
  if (wait > 0) await delay(wait)
  transfer.signal.throwIfAborted()
  const bytes = await blob.slice(offset, offset + CHUNK).arrayBuffer()
  const message = mode === 'record' ? { type: 'chunk', sequence: sequenceId, bytes } : { type: 'image-chunk', seq: sequenceId, bytes }
  await postAndWait(message, sequenceId)
  nextChunkAt = performance.now() + CHUNK_INTERVAL_MS
  return bytes.byteLength
}

function releaseStream() {
  clearInterval(timerId)
  clearInterval(loopId)
  timerId = 0
  loopId = 0
  if (videoFrame && video.cancelVideoFrameCallback) { try { video.cancelVideoFrameCallback(videoFrame) } catch { /* ignore */ } }
  videoFrame = 0
  cancelAnimationFrame(raf)
  raf = 0
  if (stream) { stream.getTracks().forEach(track => track.stop()); stream = null }
  if (output) { output.getTracks().forEach(track => track.stop()); output = null }
  video.srcObject = null
}

function fail(error) {
  if (['saved', 'cancelled', 'error'].includes(bar.dataset.state)) return
  stopping = true
  savingRecording = false
  cancelTransfer()
  releaseStream()
  const text = String(error?.message || error || '操作失败')
  setState('error', '操作失败', text)
  controls(['cancel'])
  void api.post({ type: 'failed', message: text }).catch(() => {})
  setTimeout(() => { void api.close().catch(() => {}) }, 2000)
}

/** 宿主拒绝或取流时回传的原因；getDisplayMedia 自己只会给一个看不出所以然的错误名。 */
let captureFailure = ''
let captureFailureWaiter = null

function waitCaptureFailure() {
  if (captureFailure) return Promise.resolve(captureFailure)
  return new Promise(resolve => {
    captureFailureWaiter = resolve
    setTimeout(() => { if (captureFailureWaiter === resolve) captureFailureWaiter = null; resolve('') }, 1500)
  })
}

/**
 * 等控制条真正拿到焦点再取流。宿主只在窗口可见且聚焦时放行采集，而本页是模块一加载就
 * 开录，可能早于窗口显示与聚焦；抢先发出的请求会被拒。超时也照常往下走，由宿主裁决。
 */
function whenFocused() {
  if (document.hasFocus()) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); removeEventListener('focus', done); resolve() }
    const timer = setTimeout(done, 1000)
    addEventListener('focus', done)
  })
}

async function ensureStream() {
  if (!sameDisplay(data.display, context.display)) {
    throw new Error('显示器设置已变化，请重新选择录制范围')
  }
  if (withAudio && context.capture?.withAudio !== true) throw new Error('控制条未获系统声音采集授权，请重新发起录屏')
  await whenFocused()
  if (stopping) return false
  let acquired
  try {
    acquired = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { max: 4096 }, height: { max: 4096 }, frameRate: { max: 30 } },
      audio: withAudio,
      systemAudio: withAudio ? 'include' : 'exclude'
    })
  } catch (error) {
    if (stopping) return false
    // 宿主拒绝取流时回 null（AbortError），真正的原因另行发消息：等它一下再用。
    if (error?.name === 'AbortError' || error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
      const reason = await waitCaptureFailure()
      if (stopping) return false
      if (reason) throw new Error(reason)
      throw new Error(`未获${withAudio ? '屏幕或系统声音' : '屏幕'}采集授权，请检查 eNest 的屏幕录制权限后重试`)
    }
    if (withAudio) throw new Error(`无法开始带系统声音的录屏：${error?.message || '设备不可用'}。可关闭「录制系统声音」后重试`)
    throw error
  }
  if (stopping) {
    acquired.getTracks().forEach(track => track.stop())
    return false
  }
  stream = acquired
  const track = stream.getVideoTracks()[0]
  if (!track || track.readyState === 'ended') throw new Error('屏幕采集已结束')
  track.addEventListener('ended', () => endCapture(new Error('屏幕采集已结束')), { once: true })
  if (withAudio) {
    const audioTrack = stream.getAudioTracks().find(track => track.enabled && track.readyState === 'live')
    if (!audioTrack) throw new Error('未取得系统音轨，录屏未开始。请检查系统声音采集权限，或关闭「录制系统声音」后重试')
    audioTrack.addEventListener('ended', () => endCapture(new Error('系统声音采集已结束')), { once: true })
  } else {
    for (const audioTrack of stream.getAudioTracks()) { audioTrack.stop(); stream.removeTrack(audioTrack) }
  }
  video.srcObject = stream
  await video.play()
  if (stopping) return false
  if (video.readyState < 2 || !video.videoWidth) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('未收到屏幕画面')), 8000)
      video.addEventListener('loadeddata', () => { clearTimeout(timer); resolve() }, { once: true })
    })
  }
  if (stopping) return false
  const rect = videoRect()
  crop.width = cropW = rect.outputWidth
  crop.height = cropH = rect.outputHeight
  maxHeight = Math.max(240, Math.min(16000, Math.floor(32_000_000 / cropW)))
  return true
}

function chooseMime(hasAudio) {
  const candidates = hasAudio
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']
  return candidates.find(value => MediaRecorder.isTypeSupported(value)) || 'video/webm'
}

function elapsedNow() {
  if (!startedAt) return 0
  const paused = pausedTotal + (pausedAt ? Date.now() - pausedAt : 0)
  return Math.max(0, Date.now() - startedAt - paused)
}

function postTiming(type, elapsedMs = elapsedNow()) {
  void api.post({ type, elapsedMs }).catch(() => {})
}

function startTimer() {
  clearInterval(timerId)
  timerId = setInterval(() => {
    if (stopping || !startedAt) return
    if (annotationNotice && Date.now() < annotationNotice.until) { sub.textContent = annotationNotice.text; return }
    annotationNotice = null
    sub.textContent = `${formatClock(elapsedNow())}${!manualPaused && pausedAt ? ' · 等待写入' : ''}`
  }, 250)
}

function thumbOfCrop() {
  const canvas = document.createElement('canvas')
  const maxEdge = 320
  const scale = Math.min(1, maxEdge / Math.max(cropW, cropH))
  canvas.width = Math.max(1, Math.round(cropW * scale))
  canvas.height = Math.max(1, Math.round(cropH * scale))
  canvas.getContext('2d').drawImage(crop, 0, 0, cropW, cropH, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.72)
}

async function writeBlob(blob) {
  for (let offset = 0; offset < blob.size; offset += CHUNK) {
    if (stopping && !savingRecording) return
    writtenBytes += await sendChunk(blob, offset, sequence++)
  }
  pendingBytes = Math.max(0, pendingBytes - blob.size)
  if (!stopping && !manualPaused && pendingBytes < 1024 * 1024 && recorder?.state === 'paused') {
    resumeEncoder()
  }
}

/* ---------- 录屏 ---------- */
function renderLoop() {
  if (stopping) return
  drawCropFrame()
  if (stopping) return
  if (video.requestVideoFrameCallback) videoFrame = video.requestVideoFrameCallback(renderLoop)
  else raf = requestAnimationFrame(renderLoop)
}

async function startRecording() {
  if (stopping || startedAt || recorder) return
  setState('preparing', '录屏', '正在准备…')
  controls(['cancel'])
  try {
    if (!await ensureStream() || stopping) return
    renderLoop()
    if (stopping) return
    output = crop.captureStream(30)
    if (withAudio) for (const track of stream.getAudioTracks()) output.addTrack(track)
    const hasAudio = output.getAudioTracks().length > 0
    const bitrate = Math.max(2_500_000, Math.min(10_000_000, Math.round(cropW * cropH * 2.4)))
    recorder = new MediaRecorder(output, { mimeType: chooseMime(hasAudio), videoBitsPerSecond: bitrate })
    recorder.onerror = event => fail(event.error || new Error('录制失败'))
    recorder.onstop = () => {
      if (recorderStopped) recorderStopped()
      else if (startedAt && !stopping) fail(new Error('录屏编码意外停止，未能生成完整的录屏文件'))
    }
    recorder.ondataavailable = event => {
      const blob = event.data
      if (!blob?.size || (stopping && !savingRecording)) return
      pendingBytes += blob.size
      writeChain = writeChain.then(() => writeBlob(blob)).catch(error => fail(error))
      if (pendingBytes > 8 * 1024 * 1024 && recorder.state === 'recording') {
        try { pauseEncoder() } catch (error) { fail(error) }
      }
    }
    // 用户在选区页框选时就已经决定了要录，这里不再插倒计时，取到画面立即开录。
    if (stopping) return
    recorder.start(250)
    startedAt = Date.now()
    pausedTotal = 0
    manualPaused = false
    setState('recording', '正在录制', '00:00')
    controls(['annotate', 'pause', 'stop', 'cancel'])
    startTimer()
    await api.post({ type: 'started' })
  } catch (error) {
    if (!stopping) fail(error)
  }
}

async function stopRecording(reason = '') {
  if (stopping) return
  if (!startedAt || !recorder) return cancel()
  stopping = true
  savingRecording = true
  const durationMs = elapsedNow()
  const audio = output?.getAudioTracks().length > 0
  clearInterval(timerId)
  clearInterval(loopId)
  setState('saving', '正在保存…', reason)
  postTiming('saving', durationMs)
  controls(['cancel'])
  try {
    if (recorder.state === 'inactive') throw new Error('录屏编码已提前停止，未能生成完整文件')
    let timer
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('录屏编码器未能完成收尾，文件未保存')), 8000)
        recorderStopped = resolve
        recorder.stop()
      })
    } finally { clearTimeout(timer); recorderStopped = null }
    try { drawCropFrame() } catch { /* 用最后一帧 */ }
    releaseStream()
    await writeChain
    if (!savingRecording) return
    if (!writtenBytes) throw new Error('没有可保存的录制画面')
    let thumb = ''
    try { thumb = thumbOfCrop() } catch {}
    await postAndWait({
      type: 'stopped',
      durationMs,
      width: cropW,
      height: cropH,
      bytes: writtenBytes,
      chunks: sequence,
      interruption: reason,
      thumb,
      audio
    })
    setState('saved', '已保存', formatClock(durationMs))
    setTimeout(() => { void api.close().catch(() => {}) }, 900)
  } catch (error) {
    fail(error)
  } finally {
    releaseStream()
  }
}

function pauseEncoder() {
  if (recorder.state !== 'recording') return
  recorder.pause()
  pausedAt = Date.now()
  postTiming('paused')
}

function resumeEncoder() {
  if (recorder.state !== 'paused') return
  recorder.resume()
  if (pausedAt) pausedTotal += Date.now() - pausedAt
  pausedAt = 0
  postTiming('recording')
}

function togglePause(paused) {
  if (!recorder || stopping) return
  try {
    if (paused) {
      pauseEncoder()
      manualPaused = true
      setState('paused', '已暂停', formatClock(elapsedNow()))
      controls(['annotate', 'resume', 'stop', 'cancel'])
    } else {
      manualPaused = false
      if (pendingBytes < 1024 * 1024) resumeEncoder()
      setState('recording', '正在录制', formatClock(elapsedNow()))
      controls(['annotate', 'pause', 'stop', 'cancel'])
      startTimer()
    }
  } catch (error) {
    fail(error)
  }
}

/* ---------- 长截图 ---------- */
const signatureCanvas = document.createElement('canvas')
const signatureCtx = signatureCanvas.getContext('2d', { willReadFrequently: true })

function signature() {
  const sigHeight = clamp(cropH, 32, 512)
  if (signatureCanvas.width !== 64 || signatureCanvas.height !== sigHeight) {
    signatureCanvas.width = 64
    signatureCanvas.height = sigHeight
  }
  signatureCtx.drawImage(crop, 0, 0, cropW, cropH, 0, 0, 64, sigHeight)
  const pixels = signatureCtx.getImageData(0, 0, 64, sigHeight).data
  const rows = new Float32Array(sigHeight)
  for (let y = 0; y < sigHeight; y += 1) {
    let sum = 0
    for (let x = 0; x < 64; x += 1) {
      const index = (y * 64 + x) * 4
      sum += pixels[index] * 0.299 + pixels[index + 1] * 0.587 + pixels[index + 2] * 0.114
    }
    rows[y] = sum / 64
  }
  return rows
}

function matchShift(previous, current) {
  const height = current.length
  const top = Math.max(2, Math.floor(height * 0.06))
  const maxShift = Math.floor(height * 0.8)
  const minCount = Math.max(8, Math.floor((height - top) * 0.35))
  let best = { shift: 0, score: Infinity }
  for (let shift = -maxShift; shift <= maxShift; shift += 1) {
    let sum = 0
    let count = 0
    for (let i = top; i < height; i += 1) {
      const j = i + shift
      if (j < 0 || j >= height) continue
      sum += Math.abs(current[i] - previous[j])
      count += 1
    }
    if (count < minCount) continue
    const score = sum / count
    if (score < best.score) best = { shift, score }
  }
  if (!Number.isFinite(best.score) || best.score > 11) return null
  let mean = 0
  for (const value of current) mean += value
  mean /= height
  let variance = 0
  for (const value of current) variance += (value - mean) ** 2
  variance /= height
  if (variance < 3) return null
  return best.shift * (cropH / height)
}

function appendRows(startRow, count) {
  const state = longshot
  if (!state || count < 1) return
  const remaining = maxHeight - state.totalH
  const rows = Math.min(count, remaining)
  if (rows < 1) return
  const strip = document.createElement('canvas')
  strip.width = cropW
  strip.height = rows
  strip.getContext('2d').drawImage(crop, 0, startRow, cropW, rows, 0, 0, cropW, rows)
  state.strips.push(strip)
  state.totalH += rows
  if (state.totalH >= maxHeight) void stopLongshot(true)
}

function drawMiniPreview() {
  if (preview.hidden) return
  const ctx = preview.getContext('2d')
  const width = preview.width
  const height = preview.height
  const scale = Math.max(width / cropW, height / cropH)
  const sw = width / scale
  const sh = height / scale
  ctx.fillStyle = '#0b0d11'
  ctx.fillRect(0, 0, width, height)
  try { ctx.drawImage(crop, (cropW - sw) / 2, (cropH - sh) / 2, sw, sh, 0, 0, width, height) } catch { /* ignore */ }
}

async function longshotStep() {
  const state = longshot
  if (!state || state.busy || stopping) return
  state.busy = true
  try {
    if (!drawCropFrame()) return
    const sig = signature()
    if (!state.previous) {
      appendRows(0, cropH)
      state.previous = sig
      state.offset = 0
      state.maxOffset = cropH
    } else {
      const delta = matchShift(state.previous, sig)
      if (delta !== null && Math.abs(delta) <= cropH * 0.9) {
        if (delta > 0) {
          state.offset += delta
          const newBottom = state.offset + cropH
          if (newBottom > state.maxOffset + 1) {
            const startRow = Math.max(0, Math.round(state.maxOffset - state.offset))
            const count = Math.round(newBottom - state.maxOffset)
            appendRows(startRow, count)
            state.maxOffset = newBottom
          }
        } else if (delta < 0) {
          state.offset = Math.max(0, state.offset + delta)
        }
        state.previous = sig
      } else if (delta !== null) {
        state.skipped = (state.skipped || 0) + 1
      }
    }
    if (state.totalH > 0) {
      if (state.totalH >= maxHeight) {
        sub.textContent = '已达到长度上限'
        void stopLongshot(true)
        return
      }
      sub.textContent = `已采集 ${state.totalH}px${state.skipped ? ' · 已跳过过快滚动' : ''}`
      drawMiniPreview()
      if (Date.now() - state.lastPost > 600) {
        state.lastPost = Date.now()
        void api.post({ type: 'progress', height: state.totalH }).catch(() => {})
      }
    }
  } catch (error) { endCapture(error) } finally {
    state.busy = false
  }
}

async function startLongshot() {
  if (stopping || longshot) return
  setState('preparing', '长截图', '正在准备…')
  controls(['cancel'])
  try {
    if (!await ensureStream() || stopping) return
    longshot = { strips: [], totalH: 0, offset: 0, maxOffset: 0, previous: null, busy: false, lastPost: 0, skipped: 0 }
    preview.hidden = false
    setState('longshot', '长截图', '滚动页面，完成后点停止')
    controls(['stop', 'cancel'])
    startedAt = Date.now()
    await longshotStep()
    if (stopping) return
    loopId = setInterval(() => { void longshotStep() }, 150)
    void api.post({ type: 'started' }).catch(() => {})
    timerId = setInterval(() => {
      if (!stopping) sub.textContent = `已采集 ${longshot.totalH}px`
    }, 700)
  } catch (error) {
    if (!stopping) fail(error)
  }
}

async function stopLongshot(auto = false, reason = '') {
  if (stopping) return
  if (!longshot?.totalH) return startedAt ? fail(new Error('尚未取得可保存的长截图画面')) : cancel()
  stopping = true
  releaseStream()
  setState('saving', '正在生成…', reason || (auto ? '已达到长度上限' : ''))
  postTiming('saving')
  controls(['cancel'])
  try {
    const height = Math.max(1, longshot.totalH)
    const final = document.createElement('canvas')
    final.width = cropW
    final.height = height
    const ctx = final.getContext('2d')
    let y = 0
    for (const strip of longshot.strips) {
      ctx.drawImage(strip, 0, y)
      y += strip.height
      strip.width = 0
    }
    longshot.strips.length = 0
    const blob = await new Promise(resolve => final.toBlob(resolve, 'image/png'))
    transfer.signal.throwIfAborted()
    if (!blob) throw new Error('长图编码失败')
    const ratio = 16 / 9
    const topHeight = Math.min(height, Math.round(cropW / ratio))
    const thumbScale = Math.min(1, 320 / Math.max(cropW, topHeight))
    const thumb = document.createElement('canvas')
    thumb.width = Math.max(1, Math.round(cropW * thumbScale))
    thumb.height = Math.max(1, Math.round(topHeight * thumbScale))
    thumb.getContext('2d').drawImage(final, 0, 0, cropW, topHeight, 0, 0, thumb.width, thumb.height)
    final.width = 0
    await postTransfer({ type: 'image-start', bytes: blob.size, width: cropW, height, bounds, thumb: thumb.toDataURL('image/jpeg', 0.72) })
    for (let offset = 0, seq = 0; offset < blob.size; offset += CHUNK, seq += 1) {
      setState('saving', '正在保存长图…', `${Math.floor(offset * 100 / blob.size)}%`)
      await sendChunk(blob, offset, seq)
    }
    await postAndWait({ type: 'image-end', width: cropW, height, bounds, interruption: reason, limitReached: auto })
    setState('saved', '已保存', `${cropW} × ${height}`)
    setTimeout(() => { void api.close().catch(() => {}) }, 900)
  } catch (error) {
    fail(error)
  } finally {
    releaseStream()
  }
}

/* ---------- 事件 ---------- */
api.onMessage(message => {
  if (!message || typeof message !== 'object') return
  // 宿主拒绝取流或取流失败的原因。取流失败与这条消息走的是两条通道，先后不定，两边都兜。
  if (mode === 'record') {
    if (message.type === 'annotation-state') { setAnnotating(message.active === true); return }
    if (message.type === 'annotation-error') {
      setAnnotating(false)
      annotationNotice = { text: String(message.message || '标注窗口未能打开').slice(0, 80), until: Date.now() + 2600 }
      if (startedAt && !stopping) sub.textContent = annotationNotice.text
      return
    }
    if (message.type === 'annotations') {
      marks = Array.isArray(message.marks) ? message.marks.slice(0, 200) : []
      if (!stopping && video.readyState >= 2) drawCropFrame()
      return
    }
    if (message.type === 'annotate-preview-request') { void postPreview(); return }
  }
  if (message.type === 'enest:capture-failed') {
    captureFailure = String(message.message || '')
    captureFailureWaiter?.(captureFailure)
    captureFailureWaiter = null
    return
  }
  if (message.type === 'ack' && Number.isSafeInteger(message.sequence) && pendingReply?.sequenceId === message.sequence) pendingReply.resolve(message)
  if (message.type === 'saved' && pendingReply?.sequenceId === null) pendingReply.resolve(message)
  if (message.type === 'stop') {
    if (mode === 'record') void stopRecording()
    else void stopLongshot(false)
  }
  if (mode === 'record' && startedAt && !stopping && (message.type === 'pause' || message.type === 'resume')) {
    togglePause(message.type === 'pause')
  }
  if (message.type === 'cancel') void cancel()
})

async function cancel() {
  if (bar.dataset.state === 'error') { await api.close().catch(() => {}); return }
  if (committing || stopping && bar.dataset.state !== 'saving') return
  stopping = true
  savingRecording = false
  setState('cancelled', '正在取消…', '')
  controls([])
  cancelTransfer()
  try { if (recorder && recorder.state !== 'inactive') recorder.stop() } catch { /* ignore */ }
  releaseStream()
  await api.post({ type: 'cancel' }).catch(() => {})
  await api.close().catch(() => {})
}

buttons.annotate.addEventListener('click', () => {
  if (mode !== 'record' || !startedAt || stopping || annotating) return
  setAnnotating(true)
  scheduleAnnotateTimeout()
  void api.post({ type: 'annotate-toggle' }).catch(() => {
    setAnnotating(false)
    annotationNotice = { text: '标注指令未送达', until: Date.now() + 2400 }
  })
})
buttons.pause.addEventListener('click', () => togglePause(true))
buttons.resume.addEventListener('click', () => togglePause(false))
buttons.stop.addEventListener('click', () => { void (mode === 'record' ? stopRecording() : stopLongshot(false)) })
buttons.cancel.addEventListener('click', () => {
  // 主页面发来的取消已经确认。只有控制条自身的丢弃操作在这里询问。
  if (startedAt && bar.dataset.state !== 'error' && !window.confirm('放弃本次' + (mode === 'record' ? '录屏' : '长截图') + '？')) return
  void cancel()
})

addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (!startedAt) void cancel()
    else if (mode === 'record') void stopRecording()
    else void stopLongshot(false)
  }
})
addEventListener('pagehide', () => {
  stopping = true
  savingRecording = false
  cancelTransfer()
  releaseStream()
}, { once: true })

if (mode !== 'record' && mode !== 'longshot') {
  fail(new Error('采集模式无效，请重新开始'))
} else {
  label.textContent = mode === 'record' ? '录屏' : '长截图'
  // 打开即开始：用户已在选区页亲手确认过范围，这里不再要求点第二个「开始」。
  // 取流必须发生在真实手势内，窗口创建本身由那次点击带动，自动开录仍是同一手势链。
  sub.textContent = mode === 'record' ? `正在开始 · ${withAudio ? '含系统声音' : '无声录制'}` : '滚动页面采集'
  controls(['cancel'])
  // 先等主页面装好处理器，再开录；之后每一条 started/failed 都有人接。
  void ownerAttached.then(() => { if (!stopping) return mode === 'record' ? startRecording() : startLongshot() })
}

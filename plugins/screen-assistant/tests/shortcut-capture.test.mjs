import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { before, test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'

const bridge = new EventEmitter()
const display = { id: 0, scaleFactor: 2, bounds: { x: -960, y: 120, width: 960, height: 600 } }
const bounds = { x: 0, y: 0, width: 960, height: 600 }
const whole = { x: 0, y: 0, width: 1920, height: 1200 }
const original = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8O8AAAAASUVORK5CYII='
const annotated = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
let openRegion, captureStill, runCaptureCommand, startLongshot, startRecorder, copyImage

before(async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { enest: bridge } })
  try {
    ;({ openRegion } = await import('../src/lib/surfaces.js'))
    ;({ captureStill, runCaptureCommand, startLongshot, startRecorder } = await import('../src/lib/session.js'))
    ;({ copyImage } = await import('../src/lib/files.js'))
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  }
})

function request(code, reason = 'shortcut') {
  const controller = new AbortController()
  const signal = controller.signal
  return {
    code, reason, shortcutDisplayId: 0,
    cancel: () => controller.abort(),
    signal: {
      throwIfAborted: () => signal.throwIfAborted(),
      onAbort(callback) {
        signal.addEventListener('abort', callback)
        return () => signal.removeEventListener('abort', callback)
      }
    }
  }
}

function fixture({ holdPresent = false, failBar = false, failFrame = false } = {}) {
  const events = [], captures = [], opened = [], closed = [], saved = [], updates = [], sent = []
  const presenting = Promise.withResolvers(), present = Promise.withResolvers(), attached = Promise.withResolvers()
  const message = (windowId, data) => bridge.emit('auxiliary.message', { windowId, data })
  bridge.screen = {
    async displays() { return [display] },
    async capture(options) {
      events.push('capture')
      captures.push(options)
      return { dataUrl: original, displayId: 0, width: 1, height: 1 }
    }
  }
  bridge.auxiliary = {
    async open(options) {
      const windowId = options.entry.split('/').pop()
      events.push(windowId)
      opened.push(options)
      if (failFrame && windowId === 'frame.html') throw new Error('窗口额度已满')
      if (failBar && windowId === 'bar.html') throw new Error('未能打开控制条')
      return { windowId }
    },
    async send(windowId, command, update) {
      sent.push({ windowId, command })
      if (update) updates.push({ windowId, command, update })
      if (command.type === 'attached' && windowId === 'region.html') queueMicrotask(() => message(windowId, { type: 'ready' }))
      if (command.type === 'attached' && windowId === 'bar.html') attached.resolve()
      if (command.type === 'present') {
        presenting.resolve()
        if (holdPresent) await present.promise
      }
    },
    async close(windowId) {
      closed.push(windowId)
      bridge.emit('auxiliary.closed', { windowId })
      return true
    }
  }
  bridge.files = { stream: {
    async open() { return { streamId: 'still' } },
    async write(_streamId, _sequence, bytes) { saved.push(Buffer.from(bytes)) },
    async finish() { return { id: 'stored', size: Buffer.concat(saved).length } },
    async abort() {}
  } }
  return { events, captures, opened, closed, saved, updates, sent, message, presenting: presenting.promise,
    show: present.resolve, attached: attached.promise, library: { async addSaved(entry) { return entry } } }
}

test('普通入口保留视图，后台请求不能自动截图', async () => {
  for (const [reason, target] of [['quick', 'quick'], ['workspace', 'shell'], ['mcp'], ['resident-restore'], ['index-sync']]) {
    const result = await runCaptureCommand(request('capture', reason), assert.fail, assert.fail)
    assert.deepEqual(result, target ? { type: 'view', target } : { type: 'done' })
  }
  await assert.rejects(runCaptureCommand({ ...request('capture'), shortcutDisplayId: undefined }, assert.fail, assert.fail), /屏幕/)
})

test('快捷键先抓指定屏的静帧，选区首显即回执，标注结果不重截', async () => {
  const native = fixture({ holdPresent: true })
  let selection, completed = false
  const done = runCaptureCommand(request('capture'), (action, options) => {
    assert.equal(action, 'image')
    assert.equal(options.shortcutDisplayId, 0)
    selection = openRegion({ display, prefer: action, ...options })
    return selection
  }, assert.fail).then(result => { completed = true; return result })
  await native.presenting
  assert.equal(completed, false)
  assert.deepEqual(native.events, ['capture', 'region.html'])
  assert.equal(native.opened[0].focus, false)
  assert.equal(native.opened[0].visible, false)
  assert.equal(native.opened[0].data.dataUrl, original)
  assert.equal(native.opened[0].capture, undefined)
  assert.deepEqual(native.updates[0].update, { visible: true, focus: false })
  native.show()
  assert.deepEqual(await done, { type: 'done' })
  assert.deepEqual(native.closed, [])
  native.message('region.html', { type: 'confirm-frame', action: 'pin', bounds, width: 1, height: 1, bytes: annotated.length, pieces: 1 })
  native.message('region.html', { type: 'confirm-frame-chunk', index: 0, data: annotated })
  const result = await selection
  assert.equal(result.shotAction, 'pin')
  assert.deepEqual(native.closed, ['region.html'])
  const shot = await captureStill({ ...result, display, library: native.library })
  assert.equal(shot.shotDataUrl, annotated)
  assert.equal(shot.item.source, 'capture')
  assert.equal(Buffer.concat(native.saved).toString('base64'), annotated.split(',')[1])
  assert.deepEqual(native.captures, [{ displayId: 0 }])
})

test('未标注的整屏确认可直接使用原图，取消和传输中断不保存也不补拍', async () => {
  for (const mode of ['original', 'cancel', 'incomplete', 'no-frame']) {
    const native = fixture()
    const selection = openRegion({ display, full: true })
    await native.presenting
    await nextTurn()
    assert.equal(native.opened[0].data.full, true)
    if (mode === 'original') {
      native.message('region.html', { type: 'confirm-original', action: 'confirm', bounds: whole })
      const result = await captureStill({ ...await selection, display, library: native.library })
      assert.equal(result.shotDataUrl, original)
      assert.equal(result.item.source, 'fullscreen')
    } else if (mode === 'cancel') {
      native.message('region.html', { type: 'cancel' })
      assert.equal(await selection, null)
    } else {
      if (mode === 'incomplete') {
        native.message('region.html', { type: 'confirm-frame', action: 'save', bounds, width: 1, height: 1, bytes: original.length, pieces: 1 })
        native.message('region.html', { type: 'confirm-frame-chunk', index: 1, data: original })
      } else native.message('region.html', { type: 'confirm', action: 'save', bounds })
      await assert.rejects(selection, /完整/)
    }
    if (mode !== 'original') assert.deepEqual(native.saved, [])
    assert.deepEqual(native.captures, [{ displayId: 0 }])
    assert.deepEqual(native.closed, ['region.html'])
  }
})

test('首显回执前取消，销毁迟到的选区', async () => {
  const native = fixture({ holdPresent: true })
  const activation = request('full')
  const done = runCaptureCommand(activation, (_action, options) => openRegion({ display, full: true, ...options }), assert.fail)
  await native.presenting
  activation.cancel()
  await assert.rejects(done, /取消/)
  native.show()
  await nextTurn()
  assert.deepEqual(native.closed, ['region.html'])
  assert.deepEqual(native.saved, [])
})

test('大图仅回传标注层，按同一底图合成，贴图首帧就绪前保留原选区', async () => {
  const native = fixture()
  const drawn = [], firstFrame = Promise.withResolvers(), pinning = Promise.withResolvers()
  const previousImage = Object.getOwnPropertyDescriptor(globalThis, 'Image')
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  class ImageStub {
    naturalWidth = 1
    naturalHeight = 1
    set src(value) { this.source = value; queueMicrotask(() => this.onload()) }
  }
  Object.defineProperty(globalThis, 'Image', { configurable: true, value: ImageStub })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement() {
      return { getContext: () => ({ drawImage: (source, ...args) => drawn.push([source.source, ...args]) }), toDataURL: () => annotated }
    }
  } })
  try {
    const selection = openRegion({ display, onPin: shot => { pinning.resolve(shot); return firstFrame.promise } })
    await native.presenting
    await nextTurn()
    native.message('region.html', { type: 'confirm-frame', action: 'pin', layer: true, bounds, width: 1, height: 1, bytes: annotated.length, pieces: 1 })
    native.message('region.html', { type: 'confirm-frame-chunk', index: 0, data: annotated })
    const pin = await pinning.promise
    assert.equal(pin.dataUrl, annotated)
    assert.deepEqual(drawn, [[original, 0, 0, 1, 1, 0, 0, 1, 1], [annotated, 0, 0]])
    assert.equal(native.updates[1].command.type, 'pinning')
    assert.deepEqual(native.updates[1].update, { interaction: 'passthrough' })
    assert.deepEqual(native.closed, [])
    firstFrame.resolve()
    await selection
    assert.deepEqual(native.closed, ['region.html'])
    assert.equal(native.captures.length, 1)
  } finally {
    if (previousImage) Object.defineProperty(globalThis, 'Image', previousImage)
    else delete globalThis.Image
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument)
    else delete globalThis.document
  }
})

test('取消选区不创建贴图，贴图启动异常仍移除选区并保留标注图', async () => {
  for (const cancel of [true, false]) {
    const native = fixture()
    let pins = 0
    const selection = openRegion({ display, onPin: async () => { pins++; throw new Error('贴图已关闭') } })
    await native.presenting
    await nextTurn()
    if (cancel) {
      native.message('region.html', { type: 'cancel' })
      assert.equal(await selection, null)
      assert.equal(pins, 0)
    } else {
      native.message('region.html', { type: 'confirm-frame', action: 'pin', bounds, width: 1, height: 1, bytes: annotated.length, pieces: 1 })
      native.message('region.html', { type: 'confirm-frame-chunk', index: 0, data: annotated })
      const result = await selection
      assert.equal(result.pinError, '贴图已关闭')
      assert.equal(result.dataUrl, annotated)
      assert.equal(pins, 1)
    }
    assert.deepEqual(native.closed, ['region.html'])
  }
})

test('录屏和长截图复用原选区边框，仅录屏沿用用户声音设置', async () => {
  for (const prefer of ['record', 'longshot']) {
    const native = fixture()
    const selection = openRegion({ display, prefer, withAudio: true })
    await native.presenting
    await nextTurn()
    native.message('region.html', { type: 'confirm', action: prefer, bounds, withAudio: false })
    const result = await selection
    assert.equal(result.frameId, 'region.html')
    assert.deepEqual(native.updates[1].update, { interaction: 'passthrough' })
    assert.deepEqual(native.closed, [])
    const start = prefer === 'record' ? startRecorder : startLongshot
    const session = await start({ ...result, display, library: native.library })
    assert.deepEqual(native.events, ['region.html', 'bar.html'])
    const bar = native.opened[1]
    assert.equal(bar.focus, true)
    assert.equal(bar.displayId, 0)
    assert.deepEqual(bar.capture, { displayId: 0, autoStart: true, ...(prefer === 'record' ? { withAudio: true } : {}) })
    await session.cancel()
    assert.deepEqual(native.closed, ['bar.html', 'region.html'])
  }
})

test('控制条启动失败也回收已交接的边框，不切换主窗口', async () => {
  const native = fixture({ failBar: true })
  await assert.rejects(startRecorder({ display, bounds, frameId: 'region.html' }), /控制条/)
  assert.deepEqual(native.closed, ['region.html'])
})

test('范围框创建失败或交接窗口已失效时不打开采集控制条', async () => {
  for (const start of [startLongshot, startRecorder]) {
    const unavailable = fixture({ failFrame: true })
    await assert.rejects(start({ display, bounds: whole }), /范围框.*未开始采集.*窗口额度已满/)
    assert.deepEqual(unavailable.events, ['frame.html'])
    assert.deepEqual(unavailable.opened[0].data.bounds, whole)
    assert.equal(unavailable.opened[0].interaction, 'passthrough')
    assert.deepEqual(unavailable.closed, [])

    const retired = fixture()
    bridge.auxiliary.send = async () => { throw new Error('选区已关闭') }
    await assert.rejects(start({ display, bounds, frameId: 'region.html' }), /范围框不可用/)
    assert.deepEqual(retired.opened, [])
    assert.deepEqual(retired.closed, ['region.html'])
  }
})

test('控制条加载过程中范围框消失，迟到的控制条不发起取流', async () => {
  const native = fixture()
  const open = bridge.auxiliary.open
  const pendingBar = Promise.withResolvers(), resume = Promise.withResolvers()
  bridge.auxiliary.open = async options => {
    const result = await open(options)
    if (options.capture) { pendingBar.resolve(); await resume.promise }
    return result
  }
  const opening = startRecorder({ display, bounds: whole, onPresented: assert.fail })
  await pendingBar.promise
  bridge.emit('auxiliary.closed', { windowId: 'frame.html' })
  resume.resolve()
  await assert.rejects(opening, /范围框已关闭/)
  assert.equal(native.sent.some(({ command }) => command.type === 'attached'), false)
  assert.deepEqual(native.closed, ['bar.html'])
})

test('全屏录屏取流回执前失去范围框，不把迟到的开始消息当成功', async () => {
  const native = fixture()
  let presented = false
  const opening = startRecorder({ display, bounds: whole, onPresented: () => { presented = true } })
  await native.attached
  await nextTurn()
  bridge.emit('auxiliary.closed', { windowId: 'frame.html' })
  native.message('bar.html', { type: 'started' })
  await assert.rejects(opening, /范围框已关闭/)
  assert.equal(presented, false)
  assert.deepEqual(native.closed, ['bar.html'])
})

test('大图超出剪贴板限制时提示导出，原图仍可存入媒体库', async () => {
  const native = fixture()
  let writes = 0
  bridge.clipboard = { async writeImage() { writes++; throw new Error('Clipboard image exceeds 8 MiB') } }
  await assert.rejects(copyImage(original, { width: 5120, height: 3840 }), /从媒体库导出原图/)
  await assert.rejects(copyImage('x'.repeat(12 * 1024 * 1024 + 1)), /从媒体库导出原图/)
  assert.equal(writes, 0)
  await assert.rejects(copyImage(original), /从媒体库导出原图/)
  assert.equal(writes, 1)
  bridge.clipboard.writeImage = async () => { throw new Error('Clipboard image dimensions exceed limit') }
  await assert.rejects(copyImage(original, undefined, '请保存到文件'), /请保存到文件/)
  bridge.clipboard.writeImage = async () => false
  await assert.rejects(copyImage(original), /复制失败/)
  bridge.clipboard.writeImage = async () => true
  assert.equal(await copyImage(original), true)
  await captureStill({ display, bounds, library: native.library, dataUrl: original, width: 1, height: 1 })
  assert.equal(Buffer.concat(native.saved).toString('base64'), original.split(',')[1])
})

function beginTransfer(native, start) {
  const bytes = Uint8Array.of(1, 2).buffer
  native.message('bar.html', { type: 'started' })
  if (start === startRecorder) native.message('bar.html', { type: 'chunk', sequence: 0, bytes })
  else {
    native.message('bar.html', { type: 'image-start', bytes: bytes.byteLength, width: 1, height: 1 })
    native.message('bar.html', { type: 'image-chunk', seq: 0, bytes })
  }
}

test('采集中意外失去独立范围框或选区边框，立即关闭取流窗口并中止文件', async () => {
  for (const start of [startLongshot, startRecorder]) {
    for (const frameId of ['region.html', 'frame.html']) {
      const native = fixture(), aborted = [], states = []
      bridge.files.stream.abort = async streamId => { aborted.push(streamId) }
      const session = await start({ display, bounds, library: native.library, onState: state => states.push(state),
        ...(frameId === 'region.html' ? { frameId } : {}) })
      beginTransfer(native, start)
      await nextTurn()
      bridge.emit('auxiliary.closed', { windowId: frameId })
      assert.deepEqual(native.closed, ['bar.html'])
      await assert.rejects(session.done, /范围框已关闭，已停止/)
      assert.deepEqual(aborted, ['still'])
      assert.equal(states.at(-1), 'error')
      await session.cancel()
      assert.deepEqual(native.closed, ['bar.html'])
    }
  }
})

test('正常停止后关窗或保存时收到边框关闭通知，不丢弃已完整传输的文件', async () => {
  for (const start of [startLongshot, startRecorder]) {
    for (const closeDuringCommit of [false, true]) {
      const native = fixture(), states = []
      const session = await start({ display, bounds, library: native.library, frameId: 'region.html', onState: state => states.push(state) })
      beginTransfer(native, start)
      await nextTurn()
      native.message('bar.html', start === startRecorder
        ? { type: 'stopped', bytes: 2, chunks: 1, width: 1, height: 1, audio: false, durationMs: 80 }
        : { type: 'image-end', width: 1, height: 1 })
      if (closeDuringCommit) bridge.emit('auxiliary.closed', { windowId: 'region.html' })
      assert.equal((await session.done).source, start === startRecorder ? 'record' : 'longshot')
      assert.deepEqual(native.closed, closeDuringCommit ? ['bar.html'] : ['bar.html', 'region.html'])
      assert.equal(states.at(-1), 'done')
      assert.equal(states.includes('error'), false)
    }
  }
})

test('录制传输中取消立即关闭窗口，迟到的文件句柄只回收不写入', async () => {
  for (const start of [startLongshot, startRecorder]) {
    const native = fixture()
    const opening = Promise.withResolvers(), opened = Promise.withResolvers(), aborted = []
    bridge.files.stream.open = () => { opening.resolve(); return opened.promise }
    bridge.files.stream.abort = async streamId => { aborted.push(streamId) }
    const session = await start({ display, bounds, frameId: 'region.html', library: native.library })
    beginTransfer(native, start)
    await opening.promise
    const cancelling = session.cancel()
    await nextTurn()
    assert.deepEqual(native.closed, ['bar.html', 'region.html'])
    opened.resolve({ streamId: 'partial' })
    await cancelling
    assert.equal(await session.done, null)
    assert.deepEqual(aborted, ['partial'])
    assert.deepEqual(native.saved, [])
  }
})

test('录制或长图分片回执未送达时中止文件并清除边框', async () => {
  for (const start of [startLongshot, startRecorder]) {
    const native = fixture()
    const aborted = []
    bridge.files.stream.abort = async streamId => { aborted.push(streamId) }
    const session = await start({ display, bounds, frameId: 'region.html', library: native.library })
    bridge.auxiliary.send = async () => { throw new Error('Auxiliary message rate limit reached') }
    beginTransfer(native, start)
    await assert.rejects(session.done, /传输中断/)
    assert.deepEqual(aborted, ['still'])
    assert.deepEqual(native.closed, ['bar.html', 'region.html'])
  }
})

test('全屏录屏等取流成功再回执，等待时取消则关闭控制条和边框', async () => {
  for (const abort of [true, false]) {
    const native = fixture()
    const activation = request('record-full')
    let recording, completed = false
    const done = runCaptureCommand(activation, (action, options) => {
      assert.equal(action, 'record-full')
      recording = startRecorder({ display, bounds: whole, ...options })
      return recording
    }, assert.fail).then(result => { completed = true; return result })
    await native.attached
    await nextTurn()
    assert.equal(completed, false)
    assert.deepEqual(native.events, ['frame.html', 'bar.html'])
    if (abort) {
      activation.cancel()
      await assert.rejects(done, /取消/)
    } else {
      native.message('bar.html', { type: 'started' })
      assert.deepEqual(await done, { type: 'done' })
      await (await recording).cancel()
    }
    assert.deepEqual(native.closed, ['bar.html', 'frame.html'])
  }
})

test('贴图打开中或显示后关闭都只通知一次，并忽略关闭后的消息', async () => {
  const { createNativeSurfaces } = await import('@enest/native-surfaces')
  for (const closeDuringOpen of [true, false]) {
    const host = new EventEmitter(), received = []
    const windowId = 'pin-text.html'
    host.auxiliary = { async open() { return { windowId } } }
    const message = type => host.emit('auxiliary.message', { windowId, data: { type } })
    const close = () => host.emit('auxiliary.closed', { windowId })
    const opening = createNativeSurfaces(host).pin.open({ dataUrl: original, onMessage: event => {
      received.push(event.data?.type ?? event.type)
      if (event.type === 'auxiliary.closed') message('copy')
    } })
    if (!closeDuringOpen) await opening
    message('pin-ready')
    close()
    message('annotate')
    close()
    await opening
    message('save')
    close()
    assert.deepEqual(received, ['pin-ready', 'auxiliary.closed'])
  }
})

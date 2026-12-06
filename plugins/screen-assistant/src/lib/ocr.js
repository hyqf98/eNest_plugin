/** 截图取字：在 Worker 中运行 PP-OCR，返回带原图坐标的文字行。模型与运行时随插件分发，全程离线。 */

let worker = null
let sequence = 0
const pending = new Map()
let chain = Promise.resolve()
let failure = null
let retryAt = 0
// 线程启动或模型加载失败后先冷却，避免连续贴图时反复拉起必然失败的线程。
const COOLDOWN = 30_000

function dispose() {
  if (!worker) return
  try { worker.terminate() } catch { /* 线程可能已退出 */ }
  worker = null
}

function failAll(error, onlyId) {
  const failure_ = new Error(String(error?.message || error || '文字识别失败'))
  const targets = onlyId === undefined ? [...pending.entries()] : [[onlyId, pending.get(onlyId)]]
  for (const [id, request] of targets) {
    if (!request) continue
    pending.delete(id)
    request.reject(failure_)
  }
  // 单个任务的失败（如图片解码不了）不代表线程不可用；只有线程级错误才销毁并进入冷却。
  if (onlyId !== undefined) return
  dispose()
  failure = failure_
  retryAt = Date.now() + COOLDOWN
}

function ensure() {
  if (worker) return worker
  if (failure) {
    if (Date.now() < retryAt) throw failure
    failure = null
  }
  worker = new Worker(new URL('./ocr.worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = event => {
    const data = event.data
    if (data?.type === 'result') {
      const request = pending.get(data.id)
      if (!request) return
      pending.delete(data.id)
      request.resolve(data)
    } else if (data?.type === 'error') failAll(new Error(data.message || '文字识别失败'), data.id)
  }
  worker.onerror = event => failAll(new Error(event.message || '文字识别线程异常'))
  worker.onmessageerror = () => failAll(new Error('文字识别线程无法启动'))
  return worker
}

function call(type, payload, transfer) {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    try { ensure().postMessage({ type, id, ...payload }, transfer) }
    catch (error) { pending.delete(id); reject(error instanceof Error ? error : new Error(String(error))) }
  })
}

function base64ToBytes(dataUrl) {
  const value = String(dataUrl || '')
  const comma = value.indexOf(',')
  if (comma < 0) throw new Error('图片数据无效')
  const binary = atob(value.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * 识别一张图片，同一时刻只跑一个任务（WASM 推理占满单核，排队比并发更快出首结果）。
 * 返回 { lines, text, width, height, elapsedMs }；lines 为按行分组的 { text, x, y, width, height }。
 */
export function recognize(dataUrl, { signal } = {}) {
  const run = async () => {
    signal?.throwIfAborted()
    const mime = /^data:([^;,]+)/.exec(String(dataUrl || ''))?.[1] || 'image/png'
    const buffer = base64ToBytes(dataUrl).buffer
    const result = await call('recognize', { buffer, mime }, [buffer])
    return {
      lines: result.lines.map(line => line.map(({ text, box }) => ({ text, ...box }))),
      text: result.text,
      width: result.width,
      height: result.height,
      elapsedMs: result.elapsedMs
    }
  }
  const task = chain.then(run, run)
  chain = task.then(() => {}, () => {})
  return task
}

/** 释放线程与模型内存；之后再次调用 recognize 会重新加载。 */
export function releaseOcr() {
  failAll(new Error('文字识别已释放'))
  failure = null
  retryAt = 0
}

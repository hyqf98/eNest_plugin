/* OCR Worker：加载 ONNX Runtime 与 PP-OCR 模型，识别图中文字并回传每行文字的原图坐标。 */
/* 配置顺序有约束：ppu-paddle-ocr/web 在模块求值时若发现 wasmPaths 为空会写入 CDN 默认值，
   而插件会话只放行同源请求，所以必须先导入 onnxruntime-web 设好本地路径，再动态导入它。
   必须与该包导入同一个入口（"onnxruntime-web"），否则会出现两份运行时，本地路径设置不到包那一份。 */
import * as ort from 'onnxruntime-web'

/** Worker 产物位于 assets/app/，随包静态资源位于 assets/vendor/；相对 Worker 自身解析可兼容 base: './'。
 *  路径必须逐个写成字面量：打包器会把 new URL(模板字符串, import.meta.url) 改写成对空对象取键，运行时得到 undefined。 */
const ORT_WASM = new URL(/* @vite-ignore */ '../../assets/vendor/ort/ort-wasm-simd-threaded.wasm', import.meta.url).href
const ORT_LOADER = new URL(/* @vite-ignore */ '../../assets/vendor/ort/ort-wasm-simd-threaded.mjs', import.meta.url).href
const MODEL_DETECTION = new URL(/* @vite-ignore */ '../../assets/vendor/ocr-models/PP-OCRv5_mobile_det_infer.onnx', import.meta.url).href
const MODEL_RECOGNITION = new URL(/* @vite-ignore */ '../../assets/vendor/ocr-models/PP-OCRv5_mobile_rec_infer.onnx', import.meta.url).href
const MODEL_DICTIONARY = new URL(/* @vite-ignore */ '../../assets/vendor/ocr-models/ppocrv5_dict.txt', import.meta.url).href

ort.env.wasm.wasmPaths = { mjs: ORT_LOADER, wasm: ORT_WASM }
// 插件页面没有跨源隔离头，ORT 多线程不可用；显式置 1，避免它尝试派生 pthread 后失败。
ort.env.wasm.numThreads = 1

let service = null
let initializing = null

async function ensureService() {
  if (service) return service
  if (!initializing) {
    initializing = (async () => {
      const { PaddleOcrService } = await import('ppu-paddle-ocr/web')
      const instance = new PaddleOcrService({
        model: { detection: MODEL_DETECTION, recognition: MODEL_RECOGNITION, charactersDictionary: MODEL_DICTIONARY },
        // 只用 WebAssembly：WebGPU 需要额外的 jsep 运行时文件，且在截图取字场景收益不稳定。
        session: { executionProviders: ['wasm'] }
      })
      await instance.initialize()
      service = instance
      return instance
    })().catch(error => {
      initializing = null
      throw error
    })
  }
  return initializing
}

self.onmessage = async event => {
  const message = event.data
  if (!message || typeof message !== 'object') return
  const started = performance.now()
  try {
    if (message.type === 'init') {
      const instance = await ensureService()
      self.postMessage({ type: 'ready', elapsedMs: Math.round(performance.now() - started), providers: instance.options?.session?.executionProviders })
      return
    }
    if (message.type === 'recognize') {
      const instance = await ensureService()
      // 该包的 Web 平台层只接受 canvas（按 getContext 判定），ImageBitmap 需先画到离屏画布。
      const bitmap = await createImageBitmap(new Blob([message.buffer], { type: message.mime || 'image/png' }))
      const { width, height } = bitmap
      const canvas = new OffscreenCanvas(width, height)
      canvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0)
      bitmap.close?.()
      const result = await instance.recognize(canvas)
      self.postMessage({
        type: 'result',
        id: message.id,
        width,
        height,
        text: result.text,
        confidence: result.confidence,
        lines: result.lines.map(line => line.map(({ text, box, confidence }) => ({ text, box, confidence }))),
        elapsedMs: Math.round(performance.now() - started)
      })
    }
  } catch (error) {
    self.postMessage({ type: 'error', id: message.id, message: String(error?.message || error) })
  }
}

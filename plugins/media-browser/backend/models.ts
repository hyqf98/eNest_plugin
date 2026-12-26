/** 用户启动智能整理后下载固定版本的模型。只传输公开模型，照片和特征均留在本机。 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { acquireActivity, currentScope, onShutdown, requestHost } from './runtime.ts'

interface Asset { url: string; bytes: number; sha?: string }
const assets: Record<'topics' | 'faces', Asset[]> = {
  "topics": [
    {
      "url": "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/f26904860903e70e050b8f48255e5f48401816e9/onnx/model_quantized.onnx",
      "bytes": 190842404,
      "sha": "a2c2849329eafb24100acec5a9421a39f8cb445296444c5c98855b69e5e7a751"
    },
    {
      "url": "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/f26904860903e70e050b8f48255e5f48401816e9/vocab.txt",
      "bytes": 109540
    }
  ],
  "faces": [
    {
      "url": "https://huggingface.co/opencv/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/face_detection_yunet_2023mar.onnx",
      "bytes": 232589,
      "sha": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
    },
    {
      "url": "https://huggingface.co/opencv/face_recognition_sface/resolve/3d7082438a6e4551e840c9b2bb60b71e8da4b524/face_recognition_sface_2021dec.onnx",
      "bytes": 38696353,
      "sha": "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"
    }
  ]
}

const published = new Map<string, string>()
let progress = { running: false, received: 0, total: 0, tokens: [] as string[], error: '' }
let controller: AbortController | undefined

export function modelFile(token: string) { return published.get(token) }
export function modelStatus() { return progress }
export function cancelModels() { controller?.abort() }
onShutdown(cancelModels)

async function valid(path: string, asset: Asset): Promise<boolean> {
  if ((await stat(path).catch(() => null))?.size !== asset.bytes) return false
  if (!asset.sha) return true
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex') === asset.sha
}

async function download(path: string, asset: Asset, signal: AbortSignal) {
  if (await valid(path, asset)) { progress.received += asset.bytes; return }
  const stream = await requestHost<{ streamId: string; status: number }>('network.open', {
    url: asset.url, maxBytes: asset.bytes, timeoutMs: 120000,
  }, 125000)
  const part = path + '.' + randomUUID() + '.part'
  const close = () => requestHost('network.close', { streamId: stream.streamId }).catch(() => undefined)
  const stop = () => { void close() }
  signal.addEventListener('abort', stop, { once: true })
  try {
    if (stream.status !== 200) throw new Error('模型下载失败，服务返回 ' + stream.status)
    const file = await open(part, 'wx', 0o600)
    try {
      while (true) {
        signal.throwIfAborted()
        const chunk = await requestHost<{ bytes: Uint8Array; done: boolean }>('network.read', { streamId: stream.streamId, maxBytes: 262144 })
        if (chunk.bytes?.length) {
          await file.writeFile(chunk.bytes)
          progress.received += chunk.bytes.length
        }
        if (chunk.done) break
      }
    } finally { await file.close() }
    if (!await valid(part, asset)) throw new Error('模型校验失败，请重新下载')
    signal.throwIfAborted()
    await rename(part, path)
  } finally {
    signal.removeEventListener('abort', stop)
    await close()
    await rm(part, { force: true })
  }
}

async function prepare(kind: keyof typeof assets, signal: AbortSignal) {
  const release = await acquireActivity('准备本地照片分析模型')
  try {
    const dir = join(currentScope().context.appDataPath, 'media-browser', 'models')
    await mkdir(dir, { recursive: true })
    for (const asset of assets[kind]) {
      signal.throwIfAborted()
      const path = join(dir, asset.sha ?? 'chinese-clip-f2690486.txt')
      await download(path, asset, signal)
      const token = randomUUID()
      published.set(token, path)
      progress.tokens.push(token)
    }
  } finally { await release() }
}

export function loadModels(kind: keyof typeof assets) {
  if (controller) throw new Error('正在准备模型，请稍后再试')
  controller = new AbortController()
  const { signal } = controller
  published.clear()
  progress = { running: true, received: 0, total: assets[kind].reduce((sum, a) => sum + a.bytes, 0), tokens: [], error: '' }
  void prepare(kind, signal).catch(error => {
    progress.error = signal.aborted ? '已暂停' : '模型准备失败，请检查网络后重试。' + String(error.message ?? '')
  }).finally(() => { progress.running = false; controller = undefined })
  return progress
}

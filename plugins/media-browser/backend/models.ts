/** 用户启动智能整理后下载固定版本的模型。只传输公开模型，照片和特征均留在本机。 */
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, createReadStream, fstatSync, openSync, type BigIntStats } from 'node:fs'
import { lstat, open, realpath, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { acquireActivity, currentScope, mediaDataDirectory, onShutdown, requestHost } from './runtime.ts'

type Asset = { url: string; bytes: number } & ({ sha: string; gitBlob?: never } | { gitBlob: string; sha?: never })
const assets: Record<'topics' | 'faces', Asset[]> = {
  "topics": [
    {
      "url": "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/f26904860903e70e050b8f48255e5f48401816e9/onnx/model_quantized.onnx",
      "bytes": 190842404,
      "sha": "a2c2849329eafb24100acec5a9421a39f8cb445296444c5c98855b69e5e7a751"
    },
    {
      "url": "https://huggingface.co/Xenova/chinese-clip-vit-base-patch16/resolve/f26904860903e70e050b8f48255e5f48401816e9/vocab.txt",
      "bytes": 109540,
      // 固定提交中词表的 Git 文件标识。词表与模型一起校验，不能只看长度。
      "gitBlob": "ca4f9781030019ab9b253c6dcb8c7878b6dc87a5"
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

const published = new Map<string, { path: string; identity: string }>()
let progress = { running: false, received: 0, total: 0, tokens: [] as string[], error: '' }
let controller: AbortController | undefined

function identity(info: BigIntStats): string {
  return [info.dev, info.ino, info.birthtimeNs, info.size, info.mtimeNs].join(':')
}

/** 用已打开的文件交给回环服务，避免校验后路径被替换或重定向到无关文件。 */
export function modelFile(token: string) {
  const model = published.get(token)
  if (!model) return
  const fd = openSync(model.path, 'r')
  try {
    const info = fstatSync(fd, { bigint: true })
    if (!info.isFile() || identity(info) !== model.identity) throw new Error('模型文件已变更')
    return { stream: createReadStream(model.path, { fd }), size: Number(info.size) }
  } catch (error) {
    closeSync(fd)
    throw error
  }
}
export function modelStatus() { return progress }
export function cancelModels() { controller?.abort() }
onShutdown(cancelModels)

async function verifiedIdentity(path: string, asset: Asset, signal: AbortSignal): Promise<string | undefined> {
  try {
    const info = await lstat(path, { bigint: true })
    if (!info.isFile() || Number(info.size) !== asset.bytes || await realpath(path) !== path) return
    const file = await open(path, 'r')
    try {
      const before = identity(info)
      if (identity(await file.stat({ bigint: true })) !== before) return
      const hash = asset.sha ? createHash('sha256') : createHash('sha1').update('blob ' + asset.bytes + '\0')
      for await (const bytes of file.createReadStream({ signal, autoClose: false })) hash.update(bytes)
      if (hash.digest('hex') !== (asset.sha ?? asset.gitBlob)) return
      if (identity(await file.stat({ bigint: true })) === before) return before
    } finally { await file.close() }
  } catch {
    signal.throwIfAborted()
  }
}

async function download(path: string, asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted()
  const stream = await requestHost<{ streamId: string; status: number }>('network.open', {
    url: asset.url, maxBytes: asset.bytes, timeoutMs: 115_000,
  }, 120_000)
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
        const chunk = await requestHost<{ bytes: Uint8Array; done: boolean }>('network.read', { streamId: stream.streamId, maxBytes: 262144 }, 120_000)
        if (chunk.bytes?.length) {
          await file.writeFile(chunk.bytes)
          progress.received += chunk.bytes.length
        }
        if (chunk.done) break
      }
    } finally { await file.close() }
    const verified = await verifiedIdentity(part, asset, signal)
    if (!verified) throw new Error('模型校验失败，请重新下载')
    signal.throwIfAborted()
    await rename(part, path)
    return verified
  } finally {
    signal.removeEventListener('abort', stop)
    await Promise.all([rm(part, { force: true }), close()])
  }
}

async function prepare(kind: keyof typeof assets, signal: AbortSignal) {
  const release = await acquireActivity('准备本地照片分析模型')
  try {
    const dir = mediaDataDirectory('models')
    const legacy = join(currentScope().context.appDataPath, 'media-browser', 'models')
    for (const asset of assets[kind]) {
      signal.throwIfAborted()
      const name = asset.sha ?? 'chinese-clip-f2690486.txt'
      let path = join(dir, name)
      let verified = await verifiedIdentity(path, asset, signal)
      if (!verified && dir !== legacy) {
        // 旧目录仅按固定文件名只读复用，内容必须与发布版本完全匹配。
        const old = join(legacy, name)
        verified = await verifiedIdentity(old, asset, signal)
        if (verified) path = old
      }
      if (verified) progress.received += asset.bytes
      else verified = await download(path, asset, signal)
      signal.throwIfAborted()
      const token = randomUUID()
      published.set(token, { path, identity: verified })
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
    published.clear()
    progress.tokens = []
    progress.error = signal.aborted ? '已暂停' : '模型准备失败，请检查网络后重试。' + String(error.message ?? '')
  }).finally(() => { progress.running = false; controller = undefined })
  return progress
}

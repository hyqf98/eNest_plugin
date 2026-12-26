/** 在单线程工作区计算中文图文特征和人脸分组。推理输入为本地缩略图，模型固定版本由后端校验。 */
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm'

env.wasm.numThreads = 1
env.wasm.proxy = false
const labels = ['人像', '家庭合影', '自然风景', '山峰', '海边', '湖泊', '日落', '夜景', '建筑', '街道', '车辆', '美食', '宠物', '花草', '鸟类', '雪景', '演出', '运动', '文字文档', '屏幕截图']

async function session(url: string) {
  const result = await fetch(url)
  if (!result.ok) throw new Error('本地模型读取失败')
  return InferenceSession.create(await result.arrayBuffer(), { executionProviders: ['wasm'] })
}

function embedding(values: ArrayLike<number>) {
  const vector = Float32Array.from(values)
  const length = Math.sqrt(vector.reduce((total, v) => total + v * v, 0)) || 1
  return vector.map(value => value / length)
}

export function encode(vector: Float32Array) {
  return btoa(String.fromCharCode(...vector.map(v => Math.round(v * 127) + 128)))
}

export function decode(value: string) {
  return embedding(Array.from(atob(value), n => n.charCodeAt(0) - 128))
}

function dot(a: Float32Array, b: Float32Array) {
  let total = 0
  for (let i = 0; i < a.length; i++) total += a[i] * b[i]
  return total
}

function pixels(canvas: OffscreenCanvas, mode: 'rgb' | 'bgr' | 'clip') {
  const { width, height } = canvas
  const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
  const n = width * height
  const output = new Float32Array(n * 3)
  const mean = [.48145466, .4578275, .40821073]
  const std = [.26862954, .26130258, .27577711]
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) {
      const value = data[i * 4 + (mode === 'bgr' ? 2 - c : c)]
      output[c * n + i] = mode === 'clip' ? (value / 255 - mean[c]) / std[c] : value
    }
  }
  return new Tensor('float32', output, [1, 3, height, width])
}

// 中文按字分词，英文按词表最长前缀切分，保留开头和结束标记。
function tokens(text: string, vocab: Map<string, number>) {
  const result = [vocab.get('[CLS]')!]
  const words = text.toLowerCase().normalize('NFKC').match(/[a-z0-9]+|[^\s]/gu) ?? []
  for (const word of words) {
    let start = 0
    while (start < word.length && result.length < 51) {
      let index: number | undefined
      let end = word.length
      for (; end > start; end--) {
        index = vocab.get((start ? '##' : '') + word.slice(start, end))
        if (index !== undefined) break
      }
      result.push(index ?? vocab.get('[UNK]')!)
      start = index === undefined ? word.length : end
    }
  }
  return [...result, vocab.get('[SEP]')!]
}

export async function topics(urls: string[]) {
  const model = await session(urls[0])
  const text = await (await fetch(urls[1])).text()
  const vocab = new Map(text.split(/\r?\n/).map((value, index) => [value, index]))
  const canvas = new OffscreenCanvas(224, 224)
  async function run(phrases: string[]) {
    const ids = phrases.map(phrase => tokens(phrase, vocab))
    const length = Math.max(...ids.map(row => row.length))
    const inputs: Record<string, Tensor> = { pixel_values: pixels(canvas, 'clip') }
    for (const name of model.inputNames) {
      if (name === 'pixel_values') continue
      const data = new BigInt64Array(ids.length * length)
      ids.forEach((row, i) => row.forEach((v, j) => {
        const value = name === 'input_ids' ? v : name === 'attention_mask' ? 1 : 0
        data[i * length + j] = BigInt(value)
      }))
      inputs[name] = new Tensor('int64', data, [ids.length, length])
    }
    return model.run(inputs)
  }
  const first = await run(labels.map(label => '一张' + label + '的照片'))
  const values = first.text_embeds.data as Float32Array
  const size = values.length / labels.length
  const samples = labels.map((_, i) => embedding(values.slice(i * size, (i + 1) * size)))
  return {
    async query(phrase: string) {
      const result = await run([phrase])
      return embedding(result.text_embeds.data as Float32Array)
    },
    async analyze(image: ImageBitmap) {
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, 224, 224)
      ctx.drawImage(image, 0, 0, 224, 224)
      const result = await run(['照片'])
      const vector = embedding(result.image_embeds.data as Float32Array)
      const scores = samples.map((sample, i) => ({ label: labels[i], score: dot(vector, sample) })).sort((a, b) => b.score - a.score)
      const matches = scores.slice(0, 2).filter(s => s.score >= scores[0].score - .012)
      return { embedding: encode(vector), labels: matches.map(s => s.label) }
    },
  }
}

interface Face { score: number; points: number[]; x: number; y: number; width: number; height: number }

function detect(output: InferenceSession.ReturnType) {
  const candidates: Face[] = []
  for (const stride of [8, 16, 32]) {
    const columns = 640 / stride
    const cls = output['cls_' + stride].data as Float32Array
    const obj = output['obj_' + stride].data as Float32Array
    const boxes = output['bbox_' + stride].data as Float32Array
    const points = output['kps_' + stride].data as Float32Array
    for (let i = 0; i < cls.length; i++) {
      const score = Math.sqrt(Math.max(0, cls[i]) * Math.max(0, obj[i]))
      if (score < .82) continue
      const col = i % columns
      const row = Math.floor(i / columns)
      const width = Math.exp(boxes[i * 4 + 2]) * stride
      const height = Math.exp(boxes[i * 4 + 3]) * stride
      const x = (col + boxes[i * 4]) * stride
      const y = (row + boxes[i * 4 + 1]) * stride
      const marks = Array.from(points.slice(i * 10, i * 10 + 10), (value, j) => (value + (j % 2 ? row : col)) * stride)
      candidates.push({ score, points: marks, x, y, width, height })
    }
  }
  const found: Face[] = []
  for (const entry of candidates.sort((a, b) => b.score - a.score)) {
    if (found.some(f => Math.abs(entry.x - f.x) < f.width * .4 && Math.abs(entry.y - f.y) < f.height * .4)) continue
    found.push(entry)
    if (found.length >= 16) break
  }
  return found
}

/** 将两眼、鼻尖和嘴角拟合到识别模型的标准位置。 */
function align(source: OffscreenCanvas, points: number[]) {
  const target = [38.2946, 51.6963, 73.5318, 51.5014, 56.0252, 71.7366, 41.5493, 92.3655, 70.7299, 92.2041]
  const center = (data: number[], offset: number) => (data[offset] + data[offset + 2] + data[offset + 4] + data[offset + 6] + data[offset + 8]) / 5
  const sx = center(points, 0), sy = center(points, 1)
  const tx = center(target, 0), ty = center(target, 1)
  let a = 0, b = 0, sum = 0
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i] - sx, y = points[i + 1] - sy
    const u = target[i] - tx, v = target[i + 1] - ty
    a += x * u + y * v
    b += x * v - y * u
    sum += x * x + y * y
  }
  a /= sum || 1
  b /= sum || 1
  const canvas = new OffscreenCanvas(112, 112)
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(a, b, -b, a, tx - a * sx + b * sy, ty - b * sx - a * sy)
  ctx.drawImage(source, 0, 0)
  return pixels(canvas, 'rgb')
}

export async function faces(urls: string[], previous: string[]) {
  const detector = await session(urls[0])
  const recognizer = await session(urls[1])
  const prototypes = previous.map(decode)
  const canvas = new OffscreenCanvas(640, 640)
  return async (image: ImageBitmap) => {
    const ctx = canvas.getContext('2d')!
    const scale = 640 / Math.max(image.width, image.height)
    ctx.clearRect(0, 0, 640, 640)
    ctx.drawImage(image, 0, 0, image.width * scale, image.height * scale)
    const output = await detector.run({ [detector.inputNames[0]]: pixels(canvas, 'bgr') })
    const people = new Set<string>()
    const additions: string[] = []
    for (const face of detect(output)) {
      const result = await recognizer.run({ [recognizer.inputNames[0]]: align(canvas, face.points) })
      const vector = embedding(result[recognizer.outputNames[0]].data as Float32Array)
      let best = .45, match = -1
      prototypes.forEach((v, i) => {
        const score = dot(vector, v)
        if (score > best) { match = i; best = score }
      })
      if (match < 0) {
        if (prototypes.length >= 2000) throw new Error('人物分组已达到 2000 组')
        match = prototypes.push(vector) - 1
        additions.push(encode(vector))
      }
      people.add('人物 ' + (match + 1))
    }
    return { people: [...people], additions }
  }
}

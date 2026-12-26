/** 每个整理任务一个独立工作线程，暂停即释放模型和像素缓冲区。 */
import type { topics, faces } from './vision'
let model: Awaited<ReturnType<typeof topics>> | undefined
let people: Awaited<ReturnType<typeof faces>> | undefined

function fingerprint(image: ImageBitmap) {
  const canvas = new OffscreenCanvas(9, 8)
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0, 9, 8)
  const rgba = ctx.getImageData(0, 0, 9, 8).data
  const brightness = (i: number) => rgba[i] * 3 + rgba[i + 1] * 6 + rgba[i + 2]
  let hash = 0n
  const colors = [0, 0, 0]
  for (let i = 0; i < 72; i++) {
    for (let c = 0; c < 3; c++) colors[c] += rgba[i * 4 + c]
    if (i % 9 < 8) hash = (hash << 1n) | BigInt(brightness(i * 4) > brightness(i * 4 + 4))
  }
  return hash.toString(16).padStart(16, '0') + colors.map(value => Math.round(value / 72).toString(16).padStart(2, '0')).join('')
}

self.onmessage = async ({ data }) => {
  try {
    if (data.urls) {
      const vision = await import('./vision')
      if (data.kind === 'topics') model = await vision.topics(data.urls)
      else people = await vision.faces(data.urls, data.previous)
      postMessage({ ready: true })
    } else if (data.query && model) {
      postMessage({ query: await model.query(data.query) })
    } else {
      const response = await fetch(data.url)
      if (!response.ok) { postMessage({ skipped: true }); return }
      const bitmap = await createImageBitmap(await response.blob()).catch(() => null)
      if (!bitmap) { postMessage({ skipped: true }); return }
      try {
        if (model) postMessage(await model.analyze(bitmap))
        else if (people) postMessage(await people(bitmap))
        else postMessage({ fingerprint: fingerprint(bitmap) })
      } finally { bitmap.close() }
    }
  } catch (error) { postMessage({ error: error instanceof Error ? error.message : String(error) }) }
}

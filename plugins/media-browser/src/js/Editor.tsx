/** 在浏览器画布上生成编辑副本，保存位置始终由宿主的文件选择器确认。 */
import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogContent, DialogOverlay, DialogTitle, Slider } from '../ui/index'
import type { MediaItem } from '../shared/contracts'
import { imageUrlOf, photoBlob } from './Photo'
import { getApi, toast } from './api'

const initial = { rotate: 0, straighten: 0, crop: 100, horizontal: 50, vertical: 50, brightness: 100, contrast: 100, saturation: 100 }
const tools: [keyof typeof initial, string, number, number][] = [
  ['crop', '裁剪范围', 10, 100], ['horizontal', '水平位置', 0, 100], ['vertical', '垂直位置', 0, 100],
  ['straighten', '拉直', -45, 45], ['brightness', '亮度', 10, 200], ['contrast', '对比度', 0, 200], ['saturation', '饱和度', 0, 200],
]

function render(canvas: HTMLCanvasElement, image: ImageBitmap, values: typeof initial, maxSize: number) {
  const { rotate, straighten, crop, horizontal, vertical, brightness, contrast, saturation } = values
  const ratio = crop / 100
  const width = image.width * ratio
  const height = image.height * ratio
  const swapped = rotate % 180 !== 0
  const scale = Math.min(1, maxSize / Math.max(width, height))
  canvas.width = Math.max(1, Math.round((swapped ? height : width) * scale))
  canvas.height = Math.max(1, Math.round((swapped ? width : height) * scale))
  const ctx = canvas.getContext('2d')!
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((rotate + straighten) * Math.PI / 180)
  const radians = Math.abs(straighten) * Math.PI / 180
  const factor = scale * (Math.cos(radians) + Math.max(width / height, height / width) * Math.sin(radians))
  ctx.scale(factor, factor)
  ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`
  ctx.drawImage(image, (image.width - width) * horizontal / 100, (image.height - height) * vertical / 100, width, height,
    -width / 2, -height / 2, width, height)
}

export function Editor({ item, close }: { item: MediaItem; close: () => void }) {
  const [values, set] = useState(initial)
  const [image, setImage] = useState<ImageBitmap>()
  const [saving, setSaving] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const abort = new AbortController()
    let loaded: ImageBitmap | undefined
    void photoBlob(imageUrlOf(item)!, abort.signal).then(blob => createImageBitmap(blob)).then(result => {
      if (abort.signal.aborted) { result.close(); return }
      loaded = result
      setImage(result)
    }).catch(() => { if (!abort.signal.aborted) void toast('无法解码此图片，请选择其他照片', 'warn') })
    return () => { abort.abort(); loaded?.close() }
  }, [item])
  useEffect(() => { if (image && canvas.current) render(canvas.current, image, values, 1280) }, [image, values])
  async function save() {
    if (!image || saving) return
    setSaving(true)
    try {
      const output = document.createElement('canvas')
      render(output, image, values, 8192)
      const saved = await getApi().shell.saveFile({ defaultName: item.name.replace(/\.[^.]+$/, '') + '-编辑.jpg', dataUrl: output.toDataURL('image/jpeg', .94) })
      if (saved) { void toast('编辑副本已保存', 'success'); close() }
    } catch { void toast('副本保存失败，请缩小裁剪范围或另选目录', 'error') }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) close() }}>
    <DialogOverlay className="pk-dialog-overlay" />
    <DialogContent className="mb-editor mb-dialog" aria-describedby={undefined}>
      <DialogTitle>编辑副本</DialogTitle>
      <div className="mb-edit-body"><div><canvas ref={canvas} /></div><aside>
        <div className="mb-wrap"><Button size="sm" onClick={() => set({ ...values, rotate: (values.rotate + 90) % 360 })}>旋转 90°</Button>
          <Button size="sm" onClick={() => set(initial)}>重置</Button></div>
        {tools.map(([key, name, min, max]) => <div key={key}>
          <span>{name} · {values[key]}</span>
          <Slider min={min} max={max} value={[values[key]]} aria-label={name} onValueChange={([value]) => set({ ...values, [key]: value })} />
        </div>)}
      </aside></div>
      <div className="mb-footer"><Button onClick={close} disabled={saving}>取消</Button>
        <Button variant="primary" onClick={() => void save()} disabled={!image || saving}>另存为图片</Button></div>
    </DialogContent>
  </Dialog>
}

/**
 * iconUpload.js — 上传分组 / 连接图标：选一张图片，缩成 64×64 的 PNG data URL。
 * 存在分组或连接的 icon 字段里（都是小型 JSON 数据，不写磁盘文件）。
 * 取消或选到非图片时返回空字符串，调用方保持原图标不变。
 */

/** 打开系统文件选择器，返回 64×64 的 data URL；取消返回 '' */
export function pickIconDataUrl() {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.style.display = 'none'
    document.body.appendChild(input)
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(value)
    }
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      if (!file) return done('')
      try { done(await fileToIcon(file)) } catch { done('') }
    })
    input.addEventListener('cancel', () => done(''))
    input.click()
  })
}

async function fileToIcon(file) {
  if (!/^image\//.test(file.type)) return ''
  if (file.size > 2 * 1024 * 1024) return ''
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = reject
      image.src = url
    })
    const size = 64
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    const scale = Math.max(size / img.width, size / img.height)
    const w = img.width * scale
    const h = img.height * scale
    // 白底：透明 PNG 也能在白底上显示
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, size, size)
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}
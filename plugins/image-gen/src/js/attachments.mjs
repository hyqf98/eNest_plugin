/** 选择、拖入和粘贴的参考图先留在输入框里。只有发送后，图片才随消息存进插件私有资源。 */
import { getAsset, saveAsset } from './assets.mjs'
import { fromDataUrl } from './netFetch.mjs'

const MAX_BYTES = 12 * 1024 * 1024

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

export function prepareAttachment({ dataUrl, name }) {
  const mime = /^data:(image\/[^;]+);base64,/.exec(dataUrl)?.[1]
  if (!mime) throw new Error('只能添加图片')
  const size = (dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4 - (dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0)
  if (size > MAX_BYTES) throw new Error('单张图片不能超过 12 MB')
  return { id: crypto.randomUUID(), dataUrl, name: name || '参考图', mime }
}

export async function addImageFile(file) {
  if (!file || !String(file.type).startsWith('image/')) throw new Error('只能添加图片')
  if (file.size > MAX_BYTES) throw new Error('单张图片不能超过 12 MB')
  return prepareAttachment({ dataUrl: await readAsDataUrl(file), name: file.name })
}

/** 独立副本只归保存它的会话所有。删除会话时跳过旧的内联图片和其他来源的图片。 */
export async function persistAttachment({ dataUrl, name }) {
  const { bytes, mime } = fromDataUrl(dataUrl)
  const saved = await saveAsset({ bytes, mime, name: name || '参考图' })
  return { assetId: saved.assetId, name: saved.name || name || '参考图', owned: true }
}

/** 兼容输入框、新版图片引用和老版直接写进 assetId 的图片。 */
export async function restoreAttachments(message) {
  return Promise.all((message.attachments || []).map(async item => {
    let dataUrl = item.dataUrl
    if (!dataUrl) {
      dataUrl = item.assetId?.startsWith('data:') ? item.assetId : (await getAsset(item.assetId))?.dataUrl
    }
    if (!dataUrl) throw new Error('参考图已不存在，请重新选择')
    return prepareAttachment({ dataUrl, name: item.name })
  }))
}

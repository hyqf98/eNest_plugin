/**
 * attachments — 参考图附件的持久化。
 *
 * 粘贴/选择图片时先存进插件私有资源（storage.assets），附件只留 assetId 与缩略图。
 * 这样：
 *   1. 刷新、切会话、重新打开插件后参考图仍在；
 *   2. 删附件时连同资源一起删除，不留下孤儿文件；
 *   3. 发送时用 assetId 走已排序的资产通道，不把大段 dataUrl 塞进消息体。
 *
 * 与「生成图」共用 assets 通道，但索引分开：附件只按 assetId 引用，不进预览库。
 */

const MAX_BYTES = 12 * 1024 * 1024

const store = () => window.enest || window.zapi

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function dataUrlToBytes(dataUrl) {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) throw new Error('图片格式无效')
  const meta = dataUrl.slice(0, comma)
  const body = dataUrl.slice(comma + 1)
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  const mime = /^data:([^;]+)/.exec(meta)?.[1] || 'image/png'
  return { bytes, mime }
}

/**
 * 把一张图片存成插件资源，返回可直接放进 attachments 的记录。
 * dataUrl 保留在内存里做缩略图；assetId 用于发送与删除。
 */
export async function persistAttachment({ dataUrl, name }) {
  const host = store()
  const assets = host?.storage?.assets
  if (!assets?.put) throw new Error('宿主静态资源接口不可用，请升级 eNest')
  const { bytes, mime } = dataUrlToBytes(dataUrl)
  if (bytes.byteLength > MAX_BYTES) throw new Error('单张图片不能超过 12 MB')
  // put 会拷贝进主进程；这里传一份独立 ArrayBuffer，避免共享同一块内存被回收。
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  const saved = await assets.put({ bytes: copy, mime, name: name || `reference-${Date.now()}.png` })
  return {
    id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    assetId: saved.assetId,
    dataUrl,
    name: saved.name || name || '参考图',
    mime: saved.mime || mime,
    bytes: saved.bytes ?? bytes.byteLength,
    persisted: true,
  }
}

/** 从 File 直接落库；用于粘贴与文件选择两条入口。 */
export async function addImageFile(file) {
  if (!file || !String(file.type).startsWith('image/')) throw new Error('只能添加图片')
  if (file.size > MAX_BYTES) throw new Error('单张图片不能超过 12 MB')
  const dataUrl = await readAsDataUrl(file)
  return persistAttachment({ dataUrl, name: file.name })
}

/** 删除附件：连带把插件资源里的那份一起删掉。失败不阻塞界面清理。 */
export async function discardAttachment(attachment) {
  const assetId = attachment?.assetId
  if (!assetId) return
  try { await store()?.storage?.assets?.remove?.(assetId) } catch { /* 资源可能已不存在 */ }
}

/** 读取附件内容（重开会话时按 assetId 取回缩略图）。 */
export async function resolveAttachmentData(assetId) {
  try {
    const asset = await store()?.storage?.assets?.get?.(assetId)
    return asset?.dataUrl ?? ''
  } catch { return '' }
}

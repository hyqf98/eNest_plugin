/**
 * agent — 发送逻辑与会话持久化。
 * 有附件 → edit 路径，纯文本 → generate 路径；按渠道 apiKind 分发到对应协议。
 * images 协议直传 size/n/quality；chat/responses 把尺寸翻译成提示词后缀
 * （原始参数仍存消息 meta）。生成完每张图 assets.put + 写预览库记录。
 * 会话索引 `image-gen.sessions.v1` + 分键 `image-gen.session.<id>`。
 */

import { getProtocol } from './providers.mjs'
import { getGifOptions } from './gifOutput.mjs'
import { fromDataUrl, toDataUrl } from './netFetch.mjs'
import { saveAsset, attachRecord, deleteAsset, removeRecordByAsset } from './assets.mjs'
import { persistAttachment } from './attachments.mjs'
import { saveAssetToDirectory } from './backendBridge.mjs'

const SESSIONS_KEY = 'image-gen.sessions.v1'
const sessionKey = id => `image-gen.session.${id}`

function store() {
  const enest = window.enest || window.zapi
  if (!enest?.storage) throw new Error('宿主存储接口不可用')
  return enest
}

/* —— 会话索引 + 分键读写 —— */

// 所有涉及会话索引的读改写共用队列。读取失败直接交给界面处理，不能写回空会话。
let sessionTail = Promise.resolve()
function queueSession(work) {
  const job = sessionTail.then(work)
  sessionTail = job.catch(() => {})
  return job
}

async function readList(key) {
  const saved = await store().storage.get(key)
  if (saved == null) return []
  if (!Array.isArray(saved)) throw new Error('会话记录格式异常，已停止写入')
  return saved
}

export function loadSessionIndex() {
  return queueSession(() => readList(SESSIONS_KEY))
}

export function loadSession(id) {
  return queueSession(() => readList(sessionKey(id)))
}

async function writeSession(id, messages) {
  const index = await readList(SESSIONS_KEY)
  const found = index.findIndex(s => s.id === id)
  const previous = index[found]
  const firstPrompt = messages.find(m => m.role === 'user')?.prompt ?? ''
  const title = previous?.renamed ? previous.title : firstPrompt.replace(/\s+/g, ' ').trim().slice(0, 24) || '新会话'
  const entry = { id, title, updatedAt: Date.now(), ...(previous?.renamed ? { renamed: true } : {}) }
  if (found >= 0) index[found] = entry
  else index.unshift(entry)
  await store().storage.commit([
    { op: 'set', key: sessionKey(id), value: JSON.parse(JSON.stringify(messages)) },
    { op: 'set', key: SESSIONS_KEY, value: index },
  ])
}

export function persistSession({ id, messages }) {
  if (!id) return Promise.resolve()
  return queueSession(() => writeSession(id, messages))
}

// 将引用和消息一起保存。未发送的图片只在输入框内保留，不占用宿主图片配额。
export function saveReferenceMessage(id, previous, message, attachments) {
  return queueSession(async () => {
    const refs = []
    try {
      for (const item of attachments) refs.push(await persistAttachment(item))
      const saved = { ...message, attachments: refs }
      await writeSession(id, [...previous, saved])
      return saved
    } catch (error) {
      // 写入回执不确定时，读回消息核对归属。读取也失败时保留资源。
      const stored = await readList(sessionKey(id)).catch(() => null)
      const committed = stored?.find(item => item.id === message.id)
      if (committed) return committed
      if (stored) {
        for (const ref of refs) await deleteAsset(ref.assetId).catch(() => {})
      }
      throw error
    }
  })
}

export function deleteSession(id) {
  return queueSession(async () => {
    const index = await readList(SESSIONS_KEY)
    const messages = await readList(sessionKey(id))
    await store().storage.commit([
      { op: 'remove', key: sessionKey(id) },
      { op: 'set', key: SESSIONS_KEY, value: index.filter(s => s.id !== id) },
    ])
    const owned = new Set(messages.flatMap(item => item.attachments || []).filter(item => item.owned === true).map(item => item.assetId))
    for (const assetId of owned) await deleteAsset(assetId).catch(() => {})
  })
}

export function renameStoredSession(id, title) {
  return queueSession(async () => {
    const index = await readList(SESSIONS_KEY)
    const entry = index.find(item => item.id === id)
    if (!entry) return
    Object.assign(entry, { title, renamed: true })
    await store().storage.commit([{ op: 'set', key: SESSIONS_KEY, value: index }])
  })
}

export function withoutImage(messages, assetId) {
  return messages.map(message => {
    if (message.role !== 'assistant' || !Array.isArray(message.images)) return message
    const images = message.images.filter(image => image.assetId !== assetId)
    if (images.length === message.images.length) return message
    return images.length ? { ...message, images } : { ...message, images, status: 'error', error: '图片已删除' }
  })
}

/** 会话和预览库都可发起删除。先在同一事务里摘掉双方引用，再删除图片。 */
export function deleteGeneratedImage(assetId, sessionId) {
  return queueSession(async () => {
    await removeRecordByAsset(assetId, async matching => {
      const sessions = new Set(matching.map(record => record.sessionId).filter(Boolean))
      if (sessionId) sessions.add(sessionId)
      const updates = []
      for (const id of sessions) {
        const key = sessionKey(id)
        const messages = await readList(key)
        const next = withoutImage(messages, assetId)
        if (next.some((message, index) => message !== messages[index])) updates.push({ op: 'set', key, value: next })
      }
      return updates
    })
    await deleteAsset(assetId)
  })
}

/* —— 尺寸 → 提示词后缀（chat / responses 协议用） —— */

const RATIO_BY_SIZE = {
  '1024x1024': '1:1 方形构图',
  '1536x1024': '3:2 横构图',
  '1024x1536': '2:3 竖构图'
}

function sizeSuffix(size) {
  return RATIO_BY_SIZE[size] ? `，画面比例 ${RATIO_BY_SIZE[size]}` : ''
}

/** 附件 {dataUrl} → {bytes, mime, dataUrl}（统一为协议入参形状） */
function toProtocolImages(attachments) {
  return attachments.map(att => {
    if (att.bytes && att.mime) return { ...att, dataUrl: att.dataUrl ?? toDataUrl(att.bytes, att.mime) }
    const { bytes, mime } = fromDataUrl(att.dataUrl)
    return { bytes, mime, dataUrl: att.dataUrl }
  })
}

/**
 * 执行一次生成/编辑。
 * 可选帧参数随 GIF 请求走；批次保留请求参数以便重试，单张图片及预览记录保存实际帧信息。
 */
export async function runGeneration(ctx) {
  const { provider, prompt, attachments = [], size = 'auto', quality = 'auto', n = 1, saveDir = null, onProgress, signal } = ctx
  const gif = getGifOptions(provider, ctx)
  const output = gif ?? { outputFormat: 'image', frameCount: null, frameDurationMs: null }
  const protocol = getProtocol(provider.apiKind)
  const startAt = Date.now()
  const textualOnly = provider.apiKind !== 'images'
  // chat / responses：尺寸进提示词后缀；images：直传参数
  const finalPrompt = textualOnly && sizeSuffix(size) && !prompt.includes(sizeSuffix(size))
    ? prompt + sizeSuffix(size)
    : prompt

  let result
  if (attachments.length) {
    result = await protocol.edit(provider, {
      prompt: finalPrompt, images: toProtocolImages(attachments), size, quality, n, ...gif, onProgress, signal
    })
  } else {
    result = await protocol.generate(provider, {
      prompt: finalPrompt, size, quality, n, ...gif, onProgress, signal
    })
  }
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError')

  const ms = Date.now() - startAt
  const images = []
  const savedPaths = []
  const recordId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  for (let i = 0; i < result.images.length; i += 1) {
    const img = result.images[i]
    if (signal?.aborted) throw new DOMException('已取消', 'AbortError')
    const ext = (img.mime.split('/')[1] || 'png').replace('jpeg', 'jpg')
    const put = await saveAsset({ bytes: img.bytes, mime: img.mime, name: `${stamp}-${i + 1}.${ext}` })
    images.push({
      assetId: put.assetId, mime: img.mime, outputFormat: output.outputFormat,
      frameCount: img.frameCount ?? null, frameDurationMs: img.frameDurationMs ?? null
    })
    // 自定义保存目录：句柄有效时同步写盘，失败回落资产库并在记录中留空
    if (saveDir?.handleId) {
      try {
        const path = await saveAssetToDirectory({ handleId: saveDir.handleId, name: `${stamp}-${i + 1}.${ext}`, dataUrl: toDataUrl(img.bytes, img.mime) })
        savedPaths.push(path)
      } catch { savedPaths.push('') }
    } else {
      savedPaths.push('')
    }
    // 每张图单独提交，后续图片失败或取消时仍能从预览库找回已生成的图片。
    await attachRecord({
      id: `${recordId}-${i + 1}`,
      ...images[i],
      prompt,
      revised: result.revised ?? null,
      providerName: provider.name,
      model: provider.model,
      apiKind: provider.apiKind,
      size,
      sessionId: ctx.sessionId ?? null,
      at: Date.now(),
      savedPath: savedPaths[i] ?? ''
    })
  }

  return { images, revised: result.revised ?? null, usage: result.usage ?? null, ms, savedPaths, model: provider.model, apiKind: provider.apiKind, size, n, quality, ...output }
}

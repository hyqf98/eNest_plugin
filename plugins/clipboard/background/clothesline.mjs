/** 晾衣绳拥有独立索引；图片只持有原附件引用，文件在索引提交后才进入回收清单。 */
import { fileKind, isLink, LINE_SETTING, linePrefs } from '../src/js/clothesline-model.mjs'

const KEY = 'clipboard.clothesline.v1', MAX_ITEMS = 4096
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
function validItem(item) {
  if (!item || typeof item.id !== 'string' || !/^[\w-]{1,80}$/.test(item.id) || typeof item.name !== 'string' || !item.name || item.name.length > 255 || !Number.isFinite(item.ts) || typeof item.hash !== 'string') return false
  if (item.fileId) return uuidPattern.test(item.fileId) && !item.blobId && ['image', 'video', 'text', 'file'].includes(item.kind)
  if (item.blobId) return typeof item.blobId === 'string' && /^[\w.-]{1,128}$/.test(item.blobId) && item.kind === 'image'
  return typeof item.body === 'string' && ['text', 'link'].includes(item.kind)
}
const summary = item => ({ id: item.id, kind: item.kind, name: item.name, preview: item.preview || '', size: item.size, fixed: item.fixed, fileId: item.fileId, blobId: item.blobId })
export function createClothesline(host, { uuid, now, assertCurrent, history }) {
  let state = null
  async function load() {
    if (state) return state
    const data = await host.private.readDocument(KEY); assertCurrent()
    if (data == null) return state = { version: 1, items: [], trash: [], prefs: linePrefs() }
    if (data.version !== 1 || !Array.isArray(data.items) || !Array.isArray(data.trash) || !data.trash.every(id => uuidPattern.test(id)) || !data.items.every(validItem) || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error('晾衣绳索引损坏，原数据已保留')
    const trash = new Set(data.trash)
    if (data.items.some(item => trash.has(item.fileId))) throw new Error('回收清单与现存挂件冲突，原文件已保留')
    return state = { ...data, prefs: linePrefs(data.prefs) }
  }
  async function save(next, notify = true) {
    assertCurrent()
    if (next.items.length > MAX_ITEMS) throw new Error('晾衣绳已满，请先取下一些挂件')
    if (new TextEncoder().encode(JSON.stringify(next)).length > 15 * 1024 ** 2) throw new Error('暂存索引已满，请先取下不需要的内容')
    await host.private.writeDocument(KEY, next); assertCurrent(); state = next
    if (notify) await host.emit('clothesline.changed', {}).catch(() => {})
  }
  async function add(item) {
    const prior = state.items.find(other => other.hash === item.hash && other.kind === item.kind && (other.fileId || item.fileId ? other.name === item.name : true))
    if (prior) {
      if (item.fileId && prior.fileId !== item.fileId) await save({ ...state, trash: [...new Set([...state.trash, item.fileId])] })
      return summary(prior)
    }
    const value = { ...item, id: uuid(), ts: now(), fixed: false }
    await save({ ...state, items: [value, ...state.items] }); return summary(value)
  }
  async function hang(entry) {
    if (!entry || entry.type === 'files') throw new Error('请先确认要挂起的本地文件')
    if (entry.type === 'image') {
      if (!entry.blobId) throw new Error('历史图片没有可用原图')
      const existing = state.items.find(item => item.kind === 'image' && item.hash === entry.hash)
      if (existing?.fileId && /\.png$/i.test(existing.name)) {
        const { fileId, ...fields } = existing, merged = { ...fields, blobId: entry.blobId }
        await save({ ...state, items: state.items.map(item => item === existing ? merged : item), trash: [...new Set([...state.trash, fileId])] }); return summary(merged)
      }
      if (existing) return summary(existing)
      return add({ kind: 'image', name: `剪贴板图片 ${entry.preview.slice(0, 100)}.png`, hash: entry.hash || entry.blobId, blobId: entry.blobId, size: entry.bytes })
    }
    const body = entry.text, link = isLink(body)
    return add({ kind: link ? 'link' : 'text', name: body.trim().split(/\r?\n/)[0].slice(0, 80) || '文本片段', preview: body.slice(0, 320), body, hash: entry.hash || entry.id, size: entry.bytes })
  }
  async function capture(entry) {
    await load()
    const prefs = state.prefs, allowed = entry.type === 'image' ? prefs.images : entry.type === 'text' && (isLink(entry.text) ? prefs.links : prefs.texts)
    if (allowed && (await host.settings.get())[LINE_SETTING] === true) await hang(entry)
  }
  async function call(method, args) {
    await load()
    const options = args[0] ?? {}, item = state.items.find(value => value.id === args[0])
    if (method === 'prefs') return state.prefs
    if (method === 'configure') { await save({ ...state, prefs: linePrefs({ ...state.prefs, ...options }) }); return state.prefs }
    if (method === 'page') {
      const needle = String(options.query || '').trim().toLocaleLowerCase(), offset = Math.max(0, Math.floor(Number(options.offset) || 0))
      const filtered = state.items.filter(value => !needle || `${value.name} ${value.preview || ''}`.toLocaleLowerCase().includes(needle)).sort((left, right) => Number(right.fixed) - Number(left.fixed) || right.ts - left.ts)
      return { total: filtered.length, items: filtered.slice(offset, offset + Math.min(64, Math.max(1, options.limit || 16))).map(summary), prefs: state.prefs }
    }
    if (method === 'item') return item ? summary(item) : null
    if (method === 'text') {
      if (!item || typeof item.body !== 'string') throw new Error('文本不存在')
      const offset = Math.max(0, Math.floor(Number(args[1]) || 0)), end = Math.min(offset + 32768, item.body.length)
      return { text: item.body.slice(offset, end), next: end < item.body.length ? end : null }
    }
    if (method === 'hang') return hang(history().find(entry => entry.id === args[0]))
    if (method === 'dropText') {
      if (typeof args[0] !== 'string' || !args[0].length) throw new Error('没有可暂存的文本')
      const bytes = new TextEncoder().encode(args[0]); if (bytes.length > 256 * 1024) throw new Error('拖入文本最多 256 KiB')
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('')
      return hang({ type: 'text', text: args[0], hash, bytes: bytes.length })
    }
    if (method === 'file') {
      if (!uuidPattern.test(options.id) || typeof options.name !== 'string' || !options.name.length || options.name.length > 255 || !/^[a-f0-9]{64}$/.test(options.hash) || !Number.isSafeInteger(options.size) || options.size < 0) throw new Error('文件回执无效')
      const shared = /\.png$/i.test(options.name) && (history().find(entry => entry.type === 'image' && entry.hash === options.hash && entry.blobId) || state.items.find(item => item.hash === options.hash && item.blobId))
      if (shared) {
        const existing = state.items.find(item => item.blobId === shared.blobId)
        const merged = existing ? { ...existing, name: options.name } : { id: uuid(), ts: now(), fixed: false, kind: 'image', blobId: shared.blobId, size: options.size, hash: options.hash, name: options.name }
        await save({ ...state, items: existing ? state.items.map(item => item === existing ? merged : item) : [merged, ...state.items], trash: [...new Set([...state.trash, options.id])] }); return summary(merged)
      }
      return add({ name: options.name, kind: fileKind(options.name), fileId: options.id, size: options.size, hash: options.hash, preview: String(options.preview || '').slice(0, 320) })
    }
    if (method === 'fixed' && item) { await save({ ...state, items: state.items.map(value => value === item ? { ...value, fixed: !value.fixed } : value) }); return true }
    if (method === 'remove' && item) {
      const items = state.items.filter(value => value !== item)
      await save({ ...state, items, trash: item.fileId && !items.some(value => value.fileId === item.fileId) ? [...new Set([...state.trash, item.fileId])] : state.trash })
      if (item.blobId && !history().some(value => value.blobId === item.blobId) && !items.some(value => value.blobId === item.blobId)) await host.private.removeBlob(item.blobId).catch(() => {})
      return true
    }
    if (method === 'trash') return state.trash.slice(0, 64)
    if (method === 'collected') { await save({ ...state, trash: state.trash.filter(id => !args.includes(id)) }, false); return true }
    if (method === 'ownsFile') return state.items.some(value => value.fileId === args[0])
    return false
  }
  return { call, capture, async sharedImage(hash) { await load(); return state.items.find(item => item.blobId && item.hash === hash)?.blobId },
    async liveBlobs() { await load(); return new Set(state.items.map(item => item.blobId).filter(Boolean)) } }
}

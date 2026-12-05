/** 目录按页检索，图片/视频走窗口委派 URL，文本按段读取；原生拖走的是副本，不删除挂件。 */
import { bridge, el, fileSize, labels } from './media.js'
const get = id => document.getElementById(id), canvas = get('canvas'), grip = get('drag'), query = get('query')
let item, next, offset = 0, queryTimer, token = 0, prepared = false, preparing = false, textParts = null, searchTerm = '', morePending = false
const message = text => { get('status').textContent = text || '' }
const send = data => bridge.post(data).catch(error => { message(error.message); throw error })
function placeholder(reason) {
  const node = el('div', 'file-info'); node.append(el('strong', '', item.name.match(/\.([a-z\d]{1,10})$/i)?.[1].toUpperCase() || 'FILE'), el('span', '', reason)); canvas.replaceChildren(node)
}
function resetGrip() { prepared = preparing = false; grip.draggable = false; grip.textContent = '准备拖出副本'; textParts = null }
function appendText(data, replace) {
  if (replace) { canvas.replaceChildren(el('pre', '', data.text || '')); next = data.next; morePending = false }
  else { canvas.replaceChildren(el('pre', '', data.text || '')); canvas.scrollTop = 0; next = data.next; morePending = false }
  get('more').hidden = next == null; get('more').disabled = false
}
async function prepare() {
  if (prepared || preparing || !item) return
  preparing = true; const revision = token
  grip.textContent = '正在准备…'
  try {
    if (item.fileId || item.blobId) await bridge.prepareDrag(item.id)
    else {
      textParts = []; await send({ type: 'drag-text', id: item.id, offset: 0 }); return
    }
    if (revision !== token) return
    prepared = true; grip.draggable = true; grip.textContent = '拖出副本 ↗'; preparing = false
  } catch (error) { if (revision === token) { resetGrip(); message(error.message) } }
}
function showPreview(state) {
  token++; item = state.item; next = null; resetGrip(); message(''); canvas.replaceChildren()
  get('title').textContent = item.name; get('preview').hidden = false; get('library').hidden = true; get('more').hidden = true
  get('fixed').textContent = item.fixed ? '取消固定' : '固定到绳首'; get('save').hidden = !item.fileId
  get('metadata').textContent = `${labels[item.kind]}　·　${fileSize(item.size)}　·　取下不会删除原文件或剪贴板历史`
  if (item.kind === 'text' || item.kind === 'link') appendText(state, true)
  else if (item.kind === 'image' || item.kind === 'video') {
    const media = el(item.kind === 'image' ? 'img' : 'video'); const revision = token
    if (item.kind === 'video') { media.controls = true; media.preload = 'metadata'; media.playsInline = true } else media.alt = item.name
    media.addEventListener('error', () => { if (revision === token) placeholder('当前系统无法解码此格式，仍可拖出原文件的副本。') }, { once: true })
    media.src = bridge.resourceUrl(item.id); canvas.append(media)
  } else placeholder('该格式不支持预览，文件已完整暂存。')
}
function showLibrary(state) {
  get('preview').hidden = true; get('library').hidden = false; get('title').textContent = '绳上所有挂件'; offset = state.offset; searchTerm = state.query
  if (document.activeElement !== query) query.value = state.query
  const rows = get('rows'), nodes = state.items.map(value => {
    const row = el('button', 'row'); row.append(el('span', 'row-label', labels[value.kind]), el('span', '', `${value.fixed ? '◆　' : ''}${value.name}`)); row.title = value.name
    row.onclick = () => send({ type: 'preview', id: value.id }); return row
  }); rows.replaceChildren(...nodes); if (!nodes.length) rows.append(el('p', 'file-info', state.query ? '没有找到匹配的挂件' : '绳上还没有挂件，把文件拖到顶部的绳结试试。'))
  get('count').textContent = state.total ? `${offset + 1}–${offset + nodes.length} / ${state.total} 件` : '0 件'; get('prev').disabled = offset === 0; get('next').disabled = offset + nodes.length >= state.total
}
function receive(data) {
  if (data?.type === 'preview') showPreview(data)
  else if (data?.type === 'library') showLibrary(data)
  else if (data?.type === 'text-page' && data.id === item?.id && data.offset === next) appendText(data, false)
  else if (data?.type === 'drag-text' && data.id === item?.id && textParts) {
    textParts.push(data.text); if (data.next !== null) { void send({ type: 'drag-text', id: item.id, offset: data.next }); return }
    prepared = true; preparing = false; grip.draggable = true; grip.textContent = '拖出全文 ↗'
  } else if (data?.type === 'fixed' && item) { item.fixed = data.fixed; get('fixed').textContent = item.fixed ? '取消固定' : '固定到绳首' }
  else if (data?.type === 'notice') { morePending = false; get('more').disabled = false; if (preparing) resetGrip(); message(data.message) }
}
get('close').onclick = () => bridge.close(); document.onkeydown = event => { if (event.key === 'Escape') void bridge.close() }
get('remove').onclick = () => send({ type: 'remove', id: item.id }); get('fixed').onclick = () => send({ type: 'fixed', id: item.id }); get('save').onclick = () => send({ type: 'save', id: item.id })
get('more').onclick = () => { if (!morePending && next !== null) { morePending = true; get('more').disabled = true; void send({ type: 'text-page', id: item.id, offset: next }) } }
grip.onpointerenter = grip.onfocus = grip.onclick = prepare
grip.ondragstart = event => {
  if (!prepared) { event.preventDefault(); return }
  if (textParts) { event.dataTransfer.effectAllowed = 'copy'; event.dataTransfer.setData('text/plain', textParts.join('')); if (item.kind === 'link') event.dataTransfer.setData('text/uri-list', textParts.join('')); return }
  event.preventDefault(); const work = bridge.startDrag(item.id); resetGrip(); void work.catch(error => message(error.message))
}
query.oninput = () => { clearTimeout(queryTimer); queryTimer = setTimeout(() => send({ type: 'search', query: query.value, offset: 0 }), 120) }
get('prev').onclick = () => send({ type: 'search', query: searchTerm, offset: Math.max(0, offset - 24) }); get('next').onclick = () => send({ type: 'search', query: searchTerm, offset: offset + 24 })
bridge.onMessage(receive)
try { receive((await bridge.getContext()).data) } catch (error) { message(error.message) }

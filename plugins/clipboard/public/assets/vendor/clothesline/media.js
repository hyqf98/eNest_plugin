/** 所有正文只作文本渲染。媒体只从当前窗口获委派的资源 URL 加载，不解释 HTML 或远端链接。 */
export const bridge = window.enestAux
export const labels = { image: '图片', video: '视频', text: '文本', link: '链接', file: '文件' }
export function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node }
export function fileSize(value = 0) { return value >= 1024 ** 3 ? `${(value / 1024 ** 3).toFixed(2)} GiB` : value >= 1024 ** 2 ? `${(value / 1024 ** 2).toFixed(1)} MiB` : value >= 1024 ? `${Math.ceil(value / 1024)} KiB` : `${value} B` }
export function thumbnail(item, onAspect) {
  const box = el('span', 'thumb'), mark = () => { box.replaceChildren(el('span', 'file-mark', item.name.match(/\.([a-z\d]{1,9})$/i)?.[1].toUpperCase() || labels[item.kind]), el('span', 'file-name', item.name)) }
  if (item.kind === 'image' || item.kind === 'video') {
    const media = el(item.kind === 'image' ? 'img' : 'video'); media.draggable = false
    media.addEventListener('error', mark, { once: true })
    if (item.kind === 'video') {
      media.muted = true; media.preload = 'metadata'; media.playsInline = true
      const badge = el('span', 'tag', '▶'); box.append(media, badge)
      media.addEventListener('loadedmetadata', () => { if (media.videoHeight) onAspect?.(media.videoWidth / media.videoHeight); if (Number.isFinite(media.duration)) { media.currentTime = Math.min(.12, media.duration / 2); badge.textContent = `▶ ${Math.floor(media.duration / 60)}:${String(Math.floor(media.duration % 60)).padStart(2, '0')}` } }, { once: true })
    } else { media.alt = ''; media.decoding = 'async'; if (onAspect) media.addEventListener('load', () => { if (media.naturalHeight) onAspect(media.naturalWidth / media.naturalHeight) }, { once: true }); box.append(media) }
    media.src = bridge.resourceUrl(item.id)
  } else if (item.kind === 'text') {
    const content = (item.preview || item.name).trim(), lines = content.split(/\r?\n/)
    const titled = lines.length > 1 && lines[0].length <= 50
    if (titled || item.fileId) box.append(el('strong', 'paper-title', titled ? lines[0] : item.name))
    box.append(el('span', 'excerpt', titled ? lines.slice(1).join('\n').trim() : content))
  } else if (item.kind === 'link') box.append(el('span', 'excerpt', item.preview || item.name))
  else mark()
  return box
}

/** 目录和详情共用宿主资源白名单与图标缺失时的首字回退。 */
import { h, setStyle, setText } from '../../lib/dom.js'

export const CATEGORY_ICONS = new Map([
  ['效率', 'briefcase'], ['开发', 'code'], ['设计', 'pen'], ['媒体', 'media'], ['其它', 'grid'],
])

const inkFor = category => {
  switch (category) {
    case '设计': return 'var(--sk-clay)'
    case '开发': return 'var(--link)'
    case '媒体': return 'var(--ok)'
    default: return 'var(--sk-marker)'
  }
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 只接受宿主目录槽位；本地 mock 预览额外允许内联图片，生产页面不会放宽。 */
const HOST_MEDIA = /^enest-home:\/\/catalog\/[^/]+\/(?:icon|screenshot\/\d+)$/
const INLINE_MEDIA = /^data:image\/(?:png|jpeg|webp|svg\+xml)[;,]/

function safeMedia(value) {
  if (typeof value !== 'string') return null
  if (HOST_MEDIA.test(value)) return value
  if (INLINE_MEDIA.test(value) && document.documentElement.dataset.sketchbookMock === 'true') return value
  return null
}

const safeIcon = item => safeMedia(item?.icon)
export const safeShots = detail => (detail?.screenshots ?? []).map(safeMedia).filter(Boolean)

/** 插件图标：有真实市场图标就用图标，否则用手写首字，保证每张卡都有落点。 */
export function avatar(item) {
  return createAvatar(item).node
}

export function createAvatar(item) {
  const node = h('span', { class: 'sk-avatar', 'aria-hidden': 'true' })
  let source
  let glyph = ''
  let image = null
  let releaseImage = () => {}
  function update(next) {
    const src = safeIcon(next)
    glyph = Array.from(next?.glyph || next?.name || '?')[0] || '?'
    setStyle(node, '--avatar-ink', inkFor(next?.category))
    if (src !== source) {
      releaseImage()
      source = src
      image = src ? h('img', { src, alt: '', loading: 'lazy', draggable: 'false' }) : null
      if (image) {
        const current = image
        const fail = () => {
          if (image !== current) return
          image = null
          if (node.classList.contains('has-image')) node.classList.remove('has-image')
          setText(node, glyph)
        }
        image.addEventListener('error', fail, { once: true })
        releaseImage = () => current.removeEventListener('error', fail)
        node.replaceChildren(image)
      } else releaseImage = () => {}
    }
    node.classList.toggle('has-image', Boolean(image))
    if (!image) setText(node, glyph)
  }
  update(item)
  return { node, update, dispose: () => { releaseImage(); image = null } }
}

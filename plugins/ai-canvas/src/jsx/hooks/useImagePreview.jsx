/** 大图按缩略图的窗口坐标定位，挂到画布外以避开节点缩放和编辑器的滚动裁剪。 */
import { useState } from 'react'
import { createPortal } from 'react-dom'

export function useImagePreview() {
  const [image, setImage] = useState(null)
  const hide = () => setImage(null)
  const show = ({ target }) => {
    if (!(target instanceof HTMLImageElement) || !target.src) return
    const rect = target.getBoundingClientRect()
    const placeLeft = rect.left > window.innerWidth - rect.right
    setImage({
      src: target.src,
      side: placeLeft ? 'left' : 'right',
      x: placeLeft ? rect.left : rect.right,
      y: rect.top + rect.height / 2
    })
  }

  const preview = image && createPortal(
    <div className="ac-thumb-zoom" data-side={image.side} aria-hidden
      style={{ '--ac-anchor-x': image.x + 'px', '--ac-anchor-y': image.y + 'px' }}>
      <img src={image.src} alt="" draggable={false} />
    </div>,
    document.body
  )
  // 提示词引用是编辑器动态插入的图片，事件由编辑器统一接收。
  const previewEvents = { onMouseOver: show, onMouseOut: hide, onPointerDown: hide, onWheel: hide, onScroll: hide }
  return { preview, previewEvents }
}

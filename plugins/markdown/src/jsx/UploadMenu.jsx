/**
 * markdown v2 —— 粘贴图片动作菜单（ask 模式弹层：上传图床/存本地/base64）。
 */
import { useEffect, useRef } from 'react'

export function UploadMenu({ image, onHandle, onClose, uploading }) {
  const ref = useRef(null)

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose()
    }
    const esc = (event) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc, true) }
  }, [onClose])

  const act = (action) => { onClose(); void onHandle(image, action) }

  return (
    <div className="md-upload-menu" ref={ref} style={{ left: Math.max(24, (window.innerWidth - 300) / 2), top: 88 }} role="menu">
      <div className="md-upload-preview"><img src={image.dataUrl} alt="" /></div>
      <div className="md-upload-actions" role="group">
        <button className="pk-btn pk-btn-sm" disabled={uploading} onClick={() => act('upload')}>{uploading ? '上传中…' : '上传到图床'}</button>
        <button className="pk-btn pk-btn-sm" disabled={uploading} onClick={() => act('local')}>存本地 assets</button>
        <button className="pk-btn pk-btn-sm" disabled={uploading} onClick={() => act('base64')}>转 base64 内联</button>
        <button className="pk-btn pk-btn-sm" onClick={onClose}>取消</button>
      </div>
    </div>
  )
}

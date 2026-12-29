/** 受限页面只允许同源或本地对象图片，回环端点由宿主按实例放行。卸载时取消未完成的读取并释放对象地址。 */
import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import type { MediaItem } from '../shared/contracts'

export function imageUrlOf(item: MediaItem) {
  return item.offline ? item.thumbUrl : item.thumbUrl?.replace('/t/', '/o/')
}
export function videoUrlOf(item: MediaItem) { return item.thumbUrl?.replace('/t/', '/v/') }

export async function photoBlob(url: string, signal?: AbortSignal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('图片暂时无法读取，请刷新文件夹')
  return response.blob()
}

export function Photo({ src, fallback, alt = '', onFailure, ...rest }: ImgHTMLAttributes<HTMLImageElement> & {
  fallback?: string; onFailure?: () => void
}) {
  const [url, setUrl] = useState('')
  const current = useRef('')
  useEffect(() => () => { if (current.current) URL.revokeObjectURL(current.current) }, [])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    setFailed(false)
    async function load() {
      for (const candidate of new Set([src, fallback])) {
        if (!candidate || abort.signal.aborted) continue
        try {
          if (candidate.startsWith('data:')) { setUrl(candidate); return }
          const blob = await photoBlob(candidate, abort.signal)
          if (abort.signal.aborted) return
          if (current.current) URL.revokeObjectURL(current.current)
          current.current = URL.createObjectURL(blob)
          setUrl(current.current)
          return
        } catch { /* 大图不可用时仍可展示已缓存的缩略图。 */ }
      }
      if (!abort.signal.aborted) setFailed(true)
    }
    void load()
    return () => abort.abort()
  }, [src, fallback])
  useEffect(() => { if (failed) onFailure?.() }, [failed, onFailure])
  if (failed) return <span className="mb-unavailable pk-empty-state is-compact"><span>暂无预览</span></span>
  return <img {...rest} src={url || undefined} alt={alt} draggable={false} decoding="async" onError={() => setFailed(true)} />
}

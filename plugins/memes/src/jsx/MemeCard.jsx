import { createElement, useEffect, useState } from 'react'
import { icon } from './widgets.jsx'
import { cachedImageDataUrl, loadImageBytes, copyImage } from '../js/api.mjs'
import { addFavorite, removeFavorite } from '../js/favorites.mjs'

/**
 * MemeCard — 表情卡片。
 * 交互：点图仅选中，复制、收藏和预览各有独立按钮。
 * 宽高按索引 width/height 精确预留（无跳动）；进入视口后拉缩略图直显。
 * GIF 角标左上、已收藏星标右上；复制时显示进度、「已复制」徽标反馈。
 */
export function MemeCard({ item, selected, onSelect, isFavorite, onFavoriteChange, onZoom, showToast }) {
  const [dataUrl, setDataUrl] = useState(null)
  const [imgState, setImgState] = useState('pending') // pending | loading | done | error
  const [copyState, setCopyState] = useState('') // '' | 'busy' | 'done' | 'fail'
  const [favBusy, setFavBusy] = useState(false)

  // 拉图交给 loadImageBytes 的并发队列限流；此处再做视口门控会依赖
  // IntersectionObserver，而部分内嵌 webview 的 IO 不派发回调，导致占位卡永远
  // pending（页面"全是文字"）。队列上限 6 并发，60 张/页体量可控，直接加载。
  useEffect(() => {
    let alive = true
    ;(async () => {
      const url = item.thumbUrl || item.imageUrl
      try {
        const hit = cachedImageDataUrl(url)
        const loaded = hit ?? await loadImageBytes(url)
        if (alive) { setDataUrl(loaded); setImgState('done') }
      } catch {
        if (alive) setImgState('error')
      }
    })()
    return () => { alive = false }
  }, [])

  // 复制：点击复制 → 拉原图（LRU）→ clipboard.writeImage。
  // priority：一屏缩略图会占满并发队列，点击必须插队，否则要排在几十张预取后面才轮到。
  async function handleCopy() {
    if (copyState === 'busy') return
    setCopyState('busy')
    try {
      const dataUrl = await loadImageBytes(item.imageUrl, { priority: true })
      const ok = await copyImage(dataUrl)
      if (!ok) throw new Error('写入剪贴板失败')
      setCopyState('done')
      showToast(item.animated ? '已复制动图（粘贴保动画）' : '已复制')
    } catch (err) {
      setCopyState('fail')
      showToast(`复制失败：${err.message || err}`, 'fail')
    } finally {
      setTimeout(() => setCopyState(state => state === 'busy' ? state : ''), 1400)
    }
  }

  async function handleFavorite(e) {
    e.stopPropagation()
    if (favBusy) return
    setFavBusy(true)
    try {
      if (isFavorite) {
        await removeFavorite(item.id)
        onFavoriteChange(item.id)
        showToast('已取消收藏')
      } else {
        await addFavorite(item)
        onFavoriteChange(item.id)
        showToast('已收藏')
      }
    } catch (err) {
      showToast(`收藏失败：${err.message || err}`, 'fail')
    } finally {
      setFavBusy(false)
    }
  }

  const ratio = item.width > 0 && item.height > 0 ? item.width / item.height : 1
  return createElement('div', {
    className: `mm-card${selected ? ' is-selected' : ''}${copyState === 'done' ? ' is-copied' : ''}`,
    style: { aspectRatio: String(ratio) },
  },
    <button type="button" className="mm-choose" aria-label={item.label || '选择图片'} aria-pressed={selected} onClick={onSelect} />,
    createElement('div', { className: 'mm-card-media' },
      imgState === 'done' && dataUrl
        ? createElement('img', { src: dataUrl, alt: item.label || '表情包', draggable: false })
        : createElement('div', { className: `mm-card-ph${imgState === 'error' ? ' is-error' : ''}` },
            imgState === 'error' ? '加载失败' : null,
          ),
      item.animated && createElement('span', { className: 'mm-badge mm-badge-gif' }, 'GIF'),
      isFavorite && createElement('span', { className: 'mm-badge mm-badge-star' }, icon('star', 11)),
    ),
    <div className="mm-card-actions">
      <button type="button" className="mm-act" disabled={copyState === 'busy'} onClick={handleCopy}>复制图片</button>
      <button type="button" className="mm-act" disabled={favBusy} onClick={handleFavorite}>{isFavorite ? '取消收藏' : '收藏'}</button>
      <button type="button" className="mm-act" onClick={() => onZoom(item)}>预览</button>
    </div>,
    copyState === 'done' && createElement('div', { className: 'mm-copied-badge' }, '已复制'),
    copyState === 'busy' && createElement('div', { className: 'mm-copied-badge is-busy' }, <span className="enest-runner" aria-hidden="true" />),
    copyState === 'fail' && createElement('div', { className: 'mm-copied-badge is-fail' }, '复制失败'),
  )
}

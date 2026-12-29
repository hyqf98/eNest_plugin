import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogContent, DialogOverlay, DialogTitle, DialogDescription } from '../ui/index.jsx'
import { icon, ErrorState, EmptyState } from './widgets.jsx'
import { copyImage, localFiles } from '../js/api.mjs'
import { listFavorites, removeFavorite, importLocal, favoriteDataUrlCached } from '../js/favorites.mjs'
import { useMasonry } from '../js/useMasonry.js'
import { Lightbox } from './Lightbox.jsx'

/**
 * FavoritesPage — 收藏夹：网格浏览（离线可用）、点图选中、
 * 导入本地图片（文件选择 + 拖拽）、多选删除、清空。
 */
export function FavoritesPage({ showToast, syncFavorites, navigation, tileWidth }) {
  const [entries, setEntries] = useState(null)
  const [images, setImages] = useState({}) // id -> dataUrl
  const [error, setError] = useState('')
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const [removal, setRemoval] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [active, setActive] = useState(null)
  const [zoom, setZoom] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [search, setSearch] = useState('')
  const visibleCount = useRef(60)

  const reload = useCallback(async () => {
    setEntries(null)
    setError('')
    visibleCount.current = 60
    try {
      const list = await listFavorites()
      setEntries(list)
      syncFavorites(list)
      setImages({})
    } catch (err) {
      setError(err.message || String(err))
    }
  }, [syncFavorites])

  useEffect(() => { reload() }, [reload])

  // 渐进渲染收藏图（assets.get 有 IO 成本，分批取）
  useEffect(() => {
    if (!entries) return
    let alive = true
    const targets = entries.filter(entry => !images[entry.id]).slice(0, 12)
    if (!targets.length) return
    ;(async () => {
      for (const entry of targets) {
        if (!alive) return
        const dataUrl = await favoriteDataUrlCached(entry).catch(() => null)
        if (!alive) return
        if (dataUrl) setImages(prev => ({ ...prev, [entry.id]: dataUrl }))
      }
    })()
    return () => { alive = false }
  }, [entries, images])

  async function handleCopy(entry, dataUrl) {
    if (!dataUrl) { showToast('图片还在加载，稍后再试', 'fail'); return }
    try {
      const ok = await copyImage(dataUrl)
      if (!ok) throw new Error('写入剪贴板失败')
      showToast(entry.animated ? '已复制动图（粘贴保动画）' : '已复制')
    } catch (err) {
      showToast(`复制失败：${err.message || err}`, 'fail')
    }
  }

  async function handleRemove() {
    if (removing || !removal) return
    setRemoving(true)
    try {
      // 仅删除确认框展示的快照，保留确认期间新加入的图片。
      await removeFavorite(removal.ids)
      showToast('已移除 ' + removal.ids.length + ' 张收藏')
      setSelected(new Set())
      setSelectMode(false)
      setRemoval(null)
      await reload()
    } catch (err) {
      showToast('移除失败：' + (err.message || err), 'fail')
    } finally {
      setRemoving(false)
    }
  }

  async function importFromHandles(handles) {
    let ok = 0
    for (const handle of handles) {
      try {
        const dataUrl = await localFiles().read({ handleId: handle.id, encoding: 'dataUrl' })
        await importLocal(dataUrl, handle.name || '')
        ok += 1
      } catch { /* 单个失败跳过 */ }
      finally { await localFiles().release?.([handle.id]).catch(() => {}) }
    }
    showToast(ok ? `已导入 ${ok} 张图片` : '导入失败，请确认选择的是图片文件', ok ? 'ok' : 'fail')
    reload()
  }

  async function handlePick() {
    try {
      const handles = await localFiles().pick({ kind: 'file', access: 'read', multiple: true })
      if (handles?.length) importFromHandles(handles)
    } catch { /* 用户取消 */ }
  }

  async function handleDrop(e) {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer?.files ?? []).filter(file => file.type.startsWith('image/'))
    if (!files.length) return
    try {
      const handles = await localFiles().fromDrop(files)
      if (handles?.length) importFromHandles(handles)
    } catch {
      showToast('拖拽导入失败', 'fail')
    }
  }

  const filtered = entries ? entries.filter(entry => !search.trim() || (entry.label || '').toLowerCase().includes(search.trim().toLowerCase())) : null
  const visible = filtered ? filtered.slice(0, visibleCount.current) : []
  const masonry = useMasonry(visible, { tileWidth, gap: 12 })

  return createElement('div', { className: 'mm-page' },
    createElement('div', { className: 'mm-top' },
      createElement('div', { className: 'mm-fav-tools' },
        createElement('button', { type: 'button', className: 'pk-btn pk-btn-primary', onClick: handlePick }, '导入图片'),
        entries?.length > 0 && (selectMode
          ? createElement('button', { type: 'button', className: 'pk-btn', onClick: () => { setSelectMode(false); setSelected(new Set()) } }, '退出管理')
          : createElement('button', { type: 'button', className: 'pk-btn', onClick: () => setSelectMode(true) }, '管理')),
      ),
      entries?.length > 0 && createElement('input', {
        className: 'mm-search-input mm-fav-search', type: 'text', placeholder: '筛选收藏', 'aria-label': '筛选收藏',
        value: search, onChange: e => { setSearch(e.target.value); setSelected(new Set()) },
      }),
      navigation(),
    ),
    createElement('div', {
      className: dragOver ? 'mm-body is-drag' : 'mm-body',
      onDragOver: e => { e.preventDefault(); setDragOver(true) },
      onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false) },
      onDrop: handleDrop,
    },
      entries === null && !error && <div className="pk-loading-state" role="status">正在读取收藏…</div>,
      error && createElement(ErrorState, { message: error, onRetry: reload }),
      entries && entries.length === 0 && createElement(EmptyState, {
        text: '暂无收藏', hint: '点击表情包上的「收藏」，或将图片拖入此处。',
      }),
      entries && entries.length > 0 && filtered.length === 0 && createElement(EmptyState, { text: '没有匹配的收藏' }),
      filtered && filtered.length > 0 && createElement('div', { className: 'mm-columns', ref: masonry.containerRef, style: { gap: '12px' } },
        masonry.columns.map((column, columnIndex) => createElement('div', {
          key: `col-${columnIndex}`, className: 'mm-column', style: { gap: '12px' },
        },
          column.map(entry => {
            const dataUrl = images[entry.id]
            const ratio = entry.width > 0 && entry.height > 0 ? entry.width / entry.height : 1
            const isSel = selected.has(entry.id)
            return createElement('div', {
              key: entry.id,
              className: 'mm-card' + ((selectMode ? isSel : active === entry.id) ? ' is-selected' : ''),
              style: { aspectRatio: String(ratio) },
            },
              <button type="button" className="mm-choose" aria-label={entry.label || '选择收藏'}
                aria-pressed={selectMode ? isSel : active === entry.id}
                onClick={() => {
                  if (!selectMode) return setActive(entry.id)
                  setSelected(prev => {
                    const next = new Set(prev)
                    if (next.has(entry.id)) next.delete(entry.id)
                    else next.add(entry.id)
                    return next
                  })
                }} />,
              createElement('div', { className: 'mm-card-media' },
                dataUrl
                  ? createElement('img', { src: dataUrl, alt: entry.label || '', draggable: false })
                  : createElement('div', { className: 'mm-card-ph' }),
                entry.animated && createElement('span', { className: 'mm-badge mm-badge-gif' }, 'GIF'),
                entry.source === 'local' && createElement('span', { className: 'mm-badge mm-badge-local' }, '本地'),
              ),
              !selectMode && <div className="mm-card-actions">
                <button type="button" className="mm-act" disabled={!dataUrl} onClick={() => handleCopy(entry, dataUrl)}>复制图片</button>
                <button type="button" className="mm-act" disabled={!dataUrl} onClick={() => setZoom({ entry, dataUrl })}>预览</button>
                <button type="button" className="mm-act" onClick={() => setRemoval({ ids: [entry.id] })}>移除</button>
              </div>,
              selectMode && createElement('span', { className: `mm-check${isSel ? ' is-on' : ''}` }, isSel ? icon('check', 11) : null),
            )
          }),
        )),
      ),
      filtered && filtered.length > visibleCount.current && createElement('button', {
        type: 'button', className: 'pk-btn mm-loadmore', onClick: () => { visibleCount.current += 60; setEntries(prev => [...prev]) },
      }, '加载更多'),
    ),
    selectMode && entries && <div className="mm-manage">
      <span>已选 {selected.size} 张</span>
      <Button disabled={!selected.size} onClick={() => setRemoval({ ids: [...selected] })}>移除所选</Button>
      <Button onClick={() => setRemoval({ ids: entries.map(entry => entry.id), outside: entries.length - filtered.length })}>清空全部</Button>
    </div>,
    removal && <Dialog open onOpenChange={open => { if (!open && !removing) setRemoval(null) }}>
      <DialogOverlay />
      <DialogContent>
        <DialogTitle>{removal.outside == null ? '移除收藏' : '清空全部收藏'}</DialogTitle>
        <DialogDescription>将移除 {removal.ids.length} 张图片{removal.outside ? '，包括筛选外的 ' + removal.outside + ' 张' : ''}，此操作无法撤销。</DialogDescription>
        <div className="mm-manage">
          <Button disabled={removing} onClick={() => setRemoval(null)}>取消</Button>
          <Button variant="danger" disabled={removing} onClick={handleRemove}>{removing ? '移除中' : '确认移除'}</Button>
        </div>
      </DialogContent>
    </Dialog>,
    zoom && createElement(Lightbox, {
      item: { ...zoom.entry, imageUrl: '' }, isFavorite: true,
      onFavoriteChange: () => { setZoom(null); reload() },
      onClose: () => setZoom(null), showToast, overrideDataUrl: zoom.dataUrl,
    }),
  )
}

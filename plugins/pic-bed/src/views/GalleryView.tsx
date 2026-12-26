import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowClockwise, CheckSquare, Copy, Image, Trash, X } from '@phosphor-icons/react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { useApp } from '../js/state'
import * as api from '../js/api'
import type { GalleryItem } from '../shared/contracts'
import { Empty, Spinner, formatBytes, formatTime } from '../components/base'
import { Glyph } from '../components/Glyph'
import { Button, Checkbox, Input, Switch, Tooltip } from '../ui'

const PAGE_SIZE = 60

/**
 * 一张相册图片。页面 CSP 禁止直接加载远端图床地址，缩略图经后端取回：
 * 后端按记录大小回 data URL 或回环代理地址，这里只负责显示与失败态。
 */
function Thumb(props: {
  item: GalleryItem
  selected: boolean
  canDelete: boolean
  onSelect: (next: boolean) => void
  onOpen: () => void
  onCopy: () => void
  onDelete: () => void
}) {
  const { item, selected, canDelete, onSelect, onOpen, onCopy, onDelete } = props
  const [source, setSource] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let disposed = false
    setSource('')
    setFailed(false)
    void api.gallery.image(item.id)
      .then(image => { if (!disposed) setSource(image.kind === 'data' ? image.dataUrl : image.url) })
      .catch(() => { if (!disposed) setFailed(true) })
    return () => { disposed = true }
  }, [item.id, item.url])
  return (
    <figure className={selected ? 'pb-tile is-selected' : 'pb-tile'}>
      <button type="button" className="pb-tile-image" onClick={onOpen} aria-label={'预览 ' + item.fileName}>
        {source ? <img src={source} alt={item.fileName} decoding="async" />
          : failed ? <span className="pb-tile-broken">加载失败</span>
          : <span className="pb-tile-loading"><Spinner /></span>}
      </button>
      {/* 操作按钮浮在图片右上角（与左上角的复选框对称），说明行留给文件名独占 */}
      <span className="pb-tile-tools">
        <Tooltip content="复制链接">
          <button type="button" className="pb-icon-btn" aria-label="复制链接" onClick={onCopy}><Glyph icon={Copy} size={14} /></button>
        </Tooltip>
        {canDelete ? (
          <Tooltip content="删除">
            <button type="button" className="pb-icon-btn is-danger" aria-label="删除" onClick={onDelete}><Glyph icon={Trash} size={14} /></button>
          </Tooltip>
        ) : null}
      </span>
      <figcaption className="pb-tile-caption">
        <span className="pb-tile-name" title={item.fileName}>{tileLabel(item)}</span>
        <span className="pb-tile-meta">{formatBytes(item.bytes)}</span>
      </figcaption>
      <span className="pb-tile-check">
        <Checkbox checked={selected} onCheckedChange={onSelect} aria-label="选择" />
      </span>
    </figure>
  )
}

/**
 * 瓦片里的短标签。时间戳命名的文件名前 8 位都是日期，直接显示会被省略号截得只剩日期；
 * 这种情况显示「时分秒 + 摘要」，其余文件名原样显示（完整名字在悬停提示里）。
 */
function tileLabel(item: GalleryItem): string {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})-([0-9a-f]{6})(\.[^.]+)$/.exec(item.fileName)
  if (!match) return item.fileName
  // 不带扩展名，摘要只留 4 位：瓦片约 155px 宽，更长的标签会被省略号截掉
  return `${match[4]}:${match[5]}:${match[6]}-${match[8].slice(0, 4)}`
}

export function GalleryView() {
  const app = useApp()
  const [items, setItems] = useState<GalleryItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [bedFilter, setBedFilter] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<GalleryItem | null>(null)
  /** 待确认的删除：点「删除」先放到这里，用户在确认条上点「确认删除」才执行 */
  const [pendingRemove, setPendingRemove] = useState<{ items: GalleryItem[]; deleteRemote: boolean } | null>(null)
  const [previewSource, setPreviewSource] = useState('')
  const canDeleteRemote = useMemo(() => new Set(app.definitions.filter(definition => definition.canDelete).map(definition => definition.kind)), [app.definitions])

  const request = useRef(0)
  const load = useCallback(async () => {
    const current = ++request.current
    setLoading(true)
    setError('')
    try {
      const page = await api.gallery.list({ keyword, bedId: bedFilter, limit: PAGE_SIZE, offset: 0 })
      if (current !== request.current) return
      setSelected(previous => new Set(page.items.filter(item => previous.has(item.id)).map(item => item.id)))
      setItems(page.items)
      setTotal(page.total)
    } catch (failure) {
      if (current !== request.current) return
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      if (current === request.current) setLoading(false)
    }
  }, [keyword, bedFilter])

  // 筛选条件变化或相册发生变化（上传完成、删除）后重新拉取
  useEffect(() => { void load() }, [load])
  useEffect(() => api.onGalleryChanged(() => { void load() }), [load])

  const copyText = useCallback(async (list: GalleryItem[]) => {
    const text = list.map(item => api.formatLink(app.settings.linkFormat, app.settings.customLinkTemplate, item.url, item.fileName)).join('\n')
    await api.host.writeText(text)
    await app.notify('已复制 ' + list.length + ' 条链接', 'success')
  }, [app])

  /** 发起删除：只进入确认态，不调用后端。是否删云端以设置里的默认值为初值，可在确认条上改 */
  const requestRemove = useCallback((list: GalleryItem[]) => {
    if (!list.length) return
    setPendingRemove({ items: list, deleteRemote: app.settings.deleteRemote && list.some(item => canDeleteRemote.has(item.bedKind)) })
  }, [app, canDeleteRemote])

  const confirmRemove = useCallback(async () => {
    if (!pendingRemove) return
    const { items, deleteRemote } = pendingRemove
    setPendingRemove(null)
    const outcome = await api.gallery.remove(items.map(item => item.id), deleteRemote)
    setSelected(new Set())
    if (outcome.failed.length) await app.notify(outcome.failed.length + ' 项删除失败：' + outcome.failed[0].error, 'error')
    else await app.notify('已删除 ' + outcome.removed.length + ' 项' + (deleteRemote ? '（含云端文件）' : ''), 'success')
  }, [pendingRemove])

  // Esc 取消待确认的删除
  useEffect(() => {
    if (!pendingRemove) return
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') setPendingRemove(null) }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [pendingRemove])

  const [previewFailed, setPreviewFailed] = useState(false)
  const previewIndex = items.findIndex(item => item.id === preview?.id)
  const step = useCallback((offset: number) => {
    if (items.length < 2) return
    setPreview(items[(previewIndex + offset + items.length) % items.length])
  }, [items, previewIndex])

  // 预览按当前筛选顺序切换，忽略已关闭或已翻页的图片回包。
  useEffect(() => {
    if (!preview) return
    let stale = false
    setPreviewSource('')
    setPreviewFailed(false)
    void api.gallery.image(preview.id).then(image => {
      if (!stale) setPreviewSource(image.kind === 'data' ? image.dataUrl : image.url)
    }).catch(() => { if (!stale) setPreviewFailed(true) })
    return () => { stale = true }
  }, [preview])

  useEffect(() => {
    if (!preview) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(null)
      if (event.key === 'ArrowLeft') step(-1)
      if (event.key === 'ArrowRight') step(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview, step])

  const toggleSelect = useCallback((id: string, next: boolean) => {
    setSelected(current => {
      const nextSet = new Set(current)
      if (next) nextSet.add(id)
      else nextSet.delete(id)
      return nextSet
    })
  }, [])

  const allSelected = items.length > 0 && items.every(item => selected.has(item.id))
  const selectedItems = items.filter(item => selected.has(item.id))

  return (
    <div className="pb-gallery">
      <div className="pb-toolbar">
        <Input className="pb-search" value={keyword} placeholder="搜索文件名或链接" aria-label="搜索" onChange={event => setKeyword(event.target.value)} />
        {app.beds.length > 1 ? (
          <div className="pb-chip-row" role="group" aria-label="按图床筛选">
            <button type="button" className="pb-chip" aria-pressed={bedFilter === ''} onClick={() => setBedFilter('')}>全部</button>
            {app.beds.map(bed => (
              <button key={bed.id} type="button" className="pb-chip" aria-pressed={bedFilter === bed.id} onClick={() => setBedFilter(bed.id)}>{bed.name}</button>
            ))}
          </div>
        ) : null}
        <div className="pb-toolbar-end">
          {items.length ? (
            <button type="button" className="pb-chip" aria-pressed={allSelected} onClick={() => setSelected(allSelected ? new Set() : new Set(items.map(item => item.id)))}>
              <Glyph icon={CheckSquare} size={14} />{allSelected ? '取消全选' : '全选'}
            </button>
          ) : null}
          <span className="pb-toolbar-count">{loading ? '加载中…' : total + ' 张'}</span>
          <Tooltip content="刷新">
            <button type="button" className="pb-icon-btn" aria-label="刷新" onClick={() => { void load() }}><Glyph icon={ArrowClockwise} size={15} /></button>
          </Tooltip>
        </div>
      </div>

      {selected.size ? (
        <div className="pb-bulkbar" role="toolbar" aria-label="批量操作">
          <span className="pb-bulkbar-count">已选 {selected.size} 项</span>
          <Button size="sm" onClick={() => { void copyText(selectedItems) }}><Glyph icon={Copy} size={14} />复制链接</Button>
          <Button size="sm" variant="danger" onClick={() => requestRemove(selectedItems)}><Glyph icon={Trash} size={14} />删除</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}><Glyph icon={X} size={14} />取消选择</Button>
        </div>
      ) : null}

      {pendingRemove ? (
        <div className="pb-confirmbar" role="alertdialog" aria-modal="false" aria-label="确认删除">
          <div className="pb-confirmbar-text">
            <span className="pb-confirmbar-title">删除这 {pendingRemove.items.length} 项？</span>
            <span className="pb-confirmbar-body">
              {pendingRemove.deleteRemote
                ? '会同时删除图床上的原文件，删除后无法恢复。'
                : '只移除相册记录，图床上的原文件保留。'}
            </span>
          </div>
          {pendingRemove.items.some(item => canDeleteRemote.has(item.bedKind)) ? (
            <label className="pb-confirmbar-switch">
              <Switch checked={pendingRemove.deleteRemote} onCheckedChange={value => setPendingRemove({ ...pendingRemove, deleteRemote: value })} aria-label="同时删除云端文件" />
              <span>同时删除云端文件</span>
            </label>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setPendingRemove(null)}>取消</Button>
          <Button size="sm" variant="danger" onClick={() => { void confirmRemove() }}>确认删除</Button>
        </div>
      ) : null}

      <div className="pb-gallery-body">
        {loading && !items.length ? (
          <div className="pb-gallery-state"><Spinner label="正在加载相册…" /></div>
        ) : error ? (
          <div className="pb-gallery-state"><Empty title="相册加载失败" body={error} action={<Button onClick={() => { void load() }}>重试</Button>} /></div>
        ) : !items.length ? (
          <div className="pb-gallery-state">
            <Empty
              icon={<Glyph icon={Image} size={26} />}
              title={keyword || bedFilter ? '没有匹配的图片' : '相册还是空的'}
              body={keyword || bedFilter ? '换个关键词或图床试试' : '上传的图片会出现在这里'}
            />
          </div>
        ) : (
          <>
            <div className="pb-grid">
              {items.map(item => (
                <Thumb
                  key={item.id}
                  item={item}
                  selected={selected.has(item.id)}
                  canDelete={canDeleteRemote.has(item.bedKind)}
                  onSelect={next => toggleSelect(item.id, next)}
                  onOpen={() => setPreview(item)}
                  onCopy={() => { void copyText([item]) }}
                  onDelete={() => requestRemove([item])}
                />
              ))}
            </div>
            {items.length < total ? (
              <p className="pb-gallery-more">仅显示最近 {items.length} 张，共 {total} 张；用搜索或筛选缩小范围</p>
            ) : null}
          </>
        )}
      </div>

      {preview ? (
        <div className="pb-lightbox" role="dialog" aria-modal="true" aria-label={preview.fileName} onClick={() => setPreview(null)}>
          {previewFailed ? <span role="alert">图片加载失败，请切换图片或重新打开</span> : previewSource ? (
            <img className="pb-lightbox-image" src={previewSource} alt={preview.fileName} onError={() => setPreviewFailed(true)} onClick={event => event.stopPropagation()} />
          ) : <Spinner label="加载中…" />}
          <div className="pb-lightbox-bar" onClick={event => event.stopPropagation()}>
            {items.length > 1 && <>
              <button type="button" className="pk-iconbtn" aria-label="上一张" onClick={() => step(-1)} dangerouslySetInnerHTML={{ __html: pkIcon('back') }} />
              <span>{previewIndex + 1} / {items.length}</span>
              <button type="button" className="pk-iconbtn" aria-label="下一张" onClick={() => step(1)} dangerouslySetInnerHTML={{ __html: pkIcon('forward') }} />
            </>}
            <span className="pb-lightbox-name" title={preview.fileName}>{preview.fileName}</span>
            <span className="pb-lightbox-meta">
              {preview.width && preview.height ? preview.width + ' × ' + preview.height : ''}
              {preview.bytes ? ' · ' + formatBytes(preview.bytes) : ''} · {formatTime(preview.createdAt)}
            </span>
            {/* 预览条上的复制是行内动作：换成共享图标，用 --sm 与右侧 24px 关闭钮等高。 */}
            <button type="button" className="pk-iconbtn pk-iconbtn--sm" aria-label="复制链接" title="复制链接"
              onClick={() => { void copyText([preview]) }}
              dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
            <Button size="sm" variant="ghost" onClick={() => setPreview(null)} aria-label="关闭"><Glyph icon={X} size={14} /></Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

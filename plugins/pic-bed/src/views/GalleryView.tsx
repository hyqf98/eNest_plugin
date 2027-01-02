import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, Image, Trash, X } from '@phosphor-icons/react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { useApp } from '../js/state'
import * as api from '../js/api'
import type { GalleryItem } from '../shared/contracts'
import { Empty, formatBytes, formatTime } from '../components/base'
import { Glyph } from '../components/Glyph'
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input, Tooltip } from '../ui'

const PAGE_SIZE = 60

/**
 * 一张相册图片。页面 CSP 禁止直接加载远端图床地址，缩略图经后端取回：
 * 后端按记录大小回 data URL 或回环代理地址，这里只负责显示与失败态。
 */
function Thumb(props: {
  item: GalleryItem
  selected: boolean
  onSelect: (next: boolean) => void
  onOpen: () => void
  onCopy: () => void
  onDelete: () => void
}) {
  const { item, selected, onSelect, onOpen, onCopy, onDelete } = props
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
      <button type="button" className="pb-tile-image" aria-busy={!source && !failed} onClick={onOpen} aria-label={'预览 ' + item.fileName}>
        {source ? <img src={source} alt={item.fileName} decoding="async" />
          : failed ? <span className="pb-tile-broken">加载失败</span>
          : null}
      </button>
      {/* 操作按钮浮在图片右上角（与左上角的复选框对称），说明行留给文件名独占 */}
      <span className="pb-tile-tools">
        <Tooltip content="复制链接">
          <button type="button" className="pb-icon-btn" aria-label="复制链接" onClick={onCopy}><Glyph icon={Copy} size={14} /></button>
        </Tooltip>
        <Tooltip content="移除相册记录">
          <button type="button" className="pb-icon-btn is-danger" aria-label="移除相册记录" onClick={onDelete}><Glyph icon={Trash} size={14} /></button>
        </Tooltip>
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
  const [bedFilter, setBedFilter] = useState(() => app.beds.length > 1 ? app.targetBed?.id ?? '' : '')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<GalleryItem | null>(null)
  /** 确认窗口按本次列表版本锁定所选记录，列表刷新或目标变化后立即失效。 */
  const [pendingRemove, setPendingRemove] = useState<{ generation: number; items: GalleryItem[]; deleteRemote: boolean } | null>(null)
  const [previewSource, setPreviewSource] = useState('')
  const [removing, setRemoving] = useState(false)
  const [report, setReport] = useState('')
  const submitted = useRef(false)
  const blockedRemote = useRef(new Set<string>())
  const groups = new Map<string, GalleryItem[]>()
  for (const item of pendingRemove?.items ?? []) {
    const group = groups.get(item.bedId) ?? []
    group.push(item)
    groups.set(item.bedId, group)
  }
  const canDelete = (item: GalleryItem) => !!item.removal?.canDelete && !blockedRemote.current.has(item.id)

  const removalLabel = (item: GalleryItem, requested: boolean) => {
    if (item.remoteRemovalPending || blockedRemote.current.has(item.id)) return '仅本地，云端操作已提交或待核对'
    if (item.removal?.sharedObject) return '仅本地，其他相册记录也指向这个云端路径'
    if (!item.uploadedWith) return '仅本地，无法核实上传时的图床配置'
    if (!canDelete(item)) return '仅本地，当前配置或对象信息不支持云端删除'
    return requested ? '含云端' : '仅本地'
  }

  const request = useRef(0)
  const load = useCallback(async () => {
    const current = ++request.current
    if (!submitted.current) setPendingRemove(null)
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
      setError(pluginErrorMessage(failure, '无法读取相册，请稍后重试。'))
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

  const requestRemove = (list: GalleryItem[]) => {
    if (!list.length || loading || submitted.current) return
    if (list.some(item => !item.removal?.revision)) {
      app.notify('没有取得记录版本，请刷新相册后重新选择', 'warn')
      return
    }
    setPendingRemove({ generation: request.current, items: list, deleteRemote: app.settings.deleteRemote && list.some(canDelete) })
  }

  const confirmRemove = async () => {
    if (!pendingRemove || submitted.current || loading || pendingRemove.generation !== request.current) return
    submitted.current = true
    setRemoving(true)
    const targets = pendingRemove.items.map(item => ({ id: item.id, revision: item.removal!.revision, remote: pendingRemove.deleteRemote && canDelete(item) }))
    const failed = new Set<string>()
    try {
      const outcome = await api.gallery.remove(targets)
      const lines = [...groups.values()].map(group => {
        const name = group[0].removal!.bedName
        const localOnly = group.filter(item => outcome.removed.includes(item.id) && !outcome.remote.includes(item.id))
        const cloud = group.filter(item => outcome.remote.includes(item.id))
        const localFailure = cloud.filter(item => !outcome.removed.includes(item.id))
        const unknown = group.filter(item => !outcome.remote.includes(item.id) && !outcome.removed.includes(item.id))
        const receipt = [name + '：云端已删 ' + cloud.length, '仅移除记录 ' + localOnly.length]
        if (localFailure.length) receipt.push('云端已删、记录待处理：' + localFailure.map(item => item.fileName).join('、'))
        if (unknown.length) receipt.push('待核对 ' + unknown.length)
        return receipt.join('，')
      })
      for (const target of targets) {
        if (outcome.removed.includes(target.id)) continue
        failed.add(target.id)
        if (target.remote) blockedRemote.current.add(target.id)
      }
      if (failed.size) {
        const cause = outcome.failed[0]?.error
        lines.push('请核对保留项。' + (cause ? pluginErrorMessage(cause, '部分图片的删除结果待确认。') : ''))
      }
      setReport(lines.join('。'))
    } catch (failure) {
      for (const target of targets) {
        failed.add(target.id)
        if (target.remote) blockedRemote.current.add(target.id)
      }
      setReport('结果待核对，请检查图床与本地记录。' + pluginErrorMessage(failure, '未能获取删除结果。'))
    } finally {
      setSelected(failed)
      submitted.current = false
      setRemoving(false); setPendingRemove(null)
      void load()
    }
  }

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
    setPendingRemove(null)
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
              {allSelected ? '取消全选' : '全选'}
            </button>
          ) : null}
          {(!loading || items.length > 0) && <span className="pb-toolbar-count">{loading ? <span className="pk-loading-state is-compact" role="status">刷新中…</span> : total + ' 张'}</span>}
          <Button size="sm" disabled={loading || removing} onClick={load}>刷新</Button>
        </div>
      </div>

      {report && <div className="pb-report" role="status"><span>{report}</span><Button size="sm" onClick={() => setReport('')}>关闭</Button></div>}
      {selected.size ? (
        <div className="pb-bulkbar" role="toolbar" aria-label="批量操作">
          <span className="pb-bulkbar-count">已选 {selected.size} 项</span>
          <Button size="sm" onClick={() => { void copyText(selectedItems) }}>复制链接</Button>
          <Button size="sm" variant="danger" onClick={() => requestRemove(selectedItems)}>移除相册记录</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>取消选择</Button>
        </div>
      ) : null}

      <Dialog open={!!pendingRemove} onOpenChange={open => { if (!open && !submitted.current) setPendingRemove(null) }}>
        <DialogOverlay />
        {pendingRemove && <DialogContent className="pb-dialog">
          <DialogTitle>移除 {pendingRemove.items.length} 条相册记录？</DialogTitle>
          <DialogDescription>{pendingRemove.deleteRemote ? '云端原图删除后无法恢复，缺少配置或对象标识的图片仅移除本地记录。' : '本次只移除相册记录。'}</DialogDescription>
          <div className="pb-remove-list">
            {[...groups.entries()].map(([id, group]) => {
              const remote = pendingRemove.deleteRemote ? group.filter(canDelete).length : 0
              return <section key={id}>
                <strong>{group[0].removal!.bedName} · {group[0].bedKind}</strong>
                <div>仅移除记录 {group.length - remote} 条 · 同时删除云端 {remote} 张</div>
                {group.map(item => <div key={item.id}>{item.fileName} · {removalLabel(item, pendingRemove.deleteRemote)}</div>)}
              </section>
            })}
          </div>
          {pendingRemove.items.some(canDelete) && <label className="pb-confirmbar-switch">
            <Checkbox checked={pendingRemove.deleteRemote} disabled={removing} onCheckedChange={value => setPendingRemove({ ...pendingRemove, deleteRemote: value })} aria-label="同时删除云端" />
            同时删除云端
          </label>}
          <div className="pb-form-actions">
            <Button disabled={removing} onClick={() => setPendingRemove(null)}>取消</Button>
            <Button disabled={removing} variant="danger" onClick={confirmRemove}>{removing ? '处理中' : pendingRemove.deleteRemote ? '确认删除' : '移除相册记录'}</Button>
          </div>
        </DialogContent>}
      </Dialog>

      <div className="pb-gallery-body">
        {loading && !items.length ? (
          <div className="pk-loading-state" role="status">正在加载相册…</div>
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
          ) : <div className="pk-loading-state" role="status">正在加载图片…</div>}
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
            <Button size="sm" onClick={() => api.getApi().shell.openExternal(preview.url)}>查看原图</Button>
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

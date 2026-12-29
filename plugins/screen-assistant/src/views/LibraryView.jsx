import { useEffect, useMemo, useState } from 'react'
import { Segmented, Button } from '../ui/index.jsx'
import { Icon } from '../components/Icon.jsx'
import { MediaCard } from '../components/MediaCard.jsx'
import { Empty } from '../components/Empty.jsx'
import { groupLabel } from '../lib/format.js'

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'image', label: '截图' },
  { value: 'record', label: '录屏' }
]

export function LibraryView({
  items: filtered,
  query,
  onQuery,
  loading,
  filter,
  onFilter,
  onOpen,
  onEdit,
  onReveal,
  onExport,
  onDelete,
  ensureThumb,
  onCapture,
  onChooseRecording,
  onBack
}) {
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState(() => new Set())

  // 筛选或搜索变化后，已不在列表里的选中项自动剔除；列表清空则退出多选。
  useEffect(() => {
    const visible = new Set(filtered.map(item => item.id))
    setSelected(current => {
      const next = new Set([...current].filter(id => visible.has(id)))
      return next.size === current.size ? current : next
    })
  }, [filtered])
  useEffect(() => {
    if (!filtered.length && selecting) { setSelecting(false); setSelected(new Set()) }
  }, [filtered.length, selecting])

  const exitSelecting = () => { setSelecting(false); setSelected(new Set()) }
  const toggleSelect = item => setSelected(current => {
    const next = new Set(current)
    if (next.has(item.id)) next.delete(item.id)
    else next.add(item.id)
    return next
  })
  const selectAll = () => setSelected(new Set(filtered.map(item => item.id)))

  // 只确认当前可见的选择，成功项从列表移除时上面的 effect 同步剔除它们。
  const [removing, setRemoving] = useState(false)
  const removeSelected = async () => {
    const list = filtered.filter(item => selected.has(item.id))
    if (removing || !list.length || !window.confirm('删除选中的 ' + list.length + ' 项媒体及相关草稿？此操作无法撤销。')) return
    setRemoving(true)
    try {
      if (await onDelete(list)) exitSelecting()
    } finally {
      setRemoving(false)
    }
  }

  const groups = useMemo(() => {
    const list = []
    let label = ''
    for (const item of filtered) {
      const next = groupLabel(item.createdAt)
      if (next !== label) { label = next; list.push({ type: 'label', label, key: `label-${label}-${item.id}` }) }
      list.push({ type: 'item', item, key: item.id })
    }
    return list
  }, [filtered])

  return (
    <div className="sa-library">
      <div className="sa-lib-bar">
        {onBack && (
          <Button variant="ghost" size="sm" className="sa-lib-back" onClick={onBack}>
            返回拍摄
          </Button>
        )}
        <Segmented value={filter} options={FILTERS} onChange={onFilter} ariaLabel="媒体类型" />
        {!onBack && <label className="sa-search">
          <Icon name="search" />
          <input type="search" value={query} onChange={event => onQuery(event.target.value)}
            aria-label="搜索媒体库" placeholder="按名称或日期搜索" />
        </label>}
        {selecting ? (
          <div className="sa-lib-select" role="toolbar" aria-label="批量操作">
            <Button variant="ghost" size="sm" onClick={selectAll} disabled={removing || !filtered.length}>全选</Button>
            <Button variant="ghost" size="sm" onClick={exitSelecting} disabled={removing}>取消</Button>
            <Button variant="danger" size="sm" onClick={removeSelected} disabled={removing || !selected.size}>
              删除{selected.size ? ` (${selected.size})` : ''}
            </Button>
          </div>
        ) : filtered.length > 0 && (
          <Button variant="ghost" size="sm" className="sa-lib-multi" onClick={() => setSelecting(true)}>多选</Button>
        )}
      </div>
      <div className={`sa-lib-scroll${filtered.length ? '' : ' is-empty'}`}>
        {loading ? (
          <div className="pk-loading-state" role="status">正在读取媒体库…</div>
        ) : !filtered.length ? (
          <Empty icon="library" text={query.trim() ? '没有匹配的项目' : filter === 'record' ? '暂无录屏' : filter === 'image' ? '暂无截图' : '媒体库暂无内容'}>
            {query.trim() ? <Button onClick={() => onQuery('')}>清空搜索</Button> : filter !== 'record' ? <button type="button" className="pk-btn pk-btn-primary" onClick={onCapture}>区域截图</button> : <Button onClick={onChooseRecording}>选择录屏方式</Button>}
          </Empty>
        ) : (
          <div className="sa-grid">
            {groups.map(entry => entry.type === 'label' ? (
              <div key={entry.key} className="sa-day" style={{ gridColumn: '1 / -1' }}>{entry.label}</div>
            ) : (
              <MediaCard
                key={entry.key}
                item={entry.item}
                ensureThumb={ensureThumb}
                onOpen={onOpen}
                onEdit={onEdit}
                onReveal={onReveal}
                onExport={onExport}
                onDelete={onDelete}
                selectable={selecting}
                selected={selected.has(entry.item.id)}
                onToggleSelect={removing ? () => {} : toggleSelect}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

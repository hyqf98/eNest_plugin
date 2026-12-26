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

  // 批量操作先退出多选，再交给上层等待全部删除完成并汇总提示。
  const removeSelected = () => {
    const list = filtered.filter(item => selected.has(item.id))
    if (!list.length) return
    exitSelecting()
    void onDelete(list)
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
            <Icon name="left" />返回拍摄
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
            <Button variant="ghost" size="sm" onClick={selectAll} disabled={!filtered.length}>全选</Button>
            <Button variant="ghost" size="sm" onClick={exitSelecting}>取消</Button>
            <Button variant="danger" size="sm" onClick={removeSelected} disabled={!selected.size}>
              <Icon name="trash" size={14} /> 删除{selected.size ? ` (${selected.size})` : ''}
            </Button>
          </div>
        ) : filtered.length > 0 && (
          <Button variant="ghost" size="sm" className="sa-lib-multi" onClick={() => setSelecting(true)}>多选</Button>
        )}
      </div>
      <div className={`sa-lib-scroll${filtered.length ? '' : ' is-empty'}`}>
        {loading ? (
          <div className="pk-empty-state" role="status"><span className="sa-spinner" />正在读取媒体库…</div>
        ) : !filtered.length ? (
          <Empty icon="library" text={query.trim() ? '没有匹配的项目' : filter === 'record' ? '暂无录屏' : filter === 'image' ? '暂无截图' : '媒体库暂无内容'}>
            {query.trim() ? <Button onClick={() => onQuery('')}>清空搜索</Button> : filter !== 'record' ? <button type="button" className="pk-btn pk-btn-primary" onClick={onCapture}>区域截图</button> : null}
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
                onToggleSelect={toggleSelect}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

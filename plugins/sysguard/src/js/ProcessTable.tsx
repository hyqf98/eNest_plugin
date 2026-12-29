/**
 * 进程表：分组行 + 进程行，列头可排序，高占用单元格带底色，行内可结束进程。
 * 分组规则来自 processGroups。为了在大列表下不卡，行用虚拟滚动思路——只渲染可见范围内的行。
 */
import { memo, useMemo, useRef, useState, useEffect } from 'react'
import { ChevronIcon, ProcessGlyph } from './icons'
import { formatBytes, formatRate, heatColor, metricColors } from './format'
import { groupProcesses, totalsOf, type ProcessGroup, type SortDir, type SortKey } from './processGroups'
import type { ProcessSample } from '../shared/contracts'

const ROW_HEIGHT = 30
const GROUP_HEIGHT = 32
/** 一次最多渲染的行数，超出的用空白占位，避免几百个进程每帧都重建 DOM */
const OVERSCAN = 12

interface ProcessTableProps {
  dark: boolean
  processes: ProcessSample[]
  aggregate: boolean
  search: string
  hideSystem: boolean
  sortKey: SortKey
  sortDir: SortDir
  onSort: (key: SortKey) => void
  onKill: (process: ProcessSample) => void
  onContextMenu: (event: React.MouseEvent, process: ProcessSample) => void
  selected: number | null
  onSelect: (pid: number | null) => void
}

/** 整机数据每秒更新，进程表只在列表、主题或操作变化时重绘。 */
export const ProcessTable = memo(function ProcessTable(props: ProcessTableProps) {
  const { processes, aggregate, search, hideSystem, sortKey, sortDir } = props
  const colors = metricColors()
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const scrollRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ top: 0, height: 600, compact: false })
  const columnCount = viewport.compact ? 5 : 8

  const groups = useMemo(
    () => groupProcesses(processes, { aggregate, sortKey, sortDir, search, hideSystem }),
    [processes, aggregate, sortKey, sortDir, search, hideSystem],
  )
  const totals = useMemo(() => totalsOf(groups), [groups])

  // 监听滚动和容器尺寸，算出可见范围
  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const update = () => setViewport({ top: element.scrollTop, height: element.clientHeight, compact: element.clientWidth < 590 })
    update()
    element.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [])

  // 把所有可见行摊平成一个带高度的列表，便于算虚拟范围
  const flat = useMemo(() => flatten(groups, collapsed), [groups, collapsed])
  const visible = useMemo(() => {
    let offset = 0
    const start = Math.max(0, viewport.top - OVERSCAN * ROW_HEIGHT)
    const end = viewport.top + viewport.height + OVERSCAN * ROW_HEIGHT
    const rows: FlatRow[] = []
    let topSpacer = 0
    for (const item of flat) {
      const height = item.type === 'group' ? GROUP_HEIGHT : ROW_HEIGHT
      if (offset + height < start) {
        topSpacer += height
      } else if (offset <= end) {
        rows.push(item)
      } else {
        break
      }
      offset += height
    }
    // 没渲染的行用占位高度撑住，滚动条长度才对
    const rendered = rows.reduce((sum, item) => sum + (item.type === 'group' ? GROUP_HEIGHT : ROW_HEIGHT), 0)
    const totalHeight = flat.reduce((sum, item) => sum + (item.type === 'group' ? GROUP_HEIGHT : ROW_HEIGHT), 0)
    return { rows, topSpacer, bottomSpacer: Math.max(0, totalHeight - topSpacer - rendered) }
  }, [flat, viewport])

  // 窄窗让名称和结束按钮同时可见，点选进程后在表头看它的磁盘与网络速率。
  const selected = viewport.compact && props.selected !== null
    ? flat.find(item => item.type === 'process' && item.row.lead.pid === props.selected)
    : null
  const rates = selected?.type === 'process' ? processRates(selected.row) : ''

  const toggleGroup = (kind: string) => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  return (
    <div className="tm-card" style={{ minHeight: 0 }}>
      <div className="tm-card-head">
        <span className="tm-card-title">进程</span>
        <span className="tm-card-meta">{totals.count} 个进程</span>
        {rates && <span className="tm-card-meta tm-process-rates" title={rates}>{rates}</span>}
      </div>
      <div className="tm-card-body tm-scroll" ref={scrollRef} style={{ position: 'relative' }}>
        <table className="tm-table tm-process-table" data-compact={viewport.compact}>
          <colgroup>
            <col />
            <col className="tm-col-pid" />
            <col className="tm-col-cpu" />
            <col className="tm-col-amount" span={viewport.compact ? 1 : 4} />
            <col className="tm-col-action" />
          </colgroup>
          <thead>
            <tr>
              <SortHeader label="名称" sortKey="name" current={sortKey} dir={sortDir} onSort={props.onSort} />
              <SortHeader label="PID" sortKey="pid" current={sortKey} dir={sortDir} onSort={props.onSort} numeric />
              <SortHeader label="CPU" sortKey="cpu" current={sortKey} dir={sortDir} onSort={props.onSort} numeric />
              <SortHeader label="内存" sortKey="memory" current={sortKey} dir={sortDir} onSort={props.onSort} numeric />
              {!viewport.compact && <>
                <SortHeader label="磁盘读" sortKey="diskRead" current={sortKey} dir={sortDir} onSort={props.onSort} numeric />
                <SortHeader label="磁盘写" sortKey="diskWrite" current={sortKey} dir={sortDir} onSort={props.onSort} numeric />
                <SortHeader label="网络" sortKey="network" current={sortKey} dir={sortDir} onSort={props.onSort} numeric />
              </>}
              <th aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {visible.topSpacer > 0 ? <tr aria-hidden="true" style={{ height: visible.topSpacer }}><td colSpan={columnCount} style={{ padding: 0, border: 0 }} /></tr> : null}
            {visible.rows.map(item => item.type === 'group' ? (
              <GroupRow
                key={`g-${item.group.kind}`}
                group={item.group}
                columnCount={columnCount}
                collapsed={collapsed.has(item.group.kind)}
                onToggle={() => toggleGroup(item.group.kind)}
                color={item.group.kind === 'app' ? colors.app : item.group.kind === 'background' ? colors.background : colors.windows}
              />
            ) : (
              <ProcessRowView
                key={aggregate ? item.row.key : item.row.lead.pid}
                row={item.row}
                compact={viewport.compact}
                selected={props.selected === item.row.lead.pid}
                onSelect={() => props.onSelect(item.row.lead.pid)}
                onKill={() => props.onKill(item.row.lead)}
                onContextMenu={event => props.onContextMenu(event, item.row.lead)}
              />
            ))}
            {visible.bottomSpacer > 0 ? <tr aria-hidden="true" style={{ height: visible.bottomSpacer }}><td colSpan={columnCount} style={{ padding: 0, border: 0 }} /></tr> : null}
          </tbody>
        </table>
        {!flat.length ? (
          <div className="pk-empty-state" role="status">
            <span className="tm-empty-title">{processes.length ? '没有匹配的进程' : '暂无进程数据'}</span>
            {search ? <span className="tm-empty-hint">试试换一个关键词，或清空搜索框</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
})

interface SortHeaderProps {
  label: string
  sortKey: SortKey
  current: SortKey
  dir: SortDir
  onSort: (key: SortKey) => void
  numeric?: boolean
}

function SortHeader({ label, sortKey, current, dir, onSort, numeric }: SortHeaderProps) {
  const active = current === sortKey
  return (
    <th
      className={`sortable${numeric ? ' num' : ''}`}
      onClick={() => onSort(sortKey)}
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      {label}{active ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
    </th>
  )
}

interface GroupRowProps {
  group: ProcessGroup
  columnCount: number
  collapsed: boolean
  onToggle: () => void
  color: string
}

function GroupRow({ group, columnCount, collapsed, onToggle, color }: GroupRowProps) {
  return (
    <tr className="tm-group-row" onClick={onToggle}>
      <td colSpan={columnCount}>
        <span className="tm-group-name">
          <span className={`tm-group-chevron${collapsed ? ' collapsed' : ''}`}><ChevronIcon size={14} /></span>
          <span className="tm-group-dot" style={{ background: color }} />
          {group.label}
          <span className="tm-group-count">({group.count})</span>
        </span>
      </td>
    </tr>
  )
}

interface ProcessRowViewProps {
  compact: boolean
  row: ReturnType<typeof groupProcesses>[number]['rows'][number]
  selected: boolean
  onSelect: () => void
  onKill: () => void
  onContextMenu: (event: React.MouseEvent) => void
}

function processRates(row: ProcessRowViewProps['row']) {
  return `读 ${formatRate(row.diskRead)} · 写 ${formatRate(row.diskWrite)} · 网络 ${formatRate(row.network)}`
}

function ProcessRowView({ row, selected, compact, onSelect, onKill, onContextMenu }: ProcessRowViewProps) {
  return (
    <tr
      className={selected ? 'selected' : undefined}
      title={compact ? processRates(row) : undefined}
      onClick={onSelect}
      onContextMenu={onContextMenu}
    >
      <td>
        <span className="tm-proc-name">
          <ProcessGlyph name={row.name} kind={row.lead.hasWindow ? 'app' : row.lead.isOsComponent ? 'system' : 'background'} />
          <span className="tm-proc-label" title={row.lead.path ?? row.name}>{row.name}</span>
          {row.isGroup ? <span className="tm-proc-exe">{row.members.length}</span> : null}
          {row.exe && row.exe !== row.name ? <span className="tm-proc-exe" title={row.exe}>{row.exe}</span> : null}
        </span>
      </td>
      <td className="num mono">{row.lead.pid}</td>
      <td className="num"><span className="tm-heat" style={{ background: heatColor(row.cpuPercent, 'percent') }}>{row.cpuPercent ? `${row.cpuPercent.toFixed(1)}%` : '0%'}</span></td>
      <td className="num"><span className="tm-heat" style={{ background: heatColor(row.memoryBytes, 'memory') }}>{formatBytes(row.memoryBytes)}</span></td>
      {!compact && <>
        <td className="num"><span className="tm-heat" style={{ background: heatColor(row.diskRead, 'rate') }}>{shortRate(row.diskRead)}</span></td>
        <td className="num"><span className="tm-heat" style={{ background: heatColor(row.diskWrite, 'rate') }}>{shortRate(row.diskWrite)}</span></td>
        <td className="num"><span className="tm-heat" style={{ background: heatColor(row.network, 'rate') }}>{shortRate(row.network)}</span></td>
      </>}
      <td>
        <span className="tm-row-actions">
          <button type="button" className="tm-btn danger" onClick={event => { event.stopPropagation(); onKill() }}>结束</button>
        </span>
      </td>
    </tr>
  )
}

type FlatRow = { type: 'group'; group: ProcessGroup } | { type: 'process'; row: ProcessGroup['rows'][number] }

/** 表格里的速率去掉 /s，表头已隐含速率单位，省出列宽 */
function shortRate(value: number): string {
  return formatRate(value).replace('/s', '')
}

function flatten(groups: ProcessGroup[], collapsed: Set<string>): FlatRow[] {
  const rows: FlatRow[] = []
  for (const group of groups) {
    rows.push({ type: 'group', group })
    if (collapsed.has(group.kind)) continue
    for (const row of group.rows) rows.push({ type: 'process', row })
  }
  return rows
}

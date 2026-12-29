/**
 * 环境列表。切换选中行只改变编辑目标，改名和删除也可从当前环境菜单打开。
 */
import { useEffect, useMemo, useRef } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Button, MoreMenu, Select } from '../ui/index.jsx'
import { COMMON_ID, SYSTEM_ID, isReservedName, mappingCount } from '../js/model.js'
import { isLive } from '../js/fab.js'

export function EnvironmentTabs({ environments, common, system, draft, selected, switchedTo, busy, onSelect, onCreate, onRename, onDelete }) {
  const active = environments.find(environment => environment.id === selected)
  const rows = useMemo(() => [
    { id: SYSTEM_ID, name: '系统当前', icon: 'monitor', content: system.loaded ? system.content : null },
    { id: COMMON_ID, name: '公共规则', icon: 'link', content: common },
    ...environments.map(environment => ({ ...environment, name: isReservedName(environment.name) ? environment.name + '（环境模板）' : environment.name, icon: 'file', environment })),
  ].map(row => ({
    ...row,
    count: row.content == null ? '—' : mappingCount(row.content.split('\n')),
    live: isLive(row.id, switchedTo),
  })), [system, common, environments, switchedTo])
  const openMenu = (event, environment) => {
    event.preventDefault()
    if (busy) return
    window.PluginKit.openMenu(event, [
      ['rename', '改名'],
      ['delete', '删除', { danger: true }],
    ], key => {
      if (key === 'rename') onRename(environment)
      if (key === 'delete') onDelete(environment)
    }, { ariaLabel: '环境操作' })
  }

  return (
    <nav className="hm-list" aria-label="环境列表">
      <div className="hm-list-head">
        <h2>环境</h2>
        <Select className="hm-list-picker" disabled={busy} ariaLabel="选择环境" value={selected} onChange={onSelect}
          options={rows.map(row => ({ value: row.id, label: row.name + (row.live ? ' · 生效中' : '') }))} />
        {active && <MoreMenu label="更多" ariaLabel="当前环境操作" items={[
          { key: 'rename', label: '改名', disabled: busy, onSelect: () => onRename(active) },
          { key: 'delete', label: '删除', danger: true, disabled: busy, onSelect: () => onDelete(active) },
        ]} />}
        <Button size="sm" className="hm-new" disabled={busy} onClick={onCreate}>
          新建环境
        </Button>
      </div>
      <div className="hm-list-scroll" role="listbox" aria-label="环境" aria-orientation="vertical">
        {rows.map(row => (
          <Row
            key={row.id}
            disabled={busy}
            selected={selected === row.id}
            label={row.name}
            icon={row.icon}
            count={selected === row.id && draft !== null ? mappingCount(draft.split('\n')) : row.count}
            live={row.live}
            onSelect={() => onSelect(row.id)}
            onContextMenu={row.environment ? event => openMenu(event, row.environment) : undefined}
          />
        ))}
      </div>
    </nav>
  )
}

function Row({ selected, disabled, label, icon, count, live = false, onSelect, onContextMenu }) {
  const button = useRef(null)
  useEffect(() => {
    if (selected) button.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])
  return (
    <button
      ref={button}
      type="button"
      role="option"
      disabled={disabled}
      aria-selected={selected}
      className={`hm-row${selected ? ' is-selected' : ''}`}
      title={onContextMenu ? `${label}（右键改名或删除）` : label}
      onClick={onSelect}
      onContextMenu={onContextMenu}
    >
      <span className="hm-row-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon(icon, 16) }} />
      <span className="hm-row-name">{label}</span>
      {live && <span className="hm-live-text">生效中</span>}
      <span className="hm-row-count" title="映射条数">{count}</span>
    </button>
  )
}

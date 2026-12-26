/**
 * 环境标签栏。切换标签只改变编辑目标，改名和删除也可从当前标签的菜单打开。
 */
import { useEffect, useRef } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Button, MoreMenu } from '../ui/index.jsx'
import { COMMON_ID, SYSTEM_ID } from '../js/model.js'
import { isLive } from '../js/fab.js'

export function EnvironmentTabs({ environments, selected, switchedTo, busy, onSelect, onCreate, onRename, onDelete }) {
  const active = environments.find(environment => environment.id === selected)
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
        {active && <MoreMenu ariaLabel="当前环境操作" items={[
          { key: 'rename', label: '改名', disabled: busy, onSelect: () => onRename(active) },
          { key: 'delete', label: '删除', danger: true, disabled: busy, onSelect: () => onDelete(active) },
        ]} />}
        <Button size="sm" className="hm-new" disabled={busy} onClick={onCreate}>
          <span dangerouslySetInnerHTML={{ __html: pkIcon('plus', 14) }} /> 新建
        </Button>
      </div>
      <div className="hm-list-scroll" role="listbox" aria-label="环境" aria-orientation="horizontal">
        <Row disabled={busy} selected={selected === SYSTEM_ID} label="系统当前" onSelect={() => onSelect(SYSTEM_ID)} />
        <Row disabled={busy} selected={selected === COMMON_ID} label="公共" onSelect={() => onSelect(COMMON_ID)} />
        <div className="hm-list-sep" role="separator" />
        {environments.map(environment => (
          <Row
            key={environment.id}
            disabled={busy}
            selected={selected === environment.id}
            label={environment.name}
            live={isLive(environment.id, switchedTo)}
            onSelect={() => onSelect(environment.id)}
            onContextMenu={event => openMenu(event, environment)}
          />
        ))}
      </div>
    </nav>
  )
}

function Row({ selected, disabled, label, live = false, onSelect, onContextMenu }) {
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
      <span className="hm-row-name">{label}</span>
      {live && <span className="hm-live" aria-label="已写入系统" />}
    </button>
  )
}

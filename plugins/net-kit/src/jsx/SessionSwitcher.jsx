/** 协议与会话分开，窄窗通过同一个会话菜单找回草稿。 */
import { Button, MoreMenu, Select } from '../ui/index.jsx'

const protocols = [
  { value: 'http', label: 'HTTP' },
  { value: 'tcp', label: 'TCP' },
  { value: 'ws', label: 'WebSocket' },
]

export function SessionSwitcher({ active, sessions, switchKind, activate, close, add }) {
  return <>
    <Select className="nk-protocol" ariaLabel="连接协议" value={active?.kind ?? 'http'}
      disabled={!active} options={protocols} onChange={switchKind} />
    <MoreMenu label="会话" ariaLabel="切换会话" items={[
      ...sessions.map(session => ({ key: session.id, label: session.name, as: 'check', checked: session.id === active?.id,
        onCheckedChange: () => activate(session.id) })),
      { sep: true },
      { key: 'close', label: '关闭当前会话', disabled: !active, onSelect: () => close(active.id) },
    ]} />
    <Button size="sm" disabled={!active} onClick={() => add(active.kind)}>新建</Button>
    {active && <span className="nk-session-name" title={active.name}>{active.name}</span>}
  </>
}

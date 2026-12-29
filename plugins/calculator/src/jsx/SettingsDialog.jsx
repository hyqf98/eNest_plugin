/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Select, Input } = UI
const { SettingsFrame, SettingsGroup } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="计算器设置" closeLabel="关闭">
      <SettingsGroup title="计算与记录">
        <NumberPreference key={String(open) + 'precision'} label="显示有效数字" min={1} max={16}
          value={settings.precision ?? 12} onCommit={value => onChange('precision', value)} />
        <NumberPreference key={String(open) + 'history'} label="保留未收藏记录数" min={20} max={500}
          value={settings.historyLimit ?? 100} onCommit={value => onChange('historyLimit', value)} />
        <div className="pk-set-row">
          <div className="pk-set-text"><span className="pk-set-label">当前及下次角度</span></div>
          <div className="pk-set-control">
            <Select ariaLabel="当前及下次角度" value={settings.angleUnit ?? 'rad'}
              options={[{ label: '弧度 RAD', value: 'rad' }, { label: '角度 DEG', value: 'deg' }]}
              onChange={value => onChange('angleUnit', value)} />
          </div>
        </div>
      </SettingsGroup>
    </SettingsFrame>
  )
}

function NumberPreference({ label, min, max, value, onCommit }) {
  const [draft, setDraft] = React.useState(null)
  const [error, setError] = React.useState('')
  const commit = () => {
    if (draft === null) return
    const number = Number(draft)
    if (!draft.trim() || !Number.isInteger(number) || number < min || number > max) {
      setError('请输入 ' + min + ' 至 ' + max + ' 的整数')
      return
    }
    setDraft(null)
    setError('')
    if (number !== value) onCommit(number)
  }
  return <div className="pk-set-row">
    <div className="pk-set-text"><span className="pk-set-label">{label}</span>
      {error && <span className="calc-setting-error" role="alert">{error}</span>}
    </div>
    <div className="pk-set-control">
      <Input type="number" min={min} max={max} step={1} aria-label={label} aria-invalid={Boolean(error)}
        value={draft ?? value} onChange={event => { setDraft(event.target.value); setError('') }} onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229 && !event.repeat) {
            event.preventDefault(); commit()
          }
        }} />
    </div>
  </div>
}

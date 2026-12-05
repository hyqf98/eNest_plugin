/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsNumber, SettingsSwitch } = createToolSettings(React, UI)
export const DURATION_PRESETS = [['25,5', '经典'], ['50,10', '深度'], ['15,3', '短冲刺']]
const DURATION_CHOICES = [...DURATION_PRESETS.map(([value, name]) => [value, `${name} · ${value.replace(',', ' / ')} 分钟`]), ['custom', '自定义']]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  const custom = settings.preset === ''
  return (
    <SettingsFrame open={open} onClose={onClose} title="番茄钟设置">
      <SettingsGroup title="计时周期">
        <SettingsSelect label="时长预设" note="专注 / 短休息时长，下次开始时生效。" value={custom ? 'custom' : settings.preset ?? '25,5'} choices={DURATION_CHOICES} onChange={value => set('preset', value === 'custom' ? '' : value)} />
        {custom && <>
          <SettingsNumber label="默认专注分钟" value={settings.focusMin ?? 25} min={1} max={180} onChange={value => set('focusMin', value)} />
          <SettingsNumber label="默认短休息分钟" value={settings.breakMin ?? 5} min={1} max={60} onChange={value => set('breakMin', value)} />
        </>}
        <SettingsNumber label="长休息分钟" value={settings.longBreakMin ?? 15} min={1} max={120} onChange={value => set('longBreakMin', value)} />
        <SettingsNumber label="每几轮长休息" value={settings.longBreakEvery ?? 4} min={2} max={12} onChange={value => set('longBreakEvery', value)} />
      </SettingsGroup>
      <SettingsGroup title="阶段结束后">
        <SettingsSwitch label="播放提示音" checked={settings.sound ?? true} onChange={value => set('sound', value)} />
        <SettingsSwitch label="自动开始下一阶段" checked={settings.autoStart ?? false} onChange={value => set('autoStart', value)} />
        <SettingsSwitch label="发送系统通知" checked={settings.notify ?? true} onChange={value => set('notify', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

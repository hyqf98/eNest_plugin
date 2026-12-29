import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)
const FESTIVALS = [['showLunar', '农历节日'], ['showSolar', '公历节日'], ['showTerm', '节气'], ['showInternational', '国际节日']]

export function CalendarSettings({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="日历设置">
      <SettingsGroup title="月历">
        <SettingsSelect label="每周起始" value={Number(settings.weekStart) === 0 ? 0 : 1} choices={[[1, '周一'], [0, '周日']]} onChange={value => onChange('weekStart', Number(value))} />
        {FESTIVALS.map(([key, label]) => <SettingsSwitch key={key} label={label} checked={settings[key] !== false} onChange={value => onChange(key, value)} />)}
      </SettingsGroup>
      <SettingsGroup title="天气">
        <SettingsSwitch label="显示天气" checked={settings.showWeather !== false} onChange={value => onChange('showWeather', value)} />
      </SettingsGroup>
      <SettingsGroup title="桌面卡片">
        <SettingsSwitch label="显示日历卡片" note="仅在主窗右栏显示。选中今天时，今日信息与黄历合并。" checked={settings.widgetOpen !== false} onChange={value => onChange('widgetOpen', value)} />
        <SettingsSelect label="卡片内容" value={settings.widgetStyle} choices={[["today", "今日信息"], ["countdown", "节日倒计时"], ["mini", "迷你月历"]]} disabled={settings.widgetOpen === false} onChange={value => onChange('widgetStyle', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

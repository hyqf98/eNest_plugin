import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange, apps }) {
  const defaultApp = settings.defaultApp ?? 'claude-code'
  const choices = apps.filter(app => app.installed || app.id === defaultApp)
    .map(app => [app.id, app.installed ? app.name : `${app.name}（未初始化）`])
  return (
    <SettingsFrame open={open} onClose={onClose} title="供应商切换设置">
      <SettingsGroup title="切换行为">
        <SettingsSelect label="默认应用" note="打开插件或使用快捷搜索时优先显示此应用。"
          value={defaultApp} choices={choices} disabled={!apps.some(app => app.installed)}
          onChange={value => onChange('defaultApp', value)} />
        <SettingsSwitch label="切换前确认差异" note="关闭后点击卡片直接切换"
          checked={settings.diffConfirm !== false} onChange={value => onChange('diffConfirm', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="供应商切换设置">
      <SettingsGroup title="切换行为">
        <SettingsSelect label="默认应用" note="Quick 与启动时优先选择此应用"
          value={settings.defaultApp ?? 'claude-code'}
          choices={[
            ['claude-code', 'Claude Code'], ['codex', 'Codex CLI'], ['gemini-cli', 'Gemini CLI'],
          ]}
          onChange={value => onChange('defaultApp', value)} />
        <SettingsSwitch label="切换前确认差异" note="关闭后点击卡片直接切换"
          checked={settings.diffConfirm !== false} onChange={value => onChange('diffConfirm', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

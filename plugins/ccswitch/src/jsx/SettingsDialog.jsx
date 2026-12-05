import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsRow, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)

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
        <SettingsSwitch label="切换前确认差异" note="关闭后直接切换，仍会自动备份"
          checked={settings.diffConfirm !== false} onChange={value => onChange('diffConfirm', value)} />
      </SettingsGroup>
      <SettingsGroup title="备份">
        <SettingsRow label="快照保留" note="每次切换前由插件自动备份">每个应用最近 20 份</SettingsRow>
      </SettingsGroup>
    </SettingsFrame>
  )
}

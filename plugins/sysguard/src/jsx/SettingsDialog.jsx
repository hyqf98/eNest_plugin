/** 插件内设置：采样节奏与资源阈值。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsNumber } = createToolSettings(React, UI)
const INTERVALS = [[1500, '1.5 秒'], [3000, '3 秒'], [5000, '5 秒'], [10000, '10 秒']]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="进程与端口设置">
      <SettingsGroup title="采样">
        <SettingsSelect label="刷新间隔" value={settings.intervalMs ?? 1500} choices={INTERVALS} onChange={(value) => onChange('intervalMs', Number(value))} />
      </SettingsGroup>
      {[['cpu', 'CPU'], ['mem', '内存']].map(([metric, label]) => {
        const warn = Number(settings[`${metric}Warn`]) || 70
        const danger = Number(settings[`${metric}Danger`]) || 90
        return (
          <SettingsGroup key={metric} title={`${label} 阈值`}>
            <SettingsNumber label={`${label} 告警（%）`} note="达到此值时显示告警，须低于危险阈值。"
              min={30} max={Math.min(95, danger - 1)} value={warn} onChange={(value) => onChange(`${metric}Warn`, value)} />
            <SettingsNumber label={`${label} 危险（%）`} min={Math.max(40, warn + 1)} max={100} value={danger}
              onChange={(value) => onChange(`${metric}Danger`, value)} />
          </SettingsGroup>
        )
      })}
    </SettingsFrame>
  )
}

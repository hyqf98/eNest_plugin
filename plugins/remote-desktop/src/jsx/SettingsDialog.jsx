import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="远程桌面设置">
      <SettingsGroup title="会话">
        <SettingsSwitch label="会话只读" note="切换后作用于已打开的会话；新连接按连接资料的只读选项启动。"
          checked={settings.viewOnly ?? false} onChange={value => onChange('viewOnly', value)} />
        <SettingsSelect label="画质档位" note="优先兼顾流畅度或细节，支持情况因连接协议而异"
          value={settings.quality ?? 'auto'} choices={[
            ['auto', '自动'], ['smooth', '流畅'], ['sharp', '清晰'],
          ]} onChange={value => onChange('quality', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange, count, restricted }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="远程桌面设置" closeLabel="关闭">
      <SettingsGroup title="会话">
        <SettingsSwitch label="临时限制已打开会话" disabled={!count}
          note={(restricted ? '已限制 ' + restricted + ' 个会话。' : '开启后限制当前 ' + count + ' 个会话。') + '新连接按资料启动，解除限制后仍保留资料的只读设置。'}
          checked={restricted > 0} onChange={value => onChange('viewOnly', value)} />
        <SettingsSelect label="画质档位" note="优先兼顾流畅度或细节，支持情况因连接协议而异"
          value={settings.quality ?? 'auto'} choices={[
            ['auto', '自动'], ['smooth', '流畅'], ['sharp', '清晰'],
          ]} onChange={value => onChange('quality', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

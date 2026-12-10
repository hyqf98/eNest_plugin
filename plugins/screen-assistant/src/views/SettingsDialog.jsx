import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)

/**
 * 一页显示全部设置，不再分 tab，也不再给每项配说明：
 * 条目本身是自解释的（「图片历史上限」「录制系统声音」），
 * 长句说明在窄窗里会把每行撑成两三行，反而难扫。
 */
export function SettingsDialog({ settings, onChange, onClose }) {
  return (
    <SettingsFrame open onClose={onClose} title="屏幕助手设置">
      <SettingsGroup title="媒体库">
        <SettingsSelect label="图片历史上限" value={settings.imageLimit} choices={[100, 200, 500].map(value => [value, `${value} 条`])} onChange={value => onChange('imageLimit', Number(value))} />
      </SettingsGroup>
      <SettingsGroup title="贴图">
        <SettingsSwitch label="识别贴图文字" checked={settings.pinOcr !== false} onChange={value => onChange('pinOcr', value)} />
      </SettingsGroup>
      <SettingsGroup title="录屏">
        <SettingsSwitch label="录制系统声音" checked={settings.recordAudio === true} onChange={value => onChange('recordAudio', value)} />
      </SettingsGroup>
      <SettingsGroup title="GIF 导出">
        <SettingsSelect label="默认帧率" value={settings.gifFps} choices={[8, 10, 12, 15].map(value => [value, `${value} fps`])} onChange={value => onChange('gifFps', Number(value))} />
        <SettingsSelect label="默认宽度" value={settings.gifWidth} choices={[360, 480, 640, 720, 960].map(value => [value, `${value} px`])} onChange={value => onChange('gifWidth', Number(value))} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

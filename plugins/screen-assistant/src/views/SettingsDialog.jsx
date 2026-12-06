import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { CAPTURE_ACTIONS } from './CaptureView.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)
const SECTIONS = [{ value: 'image', label: '截图' }, { value: 'pin', label: '贴图' }, { value: 'record', label: '录屏' }, { value: 'gif', label: 'GIF 导出' }]

export function SettingsDialog({ initialSection, settings, onChange, onClose }) {
  const [section, setSection] = React.useState(initialSection)
  return (
    <SettingsFrame open onClose={onClose} title="屏幕助手设置" description="设置应用于当前插件的拍摄和导出。">
      <UI.Segmented value={section} options={SECTIONS} onChange={setSection} ariaLabel="设置分类" />
      {section === 'image' && (
        <SettingsGroup title="截图与历史">
          <SettingsSelect label="截图后" note="区域或全屏截图完成后的默认操作。" value={settings.captureAction} choices={CAPTURE_ACTIONS.map(({ value, label }) => [value, label])} onChange={value => onChange('captureAction', value)} />
          <SettingsSelect label="图片历史上限" value={settings.imageLimit} choices={[100, 200, 500].map(value => [value, `${value} 条`])} onChange={value => onChange('imageLimit', Number(value))} />
        </SettingsGroup>
      )}
      {section === 'pin' && (
        <SettingsGroup title="贴图">
          <SettingsSwitch label="贴图时识别文字" note="识别后可直接在贴图里选中文字复制；关闭后贴图为纯图片。识别在本机完成，不联网。" checked={settings.pinOcr !== false} onChange={value => onChange('pinOcr', value)} />
        </SettingsGroup>
      )}
      {section === 'record' && (
        <SettingsGroup title="声音">
          <SettingsSwitch label="录制系统声音" note="仅在系统和当前录屏模式支持时采集。" checked={settings.recordAudio === true} onChange={value => onChange('recordAudio', value)} />
        </SettingsGroup>
      )}
      {section === 'gif' && (
        <SettingsGroup title="导出默认值">
          <SettingsSelect label="默认帧率" value={settings.gifFps} choices={[8, 10, 12, 15].map(value => [value, `${value} fps`])} onChange={value => onChange('gifFps', Number(value))} />
          <SettingsSelect label="默认宽度" value={settings.gifWidth} choices={[360, 480, 640, 720, 960].map(value => [value, `${value} px`])} onChange={value => onChange('gifWidth', Number(value))} />
        </SettingsGroup>
      )}
    </SettingsFrame>
  )
}

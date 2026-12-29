import * as React from 'react'
import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input, Select, Switch } from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'

// 按设置框架实际使用的控件传参，打包时可以移除其余控件和依赖。
const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, {
  Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input, Select, Switch
})

/** 图片上限会影响已保存的文件与草稿，降低前按当前媒体库核对范围。 */
export function SettingsDialog({ settings, imageCount, onChange, onClose }) {
  const changeLimit = value => {
    const limit = Number(value)
    const count = Math.max(0, imageCount - limit)
    if (limit < settings.imageLimit && !window.confirm('下次载入、添加或找回图片时预计移除 ' + count + ' 张较早图片。未被引用的文件和相关草稿也可能被删除。确认调整上限？')) return
    onChange('imageLimit', limit)
  }
  return (
    <SettingsFrame open onClose={onClose} title="屏幕助手设置">
      <SettingsGroup title="媒体库">
        <SettingsSelect label="图片历史上限" value={settings.imageLimit} choices={[100, 200, 500].map(value => [value, `${value} 条`])} onChange={changeLimit} />
      </SettingsGroup>
      <SettingsGroup title="贴图">
        <SettingsSwitch label="识别贴图文字" checked={settings.pinOcr !== false} onChange={value => onChange('pinOcr', value)} />
      </SettingsGroup>
      <SettingsGroup title="录屏">
        <SettingsSwitch label="下次录屏时录制系统声音" checked={settings.recordAudio === true} onChange={value => onChange('recordAudio', value)} />
      </SettingsGroup>
      <SettingsGroup title="GIF 导出">
        <SettingsSelect label="默认帧率" value={settings.gifFps} choices={[8, 10, 12, 15].map(value => [value, `${value} fps`])} onChange={value => onChange('gifFps', Number(value))} />
        <SettingsSelect label="默认宽度" value={settings.gifWidth} choices={[360, 480, 640, 720, 960].map(value => [value, `${value} px`])} onChange={value => onChange('gifWidth', Number(value))} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

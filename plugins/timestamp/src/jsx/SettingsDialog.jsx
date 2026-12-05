/** 插件内设置：当前换算的时区、单位和批量结果格式。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsRow, SettingsSelect } = createToolSettings(React, UI)
const UNITS = [['auto', '自动识别'], ['s', '秒'], ['ms', '毫秒']]
const FORMATS = [['date', '所选时区日期'], ['iso', 'ISO UTC'], ['s', '秒'], ['ms', '毫秒']]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const [issue, setIssue] = React.useState('')
  const updateZone = (event) => {
    const next = event.currentTarget.value.trim() || 'UTC'
    try {
      new Intl.DateTimeFormat('zh-CN', { timeZone: next })
      setIssue('')
      if (next !== settings.timeZone) onChange('timeZone', next)
    } catch {
      setIssue('无法识别该时区，未更改设置。')
    }
  }
  return (
    <SettingsFrame open={open} onClose={() => { setIssue(''); onClose() }} title="时间戳设置" status={issue ? { error: true, message: issue } : null}>
      <SettingsGroup title="换算格式">
        <SettingsRow label="IANA 时区" htmlFor="timestamp-settings-zone" note="如 Asia/Shanghai；留空使用 UTC，按回车应用。">
          <UI.Input id="timestamp-settings-zone" key={settings.timeZone} type="text" defaultValue={settings.timeZone ?? 'UTC'}
            spellCheck={false} onBlur={updateZone} onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) event.currentTarget.blur() }} />
        </SettingsRow>
        <SettingsSelect label="默认输入单位" value={settings.defaultUnit ?? 'auto'} choices={UNITS} onChange={(value) => onChange('defaultUnit', value)} />
      </SettingsGroup>
      <SettingsGroup title="批量转换">
        <SettingsSelect label="输出格式" value={settings.batchFormat ?? 'date'} choices={FORMATS} onChange={(value) => onChange('batchFormat', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

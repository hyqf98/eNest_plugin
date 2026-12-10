/** 插件内设置：汇率页的默认币种。显示精度和科学计数在主界面内联控件里调，不在这里重复。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSelect } = createToolSettings(React, UI)
const CURRENCIES = [['USD', 'USD 美元'], ['CNY', 'CNY 人民币'], ['EUR', 'EUR 欧元'], ['JPY', 'JPY 日元'], ['HKD', 'HKD 港币']]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="单位与汇率设置">
      <SettingsGroup title="汇率">
        <SettingsSelect label="汇率基准币种" value={settings.baseCurrency ?? 'USD'} choices={CURRENCIES} onChange={(value) => onChange('baseCurrency', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

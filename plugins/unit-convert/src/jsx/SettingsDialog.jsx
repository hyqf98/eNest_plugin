/** 插件内设置：换算结果的显示精度和汇率页的默认币种。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSelect, SettingsSwitch } = createToolSettings(React, UI)
const CURRENCIES = [['USD', 'USD 美元'], ['CNY', 'CNY 人民币'], ['EUR', 'EUR 欧元'], ['JPY', 'JPY 日元'], ['HKD', 'HKD 港币']]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="单位与汇率设置">
      <SettingsGroup title="结果显示">
        <SettingsSelect label="有效数字位数" value={settings.precision} choices={settings.precisionOptions.map(value => [value, `${value} 位`])}
          onChange={(value) => onChange('precision', Number(value))} />
        <SettingsSwitch label="科学计数法" note="只改变单位换算结果的显示格式。" checked={settings.scientific}
          onChange={(value) => onChange('scientific', value)} />
      </SettingsGroup>
      <SettingsGroup title="汇率">
        <SettingsSelect label="汇率基准币种" value={settings.baseCurrency ?? 'USD'} choices={CURRENCIES} onChange={(value) => onChange('baseCurrency', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

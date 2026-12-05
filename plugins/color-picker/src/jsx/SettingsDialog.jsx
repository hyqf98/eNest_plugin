/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Select, Slider, Switch } = UI
const { SettingsFrame, SettingsGroup } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="取色器设置">
        <SettingsGroup title="取色与记录">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">默认复制格式</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="默认复制格式"
                value={settings.copyFormat ?? 'hex'}
                options={[{ label: 'HEX', value: 'hex' }, { label: 'RGB / RGBA', value: 'rgb' }, { label: 'HSL / HSLA', value: 'hsl' }]}
                onChange={(v) => set('copyFormat', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">取色后自动复制</span>
              <span className="pk-set-note">确认屏幕取色时，按默认格式写入剪贴板。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="取色后自动复制"
                checked={settings.autoCopy !== false}
                onCheckedChange={(v) => set('autoCopy', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">最近颜色数量</span>
            </div>
            <div className="pk-set-control">
              <div className="pk-set-slider">
                <Slider
                  aria-label="最近颜色数量"
                  min={12} max={120} step={12}
                  value={[Number(settings.historyLimit) || 48]}
                  onValueChange={([v]) => set('historyLimit', v)}
                />
                <span className="pk-set-value">{Number(settings.historyLimit) || 48}</span>
              </div>
            </div>
          </div>
        </SettingsGroup>
    </SettingsFrame>
  )
}

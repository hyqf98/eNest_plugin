/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Select, Switch } = UI
const { SettingsFrame, SettingsGroup } = createToolSettings(React, UI)

const MODE_OPTIONS = [
  { label: 'base64', value: 'base64' },
  { label: 'base64url', value: 'base64url' },
  { label: 'url', value: 'url' },
  { label: 'hex', value: 'hex' },
  { label: 'unicode', value: 'unicode' },
  { label: 'html', value: 'html' },
  { label: 'jwt', value: 'jwt' },
  { label: 'query', value: 'query' },
  { label: 'dataurl', value: 'dataurl' },
]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="编解码设置" closeLabel="关闭">
        <SettingsGroup title="转换行为">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">下次打开时的工具</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="下次打开时的工具"
                value={settings.defaultMode ?? 'base64'}
                options={MODE_OPTIONS}
                onChange={(v) => set('defaultMode', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">输入后自动转换</span>
              <span className="pk-set-note">关闭后，粘贴和更换选项会等待手动执行。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="输入后自动转换"
                checked={settings.liveConversion !== false}
                onCheckedChange={(v) => set('liveConversion', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">严格校验 UTF-8</span>
              <span className="pk-set-note">即时模式下重算当前输入，手动模式下等执行后校验。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="严格校验 UTF-8"
                checked={settings.strictUtf8 !== false}
                onCheckedChange={(v) => set('strictUtf8', v)}
              />
            </div>
          </div>
        </SettingsGroup>
    </SettingsFrame>
  )
}

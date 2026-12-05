/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Select, Switch } = UI
const { SettingsFrame, SettingsGroup } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="JSON 工具设置">
        <SettingsGroup title="格式与阅读">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">格式化缩进</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="格式化缩进"
                value={settings.indent ?? '2'}
                options={[
                  { label: '2 空格', value: '2' },
                  { label: '4 空格', value: '4' },
                  { label: 'Tab', value: 'tab' },
                ]}
                onChange={(v) => set('indent', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">默认结果视图</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="默认结果视图"
                value={settings.defaultView ?? 'text'}
                options={[
                  { label: '文本', value: 'text' },
                  { label: '树', value: 'tree' },
                  { label: '查询', value: 'query' },
                  { label: 'TS 类型', value: 'ts' },
                  { label: '统计', value: 'stats' },
                ]}
                onChange={(v) => set('defaultView', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">编辑器自动换行</span>
              <span className="pk-set-note">仅改变屏幕显示，不改动 JSON 文本。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="编辑器自动换行"
                checked={settings.wrapLines ?? true}
                onCheckedChange={(v) => set('wrapLines', v)}
              />
            </div>
          </div>
        </SettingsGroup>
    </SettingsFrame>
  )
}

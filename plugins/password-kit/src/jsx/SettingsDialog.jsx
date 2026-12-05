/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Switch } = UI
const { SettingsFrame, SettingsGroup, SettingsNumber } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="密码工具箱设置">
        <SettingsGroup title="密码生成">
          <SettingsNumber label="默认密码长度" min={6} max={128} value={settings.defaultLength ?? 16} onChange={(value) => set('defaultLength', value)} />
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">排除易混淆字符</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="排除易混淆字符"
                checked={settings.avoidAmbiguous ?? false}
                onCheckedChange={(v) => set('avoidAmbiguous', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">默认遮罩密码</span>
              <span className="pk-set-note">需要查看时，可逐条手动显示。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="默认遮罩密码"
                checked={settings.maskResults ?? true}
                onCheckedChange={(v) => set('maskResults', v)}
              />
            </div>
          </div>
        </SettingsGroup>
        <SettingsGroup title="UUID 格式">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">UUID 大写字母</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="UUID 大写字母"
                checked={settings.uuidUppercase ?? false}
                onCheckedChange={(v) => set('uuidUppercase', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">UUID 保留连字符</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="UUID 保留连字符"
                checked={settings.uuidHyphens ?? true}
                onCheckedChange={(v) => set('uuidHyphens', v)}
              />
            </div>
          </div>
        </SettingsGroup>
        <SettingsGroup title="本地记录">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">保留生成历史</span>
              <span className="pk-set-note">历史只保存在这台设备的插件存储中。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="保留生成历史（仅本地存储）"
                checked={settings.keepHistory ?? true}
                onCheckedChange={(v) => set('keepHistory', v)}
              />
            </div>
          </div>
        </SettingsGroup>
    </SettingsFrame>
  )
}

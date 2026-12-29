/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Button, Switch } = UI
const { SettingsFrame, SettingsGroup, SettingsNumber, SettingsRow } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange, history, onKeepHistory, onClearHistory }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="密码工具箱设置" closeLabel="关闭">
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
          <SettingsRow label="保留生成历史" note={history.issue || (history.ready ? '本机已有 ' + history.count + ' 条生成记录' : '正在读取…')}>
            <Switch aria-label="保留生成历史" checked={history.enabled === true} disabled={!history.ready || history.saving}
              onCheckedChange={onKeepHistory} />
          </SettingsRow>
          {(history.count > 0 || history.issue) && <SettingsRow label="本地历史">
            <Button size="sm" disabled={!history.ready || history.saving} onClick={onClearHistory}>清空历史</Button>
          </SettingsRow>}
          {history.error && <p className="history-setting-error" role="alert">{history.error}</p>}
        </SettingsGroup>
    </SettingsFrame>
  )
}

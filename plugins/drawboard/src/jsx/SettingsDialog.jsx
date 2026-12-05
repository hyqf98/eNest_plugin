/**
 * SettingsDialog —— 插件内设置弹框：主题四选一 / 粗糙度 / 纸面纹理
 * 纸面设置存插件私有存储；桌面工具开关复用宿主声明式插件设置。
 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { THEMES, GRID_MODES, GRID_LABELS } from '../js/theme.mjs'

const { SettingsFrame, SettingsGroup, SettingsRow } = createToolSettings(React, UI)
const { Segmented, Slider, Switch } = UI

export function SettingsFab({ onClick }) {
  return (
    <button type="button" className="db-fab" aria-label="画板设置" title="画板设置" onClick={onClick}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" /><circle cx="7" cy="18" r="2" fill="currentColor" stroke="none" />
      </svg>
    </button>
  )
}

export function SettingsDialog({ open, onOpenChange, settings, setSettings, desktopEnabled, desktopPending, desktopStatus, desktopAvailable, onDesktopChange }) {
  return (
    <SettingsFrame open={open} onClose={() => onOpenChange(false)} title="画板设置" status={desktopStatus?.error ? { error: true, message: desktopStatus.error } : undefined}>
      <SettingsGroup title="桌面组件">
        <SettingsRow label="桌面浮动工具" note={desktopPending ? '正在切换…' : '不打开主窗口也能绘制；Esc 返回桌面操作，关闭浮动工具即停用。'}>
            <Switch aria-label="桌面浮动工具" checked={desktopEnabled} disabled={!desktopAvailable || desktopPending} onCheckedChange={onDesktopChange} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="纸面与画笔">
        <SettingsRow label="纸感主题" note="影响纸面和默认墨色，不改变宿主外观。">
          <div className="db-theme-grid" role="radiogroup" aria-label="纸感主题">
            {Object.values(THEMES).map((t) => (
              <button
                key={t.id}
                type="button"
                className={`db-theme-card${settings.theme === t.id ? ' active' : ''}`}
                role="radio"
                aria-checked={settings.theme === t.id}
                style={{ background: t.paper, color: t.ink }}
                onClick={() => setSettings({ ...settings, theme: t.id })}
              >
                <span className="db-theme-line" style={{ background: t.palette[0] }} />
                <span className="db-theme-line short" style={{ background: t.palette[5] }} />
                <span className="db-theme-name">{t.name}</span>
              </button>
            ))}
          </div>
        </SettingsRow>

        <SettingsRow label="手绘粗糙度">
          <div className="db-settings-control">
            <Slider
              value={[settings.roughness]}
              min={0} max={2} step={0.25}
              onValueChange={([v]) => setSettings({ ...settings, roughness: v })}
              aria-label="手绘粗糙度"
            />
            <span className="db-settings-value">{settings.roughness === 0 ? '规整' : settings.roughness >= 1.75 ? '奔放' : settings.roughness.toFixed(2)}</span>
          </div>
        </SettingsRow>

        <SettingsRow label="纸面纹理">
          <div className="db-settings-control">
            <Segmented
              value={settings.grid}
              options={GRID_MODES.map((mode) => ({ value: mode, label: GRID_LABELS[mode] }))}
              onChange={(grid) => setSettings({ ...settings, grid })}
              ariaLabel="纸面纹理"
            />
          </div>
        </SettingsRow>
      </SettingsGroup>
    </SettingsFrame>
  )
}

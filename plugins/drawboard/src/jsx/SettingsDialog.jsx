/**
 * SettingsDialog —— 插件内设置弹框：主题四选一 / 粗糙度 / 纸面纹理
 * 纸面设置存插件私有存储；桌面工具开关复用宿主声明式插件设置。
 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import '@enest/plugin-kit/tool-settings.css'
import { THEMES, GRID_MODES, GRID_LABELS } from '../js/theme.mjs'

const { SettingsFrame, SettingsGroup, SettingsRow } = createToolSettings(React, UI)
const { Segmented, Slider, Switch } = UI

export function SettingsDialog({ open, onOpenChange, settings, setSettings, desktopEnabled, desktopPending, desktopStatus, desktopAvailable, onDesktopChange }) {
  return (
    <SettingsFrame open={open} onClose={() => onOpenChange(false)} title="画板设置" closeLabel="关闭"
      status={desktopStatus?.error ? { error: true, message: pluginErrorMessage(desktopStatus.error, '桌面工具切换失败，请重试。') } : undefined}>
      {desktopAvailable && <SettingsGroup title="桌面组件">
        <SettingsRow label="桌面浮动工具" note={desktopPending ? <><span className="enest-runner" aria-hidden="true" />正在切换…</> : undefined}>
            <Switch aria-label="桌面浮动工具" checked={desktopEnabled} disabled={desktopPending} onCheckedChange={onDesktopChange} />
        </SettingsRow>
      </SettingsGroup>}
      <SettingsGroup title="纸面与画笔">
        <SettingsRow label="纸感主题">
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

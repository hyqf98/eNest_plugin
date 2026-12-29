/**
 * 插件内设置：沿用 tool-settings 的 SettingsFrame，值存插件私有 KV（kit.setPref）。
 * 只放会影响浏览行为的项：复制格式、网格密度、默认分类、是否自动加载联网分类。
 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Select, Slider, Switch } = UI
const { SettingsFrame, SettingsGroup } = createToolSettings(React, UI)

const COPY_FORMATS = [
  { value: 'hex-upper', label: 'HEX 大写（#2C3E50）' },
  { value: 'hex-lower', label: 'HEX 小写（#2c3e50）' },
  { value: 'rgb', label: 'RGB（rgb(44 62 80)）' },
  { value: 'hsl', label: 'HSL（hsl(210 29% 24%)）' }
]

const DENSITIES = [
  { value: '3', label: '3 列' },
  { value: '4', label: '4 列' },
  { value: '5', label: '5 列' },
  { value: '0', label: '自适应' }
]

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="配色卡设置">
      <SettingsGroup title="复制与浏览">
        <div className="pk-set-row">
          <div className="pk-set-text">
            <span className="pk-set-label">剪贴板格式</span>
          </div>
          <div className="pk-set-control">
            <Select
              ariaLabel="复制格式"
              value={settings.copyFormat ?? 'hex-upper'}
              options={COPY_FORMATS}
              onChange={(value) => set('copyFormat', value)}
            />
          </div>
        </div>
        <div className="pk-set-row">
          <div className="pk-set-text">
            <span className="pk-set-label">网格列数</span>
          </div>
          <div className="pk-set-control">
            <Select
              ariaLabel="网格列数"
              value={String(settings.columns ?? '0')}
              options={DENSITIES}
              onChange={(value) => set('columns', value)}
            />
          </div>
        </div>
        <div className="pk-set-row">
          <div className="pk-set-text">
            <span className="pk-set-label">卡面高度</span>
          </div>
          <div className="pk-set-control">
            <div className="pk-set-slider">
              <Slider
                aria-label="卡面高度"
                min={112}
                max={208}
                step={8}
                value={[Number(settings.cardHeight) || 152]}
                onValueChange={([value]) => set('cardHeight', value)}
              />
              <span className="pk-set-value">{Number(settings.cardHeight) || 152} 像素</span>
            </div>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="数据与网络">
        <div className="pk-set-row">
          <div className="pk-set-text">
            <span className="pk-set-label">记住上次分类</span>
          </div>
          <div className="pk-set-control">
            <Switch
              aria-label="记住上次分类"
              checked={settings.rememberCategory !== false}
              onCheckedChange={(value) => set('rememberCategory', value)}
            />
          </div>
        </div>
        <div className="pk-set-row">
          <div className="pk-set-text">
            <span className="pk-set-label">自动加载联网分类</span>
          </div>
          <div className="pk-set-control">
            <Switch
              aria-label="自动加载联网分类"
              checked={settings.autoLoadOnline === true}
              onCheckedChange={(value) => set('autoLoadOnline', value)}
            />
          </div>
        </div>
      </SettingsGroup>
    </SettingsFrame>
  )
}

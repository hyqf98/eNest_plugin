import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from './ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsRow, SettingsSwitch, usePreferences } = createToolSettings(React, UI)
const TILE_SIZES = [
  { value: 'compact', label: '紧凑' },
  { value: 'regular', label: '标准' },
  { value: 'large', label: '大图' },
]
const FIT_MODES = [{ value: 'cover', label: '填充' }, { value: 'contain', label: '完整' }]
const DISPLAY_DEFAULTS = { tileSize: 'regular', fit: 'cover', loadOriginal: true, pairs: true }
const normalizeDisplay = prefs => ({
  tileSize: TILE_SIZES.some(({ value }) => value === prefs.tileSize) ? prefs.tileSize : 'regular',
  fit: prefs.fit === 'contain' ? 'contain' : 'cover',
  loadOriginal: prefs.loadOriginal !== false,
  pairs: prefs.pairs !== false,
})

export function useMediaPreferences() {
  return usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)
}

export function MediaPreferencesDialog({ open, onClose, preferences }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="媒体浏览设置" status={preferences.status}>
      <SettingsGroup title="胶片预览">
        <SettingsSwitch label="停留后加载原图" note="浏览大文件时可关闭，仅在打开图片时读取原图。"
          checked={preferences.value.loadOriginal} disabled={!preferences.ready}
          onChange={value => void preferences.setPreference('loadOriginal', value)} />
      </SettingsGroup>
      <SettingsGroup title="文件配对">
        <SettingsSwitch label="合并同名原片、成片和动态视频" note="同一文件夹里只显示一张卡片，删除时可分别选择。"
          checked={preferences.value.pairs} disabled={!preferences.ready}
          onChange={value => void preferences.setPreference('pairs', value)} />
      </SettingsGroup>
      <SettingsGroup title="缩略图">
        <SettingsRow label="网格密度">
          <UI.Segmented ariaLabel="网格密度" value={preferences.value.tileSize} options={TILE_SIZES} disabled={!preferences.ready}
            onChange={value => void preferences.setPreference('tileSize', value)} />
        </SettingsRow>
        <SettingsRow label="图片显示">
          <UI.Segmented ariaLabel="图片显示" value={preferences.value.fit} options={FIT_MODES} disabled={!preferences.ready}
            onChange={value => void preferences.setPreference('fit', value)} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="选片快捷键">
        <SettingsRow label="保留、排除、待筛选">P、X、U</SettingsRow>
        <SettingsRow label="收藏、星级、清除星级">F、1～5、0</SettingsRow>
        <SettingsRow label="标记后翻到下一张">按住 Shift 再标记</SettingsRow>
        <SettingsRow label="快速预览">空格</SettingsRow>
      </SettingsGroup>
    </SettingsFrame>
  )
}

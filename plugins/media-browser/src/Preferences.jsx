import * as React from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from './ui/index.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, usePreferences } = createToolSettings(React, UI)
const TILE_SIZES = [['compact', '紧凑'], ['regular', '标准'], ['large', '大图']]
const DISPLAY_DEFAULTS = { tileSize: 'regular' }
const normalizeDisplay = prefs => ({ tileSize: TILE_SIZES.some(([value]) => value === prefs.tileSize) ? prefs.tileSize : 'regular' })

export function useMediaPreferences() {
  return usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)
}

export function MediaPreferencesDialog({ open, onClose, preferences }) {
  return (
    <SettingsFrame open={open} onClose={onClose} title="媒体浏览设置" status={preferences.status}>
      <SettingsGroup title="缩略图">
        <SettingsSelect label="网格密度" note="改变目录内缩略图大小，不影响文件或完整预览。"
          value={preferences.value.tileSize} choices={TILE_SIZES} disabled={!preferences.ready}
          onChange={value => void preferences.setPreference('tileSize', value)} />
      </SettingsGroup>
    </SettingsFrame>
  )
}

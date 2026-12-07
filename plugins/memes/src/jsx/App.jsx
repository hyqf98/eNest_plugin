import * as React from 'react'
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'
import { listFavorites } from '../js/favorites.mjs'
import { HomePage } from './HomePage.jsx'
import { FavoritesPage } from './FavoritesPage.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, usePreferences } = createToolSettings(React, UI)
const TILE_SIZES = [['compact', '紧凑'], ['regular', '标准'], ['large', '大图']]
const DISPLAY_DEFAULTS = { tileSize: 'regular' }
const normalizeDisplay = prefs => ({ tileSize: TILE_SIZES.some(([value]) => value === prefs.tileSize) ? prefs.tileSize : 'regular' })

/**
 * App — 视图状态机：browse（浏览/搜索）| favorites（收藏夹）。
 * 收藏状态全局共享（跨页星标同步），复制反馈 toast 全局。
 */

export function App() {
  const [view, setView] = useState('browse')
  const [favIds, setFavIds] = useState(() => new Set())
  const [toast, setToast] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const display = usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)
  const toastTimer = useRef(null)

  useEffect(() => {
    let alive = true
    listFavorites().then(entries => {
      if (alive) setFavIds(new Set(entries.map(entry => entry.id)))
    }).catch((error) => {
      // 读失败原本静默变空：存了一堆收藏的用户会以为「没有收藏」。留一条日志便于排查。
      try {
        void Promise.resolve(window.enest?.log?.write({
          level: 'warn', source: 'favorites',
          message: `收藏列表读取失败：${error?.message || error}`
        })).catch(() => {})
      } catch { /* 旧宿主没有 log 桥 */ }
    })
    return () => { alive = false }
  }, [])

  const showToast = useCallback((text, kind = 'ok') => {
    setToast({ text, kind, at: Date.now() })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 1800)
  }, [])

  const isFavorite = useCallback(id => favIds.has(id), [favIds])

  const onFavoriteChange = useCallback(id => {
    setFavIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const body = view === 'favorites'
    ? createElement(FavoritesPage, { showToast, onFavoriteChange })
    : createElement(HomePage, { showToast, isFavorite, onFavoriteChange, goFavorites: () => setView('favorites') })

  return createElement('div', { className: 'mm-app', 'data-tile-size': display.value.tileSize },
    createElement('nav', { className: 'mm-nav' },
      createElement('div', { className: 'mm-nav-tabs' },
        navTab('browse', '表情包', view, setView),
        navTab('favorites', '收藏夹', view, setView),
      ),
      createElement(UI.SettingsGear, { onClick: () => setSettingsOpen(true) }),
    ),
    body,
    createElement(SettingsFrame, { open: settingsOpen, onClose: () => setSettingsOpen(false), title: '表情包设置', status: display.status },
      createElement(SettingsGroup, { title: '浏览与收藏' },
        createElement(SettingsSelect, { label: '缩略图大小', note: '浏览和收藏都按窗口宽度重新排布，保留图片原比例。',
          value: display.value.tileSize, choices: TILE_SIZES, disabled: !display.ready,
          onChange: value => void display.setPreference('tileSize', value) }),
      ),
    ),
    toast && createElement('div', { key: toast.at, className: `mm-toast mm-toast-${toast.kind}` }, toast.text),
  )
}

function navTab(name, label, view, setView) {
  return createElement('button', {
    key: name,
    type: 'button',
    className: `mm-tab${view === name ? ' is-active' : ''}`,
    onClick: () => setView(name),
  }, label)
}

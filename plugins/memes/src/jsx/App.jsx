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
 *
 * 浏览/收藏夹/设置不再占一条顶栏：表情包是满屏看图的地方，顶栏那一行常驻会把卡片区
 * 一直往下推，而且三个入口里有俩（收藏、设置）是低频的。这里收进右下角一个悬浮钮，
 * 点开的菜单里同时列出现有页面和设置，页内不再单独放切换器。
 */

/** 悬浮钮图标：三横线，表示「收起的功能都在这」。 */
function MenuIcon() {
  return React.createElement('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
    React.createElement('path', { d: 'M4 7h16M4 12h16M4 17h16', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
  )
}

export function App() {
  const [view, setView] = useState('browse')
  const [favIds, setFavIds] = useState(() => new Set())
  const [toast, setToast] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const display = usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)
  const toastTimer = useRef(null)

  const syncFavorites = useCallback(entries => {
    setFavIds(new Set(entries.map(entry => entry.id)))
  }, [])

  useEffect(() => {
    let alive = true
    listFavorites().then(entries => {
      if (alive) syncFavorites(entries)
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
  }, [syncFavorites])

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
    ? createElement(FavoritesPage, { showToast, syncFavorites })
    : createElement(HomePage, { showToast, isFavorite, onFavoriteChange, tileSize: display.value.tileSize })

  return createElement('div', { className: 'mm-app', 'data-tile-size': display.value.tileSize },
    body,
    menuButton(view, setView, () => setSettingsOpen(true)),
    createElement(SettingsFrame, { open: settingsOpen, onClose: () => setSettingsOpen(false), title: '表情包设置', status: display.status },
      createElement(SettingsGroup, { title: '浏览与收藏' },
        createElement(SettingsSelect, { label: '缩略图大小',
          value: display.value.tileSize, choices: TILE_SIZES, disabled: !display.ready,
          onChange: value => void display.setPreference('tileSize', value) }),
      ),
    ),
    toast && createElement('div', { key: toast.at, className: `mm-toast mm-toast-${toast.kind}` }, toast.text),
  )
}

/**
 * 右下角悬浮菜单：当前页面打勾，另有设置入口。
 * 菜单向上弹（side=top），避免贴着窗口底边被裁。
 */
function menuButton(view, setView, openSettings) {
  return createElement(UI.DropdownMenu, { modal: false },
    createElement(UI.DropdownMenuTrigger, { asChild: true },
      createElement('button', {
        type: 'button',
        className: 'pk-iconbtn pk-iconbtn--floating mm-menu-btn',
        'aria-label': '更多功能',
        title: '收藏夹 / 设置',
      }, createElement(MenuIcon, null)),
    ),
    createElement(UI.DropdownMenuContent, { side: 'top', align: 'end', sideOffset: 8, 'aria-label': '更多功能' },
      createElement(UI.DropdownMenuLabel, null, '页面'),
      pageItem('browse', '表情包', view, setView),
      pageItem('favorites', '收藏夹', view, setView),
      createElement(UI.DropdownMenuSeparator, null),
      createElement(UI.DropdownMenuItem, { onSelect: openSettings }, '设置'),
    ),
  )
}

function pageItem(name, label, view, setView) {
  return createElement(UI.DropdownMenuCheckboxItem, {
    key: name, checked: view === name, onSelect: () => setView(name),
  }, label)
}

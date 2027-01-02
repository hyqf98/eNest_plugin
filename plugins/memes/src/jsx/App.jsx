import * as React from 'react'
import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'
import { listFavorites } from '../js/favorites.mjs'
import { HomePage } from './HomePage.jsx'
import { FavoritesPage } from './FavoritesPage.jsx'

const { SettingsFrame, SettingsGroup, SettingsSelect, usePreferences } = createToolSettings(React, UI)
const TILE_SIZES = [['compact', '紧凑'], ['regular', '标准'], ['large', '大图']]
const DISPLAY_DEFAULTS = { tileSize: 'regular' }
const normalizeDisplay = prefs => ({ tileSize: TILE_SIZES.some(([value]) => value === prefs.tileSize) ? prefs.tileSize : 'regular' })

// 浏览与收藏互相切换，缩略图大小在两个页面同步生效。
const TILE_WIDTHS = { compact: 128, regular: 168, large: 216 }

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
    const message = kind === 'fail' ? pluginErrorMessage(text, '操作失败，请重试。') : text
    setToast({ text: message, kind, at: Date.now() })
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

  const tileWidth = TILE_WIDTHS[display.value.tileSize]
  const navigation = (refresh, refreshing) => (
    <nav className="mm-navigation" aria-label="表情包">
      <UI.Button className="mm-library" variant="ghost" onClick={() => setView(view === 'browse' ? 'favorites' : 'browse')}>
        {view === 'browse' ? '收藏夹' : '返回浏览'}
        {view === 'browse' && favIds.size > 0 && <span>{favIds.size}</span>}
      </UI.Button>
      {refresh && <UI.Button className="mm-wide" disabled={refreshing} onClick={refresh}>{refreshing ? '刷新中' : '刷新'}</UI.Button>}
      <UI.Button className={refresh ? 'mm-wide' : ''} onClick={() => setSettingsOpen(true)}>设置</UI.Button>
      {refresh && <UI.DropdownMenu>
        <UI.DropdownMenuTrigger asChild><button type="button" className="pk-btn mm-more">更多</button></UI.DropdownMenuTrigger>
        <UI.DropdownMenuContent>
          <UI.DropdownMenuItem disabled={refreshing} onSelect={refresh}>刷新</UI.DropdownMenuItem>
          <UI.DropdownMenuItem onSelect={() => setSettingsOpen(true)}>设置</UI.DropdownMenuItem>
        </UI.DropdownMenuContent>
      </UI.DropdownMenu>}
    </nav>
  )
  const body = view === 'favorites'
    ? createElement(FavoritesPage, { showToast, syncFavorites, navigation, tileWidth })
    : createElement(HomePage, { showToast, isFavorite, onFavoriteChange, navigation, tileWidth })

  return createElement('div', { className: 'mm-app', 'data-tile-size': display.value.tileSize },
    body,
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

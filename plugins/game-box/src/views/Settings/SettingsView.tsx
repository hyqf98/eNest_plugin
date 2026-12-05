/**
 * 设置：天翼云盘账号（扫码 / 账号密码登录）、网盘搜索服务地址、下载设置。
 * 账号与搜索服务是使用前提，放在上面；下载参数是细节，放在下面。所有修改即时保存。
 */

import { useEffect, useState } from 'react'
import { Input } from '../../ui'
import { useApp } from '../../js/state'
import { AccountPanel } from './AccountPanel'
import { DownloadSettings } from './DownloadSettings'

export function SettingsView() {
  // TooltipProvider 由 App 根部提供，这里不再嵌套，避免内层丢失延迟分组配置
  return (
    <div className="gh-set">
      <div className="gh-set-columns">
        <AccountPanel />
        <PanSouPanel />
      </div>
      <DownloadSettings />
    </div>
  )
}

/* ---------------- 网盘搜索 ---------------- */

function PanSouPanel() {
  const app = useApp()
  const settings = app.settings
  const [url, setUrl] = useState(settings?.pansouBaseUrl ?? '')

  useEffect(() => {
    if (settings && !url) setUrl(settings.pansouBaseUrl)
  }, [settings, url])

  // 地址改变即时保存（失焦或回车后仍保留草稿，避免每敲一个字符都写库）。
  // 不提供"测试连接"：服务是否可用由网盘搜索页在搜索时提示，这里只负责地址本身。
  async function commit(): Promise<void> {
    const value = url.trim()
    if (!settings || value === settings.pansouBaseUrl) return
    try {
      await app.updateSettings({ pansouBaseUrl: value })
    } catch (error) {
      setUrl(settings.pansouBaseUrl)
      void app.notify(`保存失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }

  return (
    <section className="gh-set-panel" aria-label="网盘搜索">
      <h2>网盘搜索</h2>
      <div className="gh-set-pref-row">
        <div className="gh-field">
          <span className="gh-field-label">服务地址</span>
          <p className="gh-field-hint">留空使用默认服务。连不上时会在搜索页提示。</p>
        </div>
        <Input
          value={url}
          placeholder="https://…"
          onChange={event => setUrl(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={event => { if (event.key === 'Enter') void commit() }}
          aria-label="网盘搜索服务地址"
        />
      </div>
    </section>
  )
}

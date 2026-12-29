/**
 * 设置：天翼云盘账号（扫码 / 账号密码登录）、网盘搜索服务地址、下载设置。
 * 账号与搜索服务是使用前提，放在上面；下载参数是细节，放在下面。所有修改即时保存。
 */

import { useState } from 'react'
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
  // 空字符串表示用户清空了地址，失焦后由服务恢复默认值。
  const [draft, setDraft] = useState<string | null>(null)
  const url = draft ?? settings?.pansouBaseUrl ?? ''

  async function commit(): Promise<void> {
    if (!settings || draft === null) return
    const value = url.trim()
    try {
      if (value !== settings.pansouBaseUrl) await app.updateSettings({ pansouBaseUrl: value })
    } catch (error) {
      void app.notify(`保存失败：${error instanceof Error ? error.message : String(error)}`, 'error')
    } finally {
      setDraft(current => current === draft ? null : current)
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
          disabled={!settings}
          onChange={event => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
          aria-label="网盘搜索服务地址"
        />
      </div>
    </section>
  )
}

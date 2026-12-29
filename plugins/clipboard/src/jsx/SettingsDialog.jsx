/** 剪贴板设置与宿主工具共用弹窗。数值在回车或离开输入框时提交，允许编辑中的空值。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { SettingsFrame, SettingsGroup, SettingsSwitch, SettingsNumber } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, history, ready, onChange }) {
  const [busy, setBusy] = React.useState(false)
  const [pending, setPending] = React.useState(null)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    if (!open) { setPending(null); setError('') }
  }, [open])

  async function change(key, value, confirmed) {
    setBusy(true)
    setError('')
    setPending(null)
    try {
      const next = { ...settings, [key]: value }
      const shorter = key === 'historyLimit' && value < settings.historyLimit ||
        key === 'retentionDays' && value > 0 && (!settings.retentionDays || value < settings.retentionDays)
      if (shorter && !confirmed) {
        const preview = await history.previewPreferences(next)
        setPending({ key, value, ...preview })
        return
      }
      await history.setPreferences(next, confirmed?.removed)
      onChange(key, value, next)
    } catch (reason) {
      setError(reason.message || '未能更新设置，请重试')
    } finally { setBusy(false) }
  }
  return (
    <SettingsFrame open={open} onClose={() => { if (!busy) onClose() }} title="剪贴板设置">
      <SettingsGroup title="历史记录">
        <SettingsSwitch label="监控剪贴板" checked={settings.monitoring !== false}
          disabled={!ready || busy || !!pending} onChange={value => change('monitoring', value)} />
        <SettingsNumber label="历史容量（条）" min={50} max={10000} value={settings.historyLimit ?? 100}
          disabled={!ready || busy || !!pending} onChange={value => change('historyLimit', value)} />
        <SettingsNumber label="保留天数" note="填 0 不限天数" min={0} max={3650} value={settings.retentionDays ?? 0}
          disabled={!ready || busy || !!pending} onChange={value => change('retentionDays', value)} />
      </SettingsGroup>
      {!ready && <p role="status">正在核对后台设置，读取失败时请重新打开插件。</p>}
      {pending && <div className="clip-review" role="alert">
        <p>改为 {pending.value} {pending.key === 'historyLimit' ? '条' : '天'}后，当前 {pending.total} 条记录中将移除 {pending.removed} 条。移除后无法恢复。</p>
        <UI.Button onClick={() => setPending(null)}>取消</UI.Button>
        <UI.Button variant="danger" onClick={() => change(pending.key, pending.value, pending)}>确认更改</UI.Button>
      </div>}
      {error && <p role="alert">{error}</p>}
    </SettingsFrame>
  )
}

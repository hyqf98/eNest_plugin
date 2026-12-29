/** 变量表显示偏好适用于各平台，写入目标由当前系统决定。 */
import { useEffect, useState } from 'react'
import '@enest/plugin-kit/tool-settings.css'
import { Button, Dialog, DialogContent, DialogOverlay, DialogDescription, DialogTitle, Select, Switch } from '../ui/index.jsx'

const MAC_TARGETS = [
  { value: 'zshenv', label: '.zshenv' },
  { value: 'zprofile', label: '.zprofile' },
  { value: 'zshrc', label: '.zshrc' }
]

export function SettingsDialog({ open, isMac, isLinux, settings, onApply, onClose }) {
  const [macTarget, setMacTarget] = useState(settings.macTarget)
  const [launchctlSync, setLaunchctlSync] = useState(settings.launchctlSync)
  const [wrapValues, setWrapValues] = useState(settings.wrapValues)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setMacTarget(settings.macTarget)
    setLaunchctlSync(settings.launchctlSync)
    setWrapValues(settings.wrapValues)
    setError('')
  }, [open, settings])

  if (!open) return null

  const apply = async () => {
    setSaving(true)
    try {
      await onApply({ macTarget, launchctlSync, wrapValues })
      onClose()
    } catch {
      setError('设置保存失败，请重试。')
    } finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose() }}>
      <DialogOverlay className="pk-dialog-overlay pk-tool-settings-overlay" />
      <DialogContent className="pk-tool-settings" data-input-context="overlay" aria-describedby="settings-desc">
        <div className="pk-tool-settings-head">
          <div>
            <DialogTitle>环境变量设置</DialogTitle>
            <DialogDescription id="settings-desc">{isMac ? 'macOS 写入行为' : isLinux ? 'Linux 写入行为' : 'Windows 写入行为'}</DialogDescription>
          </div>
          <Button size="sm" onClick={onClose} disabled={saving}>取消</Button>
        </div>
        <div className="pk-tool-settings-body">
          <section className="pk-set-group" aria-label="变量列表">
            <div className="pk-set-row">
              <span className="pk-set-label">长变量值自动换行</span>
              <div className="pk-set-control"><Switch aria-label="长变量值自动换行" checked={wrapValues} onCheckedChange={setWrapValues} disabled={saving} /></div>
            </div>
          </section>
          {isMac ? (
            <section className="pk-set-group" aria-label="持久写入">
              <h3 className="pk-set-group-title">持久写入</h3>
              <div className="pk-set-row">
                <div className="pk-set-text">
                  <span className="pk-set-label">写入目标文件</span>
                  <span className="pk-set-note">只替换 eNest 管理的配置块，保留文件其余内容。</span>
                </div>
                <div className="pk-set-control"><Select value={macTarget} options={MAC_TARGETS} onChange={setMacTarget} ariaLabel="写入目标文件" /></div>
              </div>
              <div className="pk-set-row">
                <div className="pk-set-text">
                  <span className="pk-set-label">同步 launchctl</span>
                  <span className="pk-set-note">写入后让新启动的 GUI 应用读取新值；该同步重启后失效。</span>
                </div>
                <div className="pk-set-control"><Switch checked={launchctlSync} onCheckedChange={setLaunchctlSync} aria-label="同步 launchctl" /></div>
              </div>
            </section>
          ) : (
            <p className="pk-set-note">{isLinux
              ? '持久写入使用 ~/.profile 中的 eNest 管理块。写入前自动备份，文件其余内容不动。'
              : '用户变量写入当前用户注册表；写入系统变量需要管理员权限，必要时由系统 UAC 确认。'}</p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="pk-set-actions"><Button variant="primary" disabled={saving} onClick={() => void apply()}>保存</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

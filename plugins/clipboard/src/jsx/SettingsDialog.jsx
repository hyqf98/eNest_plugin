/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。
 * 只保留后台真正解释的四项：监控、历史容量、保留天数、Enter 默认操作。
 */
import { Dialog, DialogContent, DialogTitle, Input, Switch } from '../ui/index.jsx'

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent>
        <DialogTitle>剪贴板设置</DialogTitle>
        <div className="pk-set">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">监控剪贴板</span>
            </div>
            <div className="pk-set-control">
              <Switch
                aria-label="监控剪贴板"
                checked={settings.monitoring !== false}
                onCheckedChange={(v) => set('monitoring', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">历史容量（条）</span>
            </div>
            <div className="pk-set-control">
              <Input
                type="number" min="50" max="10000" step="1"
                aria-label="历史容量（条）"
                value={settings.historyLimit ?? 200}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  if (Number.isFinite(next) && next >= 50 && next <= 10000) set('historyLimit', next)
                }}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">保留天数（0 为不限）</span>
            </div>
            <div className="pk-set-control">
              <Input
                type="number" min="0" max="3650" step="1"
                aria-label="保留天数（0 为不限）"
                value={settings.retentionDays ?? 0}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  if (Number.isFinite(next) && next >= 0 && next <= 3650) set('retentionDays', next)
                }}
              />
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

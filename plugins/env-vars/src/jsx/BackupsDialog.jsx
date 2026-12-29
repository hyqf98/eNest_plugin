/** 备份管理 Dialog：列出 ~/.zsh* 或 ~/.profile 的 eNest 自动备份，支持恢复（含确认）。 */
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/index.jsx'
import { formatSize, formatWhen, tildePath } from '../js/format.js'

export function BackupsDialog({ open, backups, privateBackups, onRefresh, onRestore, onClose }) {
  if (!open) return null
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="backups-dialog" aria-describedby="backups-desc">
        <DialogTitle>备份管理</DialogTitle>
        <DialogDescription id="backups-desc">
          {privateBackups
            ? '改写已有配置前，插件会在私有目录中备份。每个配置文件保留最近 5 份。主目录里的旧备份可手动恢复，由你自行清理。'
            : '改写已有配置前，插件会备份到主目录。主目录里的备份由你自行清理。'}
        </DialogDescription>
        <div className="backups-list">
          {!backups.length && <div className="pk-empty-state is-compact"><span>暂无备份</span></div>}
          {backups.map((item) => (
            <div className="backup-row" key={item.file}>
              <span className="backup-name mono" title={item.file}>
                {tildePath(item.target || item.file)} · {item.inHome === false ? '插件目录' : '主目录'}
              </span>
              <span className="backup-meta">{formatSize(item.size)} · {formatWhen(item.createdAt)}</span>
              <Button size="sm" onClick={() => onRestore(item)}>恢复</Button>
            </div>
          ))}
        </div>
        <div className="dialog-actions">
          <Button onClick={() => void onRefresh()}>刷新</Button>
          <Button onClick={onClose}>关闭</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

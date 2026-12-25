/**
 * TopTools —— 右上角的工具条。「下载」图标点开是菜单，收「从链接安装」「扫描本机」；旁边是「设置」。
 * 图标全部来自共享图标库，一个线宽、一个尺寸，选中只变色不加底。
 */
import { pkIcon } from '@enest/plugin-kit/icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/index.jsx'

const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />

export function TopTools({ onInstallFromLink, onScan, onSettings }) {
  return (
    <div className="sm-top-tools" role="toolbar" aria-label="工具">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="sm-tt-btn" aria-label="下载" title="下载">{icon('download')}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent aria-label="下载">
          <DropdownMenuItem onSelect={onInstallFromLink}>{icon('link')}<span className="pk-menu-label">从链接安装</span></DropdownMenuItem>
          <DropdownMenuItem onSelect={onScan}>{icon('search')}<span className="pk-menu-label">扫描本机</span></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" className="sm-tt-btn" aria-label="设置" title="设置" onClick={onSettings}>{icon('settings')}</button>
    </div>
  )
}

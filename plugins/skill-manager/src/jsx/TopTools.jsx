/** 两个列表共用搜索行，切到详情前保留各自的检索词。 */
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/index.jsx'

export function TopTools({ nav, onNav, query, onQuery, onInstallFromLink, onScan, hasResults, pending, onResults, onSettings }) {
  const placeholder = nav === 'discover' ? '搜索技能' : '搜索已安装技能'
  return (
    <header className="sm-top-tools">
      <nav className="sm-seg" aria-label="技能列表">
        <button type="button" aria-current={nav === 'discover' ? 'page' : undefined} onClick={() => onNav('discover')}>发现</button>
        <button type="button" aria-current={nav === 'installed' ? 'page' : undefined} onClick={() => onNav('installed')}>已安装</button>
      </nav>
      <label className="sm-search">
        <input type="search" value={query} onChange={e => onQuery(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
        {!query && <span className="sm-kbd">/</span>}
      </label>
      <button type="button" className="sm-btn" onClick={onInstallFromLink}>从链接安装</button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><button type="button" className="sm-btn">更多{pending > 0 && ' · ' + pending}</button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="更多">
          <DropdownMenuItem onSelect={onScan}>重新扫描</DropdownMenuItem>
          <DropdownMenuItem disabled={!hasResults} onSelect={onResults}>本次安装{pending > 0 && ' · ' + pending + ' 项未完成'}</DropdownMenuItem>
          <DropdownMenuItem onSelect={onSettings}>设置</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}

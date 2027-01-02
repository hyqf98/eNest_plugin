/**
 * Installed —— 已安装页。一行一个技能，行尾「⋯」菜单收低频操作。
 * 来源写「本地」的是用户自己的技能，不联网更新。
 */
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { MoreMenu } from '../ui/index.jsx'
import { backend } from '../js/backend.js'
import { fmtSize } from '../js/markdown.js'

const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />

export function Installed({ query, data, error, grant, onOpen, onRelink, onChanged, notify }) {
  const list = (data?.skills ?? []).filter(s => [s.name, s.dir, s.meta?.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const skills = list.filter(s => !s.invalid)
  const broken = list.filter(s => s.invalid)
  const noSkills = !skills.length && !broken.length
  const toolName = id => data?.tools?.find(t => t.id === id)?.name ?? id

  const uninstall = async skill => {
    const r = await backend.uninstall(skill.path).catch(error => notify(pluginErrorMessage(error, '技能卸载失败，请检查目录权限后重试。')))
    if (!r?.ok) return
    notify(`已卸载 ${skill.name}${r.backup ? '，备份已保留' : ''}`)
    onChanged()
  }

  return (
    <main className="sm-installed">
      <div className="sm-page-head">
        <h1>已安装 <small>{skills.length} 个</small></h1>
      </div>
      {error && <div className="sm-error" role="alert">{error}</div>}
      {grant && !grant.active && !noSkills && (
        <div className="sm-offline" role="status">{icon('info')}<span>还没有授权技能目录。到「更多」的「设置」里授权 <span className="sm-mono">~/.agents/skills</span>，插件就能自动发现文件变化。</span></div>
      )}
      {noSkills && !error && !data && <div className="pk-loading-state sm-empty" role="status">正在读取技能…</div>}
      {noSkills && !error && data && (
        <div className="sm-empty pk-empty-state" role="status">
          <span className="pk-empty-icon">{icon('download')}</span>
          <span>{query ? '没有匹配的技能' : '还没有技能'}</span>
          {grant && !grant.active && <span className="pk-empty-hint">在设置里授权技能目录后，插件会自动发现文件变化。</span>}
        </div>
      )}
      {skills.length > 0 && (
        <div className="sm-list" role="list">
          {skills.map(skill => (
            <div key={`${skill.toolId}/${skill.dir}`} role="listitem" className="sm-row" tabIndex={0} onClick={() => onOpen(skill)} onKeyDown={e => { if (e.key === 'Enter') onOpen(skill) }}>
              <div className="sm-row-main">
                <div className="sm-row-name">{skill.name}{skill.dir !== skill.name ? <span className="sm-mono sm-row-dir" title="实际文件夹名">{skill.dir}</span> : null}</div>
                <div className="sm-row-desc">{skill.meta?.description || '（没有说明）'}</div>
              </div>
              <div className="sm-row-src">
                {skill.isLink ? <span className="sm-tag" title={skill.linkTarget ?? ''}>{icon('link')}软链</span> : null}
                <span>{toolName(skill.toolId)}</span>
                <span className="sm-mono">{fmtSize(skill.totalBytes)}</span>
              </div>
              <div className="sm-row-actions" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                <MoreMenu ariaLabel={`${skill.name} 的更多操作`} items={[
                  { key: 'relink', label: '装到哪些工具', onSelect: () => onRelink(skill) },
                  { key: 'sep', label: '' },
                  { key: 'uninstall', label: `卸载 ${skill.name}`, danger: true, onSelect: () => void uninstall(skill) },
                ]} />
              </div>
            </div>
          ))}
        </div>
      )}
      {broken.length > 0 && (
        <>
          <div className="sm-grid-head"><h2>链接失效</h2></div>
          <div className="sm-list">
            {broken.map(skill => (
              <div key={`${skill.toolId}/${skill.dir}`} className="sm-row sm-row-broken">
                <span className="sm-row-icon">{icon('warn')}</span>
                <div className="sm-row-main"><div className="sm-row-name">{skill.dir}</div><div className="sm-row-desc">软链指向的目标已不存在</div></div>
                <div className="sm-row-src"><span>{toolName(skill.toolId)}</span></div>
              </div>
            ))}
          </div>
        </>
      )}
      {data?.errors?.length > 0 && (
        <div className="sm-offline" role="status">
          {icon('warn')}
          <span>有些目录读不了：{data.errors.map(e => `${toolName(e.toolId)}（${pluginErrorMessage(e, '请检查目录权限')}）`).join('；')}</span>
        </div>
      )}
    </main>
  )
}

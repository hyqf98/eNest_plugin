/** 开发环境总览。按语言展示本机实例，选择实例后打开整页详情。 */
import { familyIcon, Glyph } from './icons.jsx'
import { Button } from '../ui/index.jsx'

const FAMILY_ORDER = ['node', 'python', 'uv', 'conda', 'java', 'maven', 'gradle', 'go', 'rust']

export function EnvList({ snapshot, onSelect, search, loadError, showUnavailable, customEnvs, onRemoveCustom, onAddCustom }) {
  const query = search.trim().toLowerCase()
  const matches = (...values) => !query || values.some(value => String(value ?? '').toLowerCase().includes(query))
  const managers = (snapshot?.packageManagers ?? []).filter(pm => pm.available && matches(pm.id, pm.label, pm.prefix))
  const families = (snapshot?.families ?? []).flatMap(family => {
    if (!showUnavailable && !family.installed && !family.instances.length) return []
    const matched = matches(family.family, family.label)
    const instances = family.instances.filter(item => matched || matches(item.label, item.version, item.binPath, item.rootPath))
    return matched || instances.length ? [{ ...family, instances }] : []
  }).sort((a, b) => FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family))
  const custom = customEnvs.filter(entry => matches(entry.family, entry.label, entry.rootPath))

  return <section className="environment-overview" aria-label="环境总览">
    <div className="environment-actions">
      {managers.map(pm => <Button key={pm.id} onClick={() => onSelect({ kind: 'pm', pm: pm.id })} title={pm.prefix || pm.label}>
        {familyIcon(pm.id)} {pm.label}
      </Button>)}
      <Button variant="primary" className="add-env" onClick={onAddCustom}><Glyph name="plus" size={14} />添加路径</Button>
    </div>
    {!snapshot && <p className="pk-empty-state" role="status">{loadError ? '探测失败，请从更多菜单重新探测。' : '正在探测开发环境…'}</p>}
    {snapshot && !families.length && !managers.length && !custom.length && <p className="pk-empty-state">{query ? '未找到匹配的环境或路径' : '未发现已安装的环境，可添加自定义路径'}</p>}
    <div className="environment-grid">
      {families.map(family => <section key={family.family} className="family-group" data-installed={family.installed}>
        <h2 className="family-head">
          <span className="family-icon">{familyIcon(family.family)}</span>
          {family.label}
          {!family.installed && <span className="muted">未安装</span>}
        </h2>
        {family.instances.map(instance => {
          const path = instance.binPath || instance.rootPath
          return <button key={instance.id} type="button" className="env-row"
            onClick={() => onSelect({ kind: 'family', family: family.family, id: instance.id })}>
            <span className="env-name" title={instance.label}>{instance.label}</span>
            {instance.version && <span className="env-version" title={instance.version}>{instance.version}</span>}
            {path && <span className="env-path" title={path}>{path}</span>}
          </button>
        })}
      </section>)}
    </div>
    {custom.length > 0 && <section className="environment-custom">
      <h2>自定义路径</h2>
      {custom.map(entry => <div className="custom-row" key={entry.id}>
        <span className="env-name">{entry.label}</span>
        <span className="env-path" title={entry.rootPath}>{entry.rootPath}</span>
        <Button size="sm" onClick={() => onRemoveCustom(entry.id)} aria-label={`移除 ${entry.label} 的自定义路径`}>移除</Button>
      </div>)}
    </section>}
  </section>
}

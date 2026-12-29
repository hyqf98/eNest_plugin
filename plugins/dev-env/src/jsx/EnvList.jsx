/** 开发环境总览。按语言展示本机实例，选择实例后打开整页详情。 */
import { FamilyIcon } from './icons.jsx'
import { Button } from '../ui/index.jsx'
import { compactVersion } from '../js/format.js'

const FAMILY_ORDER = ['node', 'python', 'uv', 'conda', 'java', 'maven', 'gradle', 'go', 'rust']

export function EnvList({ snapshot, onSelect, search, loadError, showUnavailable, customEnvs, onRemoveCustom }) {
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
        <FamilyIcon family={pm.id} /> {pm.label}
      </Button>)}
    </div>
    {!snapshot && !loadError && <div className="pk-loading-state" role="status">正在探测开发环境…</div>}
    {!snapshot && loadError && <p className="pk-empty-state" role="status"><span>探测失败，请从更多菜单重新探测。</span></p>}
    {snapshot && !families.length && !managers.length && !custom.length && <p className="pk-empty-state"><span>{query ? '未找到匹配的环境或路径' : '未发现已安装的环境，可添加自定义路径'}</span></p>}
    <div className="environment-grid">
      {families.map(family => <section key={family.family} className="family-group" data-installed={family.installed}>
        <h2 className="family-head">
          <FamilyIcon family={family.family} />
          {family.label}
          {!family.installed && <span className="muted">未安装</span>}
        </h2>
        {family.instances.map(instance => {
          const path = instance.binPath || instance.rootPath
          const version = compactVersion(instance)
          const label = instance.label.split(' · ')[0]
          const repeatsVersion = version && (instance.label.endsWith(' · ' + version) || instance.label.endsWith(' · ' + instance.version))
          return <button key={instance.id} type="button" className="env-row"
            onClick={() => onSelect({ kind: 'family', family: family.family, id: instance.id })}>
            <span className="env-name" title={instance.label}>{repeatsVersion ? label : instance.label}</span>
            {instance.arch && <span className="env-arch">{instance.arch}</span>}
            {version && <span className="env-version" title={instance.version}>{version}</span>}
            {path && <span className="env-path" title={path}>{path}</span>}
          </button>
        })}
      </section>)}
    </div>
    {custom.length > 0 && <section className="environment-custom">
      <h2>自定义路径</h2>
      {custom.map(entry => <div className="custom-row" key={entry.id}>
        <FamilyIcon family={entry.family} />
        <span className="env-name">{entry.label}</span>
        <span className="env-path" title={entry.rootPath}>{entry.rootPath}</span>
        <Button size="sm" onClick={() => onRemoveCustom(entry.id)} aria-label={`移除 ${entry.label} 的自定义路径`}>移除</Button>
      </div>)}
    </section>}
  </section>
}

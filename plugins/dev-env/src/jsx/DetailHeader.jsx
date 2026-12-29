/** 环境和包管理器共用详情标题。版本、路径与操作紧邻名称，目录用量集中显示一次。 */
import { compactVersion, formatBytes, totalBytes } from '../js/format.js'
import { FamilyIcon } from './icons.jsx'

export function DetailHeader({ detail, family, manager, selected, children }) {
  const instance = detail?.instance ?? manager ?? family?.instances.find(item => item.id === selected.id)
  if (!instance) return null
  const usage = detail?.diskUsage ?? []
  const path = instance.binPath || instance.rootPath
  const shown = new Set([instance.note, instance.binPath, instance.rootPath].filter(Boolean))
  if (manager && instance.binPath) shown.add(`${manager.id}: ${instance.binPath}`)
  const extra = (detail?.extra ?? []).filter(line => !shown.has(line))
  const keyVars = (detail?.keyVars ?? []).filter(variable => !shown.has(variable.value))
  const description = path || (!detail && manager?.prefix)

  return (
    <section className="overview">
      <div className="overview-head">
        <FamilyIcon family={selected.pm ?? selected.family} />
        <div className="overview-main">
          <div className="overview-title">
            <h2 className="overview-name">{instance.label}</h2>
            {instance.version && <span className="overview-version mono" title={instance.version}>{compactVersion(instance)}</span>}
          </div>
          {description && <div className="overview-path mono">{description}</div>}
          {instance.note && <div className="overview-note">{instance.note}</div>}
          {keyVars.map(variable => (
            <div key={variable.name} className="overview-note">
              {variable.name} <span className="mono">{variable.value}</span>
            </div>
          ))}
          {extra.map(line => <div key={line} className={manager ? 'overview-path mono' : 'overview-note'}>{line}</div>)}
        </div>
        {children}
      </div>
      {usage.length > 0 && (
        <div className="overview-usage">
          {usage.length > 1 && <div className="usage-row usage-total">
            <span>总占用</span><strong className="usage-bytes">{formatBytes(totalBytes(usage))}</strong>
          </div>}
          {usage.map(entry => (
            <div key={entry.path} className="usage-row" title={entry.path}>
              <span>{entry.label}</span><span className="usage-bytes">{formatBytes(entry.bytes)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

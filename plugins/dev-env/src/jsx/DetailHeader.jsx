/** 详情顶卡：实例名/版本/路径/关键变量/总占用。 */
import { formatBytes, totalBytes } from '../js/format.js'

export function DetailHeader({ detail, family, selected }) {
  if (!detail && !family) return null
  const instance = detail?.instance ?? family?.instances.find(item => item.id === selected.id)
  // 详情尚未返回时先不画顶卡，避免把原始 ID（如 node:system）当标题显示。
  if (!instance) return null
  const usage = detail?.diskUsage ?? []
  const grandTotal = totalBytes(usage)
  // extra 里常重复一遍 note 或 binPath，展示时去掉已经在上面出现过的行。
  const shown = new Set([instance.note, instance.binPath, instance.rootPath].filter(Boolean))
  const extra = (detail?.extra ?? []).filter(line => !shown.has(line))
  // keyVars 的第一项常常就是 binPath 本身，值相同就不再重复显示。
  const keyVars = (detail?.keyVars ?? []).filter(variable => variable.value !== instance.binPath && variable.value !== instance.rootPath)
  return (
    <section className="overview">
      <div className="overview-main">
        <div className="overview-name">{instance.label}</div>
        <div className="overview-fields">
          {instance.version && (
            <div className="ov-field">
              <span className="ov-label">版本</span>
              <span className="ov-value mono">{instance.version}</span>
            </div>
          )}
          {(instance.binPath || instance.rootPath) && (
            <div className="ov-field">
              <span className="ov-label">路径</span>
              <span className="ov-value mono">{instance.binPath || instance.rootPath}</span>
            </div>
          )}
          {instance.note && (
            <div className="ov-field">
              <span className="ov-label">说明</span>
              <span className="ov-value">{instance.note}</span>
            </div>
          )}
        </div>
        {keyVars.length > 0 && (
          <div className="keyvars">
            {keyVars.map(variable => (
              <div key={variable.name} className="ov-field">
                <span className="ov-label">{variable.name}</span>
                <span className="ov-value mono">{variable.value}</span>
              </div>
            ))}
          </div>
        )}
        {extra.length > 0 && (
          <div className="ov-extra">{extra.map(line => <span key={line} className="ov-extra-line">{line}</span>)}</div>
        )}
      </div>
      {usage.length > 0 && (
        <div className="overview-usage">
          <div className="usage-total">{formatBytes(grandTotal)}</div>
          <div className="muted">总占用</div>
          <div className="usage-breakdown">
            {usage.map(entry => (
              <div key={entry.path} className="usage-row" title={entry.path}>
                <span className="usage-label">{entry.label}</span>
                <span className="usage-bytes">{formatBytes(entry.bytes)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

import { Button } from '@dsh/ui/index.jsx'
import { IconArchive, IconGear, IconPower, IconPulse, IconRestart, IconStack, IconUp } from './icons.jsx'

/** 工作区围绕当前内核提供快捷入口。小窗和管理页复用紧凑的安装引导。 */
export function KernelWelcome({ onVersions, onRefresh, busy = false, onSettings, onStart, version, profile, error }) {
  const workspace = Boolean(onSettings)
  const installed = Boolean(onStart)
  const title = installed ? (error ? 'DSH 启动未完成' : 'DSH 工作区') : '为对话选择 DSH 内核'
  const details = installed
    ? [version && '内核 v' + version, profile && '工作区配置 · ' + profile].filter(Boolean).join('　/　')
    : workspace ? '安装后自动启动工作区，快速对话也会使用这个版本。' : '工作区和快速对话共用一个内核，安装一次即可。'
  return (
    <section className="kernel-welcome">
      {workspace ? (
        <div className="kernel-map" role="group" aria-label="工作区快捷操作">
          <svg className="kernel-links" viewBox="0 0 560 200" preserveAspectRatio="none" aria-hidden="true">
            <path d="M58 56 C173 56 141 88 280 88 S388 36 409 36" />
            <path d="M154 152 C204 152 196 88 280 88 S390 127 502 127" />
          </svg>
          <span className="kernel-hub" aria-hidden="true"><IconPulse /></span>
          <button type="button" className="kernel-node kernel-version" disabled={busy} onClick={installed ? onVersions : onRefresh}>
            <span>{installed ? <IconUp /> : busy ? <span className="enest-runner" aria-hidden="true" /> : <IconRestart />}</span>{installed ? '切换内核' : busy ? '检测中…' : '重新检测'}
          </button>
          <button type="button" className="kernel-node kernel-profiles" disabled={busy} onClick={() => onSettings('profiles')}>
            <span><IconStack /></span>配置方案
          </button>
          <button type="button" className="kernel-node kernel-launch" disabled={busy} onClick={() => onSettings('startup')}>
            <span><IconGear /></span>启动设置
          </button>
          <button type="button" className="kernel-node kernel-backups" disabled={busy} onClick={() => onSettings('maintenance')}>
            <span><IconArchive /></span>备份恢复
          </button>
        </div>
      ) : null}
      <h2>{title}</h2>
      {details && <p>{details}</p>}
      {error && <pre className="guide-log dsh-error-text" role="alert">{String(error).slice(-1600)}</pre>}
      <div className="guide-actions">
        <Button variant="primary" disabled={busy} onClick={onStart || onVersions}>
          {installed && <IconPower />}{installed ? (error ? '重新启动' : '启动工作区') : '选择内核版本'}
        </Button>
        {!workspace && <Button disabled={busy} onClick={onRefresh}>重新检测</Button>}
      </div>
    </section>
  )
}

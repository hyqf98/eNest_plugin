/**
 * 关于页：版本、平台、权限状态、开源声明。
 */
import { version } from '../../../plugin.json'
import { CpuIcon } from '../icons'
import { Specs } from '../Specs'
import type { HardwareInfo } from '../../shared/contracts'

interface AboutPageProps {
  platform: { platform: string; elevated: boolean; canDisconnect: boolean } | null
  hardware: HardwareInfo | null
}

const PLATFORM_LABEL: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

export function AboutPage({ platform, hardware }: AboutPageProps) {
  const osName = hardware?.osName ?? (platform ? PLATFORM_LABEL[platform.platform] ?? platform.platform : '—')
  return (
    <div className="tm-page" style={{ gridTemplateRows: 'minmax(0, 1fr)' }}>
      <div className="tm-about">
        <div className="tm-about-card">
          <span className="tm-about-icon"><CpuIcon size={26} /></span>
          <div>
            <h1>任务管理器</h1>
            <div className="tm-about-line">版本 {version} · {osName}</div>
            <div className="tm-about-line">
              权限：{platform?.elevated ? '管理员' : '标准权限'}
              {platform && !platform.canDisconnect ? ' · 此平台不支持断开单个连接' : ''}
            </div>
          </div>
        </div>
        <Specs hardware={hardware} />
      </div>
    </div>
  )
}

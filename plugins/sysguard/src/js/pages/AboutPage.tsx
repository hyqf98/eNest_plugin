/**
 * 关于页：版本、平台、权限状态、开源声明。
 */
import { CpuIcon } from '../icons'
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
            <div className="tm-about-line">版本 0.1.0 · {osName}</div>
            <div className="tm-about-line">
              权限：{platform?.elevated ? '管理员' : '标准权限'}
              {platform && !platform.canDisconnect ? ' · 此平台不支持断开单个连接' : ''}
            </div>
          </div>
        </div>
        <section className="tm-card">
          <div className="tm-card-head"><span className="tm-card-title">采集说明</span></div>
          <div className="tm-about-body">
            <p className="tm-about-line">
              采集方式：直接读取系统自带的进程、内存、磁盘、网络、显卡接口，不引入第三方采集库。
              界面结构参考开源项目 Argus，代码为独立实现。
            </p>
            <p className="tm-about-line">
              温度、功率、每进程磁盘与网络等指标在部分平台不开放给普通程序，读不到时如实显示「此平台不支持」，不用固定值冒充。
            </p>
          </div>
        </section>
      </div>
    </div>
  )
}

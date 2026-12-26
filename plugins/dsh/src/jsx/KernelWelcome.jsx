import { Button } from '@dsh/ui/index.jsx'
import { IconPulse, IconStack, IconUp } from './icons.jsx'

/** 初次使用和跳过安装后的入口共用同一份状态说明。 */
export function KernelWelcome({ onVersions, onRefresh, busy = false }) {
  return (
    <section className="kernel-welcome">
      <div className="kernel-path" aria-hidden="true"><IconUp /><i /><IconPulse /><i /><IconStack /></div>
      <h2>为对话选择 DSH 内核</h2>
      <p>这台电脑还没有可用的内核。工作区和快速对话共用一个版本，安装一次即可。</p>
      <div className="guide-actions">
        <Button variant="primary" disabled={busy} onClick={onVersions}>选择内核版本</Button>
        <Button disabled={busy} onClick={onRefresh}>重新检测</Button>
      </div>
    </section>
  )
}

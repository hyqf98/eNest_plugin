/** 复用官方控件行为和图标，统一补充组件类型与通俗说明入口。 */
import type { ButtonHTMLAttributes, InputHTMLAttributes, ComponentType, ReactNode } from 'react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { pkIcon } from '@enest/plugin-kit/icons'
import * as UI from './ui/index.jsx'

export const Button = UI.Button as ComponentType<
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string; pressed?: boolean }
>
export const Input = UI.Input as ComponentType<InputHTMLAttributes<HTMLInputElement>>
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return <span className="icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name, size) }} />
}
export function Tool({
  icon,
  title,
  onClick,
  disabled = false,
}: {
  icon: string
  title: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <Button className="tool" title={title} aria-label={title} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </Button>
  )
}
export function Choice({
  value,
  options,
  change,
  label,
}: {
  value: string
  options: string[]
  change: (value: string) => void
  label: string
}) {
  return (
    <UI.Select
      options={options.map((v) => ({ label: v, value: v }))}
      value={value}
      onChange={change}
      ariaLabel={label}
      hint=""
      className="choice"
      minWidth={0}
    />
  )
}
export function Switcher({
  value,
  options,
  change,
}: {
  value: string
  options: string[]
  change: (value: string) => void
}) {
  return (
    <UI.Segmented
      value={value}
      options={options.map((v) => ({ label: v, value: v }))}
      onChange={change}
      disabled={false}
      ariaLabel={options.join('、')}
    />
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  return createPortal(
    <UI.Dialog
      open
      onOpenChange={(open: boolean) => {
        if (!open) close()
      }}
    >
      <UI.DialogOverlay />
      <UI.DialogContent className={wide ? 'jvm-modal launch-modal' : 'jvm-modal'} aria-describedby={undefined}>
        <div className="bar">
          <UI.DialogTitle>{title}</UI.DialogTitle>
          <Tool icon="close" title="关闭" onClick={close} />
        </div>
        {children}
      </UI.DialogContent>
    </UI.Dialog>,
    document.body,
  )
}
const glossary: Record<string, string> = {
  堆内存: '大部分对象放在这里。空间快用完时，先看回收后能腾出多少。多次回收后仍不断上涨，再检查缓存和大对象。',
  直接内存: '网络或文件缓冲区常用的堆外空间。堆很空但进程占用很高时，也要看看这里。',
  元空间: 'Java 存放类信息的地方。加载的类越来越多时，这里也可能一直变大。',
  自身大小: '这个对象本身占用的空间。它指向的其他对象另算。堆文件中的数值按字段和数组估算。',
  保留大小: '如果去掉这个对象，连同只能通过它到达的对象，一共可能腾出的空间。有共同上游时请避免重复相加。',
  根引用: '线程、静态字段等会让对象一直可达。顺着路径从上往下读，可以看到是谁还在使用这个对象。',
  支配者: '到达当前对象的每条强引用路径都必须经过的最近一个对象。沿着它向上找，通常能发现占住内存的集合或缓存。',
  回收耗时:
    'Java 清理闲置对象需要的时间。有些回收工作能和应用同时执行。要知道应用到底停了多久，请看录制里的暂停事件。',
  回收暂停: '清理内存时应用短暂停下来的时间。暂停很久时，用户可能感到卡顿。',
  线程栈: '每个线程都用一叠记录来记住正在调用哪些方法。最上面是抓取时执行或等待的位置，往下可以找到谁调用了它。',
  锁等待: '某个线程占着一项资源，其他线程要等它用完。多个线程互相等着对方释放资源就可能形成死锁。',
  火焰图: '从最下面往上看调用过程。色块越宽，表示这个方法在所选样本中出现得越多。点击色块可以放大这一支。',
  分配量:
    '一段时间内新对象占用的空间，包含已经被清理的对象。录制按采样权重或新分配的内存块估算，适合定位分配来源。',
  处理器: '这个 Java 应用消耗的计算能力。深入分析按可用核心总量折算，线程明细按单核计算。',
  线程阻塞: '线程在等其他线程让出一把锁。长期有许多线程排队时，打开线程栈查看持锁者。',
  '95 分位': '把所有耗时从小到大排列，约 95% 的耗时都低于或等于这个值。它能反映较慢的一批事件。',
  堆栈文件: '堆转储记录对象和引用，线程转储记录当时在执行的代码。飞行记录还会保存一段时间里的运行事件。',
}
export function Help({ term, text }: { term: string; text?: string }) {
  const [show, set] = useState(false)
  return (
    <>
      <Tool icon="info" title={'了解' + term} onClick={() => set(true)} />
      {show && (
        <Modal title={term} close={() => set(false)}>
          <p className="definition">{text || glossary[term]}</p>
        </Modal>
      )}
    </>
  )
}
export function Empty({ children, busy = false }: { children: ReactNode; busy?: boolean }) {
  if (busy) return <div className="pk-loading-state" role="status">{children}</div>
  return <div className="empty pk-empty-state"><span>{children}</span></div>
}
export function Stat({ label, value, term }: { label: string; value: ReactNode; term?: string }) {
  return (
    <div className="stat">
      <small>
        {label}
        {term && <Help term={term} />}
      </small>
      <strong>{value}</strong>
    </div>
  )
}
export function Meter({ value, max }: { value: number; max: number }) {
  return (
    <span className="meter">
      <i style={{ width: Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100)) + '%' }} />
    </span>
  )
}

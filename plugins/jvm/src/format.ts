/** JVM 容量单位为二进制倍数。未采集的值与真正的零分开显示。 */
import type { Environment, Frame, Span } from './shared/contracts'
export const mb = 1024 * 1024
export const decimal = (n?: number, digits = 1) =>
  n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('zh-CN', { maximumFractionDigits: digits })
export function bytes(n?: number): string {
  if (n == null || !Number.isFinite(n) || n < 0) return '—'
  const i = Math.min(5, Math.max(0, Math.floor(Math.log2(n || 1) / 10)))
  return decimal(n / 1024 ** i, 2) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB', 'PB'][i]
}
export const percent = (n?: number) => (n == null ? '—' : decimal(n) + '%')
export const elapsed = (n?: number) =>
  n == null || n < 0 ? '—' : n < 1000 ? decimal(n, 2) + ' ms' : decimal(n / 1000, 2) + ' 秒'
export function uptime(n: number) {
  const minutes = Math.floor(n / 60000)
  if (minutes < 1) return Math.floor(n / 1000) + ' 秒'
  return (
    (minutes >= 1440 ? Math.floor(minutes / 1440) + ' 天 ' : '') +
    (minutes >= 60 ? (Math.floor(minutes / 60) % 24) + ' 小时 ' : '') +
    (minutes % 60) +
    ' 分钟'
  )
}
export const clock = (n: number) => new Date(n).toLocaleTimeString('zh-CN', { hour12: false })
export const dateTime = (n: number) => new Date(n).toLocaleString('zh-CN', { hour12: false })
export const contains = (span: Span, at: number) => at >= span.from && at <= span.to
export const duration = (value: number) => decimal(Math.max(0, value) / 1000, 1) + ' 秒'
export function average(items: (number | undefined)[]) {
  const data = items.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  if (data.length) return data.reduce((a, b) => a + b, 0) / data.length
}
export function quantile(values: number[], fraction: number) {
  if (!values.length) return undefined
  return [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(fraction * values.length) - 1)]
}
export const simple = (name: string) => name.split('.').at(-1) || name
export function readable(name: string) {
  if (!name.startsWith('[')) return name
  const letters: Record<string, string> = {
    I: 'int',
    B: 'byte',
    C: 'char',
    S: 'short',
    D: 'double',
    J: 'long',
    Z: 'boolean',
    F: 'float',
  }
  const raw = name.replace(/^\[+/, '')
  return (letters[raw] || raw.replace(/^L|;$/g, '').replaceAll('/', '.')) + '[]'.repeat(name.length - raw.length)
}
export const states: Record<string, string> = {
  BLOCKED: '阻塞',
  WAITING: '等待',
  TIMED_WAITING: '限时等待',
  RUNNABLE: '可运行',
  NEW: '新建',
  TERMINATED: '结束',
  UNKNOWN: '未知',
}
export function stackName(value: string) {
  return value.replace(/\(.*$/, '').split('.').slice(-2).join('.')
}

const options: Record<string, [string, string]> = {
  InitialHeapSize: ['初始堆内存', '启动时申请的对象存储空间。'],
  MaxHeapSize: ['堆内存上限', 'Java 对象可用的最大堆空间，进程还需要其他内存。'],
  MinHeapSize: ['最小堆内存', '垃圾回收后可收缩到的下限。'],
  SoftMaxHeapSize: ['堆的柔性上限', '部分回收器会尽量压在该值以内。'],
  ThreadStackSize: ['单个线程栈', '每个平台线程保存方法调用和局部变量的空间。预留空间与实际占用有差别。'],
  NewSize: ['年轻代初始值', '主要用来放刚创建的对象。'],
  MaxNewSize: ['年轻代上限', '新对象区域可增长到的大小。'],
  MetaspaceSize: ['元空间回收阈值', '类信息增长到这个量时，可能触发一次回收。'],
  MaxMetaspaceSize: ['元空间上限', '存放类信息的空间上限。'],
  MaxDirectMemorySize: ['直接内存上限', '文件和网络缓冲区常用的堆外内存。零表示由运行时决定。'],
  CompressedClassSpaceSize: ['压缩类空间', '启用压缩类指针时为类描述预留的空间。'],
  ReservedCodeCacheSize: ['编译代码缓存', '即时编译生成的机器代码可以占用的空间。'],
  G1HeapRegionSize: ['堆分区大小', 'G1 回收器划分内存的单位。超过半个分区的对象会特殊分配。'],
  MaxRAM: ['内存计算基数', '虚拟机自动选择堆大小时使用的基数。'],
  InitialRAMPercentage: ['初始堆比例', '未显式指定初始堆大小时参与计算。'],
  MinRAMPercentage: ['小内存堆比例', '小内存环境下用于计算堆上限。'],
  MaxRAMPercentage: ['最大堆比例', '未显式指定堆上限时参与计算。'],
  MaxGCPauseMillis: ['回收暂停目标', '回收器尝试达到的暂停时间。实际耗时见回收页。'],
  ParallelGCThreads: ['并行回收线程', '暂停期间可一起清理内存的线程数。'],
  ConcGCThreads: ['并发回收线程', '和应用一起工作的回收线程数。'],
  ActiveProcessorCount: ['可用核心设置', '虚拟机据此选择工作线程数量。'],
  UseContainerSupport: ['识别容器限制', '按容器可用资源计算默认值。'],
  UseCompressedOops: ['压缩对象指针', '用更短的地址保存对象引用。'],
  NativeMemoryTracking: ['原生内存跟踪', '开启后可按用途查看虚拟机的堆外开销。'],
  NewRatio: ['新老区域比例', '老年代与年轻代的目标比例。'],
  SurvivorRatio: ['新对象区比例', '新建对象区与单个存活区的目标比例。'],
}
const aliases: Record<string, string> = {
  Xms: 'InitialHeapSize',
  Xmx: 'MaxHeapSize',
  Xss: 'ThreadStackSize',
  Xmn: 'NewSize',
}
const isSize = (key: string) => key.endsWith('Size') || key === 'MaxRAM'
function parseSize(text: string, unit = 1) {
  const match = /^(\d+)([kmgt]?)$/i.exec(text)
  if (!match) return undefined
  return Number(match[1]) * (match[2] ? 1024 ** ('kmgt'.indexOf(match[2].toLowerCase()) + 1) : unit)
}
function displayFlag(key: string, value?: string, short = false) {
  if (value == null) return '—'
  if (value === 'true' || value === 'false') return value === 'true' ? '开启' : '关闭'
  if (key.endsWith('Percentage')) return value + '%'
  if (key.endsWith('Millis')) return value + ' ms'
  if (isSize(key)) {
    if (value === '0' && ['MaxDirectMemorySize', 'ThreadStackSize'].includes(key)) return '自动'
    if (+value > 2 ** 60) return '未设上限'
    return bytes(parseSize(value, key === 'ThreadStackSize' && !short ? 1024 : 1))
  }
  return value
}
export function startup(env: Environment, frame?: Frame) {
  const specified = new Map<string, { raw: string; value: string }>()
  for (const arg of env.args ?? []) {
    const short = /^-(Xms|Xmx|Xmn|Xss)(\d+[kKmMgGtT]?)$/.exec(arg)
    const flag = /^-XX:([+-]?)(\w+)(?:=(.*))?$/.exec(arg)
    if (short) {
      const key = aliases[short[1]]
      specified.set(key, { raw: arg, value: displayFlag(key, short[2], true) })
      if (short[1] === 'Xmn') specified.set('MaxNewSize', { raw: arg, value: bytes(parseSize(short[2])) })
    } else if (flag) {
      const key = flag[2]
      specified.set(key, { raw: arg, value: displayFlag(key, flag[3] ?? String(flag[1] === '+')) })
    }
  }
  const actual = { ...env.flags }
  if (frame?.max && frame.max > 0 && !actual.MaxHeapSize) actual.MaxHeapSize = String(frame.max)
  return [...new Set([...specified.keys(), ...Object.keys(actual)])].map((key) => ({
    key,
    name: options[key]?.[0] ?? key,
    help: options[key]?.[1],
    raw: specified.get(key)?.raw,
    value: specified.get(key)?.value,
    actual: displayFlag(key, actual[key]),
  }))
}

/**
 * 进程分组与排序。纯逻辑，不碰 DOM，便于单独测试。
 * 分组规则照参考图：拥有窗口的归「应用」，系统组件归「系统进程」，其余归「后台进程」。
 * 同名进程按可执行文件路径聚合成一行（如浏览器的多个渲染进程），展开后看全部成员。
 */
import type { ProcessGroupKind, ProcessSample } from '../shared/contracts'

export interface ProcessGroup {
  kind: ProcessGroupKind
  label: string
  /** 组内进程的汇总值 */
  cpuPercent: number
  memoryBytes: number
  diskRead: number
  diskWrite: number
  network: number
  gpu: number
  count: number
  rows: ProcessRow[]
}

export interface ProcessRow {
  /** 聚合行的键：同一应用下的多个进程合成一行时用它 */
  key: string
  name: string
  exe: string | null
  /** 聚合时代表这一行的主进程 */
  lead: ProcessSample
  members: ProcessSample[]
  cpuPercent: number
  memoryBytes: number
  diskRead: number
  diskWrite: number
  network: number
  gpu: number
  isGroup: boolean
}

export type SortKey = 'name' | 'pid' | 'cpu' | 'memory' | 'diskRead' | 'diskWrite' | 'network' | 'gpu'
export type SortDir = 'asc' | 'desc'

const GROUP_LABEL: Record<ProcessGroupKind, string> = {
  app: '应用',
  background: '后台进程',
  system: '系统进程',
}

/**
 * 把进程列表分组并聚合。aggregate 为真时同一应用的进程合成一行。
 * 分组顺序：先按「应用归属」把进程聚成簇，簇的组别由簇内有没有窗口决定，
 * 这样 VS Code 主进程和它的 Helper 子进程归在同一组、同一行，与参考图一致。
 * 组之间固定「应用 → 后台 → 系统」的顺序。
 */
export function groupProcesses(
  processes: ProcessSample[],
  options: { aggregate: boolean; sortKey: SortKey; sortDir: SortDir; search: string; hideSystem: boolean },
): ProcessGroup[] {
  const filtered = filterProcesses(processes, options.search, options.hideSystem)
  // 先聚成簇，再按簇的归属分组
  const clusters = options.aggregate ? clusterByApp(filtered) : filtered.map(item => [item])
  const buckets: Record<ProcessGroupKind, ProcessSample[][]> = { app: [], background: [], system: [] }
  for (const cluster of clusters) buckets[clusterKind(cluster)].push(cluster)

  const groups: ProcessGroup[] = []
  for (const kind of ['app', 'background', 'system'] as const) {
    const list = buckets[kind]
    if (!list.length) continue
    const rows = list.map(cluster => rowOfCluster(cluster))
    sortRows(rows, options.sortKey, options.sortDir)
    const all = list.flat()
    groups.push({
      kind,
      label: GROUP_LABEL[kind],
      cpuPercent: sum(all.map(item => item.cpuPercent)),
      memoryBytes: sum(all.map(item => item.memoryBytes)),
      diskRead: sum(all.map(item => item.diskReadBytesPerSec)),
      diskWrite: sum(all.map(item => item.diskWriteBytesPerSec)),
      network: sum(all.map(item => item.networkBytesPerSec)),
      gpu: sum(all.map(item => item.gpuPercent)),
      count: all.length,
      rows,
    })
  }
  return groups
}

/**
 * 按应用归属聚成簇。同一可执行文件所在目录下的进程算一个应用，
 * 路径取不到时按进程名聚合；共享宿主（如系统的多个 svchost）不合并，各算一簇。
 */
function clusterByApp(processes: ProcessSample[]): ProcessSample[][] {
  const map = new Map<string, ProcessSample[]>()
  for (const item of processes) {
    const key = appKeyOf(item)
    const list = map.get(key)
    if (list) list.push(item)
    else map.set(key, [item])
  }
  return [...map.values()]
}

const SHARED_HOSTS = new Set(['svchost', 'dllhost', 'conhost', 'node', 'python', 'java', 'powershell', 'cmd'])

function appKeyOf(item: ProcessSample): string {
  // 共享宿主不合并，每个实例各算一簇
  if (SHARED_HOSTS.has(item.name.toLowerCase())) return `pid:${item.pid}`
  if (item.path) {
    // 用可执行文件所在的应用目录作键，主进程和子进程同目录即同应用
    const normalized = item.path.replace(/\\/g, '/')
    const bundle = /^(.*?\.app)\//.exec(normalized)?.[1]
    if (bundle) return bundle
    const dir = normalized.slice(0, normalized.lastIndexOf('/'))
    // 目录太浅（如 /usr/bin）时退回按名字，避免把整个系统目录的进程合成一个
    return dir.split('/').length > 3 ? dir : `name:${item.name}`
  }
  return `name:${item.name}`
}

/** 簇的组别：有窗口就是应用，全簇都是系统组件才是系统进程，其余后台 */
function clusterKind(cluster: ProcessSample[]): ProcessGroupKind {
  if (cluster.some(item => item.hasWindow)) return 'app'
  if (cluster.every(item => item.isOsComponent)) return 'system'
  return 'background'
}

function rowOfCluster(cluster: ProcessSample[]): ProcessRow {
  const lead = cluster.reduce((first, current) => {
    if (first.startTimeMs == null) return current
    if (current.startTimeMs == null) return first
    return current.startTimeMs < first.startTimeMs ? current : first
  })
  return {
    key: appKeyOf(lead),
    name: lead.name,
    exe: lead.path ? lead.path.split(/[\\/]/).pop() ?? null : null,
    lead,
    members: cluster,
    cpuPercent: sum(cluster.map(item => item.cpuPercent)),
    memoryBytes: sum(cluster.map(item => item.memoryBytes)),
    diskRead: sum(cluster.map(item => item.diskReadBytesPerSec)),
    diskWrite: sum(cluster.map(item => item.diskWriteBytesPerSec)),
    network: sum(cluster.map(item => item.networkBytesPerSec)),
    gpu: sum(cluster.map(item => item.gpuPercent)),
    isGroup: cluster.length > 1,
  }
}

export function filterProcesses(processes: ProcessSample[], search: string, hideSystem: boolean): ProcessSample[] {
  const query = search.trim().toLowerCase()
  return processes.filter(item => {
    if (hideSystem && item.isOsComponent) return false
    if (!query) return true
    if (String(item.pid).includes(query)) return true
    if (item.name.toLowerCase().includes(query)) return true
    if (item.path && item.path.toLowerCase().includes(query)) return true
    if (item.commandLine && item.commandLine.toLowerCase().includes(query)) return true
    return false
  })
}

function sortRows(rows: ProcessRow[], key: SortKey, dir: SortDir): void {
  const sign = dir === 'asc' ? 1 : -1
  // 排序键和行字段名不同，先映射再取值
  const field = (row: ProcessRow): number => {
    switch (key) {
      case 'cpu': return row.cpuPercent
      case 'memory': return row.memoryBytes
      case 'diskRead': return row.diskRead
      case 'diskWrite': return row.diskWrite
      case 'network': return row.network
      case 'gpu': return row.gpu
      case 'pid': return row.lead.pid
      default: return 0
    }
  }
  rows.sort((a, b) => {
    if (key === 'name') return a.name.localeCompare(b.name, 'zh-CN') * sign
    return (field(a) - field(b)) * sign
  })
}

/** 求和时跳过空值，全空返回 0 */
function sum(values: (number | null)[]): number {
  let total = 0
  for (const value of values) if (value != null && Number.isFinite(value)) total += value
  return total
}

/** 整张表的合计，给表头下方那行汇总用 */
export function totalsOf(groups: ProcessGroup[]): { count: number; cpu: number; memory: number; diskRead: number; diskWrite: number; network: number; gpu: number } {
  return {
    count: groups.reduce((n, group) => n + group.count, 0),
    cpu: groups.reduce((n, group) => n + group.cpuPercent, 0),
    memory: groups.reduce((n, group) => n + group.memoryBytes, 0),
    diskRead: groups.reduce((n, group) => n + group.diskRead, 0),
    diskWrite: groups.reduce((n, group) => n + group.diskWrite, 0),
    network: groups.reduce((n, group) => n + group.network, 0),
    gpu: groups.reduce((n, group) => n + group.gpu, 0),
  }
}

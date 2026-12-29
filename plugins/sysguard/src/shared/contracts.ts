/**
 * 任务管理器的前后端共享契约：统一指标接口、后端方法名与 DTO。
 * 页面只依赖这里的类型，不关心数据来自哪个平台；
 * backend/platforms 下的三个平台实现各自产出同一组形状。
 * 数值单位固定：字节类一律字节，速率一律「字节每秒」，占用一律 0–100 的百分比，温度摄氏度，功率瓦特。
 * 平台取不到的指标用 null，并在同一帧的 unsupported 里给出原因。
 */

export type Platform = 'darwin' | 'win32' | 'linux'

/** 采样档位：快档只读计数器，中档要起进程列表，慢档是服务、启动项这类几乎不变的数据 */
export type SampleTier = 'fast' | 'medium' | 'slow'

/** 桌面实时页的整机采样间隔。与渲染帧率分开存储，旧偏好默认一秒。 */
export const SAMPLE_INTERVALS_MS = [1000, 2000, 3000, 5000] as const
export type SampleInterval = typeof SAMPLE_INTERVALS_MS[number]
export function sampleInterval(value: unknown): SampleInterval {
  return SAMPLE_INTERVALS_MS.find(interval => interval === value) ?? 1000
}

export interface Unsupported {
  /** 指标键，与 DTO 字段路径对应，如 cpu.temperature、process.diskRead */
  key: string
  /** 给人看的原因，页面原样显示 */
  reason: string
}

/* ------------------------------------------------------------------ */
/* 整机指标                                                             */
/* ------------------------------------------------------------------ */

export interface CpuSample {
  /** 整机占用 0–100，全部逻辑核的加权平均 */
  percent: number | null
  /** 每个逻辑核的占用 0–100，顺序与系统一致 */
  perCore: number[] | null
  logicalCount: number | null
  /** 物理核数，取不到为 null */
  physicalCount: number | null
  /** 当前频率 MHz。Apple 芯片拿不到真实值时为 null，不返回固定数字冒充 */
  frequencyMhz: number | null
  temperatureC: number | null
  powerW: number | null
}

export interface MemorySample {
  totalBytes: number | null
  usedBytes: number | null
  /** 可被立即回收的缓存，页面单独展示，不计入已用 */
  cachedBytes: number | null
  swapTotalBytes: number | null
  swapUsedBytes: number | null
}

export interface DiskRateSample {
  /** 所有物理盘合计的读取速率，字节每秒 */
  readBytesPerSec: number | null
  writeBytesPerSec: number | null
  /** 最忙那块盘的活动时间 0–100；取不到时为 null */
  activePercent: number | null
}

export interface NetworkRateSample {
  /** 除回环外所有网卡合计 */
  receivedBytesPerSec: number | null
  sentBytesPerSec: number | null
}

export interface GpuSample {
  /** 取最忙引擎的占用 0–100；没有独立显卡或读不到时为 null */
  percent: number | null
  /** 各引擎占用，键是引擎名如 Renderer、Tiler */
  engines: { name: string; percent: number }[] | null
  dedicatedUsedBytes: number | null
  dedicatedTotalBytes: number | null
  temperatureC: number | null
  powerW: number | null
}

export interface BatterySample {
  /** 没有电池（台式机）时为 null */
  installed: boolean
  percent: number | null
  charging: boolean | null
  cycleCount: number | null
}

/** 系统级计数，对应底部状态栏 */
export interface SystemCounts {
  processCount: number | null
  threadCount: number | null
  /** 打开的文件句柄数。Windows 的「句柄」口径更宽，这里统一按系统能给的数 */
  handleCount: number | null
  /** 开机至今的秒数 */
  uptimeSec: number | null
}

/* ------------------------------------------------------------------ */
/* 进程                                                                 */
/* ------------------------------------------------------------------ */

export interface ProcessSample {
  pid: number
  parentPid: number | null
  /** 启动时间与命令名拼成的身份串。结束进程前复核它，防止进程号被复用 */
  identity: string
  /** 展示名：可执行文件名去掉扩展名 */
  name: string
  /** 完整路径，取不到为 null */
  path: string | null
  commandLine: string | null
  user: string | null
  /** 采样窗口内的 CPU 秒数增量占单核的比例，0–100 × 逻辑核数 */
  cpuPercent: number | null
  /** 常驻内存字节 */
  memoryBytes: number | null
  diskReadBytesPerSec: number | null
  diskWriteBytesPerSec: number | null
  networkBytesPerSec: number | null
  gpuPercent: number | null
  threadCount: number | null
  handleCount: number | null
  startTimeMs: number | null
  /** 拥有可见窗口。分组时归「应用」的依据 */
  hasWindow: boolean
  /** 属于操作系统自身组件。仅用于展示分组，不是签名校验 */
  isOsComponent: boolean
}

export type ProcessGroupKind = 'app' | 'background' | 'system'

/* ------------------------------------------------------------------ */
/* 服务、启动项、连接                                                    */
/* ------------------------------------------------------------------ */

export type ServiceState = 'running' | 'stopped' | 'starting' | 'stopping' | 'other'
export type ServiceStartKind = 'auto' | 'manual' | 'disabled' | 'other'

export interface ServiceInfo {
  /** 系统里的唯一标识 */
  id: string
  displayName: string
  pid: number | null
  state: ServiceState
  startKind: ServiceStartKind
  startKindLabel: string | null
  description: string | null
  /** 改这个服务是否需要管理员权限 */
  needsElevation: boolean
}

export interface StartupInfo {
  id: string
  name: string
  publisher: string | null
  enabled: boolean
  /** 来源位置，如「注册表（当前用户）」「启动文件夹」「登录项」 */
  location: string
  locationKind: 'registry' | 'folder' | 'packaged' | 'scheduled' | 'other'
  command: string | null
  /** 目标文件已不存在 */
  missing: boolean
  needsElevation: boolean
}

export type ConnectionState = 'listen' | 'established' | 'connecting' | 'closing' | 'other'

export interface ConnectionInfo {
  pid: number | null
  processName: string | null
  protocol: 'TCP' | 'UDP'
  /** 地址族，断开连接只支持 IPv4 的 TCP */
  family: 4 | 6
  localAddress: string
  localPort: number
  remoteAddress: string | null
  remotePort: number | null
  state: ConnectionState
  /** 断开连接时要回传的定位信息，页面不解析 */
  token: string
}

/* ------------------------------------------------------------------ */
/* 硬件信息（慢档，基本不变）                                             */
/* ------------------------------------------------------------------ */

export interface HardwareCpu {
  name: string | null
  physicalCount: number | null
  performanceCores: number | null
  efficiencyCores: number | null
  baseClockGhz: number | null
  logicalCount: number | null
}

export interface HardwareMemory {
  totalBytes: number | null
  formFactor: string | null
  speedMts: number | null
  slotsUsed: number | null
  slotsTotal: number | null
  type: string | null
}

export interface HardwareDisk {
  name: string | null
  kind: string | null
  totalBytes: number | null
  /** 挂载点或盘符 */
  mount: string | null
}

export interface HardwareNetwork {
  name: string | null
  interfaceName: string | null
  kind: string | null
  linkSpeedMbps: number | null
  ipv4: string | null
  ipv6: string | null
  macAddress: string | null
}

export interface HardwareGpu {
  name: string | null
  dedicatedTotalBytes: number | null
  driverVersion: string | null
}

export interface HardwareInfo {
  model: string | null
  osName: string | null
  osVersion: string | null
  cpu: HardwareCpu
  memory: HardwareMemory
  disks: HardwareDisk[]
  networks: HardwareNetwork[]
  gpus: HardwareGpu[]
}

/* ------------------------------------------------------------------ */
/* 一帧采样                                                             */
/* ------------------------------------------------------------------ */

/** 快档：每秒推一次，喂顶部五张卡和性能页的曲线 */
export interface FastFrame {
  tier: 'fast'
  at: number
  cpu: CpuSample
  memory: MemorySample
  disk: DiskRateSample
  network: NetworkRateSample
  gpu: GpuSample
  battery: BatterySample
  counts: SystemCounts
  unsupported: Unsupported[]
}

/** 中档：每两秒推一次，喂进程表 */
export interface MediumFrame {
  tier: 'medium'
  at: number
  processes: ProcessSample[]
  unsupported: Unsupported[]
}

export type SampleFrame = FastFrame | MediumFrame

/* ------------------------------------------------------------------ */
/* 平台实现接口                                                          */
/* ------------------------------------------------------------------ */

/**
 * 每个平台实现这一组函数。
 * 速率类指标（磁盘、网络、每进程 CPU）由 sampler 用相邻两帧的累计值求差，
 * 平台实现只负责给出瞬时值和累计值快照，不各自算速率，这样算法只有一份。
 */
export interface PlatformCollector {
  readonly platform: Platform

  /** 快档：各项瞬时值和累计值快照。单项读不到就填 null 并写入 unsupported */
  readFast(): Promise<FastReading>

  /** 中档：进程列表。sampler 负责把累计 CPU 时间换算成占用 */
  readProcesses(): Promise<RawProcess[]>

  /** 按进程号读单个进程，取不到（已退出）返回 null。结束进程前用它复核身份 */
  readProcess(pid: number): Promise<RawProcess | null>

  readServices(): Promise<ServiceInfo[]>
  readStartupItems(): Promise<StartupInfo[]>
  readConnections(): Promise<ConnectionInfo[]>

  /** 硬件信息，只取一次后缓存 */
  readHardware(): Promise<HardwareInfo>

  /** 当前进程是否以管理员身份运行 */
  isElevated(): Promise<boolean>

  /** 这个平台能不能断开单条网络连接；macOS 没有开放的办法 */
  readonly canDisconnect: boolean

  /* ---------------- 写操作 ---------------- */

  /**
   * 结束进程。调用方已做原生确认与身份复核，这里只执行。
   * 自身与 1 号进程的保护在 actions.ts，三个平台共用。
   */
  killProcess(pid: number, signal: 'TERM' | 'KILL' | 'INT'): Promise<void>

  serviceAction(id: string, action: 'start' | 'stop' | 'restart'): Promise<void>
  setServiceStartKind(id: string, kind: 'auto' | 'manual' | 'disabled'): Promise<void>

  setStartupEnabled(id: string, enabled: boolean): Promise<void>
  removeStartupItem(id: string): Promise<void>

  disconnect(token: string): Promise<void>

  /** 查占用某个文件或目录的进程 */
  findFileLocks(path: string): Promise<{ pid: number; name: string }[]>
}

/** 快档一次读到的内容。累计值给调度器求差用 */
export interface FastReading {
  cpu: CpuReading | null
  memory: MemorySample
  /** 所有物理盘合计的累计读写字节 */
  diskTotalBytes: { read: number; write: number } | null
  /** 除回环外所有网卡合计的累计收发字节 */
  networkTotalBytes: { received: number; sent: number } | null
  gpu: GpuSample
  battery: BatterySample
  counts: SystemCounts
  unsupported: Unsupported[]
}

/** 处理器累计时间片，单位毫秒。瞬时占用必须由两帧求差得到 */
export interface CpuReading {
  total: CpuTimes
  perCore: CpuTimes[]
  info: Omit<CpuSample, 'percent' | 'perCore'>
}

export interface CpuTimes { user: number; nice: number; sys: number; idle: number; irq: number }

/**
 * 进程的原始读数。cpuTimeSec 是累计 CPU 秒数，由 sampler 对相邻两帧求差；
 * identity 用「启动时间 + 命令」拼成，进程号被复用时它会变。
 */
export interface RawProcess {
  pid: number
  parentPid: number | null
  identity: string
  name: string
  path: string | null
  commandLine: string | null
  user: string | null
  cpuTimeSec: number | null
  memoryBytes: number | null
  /** 以下四项多数平台取不到，取不到就填 null */
  diskReadBytes: number | null
  diskWriteBytes: number | null
  networkBytes: number | null
  gpuPercent: number | null
  threadCount: number | null
  handleCount: number | null
  startTimeMs: number | null
  hasWindow: boolean
  isOsComponent: boolean
}

/* ------------------------------------------------------------------ */
/* 写操作结果与后端方法名                                                 */
/* ------------------------------------------------------------------ */

export interface ActionResult {
  ok: boolean
  /** 用户在确认框或密码框点了取消 */
  cancelled?: boolean
  needsElevation?: boolean
  message?: string
}

export const METHODS = {
  hello: 'system.hello',
  /** 订阅采样推送，参数是刷新间隔毫秒 */
  sampleStart: 'sample.start',
  sampleStop: 'sample.stop',
  /** 立即取一帧，页面首次进入时用 */
  sampleOnce: 'sample.once',
  /** 整机快照，托盘查询不启动连续采样 */
  sampleOverview: 'sample.overview',
  /** 页面可见性变化，参数是是否隐藏 */
  sampleHidden: 'sample.hidden',
  /** 页面是否在看进程表，不看就停扫进程列表 */
  sampleProcessesWanted: 'sample.processesWanted',
  servicesList: 'services.list',
  startupList: 'startup.list',
  connectionsList: 'connections.list',
  hardware: 'hardware.get',
  processKill: 'process.kill',
  serviceAction: 'service.action',
  serviceStartKind: 'service.startKind',
  startupEnable: 'startup.enable',
  startupRemove: 'startup.remove',
  connectionDisconnect: 'connection.disconnect',
  fileLocks: 'file.locks',
  historyRanges: 'history.ranges',
  historySeries: 'history.series',
  historyMoment: 'history.moment',
  historyLegacy: 'history.legacy',
  historyImport: 'history.import',
  historyClear: 'history.clear',
  historyConfig: 'history.config',
} as const

export const EVENTS = {
  /** 推送采样帧，data 是 SampleFrame */
  frame: 'sample.frame',
  /** 服务、启动项这类慢档数据刷新完 */
  slow: 'sample.slow',
} as const

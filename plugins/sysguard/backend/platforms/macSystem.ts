/**
 * macOS 的服务、启动项、网络连接与硬件信息。这些都是慢档或按需读取。
 * 服务对应 launchd 任务：launchctl list 只给当前登录会话里已加载的任务，
 * 系统级守护进程要管理员才看得到，这里如实只列当前用户的。
 */
import { readdir, readFile } from 'node:fs/promises'
import os from 'node:os'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { matchNumber, run, stdoutOf, toNumber } from './shared.ts'
import type {
  ConnectionInfo,
  HardwareCpu,
  HardwareDisk,
  HardwareGpu,
  HardwareInfo,
  HardwareMemory,
  HardwareNetwork,
  ServiceInfo,
  ServiceStartKind,
  StartupInfo,
} from '../../src/shared/contracts.ts'

const LAUNCH_DIRECTORIES = [
  { dir: join(homedir(), 'Library', 'LaunchAgents'), scope: 'user' },
  { dir: '/Library/LaunchAgents', scope: 'all' },
  { dir: '/Library/LaunchDaemons', scope: 'all' },
]

/* ------------------------------------------------------------------ */
/* 服务                                                                 */
/* ------------------------------------------------------------------ */

export async function readServices(): Promise<ServiceInfo[]> {
  const result = await run('launchctl', ['list'], { timeoutMs: 2_500 })
  const text = stdoutOf(result)
  if (!text) return []
  const services: ServiceInfo[] = []
  for (const line of text.split('\n').slice(1)) {
    const columns = line.trim().split(/\s+/)
    if (columns.length < 3) continue
    const [pidText, statusText, id] = columns
    // 应用自己拉起的子任务（标识带进程号后缀，没有配置文件）不是服务，不列
    if (isAppChildTask(id)) continue
    const pid = toNumber(pidText)
    const running = pid != null && pid > 0
    const exitStatus = toNumber(statusText)
    const placement = await locateService(id)
    services.push({
      id,
      displayName: id,
      pid: running ? pid : null,
      state: running ? 'running' : exitStatus === 0 ? 'stopped' : exitStatus != null && exitStatus < 0 ? 'other' : 'stopped',
      startKind: placement?.startKind ?? 'other',
      startKindLabel: placement?.startKindLabel ?? null,
      description: placement?.description ?? null,
      // 系统目录里的任务改起来要管理员权限
      needsElevation: placement?.scope === 'system',
    })
  }
  return services.sort((a, b) => a.id.localeCompare(b.id))
}

interface ServicePlacement {
  scope: 'user' | 'system' | 'unknown'
  startKind: ServiceStartKind
  startKindLabel: string | null
  description: string | null
}

/** 应用子任务的标识以 application. 开头，或以「进程号.进程号」结尾，由系统临时登记、没有配置文件 */
export function isAppChildTask(id: string): boolean {
  return id.startsWith('application.') || /\.\d+\.\d+$/.test(id)
}

const placementCache = new Map<string, ServicePlacement | null>()

/** 一个任务装在哪、怎么启动：读它的配置文件。结果缓存，任务列表基本不变 */
async function locateService(id: string): Promise<ServicePlacement | null> {
  const cached = placementCache.get(id)
  if (cached !== undefined) return cached
  let found: ServicePlacement | null = null
  for (const { dir, scope } of LAUNCH_DIRECTORIES) {
    const plist = await readPlist(join(dir, `${id}.plist`))
    if (!plist) continue
    const runAtLoad = plist['RunAtLoad']
    const keepAlive = plist['KeepAlive']
    const startKind: ServiceStartKind = runAtLoad === true || keepAlive != null ? 'auto' : 'manual'
    found = {
      scope: scope === 'user' ? 'user' : 'system',
      startKind,
      startKindLabel: startKind === 'auto' ? (keepAlive != null ? '自动（保持运行）' : '自动') : '手动',
      description: typeof plist['Comment'] === 'string' ? plist['Comment'] : null,
    }
    break
  }
  placementCache.set(id, found)
  return found
}

export async function invalidateServiceCache(): Promise<void> {
  placementCache.clear()
}

/* ------------------------------------------------------------------ */
/* 启动项                                                               */
/* ------------------------------------------------------------------ */

export async function readStartupItems(): Promise<StartupInfo[]> {
  const items: StartupInfo[] = []
  // 系统登录项数据库要管理员权限才读得到，这里只收配置文件形式的启动项
  for (const { dir, scope } of LAUNCH_DIRECTORIES) {
    let names: string[]
    try {
      names = (await readdir(dir)).filter(name => name.endsWith('.plist'))
    } catch {
      continue
    }
    for (const name of names) {
      const plist = await readPlist(join(dir, name))
      if (!plist) continue
      const runAtLoad = plist['RunAtLoad'] === true
      const keepAlive = plist['KeepAlive'] != null
      if (!runAtLoad && !keepAlive) continue
      const program = programOf(plist)
      const target = executableOf(program)
      const missing = target ? !(await exists(target)) : false
      const id = `${scope}:${name}`
      items.push({
        id,
        name: typeof plist['Label'] === 'string' ? plist['Label'] : name.replace(/\.plist$/, ''),
        publisher: null,
        // launchd 没有「已禁用」的开关，启用与否就是配置里有没有要求随登录启动
        enabled: true,
        location: scope === 'user' ? '启动代理（当前用户）' : dir.endsWith('LaunchDaemons') ? '启动守护进程（所有用户）' : '启动代理（所有用户）',
        locationKind: 'other',
        command: program,
        missing,
        needsElevation: scope === 'all',
      })
    }
  }
  // 「打开文件」形式的登录项由系统管理，普通权限读不到，在说明里点明
  return items.sort((a, b) => a.name.localeCompare(b.name))
}

function programOf(plist: Record<string, unknown>): string | null {
  const args = plist['ProgramArguments']
  if (Array.isArray(args) && args.length && args.every(item => typeof item === 'string')) return args.join(' ')
  return typeof plist['Program'] === 'string' ? plist['Program'] : null
}

function executableOf(program: string | null): string | null {
  if (!program) return null
  const first = program.split(' ')[0]
  return first.startsWith('/') ? first : null
}

async function exists(path: string): Promise<boolean> {
  return run('/usr/bin/test', ['-e', path], { timeoutMs: 1_000 }).then(result => result.ok)
}

/** 用系统自带的 plutil 把配置文件转成 JSON 再解析，不自己写 plist 解析器 */
async function readPlist(path: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await readFile(path, 'utf8')
    if (!raw.includes('<key>')) return null
  } catch {
    return null
  }
  const result = await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { timeoutMs: 1_500 })
  if (!result.ok) return null
  try {
    const parsed: unknown = JSON.parse(result.stdout)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ */
/* 网络连接                                                             */
/* ------------------------------------------------------------------ */

export async function readConnections(): Promise<ConnectionInfo[]> {
  // 字段集必须带 c：只有 p（进程号）和 n（端点）时进程名取不到，界面只能显示「PID 1234」
  const result = await run('lsof', ['-nP', '-iTCP', '-iUDP', '-FpcnT'], { timeoutMs: 3_000, maxBuffer: 16 * 1024 * 1024 })
  const text = stdoutOf(result)
  if (!text) return []
  return parseLsofMachine(text)
}

/**
 * 解析 lsof 的机器可读输出：p 行是进程，n 行是端点，T 行是连接状态。
 * 机器可读格式不受列宽截断影响，比按列切分稳。
 */
export function parseLsofMachine(text: string): ConnectionInfo[] {
  const connections: ConnectionInfo[] = []
  let pid: number | null = null
  let processName: string | null = null
  let endpoint = ''
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) {
      const matched = /^p(\d+)$/.exec(line)
      pid = matched ? Number(matched[1]) : null
      processName = null
      endpoint = ''
    } else if (line.startsWith('c')) {
      processName = line.slice(1)
    } else if (line.startsWith('n')) {
      endpoint = line.slice(1)
    } else if (line.startsWith('TST=')) {
      const state = line.slice(4)
      const parsed = parseEndpoint(endpoint, state)
      if (parsed && pid != null) {
        connections.push({
          ...parsed,
          pid,
          processName,
          token: `${pid}|${parsed.protocol}|${parsed.localAddress}|${parsed.localPort}|${parsed.remoteAddress ?? ''}|${parsed.remotePort ?? ''}`,
        })
      }
    }
  }
  return connections
}

function parseEndpoint(text: string, stateText: string): Omit<ConnectionInfo, 'pid' | 'processName' | 'token'> | null {
  // 形如 127.0.0.1:8080、[::1]:8080、*:*；已建立的连接写作 本地->远程
  const arrow = text.indexOf('->')
  const localPart = arrow >= 0 ? text.slice(0, arrow) : text
  const remotePart = arrow >= 0 ? text.slice(arrow + 2) : ''
  const local = splitAddress(localPart)
  // 本机端口取不到的行无法定位，丢弃
  if (!local || local.port == null) return null
  const remote = remotePart ? splitAddress(remotePart) : null
  const family: 4 | 6 = local.bracketed || !/^\d+\.\d+\.\d+\.\d+$/.test(local.address) ? 6 : 4
  return {
    protocol: stateText === 'UDP' ? 'UDP' : 'TCP',
    family,
    localAddress: local.address === '*' ? (family === 4 ? '0.0.0.0' : '::') : local.address,
    localPort: local.port,
    remoteAddress: remote?.address ?? null,
    remotePort: remote?.port ?? null,
    state: toState(stateText, arrow >= 0),
  }
}

function splitAddress(text: string): { address: string; port: number | null; bracketed: boolean } | null {
  const trimmed = text.trim()
  const bracketed = /^\[.*\]/.test(trimmed)
  const matched = bracketed ? /^\[(.+)\]:(\d+|\*)$/.exec(trimmed) : /^(.+):(\d+|\*)$/.exec(trimmed)
  if (!matched) return { address: trimmed, port: null, bracketed }
  return {
    address: matched[1],
    port: matched[2] === '*' ? null : Number(matched[2]),
    bracketed,
  }
}

function toState(stateText: string, connected: boolean): ConnectionInfo['state'] {
  const upper = stateText.toUpperCase()
  if (upper === 'LISTEN') return 'listen'
  if (upper === 'ESTABLISHED') return 'established'
  if (upper === 'SYN_SENT' || upper === 'SYN_RCVD') return 'connecting'
  if (upper.startsWith('CLOSE') || upper === 'FIN_WAIT_1' || upper === 'FIN_WAIT_2' || upper === 'TIME_WAIT' || upper === 'LAST_ACK') return 'closing'
  return connected ? 'established' : 'other'
}

/* ------------------------------------------------------------------ */
/* 硬件                                                                 */
/* ------------------------------------------------------------------ */

export async function readHardware(): Promise<HardwareInfo> {
  const [profile, displays, memory, networks] = await Promise.all([
    run('system_profiler', ['SPHardwareDataType'], { timeoutMs: 5_000, maxBuffer: 4 * 1024 * 1024 }),
    run('system_profiler', ['SPDisplaysDataType'], { timeoutMs: 5_000, maxBuffer: 4 * 1024 * 1024 }),
    readMemoryHardware(),
    readNetworksHardware(),
  ])
  const hardwareText = profile.stdout
  const cpu: HardwareCpu = {
    name: profileLine(hardwareText, 'Chip'),
    physicalCount: await countPhysical(),
    performanceCores: await sysctlNumber('hw.perflevel0.physicalcpu'),
    efficiencyCores: await sysctlNumber('hw.perflevel1.physicalcpu'),
    baseClockGhz: null,
    logicalCount: await sysctlNumber('hw.ncpu'),
  }
  const gpus = parseDisplays(displays.stdout)
  return {
    model: profileLine(hardwareText, 'Model Name'),
    osName: 'macOS',
    osVersion: `${os.release()}`,
    cpu,
    memory,
    disks: await readDisksHardware(),
    networks,
    gpus,
  }
}

function profileLine(text: string, label: string): string | null {
  const matched = new RegExp(`^\\s*${label}: (.+)$`, 'm').exec(text)
  const value = matched?.[1]?.trim()
  return value || null
}

async function sysctlNumber(name: string): Promise<number | null> {
  const result = await run('sysctl', ['-n', name], { timeoutMs: 1_500 })
  return result.ok ? toNumber(result.stdout) : null
}

async function countPhysical(): Promise<number | null> {
  let total = 0
  for (const level of [0, 1, 2, 3]) {
    const value = await sysctlNumber(`hw.perflevel${level}.physicalcpu`)
    if (value != null) total += value
  }
  return total > 0 ? total : sysctlNumber('hw.physicalcpu')
}

function parseDisplays(text: string): HardwareGpu[] {
  return text.split(/(?=^\s*Chipset Model)/m).filter(block => /Chipset Model/.test(block)).map(block => ({
    name: profileLine(block, 'Chipset Model'),
    dedicatedTotalBytes: null,
    driverVersion: profileLine(block, 'Metal') ? `Metal ${profileLine(block, 'Metal')}` : null,
  }))
}

async function readMemoryHardware(): Promise<HardwareMemory> {
  const result = await run('system_profiler', ['SPMemoryDataType'], { timeoutMs: 5_000 })
  const text = result.stdout
  const speedText = profileLine(text, 'Memory') ?? ''
  return {
    totalBytes: os.totalmem(),
    formFactor: null,
    // 苹果芯片的内存焊在主板上，没有独立内存条
    speedMts: matchNumber(/(\d+)\s*MT\/s/i, speedText) ?? matchNumber(/(\d+)\s*MHz/i, speedText),
    slotsUsed: null,
    slotsTotal: null,
    type: '统一内存',
  }
}

async function readDisksHardware(): Promise<HardwareDisk[]> {
  const [list, apfs] = await Promise.all([
    run('diskutil', ['list', 'internal', 'physical'], { timeoutMs: 3_000 }),
    run('diskutil', ['apfs', 'list'], { timeoutMs: 3_000 }),
  ])
  const names = [...list.stdout.matchAll(/^\/dev\/(disk\d+)\s+\(internal, physical\):/gm)].map(matched => matched[1])
  if (!names.length) return []
  // 内置盘通常在同一个容器里，容量按容器算；读不到就留空，不拿别的数冒充
  const container = /Container Total Space:\s+([\d.]+)\s*([KMGTP])B/.exec(apfs.stdout)
  const totalBytes = container ? Number(container[1]) * 1000 ** (CONTAINER_UNITS.indexOf(container[2]) + 1) : null
  return names.map(name => ({ name: `disk ${name}`, kind: 'SSD', totalBytes, mount: '/' }))
}

const CONTAINER_UNITS = 'KMGTP'

async function readNetworksHardware(): Promise<HardwareNetwork[]> {
  const ports = await run('networksetup', ['-listallhardwareports'], { timeoutMs: 3_000 })
  const networks: HardwareNetwork[] = []
  for (const block of ports.stdout.split(/\n\s*\n/)) {
    const interfaceName = profileLine(block, 'Device')
    const kind = profileLine(block, 'Hardware Port')
    // 只收真正的网卡，跳过蓝牙、雷雳桥接和虚拟接口
    if (!interfaceName || !kind || !/^en\d+$/.test(interfaceName)) continue
    networks.push({
      name: kind,
      interfaceName,
      kind,
      linkSpeedMbps: null,
      ipv4: null,
      ipv6: null,
      macAddress: profileLine(block, 'Ethernet Address'),
    })
  }
  return networks
}

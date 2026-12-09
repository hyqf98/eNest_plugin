/**
 * Linux 采集实现：数据都在 /proc 和 /sys 里，直接读文件，快档一个子进程都不用起，是三个平台里最省资源的。
 * 这台开发机是 macOS，本文件未经真实 Linux 机器实测，交付时按「未实测」标注。
 * 读不到的项如实返回 null，并给出原因。
 */
import { readdir, readFile, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { markUnsupported, run, stdoutOf, toNumber } from './shared.ts'
import type {
  BatterySample,
  ConnectionInfo,
  CpuReading,
  CpuTimes,
  FastReading,
  GpuSample,
  HardwareInfo,
  MemorySample,
  PlatformCollector,
  RawProcess,
  ServiceInfo,
  StartupInfo,
  SystemCounts,
  Unsupported,
} from '../../src/shared/contracts.ts'

const CLOCK_TICKS = 100

export class LinuxCollector implements PlatformCollector {
  readonly platform = 'linux' as const
  /** Linux 能用 ss 配合管理员权限断开连接；实现放在下方 disconnect */
  readonly canDisconnect = true
  private hardwareCache: Awaited<ReturnType<PlatformCollector['readHardware']>> | null = null

  async readFast(): Promise<FastReading> {
    const unsupported: Unsupported[] = []
    const [cpu, memory, diskTotalBytes, networkTotalBytes, gpu, battery, counts] = await Promise.all([
      readCpu(unsupported),
      readMemory(),
      this.readDisk(unsupported),
      this.readNetwork(unsupported),
      readGpu(unsupported),
      readBattery(),
      readCounts(),
    ])
    return { cpu, memory, diskTotalBytes, networkTotalBytes, gpu, battery, counts, unsupported }
  }

  private async readDisk(unsupported: Unsupported[]): Promise<{ read: number; write: number } | null> {
    const text = await readText('/proc/diskstats')
    if (!text) {
      markUnsupported(unsupported, 'disk.rate', '读不到 /proc/diskstats')
      return null
    }
    let read = 0
    let write = 0
    for (const line of text.split('\n')) {
      const columns = line.trim().split(/\s+/)
      if (columns.length < 10) continue
      // 只统计整块盘，跳过分区（名字后面带数字的）和虚拟设备
      const name = columns[2]
      if (!name || /^(loop|ram|zram|dm-|md)/.test(name) || /\d$/.test(name)) continue
      // 第 6 列是读扇区数，第 10 列是写扇区数，扇区按 512 字节
      read += (Number(columns[5]) || 0) * 512
      write += (Number(columns[9]) || 0) * 512
    }
    return { read, write }
  }

  private async readNetwork(unsupported: Unsupported[]): Promise<{ received: number; sent: number } | null> {
    const text = await readText('/proc/net/dev')
    if (!text) {
      markUnsupported(unsupported, 'network.rate', '读不到 /proc/net/dev')
      return null
    }
    let received = 0
    let sent = 0
    for (const line of text.split('\n').slice(2)) {
      const [namePart, rest] = line.split(':')
      if (!rest) continue
      const name = namePart.trim()
      if (name === 'lo') continue
      const columns = rest.trim().split(/\s+/)
      received += Number(columns[0]) || 0
      sent += Number(columns[8]) || 0
    }
    return { received, sent }
  }

  async readProcesses(): Promise<RawProcess[]> {
    let names: string[]
    try {
      names = await readdir('/proc')
    } catch {
      return []
    }
    const processes: RawProcess[] = []
    for (const name of names) {
      if (!/^\d+$/.test(name)) continue
      const pid = Number(name)
      const [status, statText] = await Promise.all([readText(`/proc/${pid}/status`), readText(`/proc/${pid}/stat`)])
      if (!status || !statText) continue
      const parsed = parseProcStatus(status)
      const statFields = parseProcStat(statText)
      const cpuSeconds = ((statFields.utime + statFields.stime) / CLOCK_TICKS)
      processes.push({
        pid,
        parentPid: statFields.ppid || null,
        identity: `${statFields.startTicks} ${parsed.name}`,
        name: parsed.name,
        path: await readlink(`/proc/${pid}/exe`).catch(() => null),
        commandLine: (await readText(`/proc/${pid}/cmdline`))?.replace(/\0/g, ' ').trim() || null,
        user: parsed.uid != null ? String(parsed.uid) : null,
        cpuTimeSec: cpuSeconds,
        memoryBytes: parsed.rssBytes,
        diskReadBytes: await readIoField(pid, 'read_bytes'),
        diskWriteBytes: await readIoField(pid, 'write_bytes'),
        networkBytes: null,
        gpuPercent: null,
        threadCount: parsed.threads,
        handleCount: null,
        startTimeMs: null,
        // Linux 没有统一的「有窗口」标志，按有没有图形会话的常见进程名判断
        hasWindow: parsed.name === 'Xorg' || parsed.name === 'Xwayland',
        isOsComponent: false,
      })
    }
    return processes
  }

  async readProcess(pid: number): Promise<RawProcess | null> {
    const all = await this.readProcesses()
    return all.find(item => item.pid === pid) ?? null
  }

  async readServices(): Promise<ServiceInfo[]> {
    // systemctl 列服务，输出解析简单；没有 systemd 的系统上返回空
    const result = await run('systemctl', ['list-units', '--type=service', '--all', '--no-pager', '--no-legend', '--plain'], { timeoutMs: 5_000 })
    const text = stdoutOf(result)
    if (!text) return []
    return text.split('\n').filter(Boolean).map(line => {
      const columns = line.trim().split(/\s+/)
      const id = columns[0] ?? ''
      const active = columns[2] ?? ''
      const description = columns.slice(4).join(' ')
      return {
        id: id.replace(/\.service$/, ''),
        displayName: description || id,
        pid: null,
        state: (active === 'active' ? 'running' : active === 'failed' ? 'other' : 'stopped') as ServiceInfo['state'],
        startKind: 'other' as const,
        startKindLabel: null,
        description: description || null,
        needsElevation: true,
      }
    }).filter(item => item.id)
  }

  async readStartupItems(): Promise<StartupInfo[]> {
    // 开机启动项分布在多个目录，这里收最常见的两处
    const directories = [
      { path: '/etc/xdg/autostart', scope: '所有用户' },
      { path: join(process.env.HOME ?? '', '.config/autostart'), scope: '当前用户' },
    ]
    const items: StartupInfo[] = []
    for (const { path, scope } of directories) {
      let names: string[]
      try {
        names = (await readdir(path)).filter(name => name.endsWith('.desktop'))
      } catch {
        continue
      }
      for (const name of names) {
        const text = await readText(join(path, name))
        if (!text) continue
        items.push({
          id: `${scope}:${name}`,
          name: /^Name=(.+)$/m.exec(text)?.[1]?.trim() ?? name.replace(/\.desktop$/, ''),
          publisher: null,
          // 桌面的启动项用 Hidden=true 表示禁用
          enabled: !/^Hidden=true$/m.test(text),
          location: `启动应用（${scope}）`,
          locationKind: 'other',
          command: /^Exec=(.+)$/m.exec(text)?.[1]?.trim() ?? null,
          missing: false,
          needsElevation: scope === '所有用户',
        })
      }
    }
    return items
  }

  async readConnections(): Promise<ConnectionInfo[]> {
    const result = await run('ss', ['-tunap'], { timeoutMs: 5_000, maxBuffer: 8 * 1024 * 1024 })
    const text = stdoutOf(result)
    if (!text) return []
    const connections: ConnectionInfo[] = []
    for (const line of text.split('\n').slice(1)) {
      const columns = line.trim().split(/\s+/)
      if (columns.length < 5) continue
      const protocol = columns[0] === 'udp' ? 'UDP' : 'TCP'
      const local = splitEndpoint(columns[4])
      const remote = splitEndpoint(columns[5])
      if (!local) continue
      const pidMatch = /pid=(\d+)/.exec(columns.slice(6).join(' '))
      connections.push({
        pid: pidMatch ? Number(pidMatch[1]) : null,
        processName: /"([^"]+)"/.exec(columns.slice(6).join(' '))?.[1] ?? null,
        protocol,
        family: local.bracketed || local.address.includes(':') ? 6 : 4,
        localAddress: local.address,
        localPort: local.port,
        remoteAddress: remote?.address ?? null,
        remotePort: remote?.port ?? null,
        state: columns[1] === 'LISTEN' ? 'listen' : columns[1] === 'ESTAB' ? 'established' : 'other',
        token: `${columns[4]}|${columns[5]}`,
      })
    }
    return connections
  }

  async readHardware(): Promise<Awaited<ReturnType<PlatformCollector['readHardware']>>> {
    if (this.hardwareCache) return this.hardwareCache
    const [model, osRelease, cpuInfo, memInfo] = await Promise.all([
      readText('/sys/class/dmi/id/product_name'),
      readText('/etc/os-release'),
      readText('/proc/cpuinfo'),
      readText('/proc/meminfo'),
    ])
    const cpuName = /^model name\s*:\s*(.+)$/m.exec(cpuInfo ?? '')?.[1]?.trim() ?? null
    const physical = countPhysicalCores(cpuInfo ?? '')
    const logical = (cpuInfo ?? '').split('\n').filter(line => /^processor\s*:/.test(line)).length || null
    const memoryTotal = toNumber(/^MemTotal:\s+(\d+) kB/m.exec(memInfo ?? '')?.[1]) != null
      ? (toNumber(/^MemTotal:\s+(\d+) kB/m.exec(memInfo ?? '')?.[1]) as number) * 1024
      : null
    const hardware: HardwareInfo = {
      model: model?.trim() || null,
      osName: /^PRETTY_NAME="?(.+?)"?$/m.exec(osRelease ?? '')?.[1] ?? 'Linux',
      osVersion: osRelease ? (/^VERSION_ID="?(.+?)"?$/m.exec(osRelease)?.[1] ?? null) : null,
      cpu: {
        name: cpuName,
        physicalCount: physical,
        performanceCores: null,
        efficiencyCores: null,
        baseClockGhz: toNumber(/^cpu MHz\s*:\s*([\d.]+)$/m.exec(cpuInfo ?? '')?.[1]) != null
          ? (toNumber(/^cpu MHz\s*:\s*([\d.]+)$/m.exec(cpuInfo ?? '')?.[1]) as number) / 1000
          : null,
        logicalCount: logical,
      },
      memory: { totalBytes: memoryTotal, formFactor: null, speedMts: null, slotsUsed: null, slotsTotal: null, type: null },
      disks: await readDisks(),
      networks: await readNetworks(),
      gpus: await readGpus(),
    }
    this.hardwareCache = hardware
    return hardware
  }

  async isElevated(): Promise<boolean> {
    return process.getuid?.() === 0
  }

  async killProcess(pid: number, signal: 'TERM' | 'KILL' | 'INT'): Promise<void> {
    const number = signal === 'KILL' ? 9 : signal === 'INT' ? 2 : 15
    const result = await run('kill', [`-${number}`, String(pid)], { timeoutMs: 3_000 })
    if (!result.ok && /not permitted/i.test(result.stderr)) {
      await runElevated(`kill -${number} ${pid}`)
      return
    }
    if (!result.ok) throw new Error(result.stderr.trim() || '结束进程失败')
  }

  async serviceAction(id: string, action: 'start' | 'stop' | 'restart'): Promise<void> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:@\-]{0,200}$/.test(id)) throw new Error('服务名包含不支持的字符')
    await runElevated(`systemctl ${action} ${quoteShell(id)}`)
  }

  async setServiceStartKind(id: string, kind: 'auto' | 'manual' | 'disabled'): Promise<void> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:@\-]{0,200}$/.test(id)) throw new Error('服务名包含不支持的字符')
    const target = kind === 'auto' ? 'enable' : kind === 'manual' ? 'disable' : 'mask'
    await runElevated(`systemctl ${target} ${quoteShell(id)}`)
  }

  async setStartupEnabled(id: string, enabled: boolean): Promise<void> {
    // 桌面启动项的启用/禁用就是改 Hidden 字段
    const file = startupFile(id)
    const script = enabled
      ? `sed -i '/^Hidden=/d' ${quoteShell(file)}`
      : `grep -q '^Hidden=' ${quoteShell(file)} && sed -i 's/^Hidden=.*/Hidden=true/' ${quoteShell(file)} || echo 'Hidden=true' >> ${quoteShell(file)}`
    await runElevated(script)
  }

  async removeStartupItem(id: string): Promise<void> {
    await runElevated(`rm -f ${quoteShell(startupFile(id))}`)
  }

  async disconnect(token: string): Promise<void> {
    const [local, remote] = token.split('|')
    if (!local || !remote) throw new Error('连接标识无效')
    // ss -K 能按本地/远程地址对断开连接，需要管理员
    await runElevated(`ss -K dst ${quoteShell(remote)} src ${quoteShell(local)}`)
  }

  async findFileLocks(path: string): Promise<{ pid: number; name: string }[]> {
    const result = await run('lsof', ['-t', '--', path], { timeoutMs: 8_000 })
    const text = stdoutOf(result)
    if (!text) return []
    const pids = [...new Set(text.split('\n').map(Number).filter(value => Number.isInteger(value) && value > 0))]
    const locks: { pid: number; name: string }[] = []
    for (const pid of pids) {
      const comm = await readText(`/proc/${pid}/comm`)
      locks.push({ pid, name: comm?.trim() || `进程 ${pid}` })
    }
    return locks
  }
}

/* ------------------------------------------------------------------ */
/* 辅助函数                                                             */
/* ------------------------------------------------------------------ */

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

async function readIoField(pid: number, field: 'read_bytes' | 'write_bytes'): Promise<number | null> {
  const text = await readText(`/proc/${pid}/io`)
  if (!text) return null
  const value = new RegExp(`^${field}:\\s+(\\d+)$`, 'm').exec(text)?.[1]
  return value != null ? Number(value) : null
}

async function readCpu(unsupported: Unsupported[]): Promise<CpuReading | null> {
  const text = await readText('/proc/stat')
  if (!text) {
    markUnsupported(unsupported, 'cpu', '读不到 /proc/stat')
    return null
  }
  const lines = text.split('\n').filter(line => /^cpu\d*\s/.test(line))
  const total = parseStatLine(lines.find(line => line.startsWith('cpu ')))
  const perCore = lines.filter(line => !line.startsWith('cpu ')).map(line => parseStatLine(line))
  if (!total) return null
  return {
    total,
    perCore,
    info: {
      logicalCount: perCore.length || null,
      physicalCount: null,
      frequencyMhz: null,
      temperatureC: null,
      powerW: null,
    },
  }
}

function parseStatLine(line: string | undefined): CpuTimes {
  const parts = (line ?? '').trim().split(/\s+/).slice(1).map(Number)
  // user nice system idle iowait irq softirq steal
  const [user = 0, nice = 0, sys = 0, idle = 0, , irq = 0] = parts
  return { user, nice, sys, idle, irq }
}

async function readMemory(): Promise<MemorySample> {
  const text = await readText('/proc/meminfo')
  if (!text) return { totalBytes: null, usedBytes: null, cachedBytes: null, swapTotalBytes: null, swapUsedBytes: null }
  const kb = (label: string): number | null => {
    const matched = new RegExp(`^${label}:\\s+(\\d+) kB`, 'm').exec(text)
    return matched ? Number(matched[1]) * 1024 : null
  }
  const total = kb('MemTotal')
  const available = kb('MemAvailable')
  const cached = (kb('Cached') ?? 0) + (kb('Buffers') ?? 0)
  const swapTotal = kb('SwapTotal')
  const swapFree = kb('SwapFree')
  return {
    totalBytes: total,
    usedBytes: total != null && available != null ? Math.max(0, total - available) : null,
    cachedBytes: cached || null,
    swapTotalBytes: swapTotal,
    swapUsedBytes: swapTotal != null && swapFree != null ? Math.max(0, swapTotal - swapFree) : null,
  }
}

async function readGpu(unsupported: Unsupported[]): Promise<GpuSample> {
  // 集成显卡的利用率在 /sys/class/drm 的引擎时间统计里；独立显卡要看厂商驱动
  const empty: GpuSample = { percent: null, engines: null, dedicatedUsedBytes: null, dedicatedTotalBytes: null, temperatureC: null, powerW: null }
  try {
    const cards = (await readdir('/sys/class/drm')).filter(name => /^card\d+$/.test(name))
    if (!cards.length) {
      markUnsupported(unsupported, 'gpu', '没有找到显卡设备')
      return empty
    }
    const used = await readText(`/sys/class/drm/${cards[0]}/device/mem_info_vram_used`)
    const total = await readText(`/sys/class/drm/${cards[0]}/device/mem_info_vram_total`)
    markUnsupported(unsupported, 'gpu', 'Linux 上读显卡利用率需要厂商驱动')
    return {
      ...empty,
      dedicatedUsedBytes: toNumber(used?.trim()),
      dedicatedTotalBytes: toNumber(total?.trim()),
    }
  } catch {
    markUnsupported(unsupported, 'gpu', '没有找到显卡设备')
    return empty
  }
}

async function readBattery(): Promise<BatterySample> {
  try {
    const batteries = (await readdir('/sys/class/power_supply')).filter(name => name.startsWith('BAT'))
    if (!batteries.length) return { installed: false, percent: null, charging: null, cycleCount: null }
    const capacity = toNumber((await readText(`/sys/class/power_supply/${batteries[0]}/capacity`))?.trim())
    const status = (await readText(`/sys/class/power_supply/${batteries[0]}/status`))?.trim()
    const cycles = toNumber((await readText(`/sys/class/power_supply/${batteries[0]}/cycle_count`))?.trim())
    return { installed: true, percent: capacity, charging: status === 'Charging', cycleCount: cycles }
  } catch {
    return { installed: false, percent: null, charging: null, cycleCount: null }
  }
}

async function readCounts(): Promise<SystemCounts> {
  const [loadavg, uptimeText, processCount] = await Promise.all([
    readText('/proc/loadavg'),
    readText('/proc/uptime'),
    countProcesses(),
  ])
  void loadavg
  return {
    processCount,
    threadCount: null,
    handleCount: null,
    uptimeSec: toNumber(uptimeText?.split(' ')[0]),
  }
}

async function countProcesses(): Promise<number | null> {
  try {
    return (await readdir('/proc')).filter(name => /^\d+$/.test(name)).length
  } catch {
    return null
  }
}

interface ProcStatus { name: string; uid: number | null; rssBytes: number | null; threads: number | null }

function parseProcStatus(text: string): ProcStatus {
  const name = /^Name:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? ''
  const uid = toNumber(/^Uid:\s+(\d+)/m.exec(text)?.[1])
  const rss = toNumber(/^VmRSS:\s+(\d+) kB/m.exec(text)?.[1])
  const threads = toNumber(/^Threads:\s+(\d+)/m.exec(text)?.[1])
  return { name, uid, rssBytes: rss != null ? rss * 1024 : null, threads }
}

interface ProcStat { ppid: number; utime: number; stime: number; startTicks: number }

function parseProcStat(text: string): ProcStat {
  // 进程名在括号里可能带空格，从右括号后面开始切
  const closing = text.lastIndexOf(')')
  const fields = text.slice(closing + 2).trim().split(/\s+/)
  return {
    ppid: Number(fields[1]) || 0,
    utime: Number(fields[11]) || 0,
    stime: Number(fields[12]) || 0,
    startTicks: Number(fields[19]) || 0,
  }
}

function countPhysicalCores(cpuInfo: string): number | null {
  const pairs = new Set<string>()
  for (const block of cpuInfo.split(/\n\n/)) {
    const physical = /^physical id\s*:\s*(\d+)$/m.exec(block)?.[1]
    const core = /^core id\s*:\s*(\d+)$/m.exec(block)?.[1]
    if (physical != null && core != null) pairs.add(`${physical}:${core}`)
  }
  return pairs.size || null
}

function splitEndpoint(text: string): { address: string; port: number; bracketed: boolean } | null {
  if (!text) return null
  const bracketed = text.startsWith('[')
  const matched = bracketed ? /^\[(.+)\]:(\d+)$/.exec(text) : /^(.+):(\d+)$/.exec(text)
  if (!matched) return null
  return { address: matched[1], port: Number(matched[2]), bracketed }
}

function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** 用 pkexec 弹系统授权框执行一条命令，每次都要输密码 */
async function runElevated(command: string): Promise<void> {
  const result = await run('pkexec', ['sh', '-c', command], { timeoutMs: 300_000 })
  if (!result.ok) {
    const text = `${result.stderr}${result.stdout}`
    if (/dismissed|not authorized|取消/i.test(text)) throw new Error('用户取消了管理员授权')
    throw new Error(text.trim() || '管理员操作失败')
  }
}

function startupFile(id: string): string {
  const separator = id.indexOf(':')
  if (separator < 0) throw new Error('启动项标识无效')
  const scope = id.slice(0, separator)
  const name = id.slice(separator + 1)
  if (!/^[A-Za-z0-9][A-Za-z0-9._\- ]{0,200}\.desktop$/.test(name)) throw new Error('启动项名称无效')
  return scope === '当前用户' ? join(process.env.HOME ?? '', '.config/autostart', name) : join('/etc/xdg/autostart', name)
}

async function readDisks(): Promise<HardwareInfo['disks']> {
  const text = await readText('/proc/partitions')
  if (!text) return []
  const disks: HardwareInfo['disks'] = []
  for (const line of text.split('\n').slice(2)) {
    const columns = line.trim().split(/\s+/)
    if (columns.length < 4) continue
    const name = columns[3]
    // 只收整块盘，跳过分区
    if (!name || /\d$/.test(name) || /^(loop|ram|zram|dm-|md)/.test(name)) continue
    disks.push({ name: `/dev/${name}`, kind: null, totalBytes: (Number(columns[2]) || 0) * 1024, mount: null })
  }
  return disks
}

async function readNetworks(): Promise<HardwareInfo['networks']> {
  const interfaces = await readdir('/sys/class/net').catch(() => [])
  const networks: HardwareInfo['networks'] = []
  for (const name of interfaces) {
    if (name === 'lo') continue
    const [mac, speed, operstate] = await Promise.all([
      readText(`/sys/class/net/${name}/address`),
      readText(`/sys/class/net/${name}/speed`),
      readText(`/sys/class/net/${name}/operstate`),
    ])
    networks.push({
      name,
      interfaceName: name,
      kind: operstate?.trim() ?? null,
      linkSpeedMbps: toNumber(speed?.trim()),
      ipv4: null,
      ipv6: null,
      macAddress: mac?.trim() ?? null,
    })
  }
  return networks
}

async function readGpus(): Promise<HardwareInfo['gpus']> {
  const cards = (await readdir('/sys/class/drm').catch(() => [])).filter(name => /^card\d+$/.test(name))
  const gpus: HardwareInfo['gpus'] = []
  for (const card of cards) {
    const vendor = await readText(`/sys/class/drm/${card}/device/vendor`)
    const device = await readText(`/sys/class/drm/${card}/device/device`)
    gpus.push({
      name: vendor && device ? `${vendor.trim()}:${device.trim()}` : card,
      dedicatedTotalBytes: toNumber((await readText(`/sys/class/drm/${card}/device/mem_info_vram_total`))?.trim()),
      driverVersion: (await readText(`/sys/class/drm/${card}/device/uevent`))?.match(/^DRIVER=(.+)$/m)?.[1] ?? null,
    })
  }
  return gpus
}


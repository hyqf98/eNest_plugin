/**
 * 纯逻辑测试：格式化、量程选档、热度底色、进程分组。
 * 这些函数是界面显示的基础，数值错一处整页数字都不对。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 被测模块是 TypeScript，用 esbuild 转成 ESM 再导入
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const out = mkdtempSync(join(tmpdir(), 'sysguard-test-'))
await build({
  entryPoints: [new URL('../src/js/format.ts', import.meta.url).pathname, new URL('../src/js/processGroups.ts', import.meta.url).pathname],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outdir: out,
  logLevel: 'error',
})
const format = await import(pathToFileURL(join(out, 'format.js')).href)
const groups = await import(pathToFileURL(join(out, 'processGroups.js')).href)

test('formatBytes：按 1024 进制换算并保留合适的小数', () => {
  assert.equal(format.formatBytes(0), '0 B')
  assert.equal(format.formatBytes(1023), '1023 B')
  assert.equal(format.formatBytes(1024), '1.00 KB')
  assert.equal(format.formatBytes(1024 ** 2 * 1.5), '1.50 MB')
  assert.equal(format.formatBytes(1024 ** 3 * 12.3), '12.3 GB')
  assert.equal(format.formatBytes(null), '—')
  assert.equal(format.formatBytes(-1), '—')
})

test('formatBytes：千进制与位数选项', () => {
  assert.equal(format.formatBytes(1000, { kilo: true }), '1.00 KB')
  assert.equal(format.formatBytes(1536, { digits: 0 }), '2 KB')
})

test('formatRate：字节与比特两种单位', () => {
  assert.equal(format.formatRate(0), '0')
  assert.equal(format.formatRate(1024), '1.00 KB/s')
  assert.equal(format.formatRate(1024 ** 2 * 7.1), '7.10 MB/s')
  assert.equal(format.formatRate(null), '—')
  // 比特按 1000 进制
  assert.equal(format.formatRate(1e6 / 8, { bits: true }), '1.0 Mbps')
})

test('formatPercent / formatFrequency / formatUptime', () => {
  assert.equal(format.formatPercent(41.6, 0), '42%')
  assert.equal(format.formatPercent(null), '—')
  assert.equal(format.formatFrequency(3940), '3.94 GHz')
  assert.equal(format.formatFrequency(800), '800 MHz')
  assert.equal(format.formatUptime(5 * 86400 + 14 * 3600), '5 天 14 小时')
  assert.equal(format.formatUptime(90), '1 分钟')
})

test('rateCeiling：取第一个不小于峰值的档位', () => {
  const KIB = 1024
  const MIB = KIB * 1024
  const GIB = MIB * 1024
  // 磁盘：100/200/500 KB/s，之后 1/10/50/100/200/500 MB/s
  assert.equal(format.rateCeiling(0, 'disk'), 100 * KIB)
  assert.equal(format.rateCeiling(150 * KIB, 'disk'), 200 * KIB)
  assert.equal(format.rateCeiling(2 * MIB, 'disk'), 10 * MIB)
  assert.equal(format.rateCeiling(100 * MIB, 'disk'), 100 * MIB)
  // 网络：100/500 KB/s，之后 1/5/10/50/100/500 MB/s
  assert.equal(format.rateCeiling(2 * MIB, 'network'), 5 * MIB)
  assert.equal(format.rateCeiling(60 * MIB, 'network'), 100 * MIB)
  // 峰值无效时取最低档
  assert.equal(format.rateCeiling(null, 'disk'), 100 * KIB)
  assert.equal(format.rateCeiling(Number.NaN, 'disk'), 100 * KIB)
  // 超过 GB 级仍能给出不小于峰值的档
  const huge = format.rateCeiling(3 * GIB, 'disk')
  assert.ok(huge >= 3 * GIB)
})

test('heatAlpha：百分比、内存、速率三类阈值与封顶', () => {
  const MIB = 1024 ** 2
  const GIB = 1024 ** 3
  // 百分比：低于 1% 不着色，40% 封顶 0.34
  assert.equal(format.heatAlpha(0.5, 'percent'), 0)
  assert.equal(format.heatAlpha(20, 'percent'), 0.17)
  assert.equal(format.heatAlpha(40, 'percent'), 0.34)
  assert.equal(format.heatAlpha(100, 'percent'), 0.34)
  // 内存：低于 200 MB 不着色，2 GB 封顶
  assert.equal(format.heatAlpha(100 * MIB, 'memory'), 0)
  assert.equal(format.heatAlpha(1 * GIB, 'memory'), 0.17)
  assert.equal(format.heatAlpha(4 * GIB, 'memory'), 0.34)
  // 速率：低于 1 MB/s 不着色，按对数
  assert.equal(format.heatAlpha(0.5 * MIB, 'rate'), 0)
  assert.ok(format.heatAlpha(10 * MIB, 'rate') > 0)
  assert.equal(format.heatAlpha(null, 'percent'), 0)
})

const proc = (pid, name, path, opts = {}) => ({
  pid,
  parentPid: 1,
  identity: String(pid),
  name,
  path,
  commandLine: null,
  user: 'u',
  cpuPercent: opts.cpu ?? 1,
  memoryBytes: opts.mem ?? 100,
  diskReadBytesPerSec: null,
  diskWriteBytesPerSec: null,
  networkBytesPerSec: null,
  gpuPercent: null,
  threadCount: null,
  handleCount: null,
  startTimeMs: opts.start ?? 1000,
  hasWindow: opts.win ?? false,
  isOsComponent: opts.os ?? false,
})

test('分组：有窗口归应用、系统组件归系统、其余后台', () => {
  const list = [
    proc(1, 'launchd', '/sbin/launchd', { os: true }),
    proc(2, 'Editor', '/Applications/Editor.app/Editor', { win: true }),
    proc(3, 'helper', '/usr/local/bin/helper'),
  ]
  const result = groups.groupProcesses(list, { aggregate: false, sortKey: 'cpu', sortDir: 'desc', search: '', hideSystem: false })
  const kinds = Object.fromEntries(result.map(group => [group.kind, group.count]))
  assert.equal(kinds.app, 1)
  assert.equal(kinds.system, 1)
  assert.equal(kinds.background, 1)
})

test('聚合：同一应用的子进程跟随主进程归组', () => {
  const list = [
    proc(10, 'Code', '/Applications/Code.app/Contents/MacOS/Code', { win: true, cpu: 10 }),
    proc(11, 'Code Helper', '/Applications/Code.app/Contents/Frameworks/Helper.app/Helper', { cpu: 5 }),
    proc(12, 'Code Helper', '/Applications/Code.app/Contents/Frameworks/Helper.app/Helper', { cpu: 3 }),
  ]
  const result = groups.groupProcesses(list, { aggregate: true, sortKey: 'cpu', sortDir: 'desc', search: '', hideSystem: false })
  const app = result.find(group => group.kind === 'app')
  assert.ok(app)
  assert.equal(app.rows.length, 1)
  assert.equal(app.rows[0].members.length, 3)
  assert.equal(app.rows[0].cpuPercent, 18)
})

test('聚合：共享宿主不合并', () => {
  const list = [
    proc(20, 'node', '/usr/local/bin/node', { cpu: 2 }),
    proc(21, 'node', '/usr/local/bin/node', { cpu: 7 }),
  ]
  const result = groups.groupProcesses(list, { aggregate: true, sortKey: 'cpu', sortDir: 'desc', search: '', hideSystem: false })
  const background = result.find(group => group.kind === 'background')
  assert.ok(background)
  assert.equal(background.rows.length, 2)
})

test('搜索与隐藏系统进程', () => {
  const list = [
    proc(1, 'launchd', '/sbin/launchd', { os: true }),
    proc(2, 'Editor', '/Applications/Editor.app/Editor', { win: true }),
  ]
  const hidden = groups.groupProcesses(list, { aggregate: true, sortKey: 'cpu', sortDir: 'desc', search: '', hideSystem: true })
  assert.ok(hidden.every(group => !group.rows.some(row => row.name === 'launchd')))
  const searched = groups.groupProcesses(list, { aggregate: true, sortKey: 'cpu', sortDir: 'desc', search: 'edit', hideSystem: false })
  assert.equal(searched.reduce((n, group) => n + group.rows.length, 0), 1)
})

test('排序：按名称与按数值', () => {
  const list = [
    proc(1, 'Beta', '/a/Beta', { cpu: 5 }),
    proc(2, 'Alpha', '/a/Alpha', { cpu: 9 }),
  ]
  const byName = groups.groupProcesses(list, { aggregate: false, sortKey: 'name', sortDir: 'asc', search: '', hideSystem: false })
  assert.equal(byName[0].rows[0].name, 'Alpha')
  const byCpu = groups.groupProcesses(list, { aggregate: false, sortKey: 'cpu', sortDir: 'desc', search: '', hideSystem: false })
  assert.equal(byCpu[0].rows[0].name, 'Alpha')
})

test('totalsOf：汇总各行合计', () => {
  const list = [proc(1, 'A', '/a/A', { cpu: 3, mem: 100 }), proc(2, 'B', '/a/B', { cpu: 4, mem: 200 })]
  const result = groups.groupProcesses(list, { aggregate: false, sortKey: 'cpu', sortDir: 'desc', search: '', hideSystem: false })
  const totals = groups.totalsOf(result)
  assert.equal(totals.count, 2)
  assert.equal(totals.cpu, 7)
  assert.equal(totals.memory, 300)
})

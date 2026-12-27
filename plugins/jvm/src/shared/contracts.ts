/** 页面与独立后端的私有协议。时间为毫秒时间戳，容量为字节，缺少的指标保留空值。 */
export interface Profile {
  id: string
  name: string
  host: string
  port: number
  username: string
  group: string
  note: string
  key: boolean
  secretRef?: string
}
export interface Target {
  id: string
  source: string
  name: string
  pid: number
  container?: string
  owner?: string
  version?: string
  started?: string
}
export interface Discovery {
  targets: Target[]
  notes: string[]
}
export interface Frame {
  at: number
  cpu?: number
  heap?: number
  max?: number
  committed?: number
  nonHeap?: number
  direct?: number
  mapped?: number
  rss?: number
  classes?: number
  unloaded?: number
  compile?: number
  threads?: number
  blocked?: number
  waiting?: number
  depth?: number
  runnable?: number
  gcCount?: number
  gcMs?: number
  allocation?: number
  uptime?: number
  pools?: { name: string; used: number; max: number; committed: number }[]
  containerUsed?: number
  throttled?: number
}
export interface Environment {
  version?: string
  started?: number
  vm?: string
  os?: string
  cores?: number
  nativeMemory?: string
  loaderStats?: string
  collectors?: string[]
  args?: string[]
  flags?: Record<string, string>
  recording?: boolean
  limit?: number
  quota?: string
  note?: string
}
export interface Thread {
  id: string
  name: string
  state: string
  frames: string[]
  locks: string[]
  wait?: string
  owner?: string
  dead?: boolean
  cpu?: number
  waited?: number
  blocked?: number
  allocated?: number
}
export interface Dump {
  at: number
  name?: string
  threads: Thread[]
  total: number
}
export interface Histogram {
  name: string
  count: number
  bytes: number
}
export interface HeapObject {
  id: string
  name: string
  bytes: number
  length?: number
  retained?: number
  path?: string[]
  dominator?: string
  children?: string[]
}
export interface Heap {
  at: number
  rows: Histogram[]
  objects?: HeapObject[]
  count: number
  bytes: number
  classes?: number
  roots?: number
  reachable?: number
  note?: string
}
export interface EventRow {
  at: number
  kind: 'cpu' | 'alloc' | 'io' | 'lock' | 'gc' | 'pause' | 'loader' | 'pin'
  name: string
  ms?: number
  bytes?: number
  count?: number
  before?: number
  after?: number
  thread?: string
  stack?: string[]
}
export interface Analysis {
  env?: Environment
  frames?: Frame[]
  events?: EventRow[]
  dumps?: Dump[]
  heap?: Heap
  note?: string
  from?: number
  to?: number
}
export interface Session extends Analysis {
  id: string
  target: Target
  mode: 'live' | 'basic' | 'file'
}
export interface Span {
  from: number
  to: number
}
export type JobType = 'import' | 'threads' | 'histogram' | 'replay' | 'record' | 'native' | 'loaders'
export interface Job {
  id: string
  session: string
  type: JobType
  label: string
  started: number
  seconds?: number
}
export type JobUpdate = Job & { result?: Analysis; error?: string; done?: boolean; cancelled?: boolean }
export interface Sample {
  session: string
  frame?: Frame
  events?: EventRow[]
  error?: string
  stopped?: boolean
}
export const intervals = [1, 2, 5, 10, 30, 60]
export const limits = { history: 3600000, frames: 3601, events: 14000, dumps: 12, maxSeconds: 600 }

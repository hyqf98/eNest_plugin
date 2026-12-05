import type { SshRemotePlatform } from './contracts'

export type SystemCounters = {
  ts: number
  cpu?: number[]
  net: Map<string, [number, number]>
  sectorsRead?: number
  sectorsWritten?: number
  cores?: number[][]
}

export const platforms = new Map<string, Promise<SshRemotePlatform>>()
export const counters = new Map<string, SystemCounters>()

/** Session cleanup must not import command execution or the public session facade. */
export function releaseSystemState(sessionId: string): void {
  platforms.delete(sessionId)
  counters.delete(sessionId)
}

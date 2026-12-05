import type { SshMetricsSample } from './contracts'
import { emitToPlugin, requireOwnedSshSession, requireSession, stopMetrics, type SshSession } from './sessionCore'
import { systemSnapshot } from './sshSystem'

// Metrics are detected and sampled on the remote platform; counters are session-local.
async function sampleOnce(session: SshSession): Promise<SshMetricsSample> {
  try {
    const sample = await systemSnapshot(session.pluginId, session.sessionId)
    session.lastSample = sample
    return sample
  } catch (error) {
    const sample = { ts: Date.now(), error: (error as Error).message }
    session.lastSample = sample
    return sample
  }
}

export function sshMetricsStart(
  pluginId: string,
  sessionId: string,
  intervalMs?: number
): { ok: boolean; intervalMs: number } {
  const s = requireSession(sessionId)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  stopMetrics(sessionId)
  const ms = Math.max(2000, Math.min(60_000, Math.round(Number(intervalMs) || 5000)))
  s.metricsIntervalMs = ms
  let sampling = false
  const tick = async () => {
    if (s.status !== 'connected' || sampling) return
    sampling = true
    try {
      const sample = await sampleOnce(s)
      if (s.status === 'connected') emitToPlugin(pluginId, { type: 'ssh.metrics', sessionId, sample })
    } finally { sampling = false }
  }
  void tick()
  s.metricsTimer = setInterval(() => void tick(), ms)
  return { ok: true, intervalMs: ms }
}

export function sshMetricsStop(pluginId: string, sessionId: string): boolean {
  requireOwnedSshSession(pluginId, sessionId)
  stopMetrics(sessionId)
  return true
}

export function sshMetricsLatest(pluginId: string, sessionId: string): SshMetricsSample | null {
  const s = requireSession(sessionId)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  return s.lastSample ?? null
}

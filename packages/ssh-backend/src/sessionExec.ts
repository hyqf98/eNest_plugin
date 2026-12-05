/**
 * sessionExec — SSH 命令执行
 */
import { StringDecoder } from 'node:string_decoder'
import type { ClientChannel } from 'ssh2'
import type { SshExecInput, SshExecResult } from './contracts'
import { isSessionCurrent, requireSession } from './sessionCore'

export async function sshExec(pluginId: string, input: SshExecInput): Promise<SshExecResult> {
  const s = requireSession(input.sessionId)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  const command = String(input.command ?? '')
  if (!command) throw new Error('command required')
  const timeoutMs = Math.max(100, Math.min(600_000, input.timeoutMs && input.timeoutMs > 0 ? input.timeoutMs : 30_000))
  const started = Date.now()
  return new Promise<SshExecResult>((resolve, reject) => {
    let stream: ClientChannel | undefined, settled = false, bytes = 0
    let stdout = '', stderr = ''
    const outDecoder = new StringDecoder('utf8'), errDecoder = new StringDecoder('utf8')
    const finish = (error?: Error, code?: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      s.controller.signal.removeEventListener('abort', aborted)
      if (error) {
        try { stream?.signal('TERM') } catch { /* remote signal unsupported */ }
        try { stream?.close() } catch { /* disconnected */ }
        try { stream?.destroy() } catch { /* disconnected */ }
        reject(error)
      } else resolve({ stdout: stdout + outDecoder.end(), stderr: stderr + errDecoder.end(), exitCode: code ?? null, durationMs: Date.now() - started })
    }
    const aborted = () => finish(new Error('SSH session is closing'))
    const timer = setTimeout(() => finish(new Error(`ssh exec timeout after ${timeoutMs}ms`)), timeoutMs)
    s.controller.signal.addEventListener('abort', aborted, { once: true })
    try { s.client.exec(command, (err, channel) => {
      if (err) return finish(err)
      if (settled || !isSessionCurrent(s)) { channel.destroy(); return aborted() }
      stream = channel
      const retain = (data: Buffer, output: 'stdout' | 'stderr'): void => {
        if (settled) return
        bytes += data.length
        if (bytes > 8 * 1024 * 1024) return finish(new Error('SSH exec output exceeds 8 MiB; use a file transfer for large output'))
        if (output === 'stdout') stdout += outDecoder.write(data)
        else stderr += errDecoder.write(data)
      }
      channel.on('data', (d: Buffer) => {
        retain(d, 'stdout')
      })
      channel.stderr.on('data', (d: Buffer) => {
        retain(d, 'stderr')
      })
      channel.once('error', (error: Error) => finish(error))
      channel.stderr.once('error', (error: Error) => finish(error))
      channel.once('close', (code: number | null) => finish(undefined, code))
    }) } catch (error) { finish(error as Error) }
  })
}

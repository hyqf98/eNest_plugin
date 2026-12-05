import { spawn } from 'node:child_process'
import type { DriverProcessRuntime } from '@backend/drivers'
import type { QueryResult } from '@backend/contracts/ssh-db'
import source from './sqlite.worker.cjs' with { type: 'text' }

export class SqliteConnection {
  readonly ready: Promise<void>
  readonly exited: Promise<void>
  private readonly child: ReturnType<typeof spawn>
  private failure?: Error
  private stopTimer?: ReturnType<typeof setTimeout>
  private sequence = 0
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

  constructor(path: string, readOnly: boolean, runtime: DriverProcessRuntime) {
    const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' }
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
    const child = this.child = spawn(runtime.appExecPath, ['--max-old-space-size=128', '--eval', source], {
      env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced', windowsHide: true
    })
    this.exited = new Promise(resolve => {
      const finish = () => {
        if (this.stopTimer) clearTimeout(this.stopTimer)
        child.removeListener('exit', finish)
        child.removeListener('close', finish)
        if (!this.failure) this.failure = new Error('SQLite connection closed; reconnect to continue')
        for (const pending of this.pending.values()) pending.reject(this.failure)
        this.pending.clear()
        resolve()
      }
      child.once('exit', finish)
      child.once('close', finish)
    })
    child.on('error', error => { void this.close(error) })
    child.once('disconnect', () => { void this.close() })
    child.on('message', (message: { id: number; error?: string; result?: QueryResult }) => {
      const pending = this.pending.get(message?.id)
      if (!pending || this.failure) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error)); else pending.resolve(message.result)
    })
    const spawned = new Promise<number>((resolve, reject) => {
      child.once('spawn', () => resolve(child.pid!))
      child.once('error', reject)
    })
    this.ready = spawned.then(async pid => {
      const tracking = runtime.trackProcess(pid)
      void Promise.allSettled([this.exited, tracking]).then(() => runtime.untrackProcess(pid)).catch(() => {})
      await tracking
      await this.request({ type: 'open', path, readOnly })
    })
  }

  private request<T>(message: Record<string, unknown>): Promise<T> {
    if (this.failure) return Promise.reject(this.failure)
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as T), reject })
      try { this.child.send({ ...message, id }, error => { if (error) void this.close(error) }) }
      catch (error) { void this.close(error as Error) }
    })
  }

  async execute(sql: string, params?: unknown[] | Record<string, unknown>, maxRows = 1000): Promise<QueryResult> {
    await this.ready
    return this.request({ type: 'execute', sql, params, maxRows })
  }

  close(error?: Error): Promise<void> {
    if (this.failure) return this.exited
    this.failure = error ?? new Error('SQLite connection closed; reconnect to continue')
    const kill = () => this.child.kill('SIGKILL')
    if (error || this.pending.size || !this.child.connected) kill()
    else {
      this.stopTimer = setTimeout(kill, 75).unref()
      try { this.child.send({ type: 'close' }, sendError => { if (sendError) kill() }) }
      catch { kill() }
    }
    return this.exited
  }
}

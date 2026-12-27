/** 本机与远程共用逐行传输。临时目录由目标账号创建，外层进程和采集器各自负责失联清理。 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { Environment, Analysis } from '../src/shared/contracts'
import { javaTool, open, run, type Pipe, type Route } from './channel'
import { check, type Candidate } from './discover'

const archive = join(__dirname, 'insight.jar')
const jvm = ['-Xms8m', '-XX:+UseSerialGC', '-Dfile.encoding=UTF-8']
const remote = [
  'set -eu',
  'umask 077',
  'dir=$(mktemp -d /tmp/enest-jvm.XXXXXXXXXX)',
  'cleanup() { rm -f "$dir/insight.jar" "$dir"/insight-*.jfr; rmdir "$dir"; }',
  'trap cleanup EXIT',
  'trap "exit 1" HUP TERM INT',
  // dd 按字节读取包，后续标准输入继续供长连接使用。
  'dd bs=1 count="$1" of="$dir/insight.jar" 2>/dev/null',
  'java -Xms8m -Xmx144m -XX:+UseSerialGC -Dfile.encoding=UTF-8 -Djava.io.tmpdir="$dir" -jar "$dir/insight.jar" "$2"',
].join('\n')

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}
export class Collector {
  private decoder = new StringDecoder('utf8')
  private buffer = ''
  private pending?: Pending
  private timer?: ReturnType<typeof setInterval>
  private closed = false
  private queue: Promise<unknown> = Promise.resolve()
  private constructor(
    private pipe: Pipe,
    progress: (label: string) => void,
  ) {
    pipe.errors.resume()
    pipe.output.on('data', (chunk: Buffer) => {
      this.buffer += this.decoder.write(chunk)
      if (this.buffer.length > 6500000) {
        this.fail('结果超出传输上限，请减小分析范围。')
        return
      }
      let nl: number
      while ((nl = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, nl)
        this.buffer = this.buffer.slice(nl + 1)
        if (!line.startsWith('{')) continue
        try {
          const message = JSON.parse(line)
          if (message.progress) {
            progress(String(message.progress).slice(0, 200))
            continue
          }
          const pending = this.pending
          if (!pending) continue
          this.pending = undefined
          clearTimeout(pending.timer)
          if (message.error) pending.reject(new Error(String(message.error).slice(0, 360)))
          else pending.resolve(message.data)
        } catch {
          this.fail('采集程序返回的数据无法解析，请检查 Java 版本。')
        }
      }
    })
    void pipe.closed.then(() => this.fail('采集程序已退出，请检查 Java 11 以上的开发工具及进程权限。'))
  }
  private fail(message: string) {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending.reject(new Error(message))
      this.pending = undefined
    }
    this.pipe.close()
  }
  private read<T>(timeout: number, command?: string): Promise<T> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('采集已断开，请重新连接。'))
      this.pending = {
        resolve: (value) => resolve(value as T),
        reject,
        timer: setTimeout(() => this.fail('采集超时，请检查目标服务。'), timeout),
      }
      if (command) this.pipe.input.write(command + '\n')
    })
  }
  request<T>(command: string, timeout = 20000) {
    const result = this.queue.then(() => this.read<T>(timeout, command))
    this.queue = result.catch(() => {})
    return result
  }
  async close() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending.reject(new Error('采集已结束。'))
      this.pending = undefined
    }
    if (!this.pipe.input.writableEnded) this.pipe.input.end('quit\n')
    const timeout = setTimeout(() => this.pipe.close(), 650)
    await this.pipe.closed
    clearTimeout(timeout)
  }
  static async attach(candidate: Candidate) {
    const { route, target } = candidate
    const transfer = !!route.client || !!route.container
    if (transfer) {
      const agreed = await route.host('dialog.confirm', {
        title: '开始深入分析',
        message: '在 ' + (target.container || '服务器') + ' 临时运行 Java 采集程序？',
        detail:
          target.name +
          ' · 进程 ' +
          target.pid +
          '。采集内存、线程和回收指标，结束后清理临时文件。取消后使用基础监控。',
      })
      if (!agreed) return undefined
    }
    await check(candidate)
    const bytes = transfer ? await readFile(archive) : undefined
    const pid = String(target.pid)
    const pipe = await open(
      route,
      bytes
        ? ['sh', '-c', remote, 'insight', String(bytes.length), pid]
        : [javaTool('java'), ...jvm, '-Xmx144m', '-jar', archive, pid],
    )
    const collector = new Collector(pipe, () => {})
    const ready = collector.read<Environment>(23000)
    if (bytes) pipe.input.write(bytes)
    try {
      const env = await ready
      await check(candidate)
      collector.timer = setInterval(() => {
        if (!pipe.input.writableEnded) pipe.input.write('ping\n')
      }, 15000)
      return { collector, env }
    } catch (error) {
      await collector.close()
      throw error
    }
  }
  static async file(route: Route, path: string, progress: (label: string) => void) {
    const pipe = await open(route, [javaTool('java'), ...jvm, '-Xmx512m', '-jar', archive, 'file', path])
    const collector = new Collector(pipe, progress)
    try {
      return await collector.read<Analysis>(15 * 60 * 1000)
    } finally {
      await collector.close()
    }
  }
}

export async function basicDiagnostic(candidate: Candidate, kind: 'threads' | 'histogram') {
  await check(candidate)
  const { route, target } = candidate
  const tool = route.client || route.container ? 'jcmd' : javaTool('jcmd')
  const args = kind === 'threads' ? ['Thread.print', '-l'] : ['GC.class_histogram', '-all']
  return run(route, [tool, String(target.pid), ...args], 60000)
}

/** 所有本机子进程登记给当前实例。远程命令仅在后端拼装，页面只能引用发现阶段签发的目标。 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, delimiter } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { Client } from 'ssh2'
import { hostCall } from '@enest/ssh-backend/transport'

export type Host = <T>(method: string, params?: Record<string, unknown>) => Promise<T>
export function hostFor(owner: string): Host {
  return (method, params) => hostCall(owner, method, params)
}
export interface Route {
  host: Host
  client?: Client
  signal: AbortSignal
  container?: string
  user?: string
}
export interface Pipe {
  input: Writable
  output: Readable
  errors: Readable
  closed: Promise<number>
  close(): void
}

const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const roots = [
  process.env.JAVA_HOME,
  process.env.JDK_HOME,
  join(homedir(), '.sdkman', 'candidates', 'java', 'current'),
  '/usr/lib/jvm/default-java',
]
// 从访达启动的宿主可能没有登录终端的 PATH，macOS 的 /usr/bin/java 也可能只是系统占位程序。
if (mac) {
  for (const folder of [join(homedir(), 'Library/Java/JavaVirtualMachines'), '/Library/Java/JavaVirtualMachines']) {
    try {
      const homes = readdirSync(folder).map((name) => join(folder, name, 'Contents/Home'))
      const jdks = homes.filter((home) => existsSync(join(home, 'jmods/jdk.attach.jmod')))
      roots.push(...jdks.sort((a, b) => b.localeCompare(a, undefined, { numeric: true })))
    } catch {
      /* 未安装用户级或全局开发工具 */
    }
  }
}
const paths = [...roots.filter(Boolean).map((p) => join(p!, 'bin')), process.env.PATH || '']
if (mac) paths.push('/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.kiri/bin'))
const env = { ...process.env, PATH: paths.join(delimiter), LC_ALL: 'C' }
export function javaTool(tool: string) {
  const file = tool + (windows ? '.exe' : '')
  for (const path of paths.flatMap((value) => value.split(delimiter))) {
    if (path && existsSync(join(path, file))) return join(path, file)
  }
  return file
}

function quote(arg: string) {
  return "'" + arg.replaceAll("'", "'\\''") + "'"
}
function dockerArgs(route: Route, args: string[]) {
  if (!route.container) return args
  const user = route.user ? ['--user', route.user] : []
  return ['docker', 'exec', '-i', ...user, '--env', 'ENEST_INSIGHT_CONTAINER=1', route.container, ...args]
}

export async function open(route: Route, command: string[]): Promise<Pipe> {
  const { signal, host, client } = route
  signal.throwIfAborted()
  const args = dockerArgs(route, command)
  if (client) {
    return new Promise((resolve, reject) => {
      let cancelled = false
      const fail = () => {
        cancelled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', fail)
        reject(new Error('远程通道超时或已关闭，请重新连接。'))
      }
      const timer = setTimeout(fail, 12000)
      signal.addEventListener('abort', fail, { once: true })
      client.exec(args.map(quote).join(' '), (error, ch) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', fail)
        if (error) return reject(error)
        if (cancelled || signal.aborted) {
          ch.close()
          return fail()
        }
        const close = () => {
          if (!ch.writableEnded) ch.end()
          ch.close()
          ch.destroy()
        }
        signal.addEventListener('abort', close, { once: true })
        const closed = new Promise<number>((done) => {
          ch.once('close', (code: number) => {
            signal.removeEventListener('abort', close)
            done(code ?? -1)
          })
          ch.on('error', () => done(-1))
          ch.stderr.on('error', () => done(-1))
        })
        resolve({ input: ch, output: ch, errors: ch.stderr, closed, close })
      })
    })
  }
  const child = spawn(args[0], args.slice(1), { env, windowsHide: true, stdio: 'pipe' })
  const close = () => {
    if (child.exitCode != null || child.signalCode != null) return
    child.kill()
    setTimeout(() => {
      if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL')
    }, 800).unref()
  }
  signal.addEventListener('abort', close, { once: true })
  child.stdin.on('error', () => close())
  let spawnFailure: Error | undefined
  const closed = new Promise<number>((done) => {
    child.on('error', (e) => {
      spawnFailure = e
    })
    child.once('close', (code) => {
      signal.removeEventListener('abort', close)
      done(code ?? -1)
    })
  })
  const pid = child.pid
  if (!pid) {
    await closed
    throw spawnFailure || new Error('本机工具启动失败。')
  }
  const tracked = host('process.track', { pid }).catch(() => {
    // 极短的枚举命令可能先于登记退出。只中止仍存活且未获登记的子进程。
    if (child.exitCode == null && child.signalCode == null) close()
  })
  void closed.then(async () => {
    await tracked
    await host('process.untrack', { pid }).catch(() => {})
  })
  return { input: child.stdin, output: child.stdout, errors: child.stderr, closed, close }
}

export async function run(route: Route, args: string[], timeout = 10000, input?: Buffer): Promise<string> {
  const pipe = await open(route, args)
  const chunks: Buffer[] = []
  let size = 0,
    error = '',
    timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    pipe.close()
  }, timeout)
  pipe.output.on('data', (chunk: Buffer) => {
    size += chunk.length
    if (size > 16 * 1024 * 1024) pipe.close()
    else chunks.push(chunk)
  })
  pipe.errors.on('data', (data) => {
    if (error.length < 1024) error += String(data)
  })
  pipe.input.end(input)
  const status = await pipe.closed
  clearTimeout(timer)
  route.signal.throwIfAborted()
  if (timedOut) throw new Error('采集超时，请检查连接或加长刷新间隔。')
  if (size > 16 * 1024 * 1024) throw new Error('输出超出 16 MB，请导入诊断文件分析。')
  if (status !== 0) throw new Error(error.trim().slice(0, 240) || '命令不可用，请检查 Java 工具和账号权限。')
  return Buffer.concat(chunks).toString('utf8')
}

export function link(parent: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (parent.aborted) abort()
  else parent.addEventListener('abort', abort, { once: true })
  controller.signal.addEventListener('abort', () => parent.removeEventListener('abort', abort), { once: true })
  return controller
}

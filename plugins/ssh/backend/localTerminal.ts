import { spawn } from 'node:child_process'
import { chmodSync, lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { userInfo, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type { Writable } from 'node:stream'
import type { SshWorkerExtensionContext } from '@enest/ssh-backend/runtime'
import { bashStartup, promptToken, zshStartup } from '@enest/ssh-backend/shell-startup'
import { workspaceFile } from './workspaceFile'

const dimension = (value: number, fallback: number) => Math.min(1000, Math.max(1, Math.round(value) || fallback))
export function localTerminals(context: SshWorkerExtensionContext) {
  const sessions = new Map<string, { write(data: string): void; resize(cols: number, rows: number): void; close(): void }>()
  const requireLocal = (id: string) => { const session = sessions.get(id); if (!session || !context.scope.isCurrent()) throw Error('本机终端已经关闭'); return session }
  return { methods: {
    'local.open': async (_owner: string, id: string, token: string, cols: number, rows: number) => {
      if (process.platform !== 'darwin' || !/^local:[a-f0-9-]{36}$/.test(id) || sessions.has(id) || sessions.size >= 16) throw Error('无法创建本机 Mac 终端（最多 16 个）')
      promptToken(token)
      const helper = resolve(__dirname, '../runtime/macos/local-pty'), root = realpathSync(resolve(__dirname, '..'))
      if (realpathSync(helper) !== join(root, 'runtime/macos/local-pty') || !lstatSync(helper).isFile()) throw Error('本机终端组件无效，请重新构建 SSH 插件')
      if (!(lstatSync(helper).mode & 0o100)) chmodSync(helper, 0o755)
      const account = userInfo(), shell = account.shell || '/bin/zsh', name = basename(shell)
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: account.homedir, USER: account.username, LOGNAME: account.username, SHELL: shell, TERM: 'xterm-256color' }
      // 本机登录终端独立于启动宿主的 npm 脚本。继承 npm_config_prefix 会阻止 nvm 选择 Node 版本。
      for (const key of Object.keys(env)) {
        if (/^(ENEST_|ELECTRON_|NODE_OPTIONS$|NODE_CHANNEL_FD$|npm_|INIT_CWD$)/i.test(key)) delete env[key]
      }
      let startup = ''
      if (name === 'zsh') {
        startup = mkdtempSync(join(tmpdir(), 'enest-ssh-'))
        try { writeFileSync(join(startup, '.zshenv'), zshStartup(token), { mode: 0o600 }) } catch (error) { rmSync(startup, { recursive: true, force: true }); throw error }
        env.ENEST_ZDOT_SET = env.ZDOTDIR == null ? '' : '1'; env.ENEST_ZDOT = env.ZDOTDIR || ''; env.ZDOTDIR = startup
      } else if (name === 'bash') env.PROMPT_COMMAND = [env.PROMPT_COMMAND,bashStartup(token)].filter(Boolean).join('; ')
      const child = spawn(helper, [shell, String(dimension(cols, 80)), String(dimension(rows, 24))], { cwd: account.homedir, env, stdio: ['pipe','pipe','pipe','pipe'] })
      const input = child.stdin!, control = child.stdio[3] as Writable, release = context.scope.acquireActivity('本机 Mac 终端')
      const session = {
        write(data: string) { if (typeof data !== 'string' || Buffer.byteLength(data) + input.writableLength > 512 * 1024) throw Error('终端输入过长'); input.write(data) },
        resize(cols: number, rows: number) { const size = Buffer.alloc(4); size.writeUInt16BE(dimension(cols, 80)); size.writeUInt16BE(dimension(rows, 24), 2); control.write(size) },
        close() { sessions.delete(id); input.end(); control.end(); child.kill('SIGTERM'); if (startup) rmSync(startup, { recursive: true, force: true }) },
      }
      sessions.set(id, session)
      const failure = (error: Error) => { if (sessions.get(id) === session) context.emit('ssh.error', { sessionId: id, message: error.message }) }
      input.on('error', failure); control.on('error', failure); child.on('error', failure)
      child.stdout!.setEncoding('utf8').on('data', data => { if (sessions.get(id) === session) context.emit('ssh.data', { sessionId: id, data }) })
      child.stderr!.resume()
      child.once('close', code => { if (sessions.get(id) === session) { sessions.delete(id); context.emit('ssh.exit', { sessionId: id, code }) } release(); if (startup) rmSync(startup, { recursive: true, force: true }) })
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
      requireLocal(id)
      return { target: { os: 'macos', shell: ['zsh','bash'].includes(name) ? name : 'other' } }
    },
    'local.write': (_owner: string, id: string, data: string) => { requireLocal(id).write(data); return true },
    'local.file': (_owner: string, id: string, request: Parameters<typeof workspaceFile>[2]) => { const session = requireLocal(id); return workspaceFile(context,() => { if (requireLocal(id) !== session) throw Error('本机终端已更换') },request) },
    'local.resize': (_owner: string, id: string, cols: number, rows: number) => { requireLocal(id).resize(cols, rows); return true },
    'local.close': (_owner: string, id: string) => { sessions.get(id)?.close(); return true },
  }, dispose() { for (const session of sessions.values()) session.close() } }
}

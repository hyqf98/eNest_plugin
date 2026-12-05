/**
 * mcp/system.js — MCP 服务器系统工具：system / process.signal / service.action / docker.action / tunnel.*
 *
 * 全部走 host.ssh.workbench 复合通道。破坏性操作（process.signal、service.action、
 * docker start|stop|restart）必须 confirmed:true；隧道仅绑定回环地址，由后端保证，这里只透传参数。
 */
import { LIST_CAP, capList, capText, ensureSession, ok, requireConfirmed, str, workbench, wrap } from './shared.js'

const SYSTEM_ACTIONS = ['snapshot', 'processes', 'ports', 'services', 'docker']
const SERVICE_OPS = ['start', 'stop', 'restart']
const DOCKER_OPS = ['start', 'stop', 'restart', 'logs', 'inspect']

/** @param {Window} global 读取 global.SshApi */
export function systemHandlers(global) {
  const api = global.SshApi
  return {
    system: wrap(async (args) => {
      const sessionId = ensureSession(args)
      const action = str(args.action, 32)
      if (!SYSTEM_ACTIONS.includes(action)) {
        throw new Error('action 必须是 snapshot/processes/ports/services/docker')
      }
      const data = await workbench(api, 'system.' + action, { sessionId })
      const capped = capList(data)
      return ok('system.' + action + ' · ' + capped.items.length + ' 项' + (capped.truncated ? '（超出 ' + LIST_CAP + ' 条已截断）' : ' · 完成'), {
        sessionId, action, data: capped.items, truncated: capped.truncated,
      })
    }),

    'process.signal': wrap(async (args) => {
      const sessionId = ensureSession(args)
      requireConfirmed(args, '结束进程 PID ' + args.pid)
      const pid = Number(args.pid)
      const startTime = str(args.startTime, 64)
      if (!Number.isInteger(pid) || pid <= 1 || !startTime) throw new Error('需要有效的 pid（>1）与进程列表返回的 startTime')
      const signal = args.signal === 'KILL' ? 'KILL' : 'TERM'
      await workbench(api, 'process.signal', { sessionId, pid, startTime, signal, confirmed: true })
      return ok('已向 PID ' + pid + ' 发送 SIG' + signal, { sessionId, pid, signal, sent: true })
    }),

    'service.action': wrap(async (args) => {
      const sessionId = ensureSession(args)
      requireConfirmed(args, '服务操作 ' + args.operation + ' ' + args.name)
      const name = str(args.name, 256), operation = str(args.operation, 16)
      if (!name || !SERVICE_OPS.includes(operation)) throw new Error('需要服务名与 start/stop/restart 操作')
      await workbench(api, 'service.action', { sessionId, name, operation, confirmed: true })
      return ok('已对服务 ' + name + ' 执行 ' + operation, { sessionId, name, operation, done: true })
    }),

    'docker.action': wrap(async (args) => {
      const sessionId = ensureSession(args)
      const id = str(args.id, 64), operation = str(args.operation, 16)
      if (!id || !/^[a-f0-9]{12,64}$/.test(id)) throw new Error('需要 docker 列表返回的 12-64 位十六进制容器 id')
      if (!DOCKER_OPS.includes(operation)) {
        throw new Error('operation 必须是 start/stop/restart/logs/inspect')
      }
      const mutating = operation !== 'logs' && operation !== 'inspect'
      if (mutating) requireConfirmed(args, '容器操作 ' + operation + ' ' + id)
      const result = await workbench(api, 'docker.action', { sessionId, id, operation, confirmed: mutating || undefined })
      if (!mutating) {
        const text = typeof result === 'string' ? result : JSON.stringify(result ?? null)
        const capped = capText(text)
        return ok('容器 ' + id + ' ' + operation + (capped.truncated ? '（已截断）' : ''), {
          sessionId, id, operation, output: capped.text, truncated: capped.truncated,
        })
      }
      return ok('已对容器 ' + id + ' 执行 ' + operation, { sessionId, id, operation, done: true })
    }),

    'tunnel.open': wrap(async (args) => {
      const sessionId = ensureSession(args)
      const direction = args.direction === 'remote' ? 'remote' : 'local'
      const localPort = Number(args.localPort)
      const remotePort = Number(args.remotePort)
      const remoteHost = str(args.remoteHost, 255) || '127.0.0.1'
      if (!Number.isInteger(localPort) || localPort < (direction === 'local' ? 0 : 1) || localPort > 65535) {
        throw new Error('localPort 无效（local 方向可用 0 自动分配）')
      }
      if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) throw new Error('remotePort 无效')
      const tunnel = await workbench(api, 'tunnel.open', { sessionId, direction, localPort, remotePort, remoteHost })
      return ok(
        '已建立' + (direction === 'local' ? '本地' : '反向') + '隧道：127.0.0.1:' + tunnel.localPort +
        ' → ' + tunnel.remoteHost + ':' + tunnel.remotePort + '（仅绑定回环地址）',
        { tunnel }
      )
    }),

    'tunnel.list': wrap(async () => {
      const tunnels = await workbench(api, 'tunnel.list', {})
      const list = Array.isArray(tunnels) ? tunnels : []
      return ok('共 ' + list.length + ' 条隧道', { tunnels: list })
    }),

    'tunnel.close': wrap(async (args) => {
      const id = str(args.id, 128)
      if (!id) throw new Error('缺少隧道 id（来自 tunnel.list）')
      await workbench(api, 'tunnel.close', { id })
      return ok('已关闭隧道 ' + id, { id, closed: true })
    }),
  }
}

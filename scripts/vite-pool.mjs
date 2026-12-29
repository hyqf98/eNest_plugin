/** 同工作区的 Vite 服务共享 Node 进程，各自保留插件根、配置、监听、端口和热更新连接。 */
import { realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createLogger, createServer } from 'vite'

const workspace = fileURLToPath(new URL('../', import.meta.url))
const viteEntry = createRequire(import.meta.url).resolve('vite')
const services = new Map()

// 宿主只处理带固定前缀和本次启动标识的消息。普通控制台输出不参与协议。
function reply(key, type, text) {
  const message = JSON.stringify({ key, type, text: text?.slice(0, 1200) })
  process.stdout.write('\n@enest-vite ' + message + '\n')
}

/** Vite 修改配置后用相同的内联配置创建新服务，再替换旧对象并调用新版 listen。每一代都要检查停止标记。 */
function lifecycle(service, root, port) {
  return {
    name: 'enest-vite-pool',
    enforce: 'pre',
    configResolved(config) {
      if (service.stopping) throw new Error('开发服务已取消')
      const options = config.server
      if (resolve(config.root) !== root || options.middlewareMode || options.https
        || options.host !== '127.0.0.1' || options.port !== port || !options.strictPort) {
        throw new Error('插件开发配置需要独立进程')
      }
    },
    configureServer(server) {
      const http = server.httpServer
      if (service.stopping || !http) throw new Error('开发服务已取消或无法独立监听')
      const listen = server.listen.bind(server)
      server.listen = async (...args) => {
        if (service.stopping) {
          await server.close()
          return server
        }
        if (service.server?.httpServer !== http) throw new Error('开发服务尚未接管或已被替换')
        const binding = listen(...args)
        service.bindings.add(binding)
        try { return await binding }
        finally { service.bindings.delete(binding) }
      }
    }
  }
}

async function listen(service, { key, project, port }) {
  if (typeof project !== 'string' || !/^[\w-]+\/[\w-]+$/.test(project)
    || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('开发服务目录或端口无效')
  const root = join(workspace, project)
  if (await realpath(root) !== root || createRequire(join(root, 'package.json')).resolve('vite') !== viteEntry) {
    throw new Error('插件目录或 Vite 安装位置与工作区不一致')
  }
  if (service.stopping) return
  const warn = (...args) => reply(key, 'warn', args.join(' '))
  const customLogger = createLogger('info', {
    allowClearScreen: false,
    console: { log: (...args) => reply(key, 'info', args.join(' ')), warn, error: warn }
  })
  // 让 Vite 从 root 读取原配置，保留别名、依赖预构建和插件自有的资源生成钩子。
  const server = await createServer({
    root, customLogger, plugins: [lifecycle(service, root, port)],
    server: { host: '127.0.0.1', port, strictPort: true, open: false }
  })
  if (service.stopping) { await server.close(); return }
  service.server = server
  await server.listen()
  const address = server.httpServer.address()
  if (address?.address !== '127.0.0.1' || address.port !== port) throw new Error('开发服务的实际监听地址与分配地址不一致')
  if (!service.stopping) reply(key, 'listening')
}

/** 配置加载可能一直不返回。作废后的服务不会再发起监听，已经在绑定的端口要等绑定结束再确认关闭。 */
async function stop(key) {
  const service = services.get(key)
  if (!service || service.stopping) return
  service.stopping = true
  await Promise.allSettled(service.bindings)
  try { await service.server?.close() }
  catch (error) { reply(key, 'warn', String(error)) }
  const http = service.server?.httpServer
  if (http?.listening) {
    reply(key, 'warn', '开发服务仍在监听，等待端口关闭')
    try { await new Promise(resolve => http.close(resolve)) }
    catch (error) { reply(key, 'warn', String(error)) }
    if (http.listening) return
  }
  services.delete(key)
  reply(key, 'closed')
}

const commands = createInterface({ input: process.stdin, crlfDelay: Infinity })
commands.on('line', line => {
  let request
  try { request = JSON.parse(line) } catch { return }
  const key = request?.key
  if (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)) return
  if (request.action === 'stop') { void stop(key); return }
  if (request.action !== 'start' || services.has(key)) return
  const service = { stopping: false, bindings: new Set() }
  services.set(key, service)
  void listen(service, request).catch(error => {
    if (service.stopping) return
    reply(key, 'warn', String(error))
    void stop(key)
  })
})

// 父进程异常退出导致管道关闭时，不能留下独立的文件监听进程。
commands.once('close', () => {
  setTimeout(() => process.exit(1), 1000).unref()
  void Promise.allSettled([...services.keys()].map(stop)).then(() => process.exit(0))
})
process.stdout.on('error', () => process.exit(1))

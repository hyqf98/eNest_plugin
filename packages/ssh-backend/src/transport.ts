/** 无终端的插件内部传输。调用方拥有连接，不注册终端、文件管理或任意命令的页面接口。 */
import { isIP, type Socket } from 'node:net'
import { domainToASCII } from 'node:url'
import type { Client, ConnectConfig } from 'ssh2'
import { buildConnectConfig } from './sessionAuth'
import { fingerprintOf, loadSsh2 } from './sessionCore'
import { openSshProxy } from './sshProxy'
import { listTrustedHosts, verifySshHost } from './sshTrust'
import { hostCall } from './hostBridge'
export { hostCall, configureHostBridge, receiveHostReply, disposeHostBridge } from './hostBridge'
export { removeTrustedHost } from './sshTrust'

interface Login {
  host: string
  port: number
  username: string
  secretRef?: string
  privateKeyHandleId?: string
}

async function route(
  owner: string,
  host: string,
  port: number,
  signal: AbortSignal,
  ownSocket: (s: Socket) => void,
) {
  const authority = isIP(host) === 6 ? '[' + host + ']' : host
  const { proxy } = await hostCall<{ proxy: string }>(owner, 'network.resolveProxy', {
    url: 'https://' + authority + ':' + port,
  })
  const first = proxy.split(';')[0].trim()
  if (first.toUpperCase() === 'DIRECT') return undefined
  const match = /^(PROXY|HTTP|SOCKS5)\s+(\[[^\]]+\]|[^:\s]+):(\d+)$/i.exec(first)
  if (!match) throw new Error('宿主代理类型暂不支持，请检查代理设置。')
  return openSshProxy(
    {
      type: match[1].toUpperCase() === 'SOCKS5' ? 'socks5' : 'http-connect',
      host: match[2],
      port: Number(match[3]),
    },
    { host, port },
    null,
    { signal, ownSocket, timeoutMs: 12000 },
  )
}

export async function connectTransport(owner: string, input: Login, signal: AbortSignal): Promise<Client> {
  const raw = input.host.trim().replace(/^\[|\]$/g, '')
  if (!raw || /[\s/@?#\\%]/.test(raw) || (!isIP(raw) && raw.includes(':')))
    throw new Error('请填写服务器地址，端口单独填写。')
  const host = isIP(raw) ? raw : domainToASCII(raw).toLowerCase()
  const { port, username, privateKeyHandleId, secretRef } = input
  if (
    !host ||
    host.length > 253 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !username ||
    username.length > 128
  ) {
    throw new Error('请核对主机、端口和登录账号。')
  }
  const config = await buildConnectConfig({ host, port, username, privateKeyHandleId, secretRef }, owner)
  const { Client } = await loadSsh2()
  const client = new Client()
  let socket: Socket | undefined
  const abort = () => {
    client.destroy()
    socket?.destroy()
  }
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  client.once('close', () => signal.removeEventListener('abort', abort))
  let trustError: Error | undefined
  async function verify(key: Buffer) {
    const hash = fingerprintOf(key)
    if (!hash) throw new Error('无法核对服务器指纹。')
    const previous = (await listTrustedHosts(owner)).find((record) => record.host === host && record.port === port)
    if (!previous) {
      const yes = await hostCall(owner, 'dialog.confirm', {
        title: '首次连接服务器',
        message: '请核对 ' + host + ':' + port + ' 的服务器指纹。',
        detail: hash,
      })
      if (!yes) throw new Error('已取消连接。')
    }
    signal.throwIfAborted()
    await verifySshHost(owner, host, port, hash)
  }
  try {
    const sock = await route(owner, host, port, signal, (s) => {
      socket = s
    })
    signal.throwIfAborted()
    const options: ConnectConfig = {
      ...config,
      sock,
      readyTimeout: 150000,
      hostVerifier: (key: Buffer, callback: (valid: boolean) => void) => {
        void verify(key).then(
          () => callback(!signal.aborted),
          (error) => {
            trustError = error
            callback(false)
          },
        )
      },
    }
    return await new Promise<Client>((resolve, reject) => {
      const closed = () => reject(trustError ?? new Error('服务器已断开，请检查网络和登录方式。'))
      client.once('close', closed)
      client.on('error', (error) => reject(trustError ?? error))
      client.once('ready', () => {
        client.off('close', closed)
        resolve(client)
      })
      client.connect(options)
    })
  } catch (error) {
    signal.removeEventListener('abort', abort)
    abort()
    throw error
  }
}

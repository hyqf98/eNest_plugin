/**
 * sessionConnect — SSH 连接建立：跳板链、代理转发、host key 校验与 shell 通道挂载
 */
import { StringDecoder } from 'node:string_decoder'
import type { Client, ClientChannel, ConnectConfig } from 'ssh2'
import type { SshConnectInput, SshSessionInfo } from './contracts'
import { acquirePluginActivity, logInfo, logWarn } from './hostBridge'
import { getRuntimeScope } from './runtimeScope'
import { remoteShellStartup } from './shellStartup'
import { openSshProxy } from './sshProxy'
import { verifySshHost } from './sshTrust'
import { resolveAuthSecret, buildConnectConfig, attachInteractiveAuth } from './sessionAuth'
import {
  assertSessionCurrent,
  emitToPlugin,
  fingerprintOf,
  isSessionCurrent,
  loadSshModule,
  nextSessionId,
  ownedStep,
  sessions,
  sshDisconnect,
  stopMetrics,
  toInfo,
  type SshSession
} from './sessionCore'
import { sshExec } from './sessionExec'

export async function sshConnect(
  pluginId: string,
  input: SshConnectInput
): Promise<SshSessionInfo> {
  if (!input?.host || !input?.username) throw new Error('host and username required')
  const sessionId = nextSessionId()
  const port = input.port && input.port > 0 ? input.port : 22
  const scope = getRuntimeScope(pluginId)
  if (!scope || !scope.isCurrent() || scope.signal.aborted) throw new Error('plugin runtime is closing')
  const cfg = await buildConnectConfig(input, pluginId)
  if (!scope.isCurrent() || scope.signal.aborted) throw new Error('plugin runtime is closing')
  const { Client } = await loadSshModule()
  if (!scope.isCurrent() || scope.signal.aborted) throw new Error('plugin runtime is closing')
  const client = new Client()
  const session: SshSession = {
    scope, controller: new AbortController(), releaseScopeActivity: scope.acquireActivity('ssh:connection'),
    sessionId, pluginId, profileId: input.profileId, host: input.host, port, username: input.username,
    status: 'connecting', cols: input.cols && input.cols > 0 ? input.cols : 80,
    rows: input.rows && input.rows > 0 ? input.rows : 24, client, metricsIntervalMs: 5000,
    pathCache: new Map(), cleanup: new Set()
  }
  sessions.set(sessionId, session)
  session.onScopeAbort = () => { sshDisconnect(pluginId, sessionId) }
  scope.signal.addEventListener('abort', session.onScopeAbort, { once: true })
  session.detachScope = scope.addDisposer(() => { sshDisconnect(pluginId, sessionId) })
  // Each hop is owned before connecting so every partial chain is closed on cancellation.
  const jumps = input.jumps?.length ? input.jumps : input.jump?.host ? [input.jump] : []
  try {
    if (jumps.length > 8) throw new Error('跳板链最多支持 8 层')
    let forwardedSocket: ConnectConfig['sock']
    if (input.proxy) {
      const firstHop = jumps[0] || input
      forwardedSocket = await openSshProxy(input.proxy, { host: firstHop.host, port: firstHop.port || 22 },
        await resolveAuthSecret(pluginId, input.proxy.secretRef, input.proxy.ephemeralSecret), {
          signal: session.controller.signal, timeoutMs: cfg.readyTimeout || 20000,
          ownSocket: socket => { session.cleanup?.add(() => socket.destroy()) }
        })
      assertSessionCurrent(session)
    }
    for (let index = 0; index < jumps.length; index++) {
      const hop = jumps[index]
      if (!hop.host || !hop.username) throw new Error(`跳板 ${index + 1} 缺少主机或用户名`)
      const jumpClient = new Client()
      session.jumpClient ??= jumpClient
      session.jumpClients ??= []
      session.jumpClients.push(jumpClient)
      const jumpCfg = await buildConnectConfig(hop, pluginId)
      assertSessionCurrent(session)
      attachInteractiveAuth(session, jumpClient, hop.host)
      if (forwardedSocket) jumpCfg.sock = forwardedSocket
      let jumpTrustError: Error | undefined
      jumpCfg.hostVerifier = (key: Buffer, callback: (valid: boolean) => void) => {
        void verifySshHost(pluginId, hop.host, hop.port || 22, fingerprintOf(key)).then(
          () => callback(isSessionCurrent(session)),
          error => { jumpTrustError = error as Error; callback(false) }
        )
      }
      await ownedStep<void>(session, (resolve, reject) => {
        jumpClient
          .on('ready', () => resolve())
          .on('error', (err: Error) => {
            // 跳板机失败与被跳转的主机失败要分开记：否则只看一条「连不上」无法判断是哪一跳。
            logWarn('ssh', `jump host ${jumpCfg.host}:${jumpCfg.port || 22} failed: ${(jumpTrustError || err).message}`)
            reject(jumpTrustError || err)
            sshDisconnect(pluginId, sessionId)
          })
          .on('close', () => { if (isSessionCurrent(session)) sshDisconnect(pluginId, sessionId) })
          .connect(jumpCfg)
      }, jumpCfg.readyTimeout)
      assertSessionCurrent(session)
      const nextHop = jumps[index + 1] || input
      forwardedSocket = await ownedStep(session, (resolve, reject) => {
        jumpClient.forwardOut('127.0.0.1', 0, nextHop.host, nextHop.port || 22, (err, stream) => {
          if (err) reject(err)
          else if (!isSessionCurrent(session)) { stream.destroy(); reject(new Error('SSH session is closing')) }
          else resolve(stream as never)
        })
      })
    }
    if (forwardedSocket) cfg.sock = forwardedSocket

    let trustError: Error | undefined
    attachInteractiveAuth(session, client, input.host)
    await ownedStep<void>(session, (resolve, reject) => {
      client
        .on('ready', () => {
          if (!isSessionCurrent(session)) { client.destroy(); return reject(new Error('SSH session is closing')) }
          session.status = 'connected'
          session.connectedAt = Date.now()
          client.on('banner', () => {})
          resolve()
        })
        .on('error', (err: Error) => {
          session.status = 'exited'
          const reason = trustError || err
          // 连接/认证失败此前只弹给当前页面，用户重启后无从追查；落一条持久记录，带上目标与原因。
          logWarn('ssh', `connect failed ${input.host}:${port}: ${reason.message}`)
          emitToPlugin(pluginId, { type: 'ssh.error', sessionId, message: reason.message })
          reject(reason)
          sshDisconnect(pluginId, sessionId)
        })
        .on('close', () => {
          sshDisconnect(pluginId, sessionId)
        })
      // host key 指纹：ssh2 通过 hostVerifier 暴露
      const cfgWithVerifier = cfg as ConnectConfig & { hostVerifier?: unknown }
      cfgWithVerifier.hostVerifier = (hashedKey: Buffer, callback: (valid: boolean) => void) => {
        session.fingerprint = fingerprintOf(hashedKey)
        void verifySshHost(pluginId, input.host, port, session.fingerprint, input.fingerprintPolicy).then(
          () => callback(isSessionCurrent(session)),
          error => { trustError = error as Error; callback(false) }
        )
      }
      client.on('banner', (message: string) => {
        session.serverIdent = message?.slice(0, 200)
      })
      try {
        client.connect(cfg)
      } catch (err) {
        reject(err as Error)
      }
    }, cfg.readyTimeout)

    const startup = input.promptToken ? await remoteShellStartup(async command => {
      const result = await sshExec(pluginId, { sessionId, command, timeoutMs: 2500 })
      if (result.exitCode !== 0) throw Error('Unknown login shell')
      return result.stdout
    }, input.promptToken) : null
    assertSessionCurrent(session)
    await ownedStep<void>(session, (resolve, reject) => {
      const pty = { term: input.term || 'xterm-256color', cols: session.cols, rows: session.rows }
      const attach = (err: Error | undefined, channel: ClientChannel) => {
          if (err) return reject(err)
          if (!isSessionCurrent(session)) { channel.destroy(); return reject(new Error('SSH session is closing')) }
          session.shell = channel
          if (input.attachTerminal) { channel.pause(); channel.stderr.pause() }
          session.releaseActivity = acquirePluginActivity(pluginId, sessionId, 'SSH 连接')
          const output = (decoder: StringDecoder) => (data: Buffer) => {
            emitToPlugin(pluginId, {
              type: 'ssh.data',
              sessionId,
              data: decoder.write(data)
            })
          }
          channel.on('data', output(new StringDecoder('utf8')))
          channel.stderr.on('data', output(new StringDecoder('utf8')))
          channel.on('close', (code?: number | null, signal?: string) => {
            session.status = 'exited'
            stopMetrics(sessionId)
            session.releaseActivity?.()
            emitToPlugin(pluginId, {
              type: 'ssh.exit',
              sessionId,
              code: code ?? null,
              signal
            })
            sshDisconnect(pluginId, sessionId)
          })
          resolve()
      }
      if (startup) client.exec(startup.command, { pty }, (error, channel) => {
        if (!isSessionCurrent(session)) { channel?.destroy(); return reject(new Error('SSH session is closing')) }
        if (error) client.shell(pty, attach)
        else { session.target = startup.target; attach(undefined, channel) }
      })
      else client.shell(pty, attach)
    })

    // The owner may have closed while the final channel callback was queued.
    assertSessionCurrent(session)
    logInfo('ssh', `session opened ${sessionId} ${input.username}@${input.host}:${port}`)
    return toInfo(session)
  } catch (error) { sshDisconnect(pluginId, sessionId); throw error }
}

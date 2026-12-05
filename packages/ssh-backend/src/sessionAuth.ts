/**
 * sessionAuth — SSH 连接配置构建、密钥解析与 keyboard-interactive 认证应答
 */
import { readFileSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Client, ConnectConfig } from 'ssh2'
import type { SshConnectInput } from './contracts'
import { authorizePluginPermission, resolveLocalFileHandle, resolveSecret } from './hostBridge'
import { assertSessionCurrent, emitToPlugin, isSessionCurrent, sshDisconnect, type SshSession } from './sessionCore'

const authChallenges = new Map<string, { session: SshSession; count: number; finish: (answers: string[]) => void; cleanup: () => void }>()

export function attachInteractiveAuth(session: SshSession, client: Client, host: string): void {
  client.on('keyboard-interactive', (_name, instructions, _lang, prompts, finish) => {
    if (!isSessionCurrent(session)) { finish([]); return }
    const challengeId = randomUUID()
    const cleanup = (): void => { authChallenges.delete(challengeId); session.cleanup?.delete(cleanup) }
    authChallenges.set(challengeId, { session, count: prompts.length, finish, cleanup })
    session.cleanup ??= new Set(); session.cleanup.add(cleanup)
    emitToPlugin(session.pluginId, { type: 'ssh.auth', sessionId: session.sessionId, challengeId, host, instructions, prompts: prompts.map(p => ({ prompt: p.prompt, echo: p.echo ?? false })) })
  })
}

export function sshRespondAuth(pluginId: string, challengeId: string, answers: string[] | null): boolean {
  const challenge = authChallenges.get(challengeId)
  if (!challenge || challenge.session.pluginId !== pluginId) throw new Error('认证请求已过期')
  assertSessionCurrent(challenge.session)
  if (answers && (answers.length !== challenge.count || answers.some(value => typeof value !== 'string' || value.length > 16384))) throw new Error('认证回答无效')
  challenge.cleanup()
  if (!answers) { sshDisconnect(pluginId, challenge.session.sessionId); return false }
  challenge.finish(answers)
  return true
}

/** 解析认证密钥：secretRef → vault；ephemeralSecret 直接用；二者皆无则看 authType */
export async function resolveAuthSecret(
  pluginId: string,
  secretRef?: string,
  ephemeralSecret?: string
): Promise<string | null> {
  if (ephemeralSecret) return ephemeralSecret
  if (secretRef) return resolveSecret(pluginId, secretRef)
  return null
}

export async function buildConnectConfig(input: SshConnectInput & { password?: string }, pluginId: string): Promise<ConnectConfig> {
  // 插件 UI 可能传 password 字段作为一次性口令；规范名为 ephemeralSecret
  const ephemeralSecret = input.ephemeralSecret ?? (input as { password?: string }).password
  const port = input.port && input.port > 0 ? input.port : 22
  const timeoutMs = input.timeoutMs && input.timeoutMs > 0 ? input.timeoutMs : 20_000
  const keepAliveMs = input.keepAliveSec && input.keepAliveSec > 0 ? input.keepAliveSec * 1000 : 15_000
  const cfg: ConnectConfig = {
    host: input.host,
    port,
    username: input.username,
    readyTimeout: timeoutMs,
    keepaliveInterval: keepAliveMs,
    keepaliveCountMax: 3
  }
  if ('privateKeyPath' in input || 'agentPath' in input) throw new Error('raw credential paths are not supported; select a private key handle')
  const authType = input.authType ?? (input.privateKeyHandleId ? 'key' : 'password')
  if (authType === 'keyboard-interactive') {
    cfg.tryKeyboard = true
    cfg.authHandler = ['keyboard-interactive']
    cfg.readyTimeout = Math.max(120_000, timeoutMs)
    return cfg
  }
  if (authType === 'agent') {
    await authorizePluginPermission(pluginId, 'sys.sshAgent', `使用本机 SSH Agent 连接 ${input.username}@${input.host}`)
    cfg.agent = process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? 'pageant' : undefined)
    if (!cfg.agent) throw new Error('SSH_AUTH_SOCK not set; ssh-agent unavailable')
    return cfg
  }
  if (authType === 'key') {
    if (!input.privateKeyHandleId) throw new Error('privateKeyHandleId is required for key auth')
    const keyPath = await resolveLocalFileHandle(pluginId, input.privateKeyHandleId, 'read')
    const info = statSync(keyPath)
    if (!info.isFile() || info.size > 1024 * 1024) throw new Error('invalid private key file')
    cfg.privateKey = readFileSync(keyPath)
    const passphrase = await resolveAuthSecret(pluginId, input.secretRef, ephemeralSecret)
    if (passphrase) cfg.passphrase = passphrase
    return cfg
  }
  // password
  const password = await resolveAuthSecret(pluginId, input.secretRef, ephemeralSecret)
  if (!password) throw new Error('password secret required (secretRef or ephemeralSecret/password)')
  cfg.password = password
  return cfg
}


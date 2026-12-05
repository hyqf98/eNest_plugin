/**
 * mcp/sessions.js — MCP 会话与执行工具：connect / disconnect / sessions.list / exec
 *
 * connect 绝不走 promptDialog / pickLocalFile：凭据必须已存 vault（profile.secretRef）
 * 或由调用方一次性传 ephemeralSecret（不落盘）；缺凭据直接报错让调用方去界面保存。
 */
import { EXEC_CAP, ensureSession, lastSession, ok, str, takeShare, wrap } from './shared.js'

/**
 * 校验连接凭据（绝不走 promptDialog / pickLocalFile）：
 * password / keyboard-interactive 需要 secretRef 或本次传入的 ephemeralSecret；
 * key 需要 privateKeyHandleId（宿主已授权句柄）或口令 secretRef / ephemeralSecret；agent 免凭据。
 */
function requireCredential(profile, ephemeralSecret) {
  const authType = profile.authType || 'password'
  if (authType === 'agent') return
  const label = '连接「' + (profile.name || profile.host) + '」'
  if (authType === 'password' || authType === 'keyboard-interactive') {
    if (!profile.secretRef && !ephemeralSecret) {
      throw new Error(
        label + '尚未保存登录密码，MCP 不能弹窗询问。' +
        '请让用户先在 SSH 插件界面打开该连接保存密码，或在 connect 参数中一次性传入 ephemeralSecret（仅本次连接使用，不落盘）'
      )
    }
  } else if (authType === 'key') {
    if (!profile.privateKeyHandleId && !profile.secretRef && !ephemeralSecret) {
      throw new Error(label + '使用私钥认证，但私钥尚未经宿主选择授权。请让用户先在 SSH 插件界面选择并授权私钥文件')
    }
  }
}

/** 与 app.js buildConnectPayload 同构的最小负载：只传 secretRef / ephemeralSecret，绝不落明文 */
function buildPayload(profile, ephemeralSecret) {
  const payload = {
    profileId: profile.id,
    host: profile.host,
    port: Number(profile.port) || 22,
    username: profile.username,
    authType: profile.authType || 'password',
    secretRef: profile.secretRef || undefined,
    privateKeyHandleId: profile.privateKeyHandleId || undefined,
    proxy: profile.proxy?.host ? { ...profile.proxy } : undefined,
    keepAliveSec: Number(profile.keepAliveSec) || 30,
    timeoutMs: Math.min(Number(profile.timeoutMs) || 20000, 55000),
    term: profile.term || 'xterm-256color',
    cols: Number(profile.cols) || 120,
    rows: Number(profile.rows) || 32,
    fingerprintPolicy: profile.fingerprintPolicy || 'tofu',
  }
  if (ephemeralSecret) payload.ephemeralSecret = ephemeralSecret
  if (profile.jump?.host) {
    payload.jump = {
      host: profile.jump.host,
      port: Number(profile.jump.port) || 22,
      username: profile.jump.username || profile.username,
      authType: profile.jump.authType || 'password',
      privateKeyHandleId: profile.jump.privateKeyHandleId || undefined,
      secretRef: profile.jump.secretRef || undefined,
    }
  }
  if (Array.isArray(profile.jumps) && profile.jumps.length) {
    payload.jumps = profile.jumps.map((hop) => ({
      host: hop.host, port: hop.port, username: hop.username, authType: hop.authType,
      privateKeyHandleId: hop.privateKeyHandleId || undefined, secretRef: hop.secretRef || undefined,
    }))
  }
  return payload
}

/** @param {Window} global 读取 global.SshStore / global.SshApi */
export function sessionHandlers(global) {
  return {
    connect: wrap(async (args) => {
      const store = global.SshStore
      const api = global.SshApi
      if (!api.hasHostSsh()) throw new Error('功能未就绪：SSH 宿主不可用')
      const profileId = str(args.profileId, 64)
      const ephemeralSecret = args.ephemeralSecret == null ? '' : String(args.ephemeralSecret).slice(0, 1024)
      let profile
      if (profileId) {
        profile = store.findProfile(profileId)
        if (!profile) throw new Error('连接档案不存在：' + profileId + '，先调用 profile.save 或用 profiles.list 查询')
      } else {
        const host = str(args.host, 255)
        const username = str(args.username, 64)
        if (!host || !username) throw new Error('缺少 profileId 时必须提供 host 与 username')
        profile = {
          id: '', // 内联连接不落档案
          host,
          port: Number(args.port) || 22,
          username,
          authType: args.authType || 'password',
          secretRef: str(args.secretRef, 128) || undefined,
          timeoutMs: 20000,
        }
      }
      requireCredential(profile, ephemeralSecret)
      const payload = buildPayload(profile, ephemeralSecret)
      const res = await api.sshConnect(payload)
      const sessionId = res && (res.sessionId || res.id || res.sessionID)
      if (!sessionId) throw new Error('ssh.connect 未返回 sessionId')
      lastSession.sessionId = String(sessionId)
      const authType = profile.authType || 'password'
      return ok(
        '已连接 ' + profile.username + '@' + profile.host +
        (profile.port && profile.port !== 22 ? ':' + profile.port : '') + '（sessionId: ' + sessionId + '）',
        {
          sessionId: String(sessionId),
          profileId: profile.id || null,
          host: profile.host,
          username: profile.username,
          authType,
          credentialSource: ephemeralSecret ? 'ephemeralSecret' : (profile.secretRef ? 'vault' : 'agent'),
        }
      )
    }),

    disconnect: wrap(async (args) => {
      const api = global.SshApi
      const sessionId = str(args.sessionId, 128) || lastSession.sessionId
      if (!sessionId) throw new Error('当前没有可断开的 SSH 会话')
      await api.sshDisconnect(sessionId)
      if (lastSession.sessionId === sessionId) lastSession.sessionId = ''
      return ok('已断开会话 ' + sessionId, { sessionId, disconnected: true })
    }),

    'sessions.list': wrap(async () => {
      const api = global.SshApi
      const sessions = await api.sshListSessions()
      const list = Array.isArray(sessions) ? sessions : []
      return ok('共 ' + list.length + ' 个 SSH 会话', { sessions: list, defaultSessionId: lastSession.sessionId || null })
    }),

    exec: wrap(async (args) => {
      const api = global.SshApi
      const sessionId = ensureSession(args)
      const command = str(args.command, 65536)
      if (!command) throw new Error('缺少 command')
      const timeoutMs = Math.min(Number(args.timeoutMs) || 30000, 55000)
      const result = await api.sshExec(sessionId, command, { timeoutMs })
      // stdout 与 stderr 共享预算：单段最多 400KB，两段合计不超过 800KB，低于 1MiB 封装线
      const out = takeShare(result.stdout || '', EXEC_CAP, 0)
      const errorOut = takeShare(result.stderr || '', EXEC_CAP, out.text.length)
      const truncated = out.truncated || errorOut.truncated
      return ok(
        'exit ' + (result.exitCode == null ? '?' : result.exitCode) + ' · ' + (result.durationMs || 0) + 'ms' +
        (truncated ? ' · 输出已截断（stdout ' + out.length + ' / stderr ' + errorOut.length + ' 字符，请用 head/tail 分段）' : ''),
        {
          sessionId,
          command: command.length > 200 ? command.slice(0, 200) + '…' : command,
          stdout: out.text,
          stdoutTruncated: out.truncated,
          stderr: errorOut.text,
          stderrTruncated: errorOut.truncated,
          exitCode: result.exitCode ?? null,
          durationMs: result.durationMs || 0,
        }
      )
    }),
  }
}

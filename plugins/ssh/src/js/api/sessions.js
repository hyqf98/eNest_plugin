/**
 * sessions.js — SSH 会话连接、输入、尺寸、执行与错误映射
 */
import { errMessage, has, missing } from './common.js'

export function createSessionApi(api) {
  async function sshConnect(payload) {
    if (!has(api?.ssh?.connect)) throw missing('ssh.connect')
    return api.ssh.connect(payload)
  }

  async function sshWrite(sessionId, data) {
    if (!has(api?.ssh?.write)) throw missing('ssh.write')
    if (sessionId && typeof sessionId === 'object') {
      return api.ssh.write(String(sessionId.sessionId ?? ''), String(sessionId.data ?? ''))
    }
    return api.ssh.write(String(sessionId ?? ''), String(data ?? ''))
  }

  async function sshResize(sessionId, cols, rows) {
    if (!has(api?.ssh?.resize)) throw missing('ssh.resize')
    if (sessionId && typeof sessionId === 'object') {
      return api.ssh.resize(
        String(sessionId.sessionId ?? ''),
        Number(sessionId.cols) || 80,
        Number(sessionId.rows) || 24
      )
    }
    return api.ssh.resize(String(sessionId ?? ''), Number(cols) || 80, Number(rows) || 24)
  }

  async function sshDisconnect(sessionId) {
    if (!has(api?.ssh?.disconnect)) throw missing('ssh.disconnect')
    const id = sessionId && typeof sessionId === 'object' ? sessionId.sessionId : sessionId
    return api.ssh.disconnect(String(id ?? ''))
  }

  async function sshListSessions() {
    if (!has(api?.ssh?.listSessions)) throw missing('ssh.listSessions')
    const r = await api.ssh.listSessions()
    return Array.isArray(r) ? r : (r && (r.sessions || r.items)) || []
  }

  async function sshExec(sessionId, command, opts) {
    if (!has(api?.ssh?.exec)) throw missing('ssh.exec')
    if (sessionId && typeof sessionId === 'object') {
      return api.ssh.exec(sessionId)
    }
    return api.ssh.exec({ sessionId, command, ...(opts || {}) })
  }

  async function sshTest(payload) {
    if (!has(api?.ssh?.test)) throw missing('ssh.test')
    return api.ssh.test(payload)
  }

  function friendlyConnectError(e) {
    const msg = errMessage(e)
    const low = msg.toLowerCase()
    if (!api || !has(api?.ssh?.connect)) return '功能未就绪：SSH 宿主不可用'
    if (msg.includes('功能未就绪')) return msg
    if (
      low.includes('permission denied') ||
      low.includes('authentication') ||
      low.includes('all configured authentication methods failed') ||
      low.includes('publickey') ||
      low.includes('bad authentication')
    ) {
      return '认证失败：请检查用户名 / 密码 / 私钥'
    }
    if (low.includes('password secret required') || low.includes('secretref')) {
      return '认证失败：尚未配置登录密码，请编辑连接保存，或在连接时输入'
    }
    if (low.includes('private key not found') || low.includes('privatekeypath')) {
      return '认证失败：私钥路径无效或不可读'
    }
    if (low.includes('ssh_auth_sock') || low.includes('ssh-agent') || low.includes('agent unavailable')) {
      return '认证失败：系统 SSH Agent 不可用'
    }
    if (low.includes('econnrefused') || low.includes('connection refused')) {
      return '连接被拒绝：目标端口无服务监听，请检查主机、端口或防火墙'
    }
    if (low.includes('etimedout') || low.includes('timeout') || low.includes('timed out')) {
      return '连接超时：请检查网络或目标主机'
    }
    if (low.includes('enotfound') || low.includes('getaddrinfo')) {
      return '域名解析失败：请检查主机名'
    }
    if (low.includes('host and username required')) {
      return '连接配置无效：缺少主机或用户名'
    }
    // 未识别的错误交给展示层匹配，保留原文供复制，避免中文前缀掩盖技术报错。
    return msg
  }

  return { sshConnect, sshWrite, sshResize, sshDisconnect, sshListSessions, sshExec, sshTest, friendlyConnectError }
}

/**
 * sshSessionManager — SSH 会话服务聚合导出：核心状态 / 认证 / 连接 / 执行 / 补全 / SFTP
 * 职责（原单文件拆分后保留同一导出面）：
 *      以 ssh2 建立 shell/exec 通道；入参 secretRef 经 vault 解密；
 *      经 sendPluginEvent 推送 ssh.data / ssh.exit / ssh.error / ssh.metrics；
 *      提供 SFTP 最小集与静态词典 + 远程路径补全。
 * 通过 utility process 的 SSH RPC 分发调用（method 以 ssh.* 开头）。
 * 密钥、文件授权和原生事件通过 hostBridge 调用宿主；协议运行于插件 utility process。
 */
export {
  type SshSession,
  loadSsh2,
  fingerprintOf,
  requireOwnedSshSession,
  sshAttach,
  sshWrite,
  sshResize,
  sshDisconnect,
  sshListSessions,
  releaseSshSessions
} from './sessionCore'
export { sshRespondAuth, buildConnectConfig } from './sessionAuth'
export { sshConnect } from './sessionConnect'
export { sshExec } from './sessionExec'
export { sshMetricsStart, sshMetricsStop, sshMetricsLatest } from './sessionMetrics'
export { sshCompletionSuggest } from './sessionCompletion'
export {
  getSftp,
  sshSftpList,
  sshSftpDownload,
  sshSftpUpload,
  sshSftpMkdir,
  sshSftpRename,
  sshSftpDelete,
  sshSftpChmod
} from './sessionSftp'

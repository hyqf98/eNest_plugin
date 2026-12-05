/**
 * mcp/sftp.js — MCP SFTP 工具：sftp.list / mkdir / rename / delete / chmod
 *
 * 全部走 window.SshApi 的位置参数封装（preload 契约），列表超 LIST_CAP 条截断并标记。
 */
import { LIST_CAP, ensureSession, ok, str, capList, wrap } from './shared.js'

/** @param {Window} global 读取 global.SshApi */
export function sftpHandlers(global) {
  return {
    'sftp.list': wrap(async (args) => {
      const api = global.SshApi
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024) || '.'
      const entries = await api.sftpList(sessionId, path)
      const capped = capList(entries)
      return ok(path + ' 共 ' + capped.items.length + ' 项' + (capped.truncated ? '（超出 ' + LIST_CAP + ' 条已截断，请用更深的子目录缩小范围）' : ''), {
        sessionId, path, entries: capped.items, truncated: capped.truncated, total: Array.isArray(entries) ? entries.length : 0,
      })
    }),

    'sftp.mkdir': wrap(async (args) => {
      const api = global.SshApi
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024)
      if (!path) throw new Error('缺少 path')
      await api.sftpMkdir(sessionId, path)
      return ok('已创建目录 ' + path, { sessionId, path, created: true })
    }),

    'sftp.rename': wrap(async (args) => {
      const api = global.SshApi
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024), newPath = str(args.newPath, 1024)
      if (!path || !newPath) throw new Error('缺少 path 或 newPath')
      await api.sftpRename(sessionId, path, newPath)
      return ok('已重命名 ' + path + ' → ' + newPath, { sessionId, path, newPath, renamed: true })
    }),

    'sftp.delete': wrap(async (args) => {
      const api = global.SshApi
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024)
      const recursive = args.recursive === true
      if (!path) throw new Error('缺少 path')
      await api.sftpDelete(sessionId, path, recursive)
      return ok('已删除 ' + path + (recursive ? '（递归）' : ''), { sessionId, path, recursive, deleted: true })
    }),

    'sftp.chmod': wrap(async (args) => {
      const api = global.SshApi
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024), mode = str(args.mode, 8)
      if (!path || !/^0?[0-7]{3,4}$/.test(mode)) throw new Error('缺少 path 或 mode 格式无效（应为八进制，如 0644）')
      await api.sftpChmod(sessionId, path, mode)
      return ok('已将 ' + path + ' 权限改为 ' + mode, { sessionId, path, mode, changed: true })
    }),
  }
}

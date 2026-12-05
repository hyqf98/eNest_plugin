/**
 * mcp/files.js — MCP 远程文件读写工具：files.read / files.write
 *
 * 走 host.ssh.workbench 复合通道。写入选传 expectedHash 做乐观锁（后端校验版本），
 * overwrite 显式覆盖；读超过 TEXT_CAP 截断并给出省略字符数，让调用方改用 exec 分段读取。
 */
import { TEXT_CAP, capText, ensureSession, ok, str, workbench, wrap } from './shared.js'

const WRITE_MAX = 2 * 1024 * 1024

/** @param {Window} global 读取 global.SshApi */
export function fileHandlers(global) {
  const api = global.SshApi
  return {
    'files.read': wrap(async (args) => {
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024)
      if (!path) throw new Error('缺少 path')
      const file = await workbench(api, 'files.read', { sessionId, path })
      const capped = capText(file.content ?? '')
      return ok(
        path + ' · ' + capped.text.length + ' 字符 · sha256 ' + str(file.hash, 16) + '…' + (capped.truncated ? ' · 已截断，可用 exec 分段读取' : ''),
        {
          sessionId, path,
          content: capped.text,
          truncated: capped.truncated,
          omittedCharacters: capped.truncated ? String(file.content ?? '').length - TEXT_CAP : 0,
          hash: file.hash,
          mtime: file.mtime,
        }
      )
    }),

    'files.write': wrap(async (args) => {
      const sessionId = ensureSession(args)
      const path = str(args.path, 1024)
      const content = args.content == null ? '' : String(args.content)
      if (!path) throw new Error('缺少 path')
      if (content.length > WRITE_MAX) throw new Error('内容超过 2MB 上限')
      const expectedHash = str(args.expectedHash, 128) || undefined
      const overwrite = args.overwrite === true
      if (args.expectedHash != null && !expectedHash) throw new Error('expectedHash 格式无效')
      const result = await workbench(api, 'files.write', { sessionId, path, content, expectedHash, overwrite })
      return ok(
        '已写入 ' + path + ' · 新 sha256 ' + str(result?.hash, 16) + '…',
        { sessionId, path, hash: result?.hash, bytes: content.length }
      )
    }),
  }
}

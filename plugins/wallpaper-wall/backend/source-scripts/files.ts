/** 脚本只允许来源清单登记的哈希文件名。旧版共享目录只在用户确认后读取，保留原件。 */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { legacyDataPath, pluginPaths } from '@backend/paths'
import { requestHost } from '@backend/runtime'
import { fail } from '@backend/util'

export const MAX_SCRIPT_BYTES = 2 * 1024 * 1024

export function scriptFileName(code: string, id: string): string {
  return createHash('sha256').update(code).digest('hex').slice(0, 16) + '-' + id + '.js'
}

export function validScriptFile(file: string, id: string): boolean {
  return /^[a-f0-9]{16}-[A-Za-z0-9._-]{2,80}\.js$/.test(file) && file.slice(17, -3) === id
}

export async function readScript(path: string): Promise<string> {
  const info = await lstat(path)
  if (!info.isFile() || info.size > MAX_SCRIPT_BYTES) fail('SCRIPT_INVALID', '请选择不超过 2 MB 的普通脚本文件')
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const opened = await handle.stat()
    if (opened.ino !== info.ino || opened.dev !== info.dev || opened.size > MAX_SCRIPT_BYTES) {
      fail('SCRIPT_INVALID', '源脚本文件已变化，请重新选择')
    }
    return await handle.readFile('utf8')
  } finally { await handle.close() }
}

async function scriptPath(root: string, file: string): Promise<string> {
  if (!validScriptFile(file, file.slice(17, -3))) fail('SCRIPT_INVALID', '源脚本文件名无效')
  const directory = join(root, 'source-scripts')
  for (const folder of [root, directory]) {
    if (!(await lstat(folder)).isDirectory()) fail('SCRIPT_INVALID', '源脚本目录已被替换，请重新导入')
  }
  return join(directory, file)
}

export async function readInstalledScript(file: string, root = pluginPaths().data): Promise<string> {
  const code = await readScript(await scriptPath(root, file))
  if (scriptFileName(code, file.slice(17, -3)) !== file) fail('SCRIPT_INVALID', '脚本内容与安装记录不符，请重新导入')
  return code
}

export async function readLegacyScript(entry: { name: string; file: string }): Promise<string | null> {
  const confirmed = await requestHost<boolean>('dialog.confirm', {
    title: '启用旧版壁纸源脚本',
    message: '复制并运行「' + entry.name.slice(0, 120) + '」？',
    detail: '将核对旧版安装记录，把脚本复制到插件私有目录，保留原文件。请确认你信任该脚本。',
  }, 90_000)
  if (!confirmed) return null
  return readInstalledScript(entry.file, legacyDataPath())
}

export async function writeScript(file: string, code: string): Promise<boolean> {
  const path = await scriptPath(pluginPaths().data, file)
  try {
    await writeFile(path, code, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (await readInstalledScript(file) !== code) fail('SCRIPT_INVALID', '该脚本已存在且内容不同，请检查后重试')
    return false
  }
}

export async function removeScript(file: string): Promise<void> {
  try {
    await readInstalledScript(file)
    await unlink(await scriptPath(pluginPaths().data, file))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

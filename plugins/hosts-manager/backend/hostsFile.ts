/**
 * hosts 文件的位置、读取、内容拼接与校验。
 * 写入不在这里：写系统文件需要提权，见 elevate/。
 */

/** 系统 hosts 文件路径。Windows 跟随 SystemRoot，其余平台固定。 */
export function hostsPath(): string {
  if (process.platform === 'win32') {
    return `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\drivers\\etc\\hosts`
  }
  return '/etc/hosts'
}

/** 读系统 hosts 文件；读不到时抛错，由调用方决定怎么提示。 */
export async function readHosts(path: string): Promise<string> {
  const { readFile } = await import('node:fs/promises')
  return readFile(path, 'utf8')
}

/** hosts 文件单份内容上限：远大于正常文件，用来挡住误粘贴进来的大文本。 */
export const CONTENT_LIMIT = 256 * 1024

/** 归一化并校验一段要写进系统文件的文本。返回原样文本（不改换行符，不 trim）。 */
export function requireContent(value: unknown): string {
  if (typeof value !== 'string') throw new Error('内容无效')
  if (Buffer.byteLength(value, 'utf8') > CONTENT_LIMIT) throw new Error(`内容不能超过 ${CONTENT_LIMIT / 1024} KiB`)
  if (value.includes('\0')) throw new Error('内容不能包含空字节')
  return value
}

/** 拼出要写进系统文件的完整内容：公共内容在上，环境内容在下，两段之间空一行。 */
export function composeContent(common: string, environment: string): string {
  const head = common.replace(/\s+$/, '')
  const tail = environment.replace(/\s+$/, '')
  if (!head) return tail + '\n'
  if (!tail) return head + '\n'
  return `${head}\n\n${tail}\n`
}

/**
 * 判断当前进程是否以管理员身份运行。是的话写入不需要再授权。
 * Windows 上查注册表太慢，直接试写更快，见 elevate/win.ts。
 */
export function isElevated(): boolean {
  if (process.platform === 'win32') return false
  return process.getuid?.() === 0
}

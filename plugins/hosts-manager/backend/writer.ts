/**
 * 系统 hosts 文件的写入流程。一次写入分三步，任何一步失败都不往下走：
 * 1. 暂存：内容先写进系统临时目录，授权命令只读这个文件，hosts 内容不进命令行
 * 2. 授权写入：把暂存内容写进系统文件；当前进程已是管理员时跳过授权
 * 3. 核对：用普通权限读回系统文件，与要写的内容逐字比对
 *
 * 暂存文件必须放在系统临时目录，不能放在用户主目录下：宿主分配的扩展目录在
 * ~/Library 或数据根下、权限是 700，经系统授权服务转交执行的管理员命令进不去，
 * 会报 No such file or directory。/tmp 对所有账户开放，随机目录名加 700 权限、
 * 写完即删，足以挡住同名文件被抢先放置。
 */
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { elevatedWriter } from './elevate/index.ts'
import { CANCELLED, isCancelText } from './elevate/shared.ts'
import { hostsPath, isElevated, readHosts } from './hostsFile.ts'

export interface WriteResult {
  ok: boolean
  /** 用户在确认框或授权框里点了取消 */
  cancelled?: boolean
  /** 读回核对时发现系统文件内容与要写的不一致 */
  mismatch?: boolean
  /** 写入已完成，只有重新读取后才能确认结果。 */
  unverified?: boolean
  message?: string
}

/** osascript 的报错带「字符偏移: execution error:」前缀，对使用者没有意义。 */
function cleanMessage(text: string): string {
  return text.replace(/^\d+:\d+:\s*execution error:\s*/, '')
}

export async function writeToHosts(content: string): Promise<WriteResult> {
  const staging = await mkdtemp(join(tmpdir(), 'enest-hosts-manager-'))
  const staged = join(staging, randomUUID() + '.hosts')
  try {
    await writeFile(staged, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    // 先解析成真实路径：macOS 的 /etc 是指向 /private/etc 的符号链接
    const target = await realpath(hostsPath()).catch(() => hostsPath())
    if (isElevated()) await copyFile(staged, target)
    else await (await elevatedWriter()).writeElevated({ from: staged, to: target })
    try {
      if (await readHosts(target) !== content) {
        return { ok: false, mismatch: true, message: '写入后核对不一致，请先核对系统内容。' }
      }
    } catch {
      return { ok: false, unverified: true, message: '系统文件已写入，回读失败。请先核对系统内容。' }
    }
    return { ok: true }
  } catch (error) {
    const text = cleanMessage(error instanceof Error ? error.message : String(error))
    if (text === CANCELLED || isCancelText(text)) return { ok: false, cancelled: true, message: '已取消授权' }
    return { ok: false, message: text }
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 2 })
  }
}

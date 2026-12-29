/**
 * 缩略图磁盘缓存位于插件私有目录下的 thumbs/<key>.jpg。
 *
 * 初始键由绝对路径、文件标识、大小、纳秒时间和扩展名计算，移动后沿用索引中的键。
 * 旧缓存自然失效；目录惰性创建，首次使用时清理超过 30 天的条目。
 */

import { createHash } from 'node:crypto'
import { lstatSync, unlinkSync } from 'node:fs'
import { opendir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isClosing, logMessage, mediaDataDirectory } from './runtime.ts'

const CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

let cacheDir = ''
let initialized = false

/** 返回缓存目录；创建失败返回空串表示禁用缓存 */
function thumbCacheDir(): string {
  try {
    if (initialized) {
      if (!cacheDir || !lstatSync(dirname(cacheDir)).isDirectory() || !lstatSync(cacheDir).isDirectory()) return ''
      return cacheDir
    }
    initialized = true
    cacheDir = mediaDataDirectory('thumbs')
    void pruneCache().catch(() => undefined)
  } catch {
    cacheDir = ''
  }
  return cacheDir
}

/** 即使数据库损坏，也只允许定位插件生成的同层缩略图。 */
export function namedThumb(name: string): string | undefined {
  if (!/^[0-9a-f]{32}[.]jpg$/.test(name)) return
  const dir = thumbCacheDir()
  if (dir) return join(dir, name)
}

/** 引用检查和摘除之间保持同步，避免新建的索引又指向刚删除的文件。 */
export function removeThumb(name: string): void {
  const file = namedThumb(name)
  if (!file) return
  try {
    // 批量移除时多数条目可能从未生成过预览，跳过这些文件也可减少异常分配。
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) unlinkSync(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') void logMessage('warn', 'cache', '缩略图清理失败，将在后续缓存清理时重试')
  }
}

/** 计算索引键时不创建磁盘目录，首次请求预览时再初始化。 */
export function thumbCacheName(absolute: string, stamp: string, ext: string): string {
  const key = createHash('sha256').update(`${absolute}|${stamp}|${ext}|v2`).digest('hex').slice(0, 32)
  return key + '.jpg'
}

async function pruneCache(): Promise<void> {
  const cutoff = Date.now() - CACHE_MAX_AGE_MS
  const dir = await opendir(cacheDir)
  for await (const entry of dir) {
    if (isClosing() || !thumbCacheDir()) return
    if (!entry.isFile() || !/^[a-f0-9]{32}\.jpg$/.test(entry.name)) continue
    const file = join(cacheDir, entry.name)
    try {
      const info = lstatSync(file, { throwIfNoEntry: false })
      if (info?.isFile() && info.mtimeMs < cutoff) unlinkSync(file)
    } catch { /* 清理失败时继续保留其它缓存。 */ }
  }
}

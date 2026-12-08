/**
 * 缩略图与波形：用 ffmpeg 从原视频生成时间轴用的图。
 *
 * 缩略图按需生成：页面请求「第几秒的那一格」，后端用 -ss 直接跳到那个位置抽一帧，
 * 不必解码整个视频。抽过的格子缓存在临时目录里，同一格第二次请求直接读文件。
 * 波形是整段一张图，没有音轨时为空。
 */

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { run } from './ffmpeg.ts'

/** 缩略图每格宽度（像素），高度按视频比例算 */
export const THUMB_WIDTH = 160
/** 同一时间最多生成多少格，避免页面快速拖动时间轴时堆一堆进程 */
const CONCURRENCY = 3

/** 正在生成的格子：同一个时间点只生成一次 */
const pending = new Map<string, Promise<string>>()
let active = 0

const cellName = (second: number): string => `t${second.toFixed(3).replace('.', '_')}.jpg`

/** 抽出某一秒的一帧作为缩略图；返回文件路径 */
export async function makeThumbCell(source: string, second: number, cacheDir: string, signal: AbortSignal): Promise<string> {
  const file = join(cacheDir, cellName(second))
  if (await fs.stat(file).then(() => true, () => false)) return file
  const key = `${source}\n${second}`
  const running = pending.get(key)
  if (running) return running
  const task = (async () => {
    // 限制并发：超出时排队等前面的做完
    while (active >= CONCURRENCY) await new Promise(resolve => setTimeout(resolve, 40))
    active++
    try {
      await fs.mkdir(cacheDir, { recursive: true })
      await run('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y', '-ss', second.toFixed(6), '-i', source,
        '-frames:v', '1', '-vf', `scale=${THUMB_WIDTH}:-2`, '-q:v', '4', file,
      ], { signal })
      return file
    } finally {
      active--
      pending.delete(key)
    }
  })()
  pending.set(key, task)
  return task
}

/**
 * 生成整段波形图：透明底、黑色线条。页面在深色主题下用 CSS 滤镜翻成白色。没有音轨时返回 null。
 *
 * 振幅缩放用 cbrt（三次方根）：默认的线性缩放太矮，80 像素高的图里线条只占 7 像素；
 * 对数缩放最饱满但会把很小的声音也画得很响。三次方根在两者之间。
 */
export async function makeWaveform(source: string, file: string, signal: AbortSignal): Promise<string | null> {
  try {
    await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', source,
      '-filter_complex', '[0:a]showwavespic=s=1200x96:colors=black:split_channels=0:scale=cbrt,format=rgba[w]',
      '-map', '[w]', '-frames:v', '1', file,
    ], { signal })
  } catch (error) {
    // 没有音轨时 ffmpeg 会报错；这不是失败，只是没有波形可画
    const message = (error as Error).message
    if (message.includes('已取消')) throw error
    return null
  }
  return file
}

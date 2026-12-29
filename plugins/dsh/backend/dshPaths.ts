/** 插件私有目录的路径校验和多项删除。调用方在维护锁内确认归属后才可传入路径。 */
import { lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

/** 同一份配置可在不同平台使用，避免 Windows 把目录名解释成设备或已有目录。 */
export function reservedPathName(value: string): boolean {
  return value.endsWith('.') || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[.]|$)/i.test(value)
}

/** 禁止通过任意一级符号链接访问配置、备份或运行目录。缺失的尾部可以安全创建。 */
export function assertDshPath(root: string, target = root): string {
  const base = resolve(root)
  const absolute = resolve(target)
  const within = relative(base, absolute)
  if (within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) throw new Error('DSH 路径越界')
  let current = parse(absolute).root
  for (const segment of absolute.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, segment)
    let stat
    try { stat = lstatSync(current) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') break
      throw error
    }
    if (stat.isSymbolicLink()) throw new Error('DSH 配置和备份路径不允许符号链接')
  }
  return absolute
}

/** 先在同一文件系统摘除所有目标。文件被占用时还原原位置，避免只删了配置或版本标记。 */
export function removeDshEntries(root: string, targets: string[]): void {
  const base = assertDshPath(root)
  const paths = targets.map(target => assertDshPath(base, target))
  if (paths.includes(base)) throw new Error('不可移除插件数据根目录')
  const retired = mkdtempSync(join(base, '.enest-delete-'))
  const moved: { source: string; dest: string }[] = []
  try {
    for (const source of paths) {
      const dest = join(retired, String(moved.length))
      renameSync(source, dest)
      moved.push({ source, dest })
    }
  } catch (error) {
    const failures: string[] = []
    for (const { source, dest } of moved.reverse()) {
      try { renameSync(dest, source) } catch { failures.push(source) }
    }
    if (failures.length) throw new Error(`删除中断，部分文件保存在 ${retired}。请手动恢复 ${failures.join('、')}`)
    rmSync(retired, { recursive: true, force: true })
    throw error
  }
  try { rmSync(retired, { recursive: true, force: true, maxRetries: 3 }) }
  catch { throw new Error(`已移除，但部分文件仍被占用。请关闭占用程序后清理 ${retired}`) }
}

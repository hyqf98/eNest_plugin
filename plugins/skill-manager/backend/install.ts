/**
 * 技能的落盘：写入主副本、建软链、卸载、备份。
 * 这是整个插件里唯一直接写用户目录的地方，边界最严：
 * 1. 目标目录只能是主副本目录或已知的工具目录，页面传来的路径必须落在其中之一；
 * 2. 技能目录名只允许小写字母、数字、连字符，不能跳出；
 * 3. 同名不覆盖：后来者写成 <名称>.<来源>；
 * 4. 卸载和更新前先整个备份到插件私有目录；
 * 5. 删除和搬迁前用宿主的原生确认框，页面传来的 confirmed 字段不起作用。
 */
import { lstat, mkdir, mkdtemp, readdir, rename, rm, symlink, unlink, writeFile, realpath, copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { assertDirName, assertRelativePath } from './skills.ts'
import type { DownloadedFile } from './download.ts'
import { BUILTIN_TOOLS, expandHome, type CustomTool, type ToolDef } from './paths.ts'

/** Windows 上没有开发者模式时建不了软链，退回拷贝 */
export type LinkMode = 'symlink' | 'copy'
export interface LinkResult {
  toolId: string
  mode: LinkMode
  ok: boolean
  error?: string
  /** 关闭统一管理拷贝时：实际存成的文件夹名。目标位置已被占用（如同名的软链）会换名字，界面要如实告诉用户 */
  dirName?: string
  renamed?: boolean
}

function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error) }

function backupRoot(pluginDataPath?: string): string {
  return pluginDataPath ? join(pluginDataPath, 'skill-backup') : join(homedir(), '.enest', 'skill-backup')
}

/** 主副本目录：设置里的 mainPath，必须是绝对路径。 */
export function mainDir(mainPath: string): string { return resolve(mainPath) }

/** 某个工具的技能目录，本机没有的返回 null。 */
export async function toolDir(tool: ToolDef): Promise<string | null> {
  const home = homedir()
  for (const p of [tool.path, ...(tool.alt ? [tool.alt] : [])]) {
    const abs = expandHome(p, home)
    try { if ((await lstat(abs)).isDirectory()) return await realpath(abs) } catch { /* 下一个 */ }
  }
  return null
}

/** 页面传来的技能目录必须落在主副本或某个工具目录内，且只深一层。 */
export async function assertKnownSkillDir(raw: unknown, mainPath: string, custom: readonly CustomTool[]): Promise<string> {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.includes('\0') || raw.length > 2048) throw new Error('技能目录不合法')
  const roots = [mainDir(mainPath)]
  for (const t of [...BUILTIN_TOOLS, ...custom]) {
    roots.push(expandHome(t.path, homedir()))
    if (t.alt) roots.push(expandHome(t.alt, homedir()))
  }
  const norm = raw.replace(/[\\/]+$/, '')
  const ok = roots.some(r => { const rr = resolve(r).replace(/[\\/]+$/, ''); return norm.startsWith(rr + sep) && norm.slice(rr.length + 1).split(sep).length === 1 })
  if (!ok) throw new Error('技能目录不在已知的技能路径内')
  return norm
}

/** 目标已存在时不覆盖，返回一个带后缀的新名字：foo → foo.trae */
export async function freeDirName(parent: string, name: string, suffix: string): Promise<{ dir: string; renamed: boolean }> {
  const clean = suffix.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32) || 'dup'
  const candidates = [name, `${name}.${clean}`, `${name}.${clean}2`, `${name}.${clean}3`]
  for (const dir of candidates) {
    try { await lstat(join(parent, dir)); continue } catch { return { dir, renamed: dir !== name } }
  }
  throw new Error(`「${name}」同名目录太多，请先清理`)
}

/**
 * 把下载好的文件写进 parent/dir。先写到临时目录，全部成功后再改名。
 * 目标已经存在时直接失败，绝不删已有的目录：同名不覆盖是硬规则，后来者由调用方用 freeDirName 换名字。
 */
export async function writeSkillFiles(parent: string, dir: string, files: DownloadedFile[]): Promise<string> {
  assertDirName(dir)
  for (const f of files) assertRelativePath(f.path)
  const target = join(parent, dir)
  try { await lstat(target); throw new Error(`「${dir}」已经存在，没有覆盖`) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  await mkdir(parent, { recursive: true, mode: 0o755 })
  const temp = join(parent, `.${dir}.install-${process.pid}-${Date.now()}`)
  try {
    await mkdir(temp, { mode: 0o755 })
    for (const f of files) {
      const full = join(temp, f.path)
      await mkdir(dirname(full), { recursive: true, mode: 0o755 })
      await writeFile(full, f.bytes, { mode: 0o644 })
    }
    await rename(temp, target)
    return target
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/** 备份的硬上限：技能里不该有这么多文件或这么深的目录，超了说明不是普通技能 */
const BACKUP_MAX_FILES = 5000
const BACKUP_MAX_DEPTH = 16

/**
 * 整个目录复制一份到备份区，返回备份路径。
 * 备份不成一定抛错：卸载和更新都靠它兜底，悄悄返回空会让调用方在没备份的情况下照删不误。
 * 技能里的软链不复制（只备份数据本身）。
 */
export async function backupSkill(skillDir: string, pluginDataPath?: string): Promise<string> {
  const name = skillDir.split(sep).pop() ?? 'skill'
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const root = backupRoot(pluginDataPath)
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (!(await lstat(root)).isDirectory()) throw new Error('技能备份目录不可用')
  const dest = await mkdtemp(join(root, stamp + '-' + name + '-'))
  try {
    let count = 0
    const walk = async (from: string, to: string, depth: number): Promise<void> => {
      if (depth > BACKUP_MAX_DEPTH) throw new Error(`目录嵌套超过 ${BACKUP_MAX_DEPTH} 层`)
      for (const entry of await readdir(from, { withFileTypes: true })) {
        if (++count > BACKUP_MAX_FILES) throw new Error(`文件超过 ${BACKUP_MAX_FILES} 个`)
        const src = join(from, entry.name), dst = join(to, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) { await mkdir(dst, { recursive: true }); await walk(src, dst, depth + 1) }
        else if (entry.isFile()) await copyFile(src, dst)
      }
    }
    await walk(skillDir, dest, 0)
    return dest
  } catch (error) {
    // 没复制全的备份比没有更危险：清掉，别让用户以为找得回来
    await rm(dest, { recursive: true, force: true }).catch(() => undefined)
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`备份没成功（${reason}），为了不丢数据，这一步没有做`)
  }
}

/**
 * 在工具目录里给一个技能建软链；建不了（Windows 没开发者模式）就拷贝。
 * 目标已存在时：是软链且 force 为真就替换软链；是真实目录一律拒绝，force 也不删用户的技能。
 */
export async function linkSkill(tool: ToolDef, skillDir: string, force = false): Promise<LinkResult> {
  const dir = await toolDir(tool)
  if (!dir) return { toolId: tool.id, mode: 'symlink', ok: false, error: '本机没有这个工具的目录' }
  const name = skillDir.split(sep).pop() ?? ''
  const target = join(dir, name)
  try {
    const info = await lstat(target)
    const existing = await realpath(target).catch(() => null)
    if (existing && existing === await realpath(skillDir)) return { toolId: tool.id, mode: 'symlink', ok: true }
    if (info.isSymbolicLink()) {
      if (!force) return { toolId: tool.id, mode: 'symlink', ok: false, error: '同名软链指向其他位置，请核对目录' }
      // 只替换软链本身，不递归进去
      await unlink(target)
    } else {
      return { toolId: tool.id, mode: 'symlink', ok: false, error: `已有一个同名的真实目录「${name}」，没有动它` }
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  // 只能拷贝的工具直接复制
  if (tool.copyOnly) return copySkill(skillDir, target, tool.id)
  await mkdir(dir, { recursive: true, mode: 0o755 })
  try {
    await symlink(skillDir, target, process.platform === 'win32' ? 'junction' : 'dir')
    return { toolId: tool.id, mode: 'symlink', ok: true }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM' || process.platform === 'win32') {
      const copied = await copySkill(skillDir, target, tool.id)
      return copied.ok ? { ...copied, mode: 'copy' as LinkMode, error: '系统不允许建软链，已改为拷贝' } : copied
    }
    throw error
  }
}

/** 把技能目录整个复制一份。目标已存在时失败，不删已有的东西。 */
async function copySkill(from: string, to: string, toolId: string): Promise<LinkResult> {
  try {
    try { await lstat(to); return { toolId, mode: 'copy', ok: false, error: `目标「${to.split(sep).pop()}」已存在，没有覆盖` } } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    const temp = await mkdtemp(join(dirname(to), '.skill-copy-'))
    let count = 0
    const walk = async (f: string, t: string): Promise<void> => {
      for (const entry of await readdir(f, { withFileTypes: true })) {
        if (++count > 5000) throw new Error('文件超过 5000 个')
        const src = join(f, entry.name), dst = join(t, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) { await mkdir(dst, { recursive: true }); await walk(src, dst) }
        else if (entry.isFile()) await copyFile(src, dst)
      }
    }
    try {
      await walk(from, temp)
      await rename(temp, to)
    } catch (error) {
      await rm(temp, { recursive: true, force: true }).catch(() => {})
      throw error
    }
    return { toolId, mode: 'copy', ok: true }
  } catch (error) { return { toolId, mode: 'copy', ok: false, error: errorText(error) } }
}

/**
 * 删掉工具目录里指向主副本的软链。只删软链，不碰真实目录。
 * 同名的软链不一定是我们建的：用户可能自己链到别处。只有解析后和主副本是同一个目录才删。
 */
export async function unlinkSkill(tool: ToolDef, skillDir: string): Promise<boolean> {
  const dir = await toolDir(tool)
  if (!dir) return false
  const name = skillDir.split(sep).pop() ?? ''
  const target = join(dir, name)
  try {
    const info = await lstat(target)
    if (!info.isSymbolicLink()) return false
    // 两边都解析成真实路径再比；任何一边解析不了（目标已不存在）就不动它
    const [linkReal, mainReal] = await Promise.all([realpath(target), realpath(skillDir)])
    if (linkReal !== mainReal) return false
    await unlink(target)
    return true
  } catch { return false }
}

/** 判断一个目录是不是软链。 */
export async function isSymlink(path: string): Promise<boolean> {
  try { return (await lstat(path)).isSymbolicLink() } catch { return false }
}

/**
 * 统一管理关着时的安装：不下到主副本，而是把文件分别写进勾中的每个工具目录。
 * 返回每个工具的结果。只写本机有目录的工具。
 */
export async function installCopies(tools: ToolDef[], name: string, files: DownloadedFile[]): Promise<LinkResult[]> {
  const out: LinkResult[] = []
  for (const tool of tools) {
    const dir = await toolDir(tool)
    if (!dir) { out.push({ toolId: tool.id, mode: 'copy', ok: false, error: '本机没有这个工具的目录' }); continue }
    try {
      const picked = await freeDirName(dir, name, tool.id)
      await writeSkillFiles(dir, picked.dir, files)
      out.push({ toolId: tool.id, mode: 'copy', ok: true, dirName: picked.dir, renamed: picked.renamed })
    } catch (error) { out.push({ toolId: tool.id, mode: 'copy', ok: false, error: errorText(error) }) }
  }
  return out
}

export { assertDirName }

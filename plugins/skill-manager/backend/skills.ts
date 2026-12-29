/**
 * 扫描技能目录、解析 SKILL.md、列文件树。
 * 这一层直接用 node:fs 读用户主目录下的技能文件夹。和 hosts-manager 读 /etc/hosts 一样，
 * 属于「管理固定系统位置」的插件，宿主没有对应的句柄入口。
 * 所有路径在拼接前都经过校验，技能名不能含分隔符和 ..，防止页面传来的名字跳出目录。
 */
import { readdir, readFile, open, lstat, readlink, realpath, mkdir, writeFile, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, sep, dirname } from 'node:path'
import { BUILTIN_TOOLS, expandHome, type CustomTool, type ToolDef, type ToolState } from './paths.ts'

/** 技能名：小写字母、数字、连字符，1 到 64 位。SKILL.md 规范要求 name 与目录名一致。 */
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

export interface SkillMeta {
  name: string
  description: string
  license?: string
  version?: string
  author?: string
  /** 头部里出现的其他字段，原样保留 */
  extra: Record<string, string>
  /** 头部解析有没有出错 */
  frontmatterError?: string
}

export interface InstalledSkill {
  /** 实际目录名。同名技能保留两份时，后来者带来源后缀，如 foo.trae */
  dir: string
  /** 用本插件装的才有：安装时记下的来源，更新时用 */
  origin?: { source: string; repo: unknown; clawhub: unknown; installedAt: number | null }
  /** SKILL.md 里写的 name，没有就等于 dir */
  name: string
  /** 所在工具目录的 id */
  toolId: string
  /** 绝对路径 */
  path: string
  /** 这一项本身是不是软链 */
  isLink: boolean
  /** 软链指向的目标；断了时为 null */
  linkTarget: string | null
  /** 软链是否断了 */
  linkBroken: boolean
  meta: SkillMeta | null
  /** 没有有效的 SKILL.md */
  invalid: boolean
  /** 文件数和总字节数 */
  fileCount: number
  totalBytes: number
}

export interface TreeNode {
  name: string
  path: string
  kind: 'dir' | 'file'
  size?: number
  isLink?: boolean
  children?: TreeNode[]
}

const MAX_DEPTH = 8
const MAX_ENTRIES = 2000
const MAX_SKILL_MD = 1024 * 1024

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 校验技能目录名，不合法直接抛错。 */
export function assertDirName(name: unknown): string {
  if (typeof name !== 'string' || !NAME_RE.test(name) && !/^[a-z0-9][a-z0-9-]{0,63}\.[a-z0-9][a-z0-9-]{0,31}$/.test(name)) {
    throw new Error('技能名不合法')
  }
  if (name.includes('..') || name.includes('/') || name.includes('\\')) throw new Error('技能名不合法')
  return name
}

/** 校验技能内的相对路径，不能跳出技能目录。返回规范化后的相对路径。 */
export function assertRelativePath(rel: unknown): string {
  if (typeof rel !== 'string' || !rel || rel.length > 1024 || rel.includes('\0')) throw new Error('文件路径不合法')
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[A-Za-z]:/.test(rel)) throw new Error('文件路径必须是相对路径')
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  for (const part of parts) if (part === '..') throw new Error('文件路径不能跳出技能目录')
  return parts.join('/')
}

/** 解析 YAML 风格的 SKILL.md 头部。只认简单的 key: value，够用且不会因为复杂的 YAML 出错。 */
export function parseFrontmatter(text: string): SkillMeta | null {
  const normalized = text.replace(/\r\n/g, '\n')
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalized)
  if (!m) return null
  const body = m[1]
  const fields: Record<string, string> = {}
  const extra: Record<string, string> = {}
  let currentKey = ''
  for (const line of body.split('\n')) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (kv) {
      currentKey = kv[1]
      let value = kv[2].trim()
      // 去掉包住值的引号
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
      fields[currentKey] = value
      if (currentKey !== 'name' && currentKey !== 'description' && currentKey !== 'license' && currentKey !== 'version' && currentKey !== 'author') extra[currentKey] = value
      continue
    }
    // 续行：缩进的列表或多行值，拼到上一个字段
    if (currentKey && /^\s+/.test(line) && line.trim()) {
      fields[currentKey] = (fields[currentKey] + ' ' + line.trim()).trim()
      if (currentKey in extra) extra[currentKey] = fields[currentKey]
    }
  }
  const name = fields.name ?? ''
  const description = fields.description ?? ''
  const meta: SkillMeta = { name, description, extra }
  if (fields.license) meta.license = fields.license
  if (fields.version) meta.version = fields.version
  if (fields.author) meta.author = fields.author
  // metadata 是嵌套块，里面的 author/version 被当成续行拼进了 metadata 字段，这里再拆一次
  const metadata = fields.metadata
  if (metadata) {
    const sub = /(author|version)\s*[:=]\s*([^\s,}]+)/g
    let sm: RegExpExecArray | null
    while ((sm = sub.exec(metadata))) {
      if (sm[1] === 'author' && !meta.author) meta.author = sm[2]
      if (sm[1] === 'version' && !meta.version) meta.version = sm[2]
    }
  }
  if (!name || name.length > 64) {
    return { ...meta, frontmatterError: 'name 缺失或超过 64 字符' }
  }
  return meta
}

async function readSkillMeta(dir: string): Promise<SkillMeta | null> {
  let text: string
  try {
    const stat = await lstat(join(dir, 'SKILL.md'))
    if (stat.size > MAX_SKILL_MD) return { name: '', description: '', extra: {}, frontmatterError: 'SKILL.md 超过 1 MB' }
    text = await readFile(join(dir, 'SKILL.md'), 'utf8')
  } catch {
    return null
  }
  return parseFrontmatter(text)
}

/** 列出一个技能目录的文件树。跳过 .git 和 node_modules，深度和数量有上限。 */
export async function listTree(root: string): Promise<TreeNode[]> {
  const out: TreeNode[] = []
  let count = 0
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || count >= MAX_ENTRIES) return
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (count >= MAX_ENTRIES) return
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.DS_Store') continue
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      const full = join(dir, entry.name)
      count++
      if (entry.isSymbolicLink()) {
        try {
          const target = await realpath(full)
          const st = await lstat(target)
          if (st.isDirectory()) {
            const node: TreeNode = { name: entry.name, path: childRel, kind: 'dir', isLink: true }
            out.push(node)
            await walk(full, childRel, depth + 1)
            continue
          }
          out.push({ name: entry.name, path: childRel, kind: 'file', size: st.size, isLink: true })
          continue
        } catch {
          out.push({ name: entry.name, path: childRel, kind: 'file', isLink: true })
          continue
        }
      }
      if (entry.isDirectory()) {
        out.push({ name: entry.name, path: childRel, kind: 'dir' })
        await walk(full, childRel, depth + 1)
      } else if (entry.isFile()) {
        try { const st = await lstat(full); out.push({ name: entry.name, path: childRel, kind: 'file', size: st.size }) } catch { out.push({ name: entry.name, path: childRel, kind: 'file' }) }
      }
    }
  }
  await walk(root, '', 0)
  return out
}

/** 把扁平的路径列表组装成嵌套树，前端直接渲染。 */
export function nestTree(flat: TreeNode[]): TreeNode[] {
  const byPath = new Map<string, TreeNode>()
  const roots: TreeNode[] = []
  for (const node of flat) byPath.set(node.path, node)
  for (const node of flat) {
    if (node.kind === 'dir') node.children = []
    const parent = dirname(node.path)
    if (parent === '.' || parent === node.path) { roots.push(node); continue }
    const p = byPath.get(parent)
    if (p && p.kind === 'dir') p.children!.push(node)
    else roots.push(node)
  }
  return roots
}

/** 检查各工具目录在不在。 */
export async function toolStates(custom: readonly CustomTool[]): Promise<ToolState[]> {
  const home = homedir()
  const check = async (p: string): Promise<boolean> => { try { const st = await lstat(expandHome(p, home)); return st.isDirectory() } catch { return false } }
  const out: ToolState[] = []
  for (const t of BUILTIN_TOOLS) {
    const path = await check(t.path) ? t.path : t.alt && await check(t.alt) ? t.alt : null
    out.push({ ...t, path: path ?? t.path, present: !!path, custom: false })
  }
  for (const t of custom) out.push({ ...t, present: await check(t.path), custom: true })
  return out
}

/** 扫一个工具目录下的所有技能。目录不存在时返回空数组。 */
export async function scanToolDir(tool: ToolDef): Promise<InstalledSkill[]> {
  const home = homedir()
  const candidates = [tool.path, ...(tool.alt ? [tool.alt] : [])].map(p => expandHome(p, home))
  let dir: string | null = null
  for (const c of candidates) { try { if ((await lstat(c)).isDirectory()) { dir = c; break } } catch { /* 下一个 */ } }
  if (!dir) return []
  const out: InstalledSkill[] = []
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch (e) { throw new Error(`读取 ${tool.path} 失败：${errorText(e)}`) }
  for (const entry of entries) {
    if (!entry.name.startsWith('.') && !entry.name.startsWith('_') && (entry.isDirectory() || entry.isSymbolicLink())) {
      const full = join(dir, entry.name)
      const isLink = entry.isSymbolicLink()
      let linkTarget: string | null = null
      let linkBroken = false
      let realDir = full
      if (isLink) {
        try {
          linkTarget = await readlink(full)
          const abs = resolve(dirname(full), linkTarget)
          if (!(await lstat(abs)).isDirectory()) linkBroken = true
          else realDir = await realpath(full)
        } catch { linkBroken = true }
      }
      if (linkBroken) {
        out.push({ dir: entry.name, name: entry.name, toolId: tool.id, path: full, isLink, linkTarget, linkBroken, meta: null, invalid: true, fileCount: 0, totalBytes: 0 })
        continue
      }
      const meta = await readSkillMeta(realDir)
      const tree = await listTree(realDir)
      const files = tree.filter(n => n.kind === 'file')
      out.push({
        dir: entry.name, name: meta?.name || entry.name, toolId: tool.id, path: full, isLink, linkTarget, linkBroken,
        meta, invalid: !meta || !!meta.frontmatterError,
        fileCount: files.length, totalBytes: files.reduce((n, f) => n + (f.size ?? 0), 0),
      })
    }
  }
  return out
}

/** 读技能里的一个文件。返回 null 表示不存在。路径必须留在技能目录内。 */
/** 预览正文最多读这么多字节。先看文件大小再读，超大文件只读前面一段，不整个读进内存 */
const PREVIEW_MAX_BYTES = 1024 * 1024

/** 预览用：读一个文本文件。和编辑器走同一套判断（软链不读、二进制不给正文），超过 PREVIEW_MAX_BYTES 只给前面一段。 */
export async function readSkillFile(skillDir: string, rel: unknown): Promise<{ path: string; text: string; size: number; truncated: boolean; kind: ReadResult['kind'] } | null> {
  const safe = assertRelativePath(rel)
  const file = await readForEdit(skillDir, safe)
  if (!file) return null
  const truncated = file.size > PREVIEW_MAX_BYTES
  return { path: safe, text: truncated ? file.text.slice(0, PREVIEW_MAX_BYTES) : file.text, size: file.size, truncated, kind: file.kind }
}

/** 文本的编辑上限。超过这个大小的文件只读，编辑器不打开。 */
const EDIT_MAX_BYTES = 1024 * 1024
/** 二进制文件的扩展名，这些不按文本打开 */
const BINARY_EXT = new Set(['pyc', 'exe', 'bin', 'dylib', 'so', 'dll', 'zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'wasm', 'pdf', 'class', 'o', 'a'])

export interface ReadResult {
  text: string
  size: number
  /** 毫秒时间戳，只用于显示「最后修改」 */
  mtime: number
  /** 内容指纹，保存时原样带回，用于判断「打开后文件有没有被外面改过」 */
  hash: string
  /** 文件类型：markdown / code / text / image / binary */
  kind: 'markdown' | 'code' | 'text' | 'image' | 'binary'
  editable: boolean
  truncated: boolean
}

/** 文本内容的指纹，保存时用来判断「打开后文件有没有被外面改过」。mtime 精度不够，用内容比。 */
export function contentHash(text: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = (h1 ^ c) * 0x01000193 >>> 0; h2 = (h2 + c * 31 + i) >>> 0 }
  return h1.toString(16) + h2.toString(16)
}

export function fileKind(name: string): ReadResult['kind'] {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'md' || ext === 'mdx' || ext === 'markdown') return 'markdown'
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'].includes(ext)) return 'image'
  if (BINARY_EXT.has(ext)) return 'binary'
  if (['sh', 'bash', 'zsh', 'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'rb', 'go', 'rs', 'java', 'json', 'yaml', 'yml', 'toml', 'xml', 'css', 'html', 'sql'].includes(ext)) return 'code'
  return 'text'
}

/** 编辑器用：读文件并带上修改时间和类型。 */
export async function readForEdit(skillDir: string, rel: unknown): Promise<ReadResult | null> {
  const safe = assertRelativePath(rel)
  const root = resolve(skillDir)
  const full = resolve(root, safe)
  if (full !== root && !full.startsWith(root + sep)) throw new Error('文件路径超出技能目录')
  let st
  try { st = await lstat(full) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e }
  if (!st.isFile() || st.isSymbolicLink()) return null
  const kind = fileKind(safe)
  if (kind === 'image' || kind === 'binary') {
    return { text: '', size: st.size, mtime: st.mtimeMs, hash: contentHash(''), kind, editable: false, truncated: false }
  }
  // 文件比预览上限大就只读前面一段，不整个读进内存。这种文件本来就不能编辑，指纹只对读到的部分负责
  if (st.size > PREVIEW_MAX_BYTES) {
    const handle = await open(full, 'r')
    try {
      const buf = Buffer.alloc(PREVIEW_MAX_BYTES)
      const { bytesRead } = await handle.read(buf, 0, PREVIEW_MAX_BYTES, 0)
      const text = buf.subarray(0, bytesRead).toString('utf8')
      return { text, size: st.size, mtime: st.mtimeMs, hash: contentHash(text), kind, editable: false, truncated: true }
    } finally { await handle.close() }
  }
  const text = await readFile(full, 'utf8')
  return {
    text, size: st.size, mtime: st.mtimeMs, hash: contentHash(text), kind,
    editable: st.size <= EDIT_MAX_BYTES,
    truncated: false,
  }
}

/**
 * 保存文件。expectedHash 是打开时带回来的内容指纹：文件内容变了（被外面改过）就拒绝保存，
 * 由页面让用户选「重新加载」还是「保留我的」。不传 expectedHash 表示新建文件或强制覆盖。
 * 先写临时文件再改名，中途失败原文件不动。
 */
export async function writeSkillFile(skillDir: string, rel: unknown, text: unknown, expectedHash: unknown): Promise<{ hash: string; size: number }> {
  const safe = assertRelativePath(rel)
  if (typeof text !== 'string') throw new Error('内容必须是文本')
  if (Buffer.byteLength(text, 'utf8') > EDIT_MAX_BYTES) throw new Error('文件超过 1 MB，不能在插件里编辑')
  const root = resolve(skillDir)
  const full = resolve(root, safe)
  if (full !== root && !full.startsWith(root + sep)) throw new Error('文件路径超出技能目录')
  if (fileKind(safe) === 'binary') throw new Error('二进制文件不能编辑')
  // 有没有被外面改过：比内容，不比 mtime
  let currentText: string | null = null
  try {
    const st = await lstat(full)
    if (!st.isFile()) throw new Error('目标不是普通文件')
    currentText = await readFile(full, 'utf8')
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
  if (currentText !== null && typeof expectedHash === 'string' && expectedHash && contentHash(currentText) !== expectedHash) {
    throw Object.assign(new Error('文件在插件外被修改'), { code: 'STALE' })
  }
  if (currentText === null && typeof expectedHash === 'string' && expectedHash) throw new Error('文件已被删除')
  await mkdir(dirname(full), { recursive: true, mode: 0o755 })
  const temp = `${full}.save-${process.pid}-${Date.now()}`
  await writeFile(temp, text, { mode: 0o644 })
  try { await rename(temp, full) } catch (e) { await rm(temp, { force: true }).catch(() => {}); throw e }
  const after = await lstat(full)
  return { hash: contentHash(text), size: after.size }
}

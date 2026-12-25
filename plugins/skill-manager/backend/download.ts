/**
 * 从 GitHub 仓库下载一个子目录。所有数据源最终都指向 GitHub 上的一个路径，所以下载逻辑只有这一套。
 * 策略是下整个仓库的 zip 再挑子目录，而不是用 GitHub 的目录树接口逐个文件拉：
 * 匿名调用目录树接口每小时只有 60 次配额（实测），装几个技能就会卡住；zip 下载不占这个配额。
 * 网络全部经宿主的 network.*，沿用用户的代理配置。解压用 fflate。
 */
import { unzipSync } from 'fflate'
import { hostDownload, logMessage } from './runtime.ts'

/** 一次下载的上限。技能仓库一般几兆，给到 64 MB；再大的是合集仓库，为一个技能下几百兆不划算 */
const MAX_ZIP_BYTES = 64 * 1024 * 1024
/** 解压后的上限，防 zip 炸弹 */
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024
const MAX_UNPACKED_FILES = 20000

export interface RepoLocation {
  owner: string
  repo: string
  /** 分支或标签，默认 main */
  ref?: string
  /** 仓库内的子目录，空数组表示整个仓库 */
  subpath: string[]
}

export interface DownloadedFile { path: string; bytes: Uint8Array }

const MIRRORS = ['https://gh-proxy.com/', 'https://ghproxy.net/']

/** 解析各种 GitHub 地址，抽成 owner/repo/ref/subpath。不认的返回 null。 */
export function parseGithubUrl(input: string): RepoLocation | null {
  let url: URL
  try { url = new URL(input.trim()) } catch { return null }
  if (!/^(github\.com|www\.github\.com)$/.test(url.hostname)) return null
  const seg = url.pathname.split('/').filter(Boolean).map(s => decodeURIComponent(s))
  if (seg.length < 2) return null
  const [owner, repoRaw, kind, ref, ...rest] = seg
  const repo = repoRaw.replace(/\.git$/i, '')
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null
  if (kind === undefined) return { owner, repo, ref: undefined, subpath: [] }
  if (kind === 'tree' || kind === 'blob') return { owner, repo, ref, subpath: rest }
  if (kind === 'archive') {
    // /archive/refs/heads/main.zip 或 /archive/refs/tags/v1.0.0.zip 或 /archive/v1.0.0.zip
    const tail = [ref, ...rest].filter(Boolean).join('/')
    const cleaned = tail.replace(/^refs\/(heads|tags)\//, '').replace(/\.zip$/i, '')
    return { owner, repo, ref: cleaned || undefined, subpath: [] }
  }
  if (kind === 'releases') return null
  return null
}

/** 把 owner/repo/ref/subpath 拼回可读的 GitHub 地址，只用于显示。 */
export function repoUrl(loc: RepoLocation): string {
  const base = `https://github.com/${loc.owner}/${loc.repo}`
  if (!loc.subpath.length) return base
  return `${base}/tree/${loc.ref ?? 'HEAD'}/${loc.subpath.map(encodeURIComponent).join('/')}`
}

/** 换个地址结果也一样、不值得试镜像的错误：仓库太大、地址不存在。试了只会让用户白等。 */
export class NoRetryError extends Error {
  constructor(message: string) { super(message); this.name = 'NoRetryError' }
}

/**
 * 下载仓库压缩包。走宿主的流式接口：network.fetch 一次最多回 4 MiB，传更大的上限宿主会直接拒绝。
 * GitHub 对大仓库不报大小、改用分块传输，「太大」要读到上限时宿主才回 response body too large，
 * 所以这种情况是先下了 MAX_ZIP_BYTES 才失败的。
 */
async function fetchZip(url: string): Promise<Uint8Array> {
  let res
  try {
    res = await hostDownload(url, { timeoutMs: 60_000, maxBytes: MAX_ZIP_BYTES })
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    if (/too large|size limit|exceed/i.test(text)) throw new NoRetryError(`仓库压缩包超过 ${Math.round(MAX_ZIP_BYTES / 1024 / 1024)} MB，这里装不了。请到仓库页面单独下载需要的那个技能`)
    throw new Error(`下载失败：${text}`)
  }
  if (res.status === 404 || res.status === 410) throw new NoRetryError(`这个地址不存在（HTTP ${res.status}），检查一下仓库路径和分支名`)
  if (res.status < 200 || res.status >= 300) throw new Error(`下载失败：HTTP ${res.status}`)
  if (res.bytes.byteLength < 4) throw new Error('下载内容为空')
  return res.bytes
}

/** 下载仓库 zip。直连失败时按顺序试镜像；换地址也没用的错误不试。 */
export async function downloadRepoZip(loc: RepoLocation, useMirror: boolean): Promise<Uint8Array> {
  const ref = loc.ref || 'HEAD'
  const direct = `https://codeload.github.com/${loc.owner}/${loc.repo}/zip/${ref}`
  try {
    return await fetchZip(direct)
  } catch (error) {
    if (error instanceof NoRetryError) throw error
    if (!useMirror) throw error
    logMessage('warn', 'skill-manager', `直连 GitHub 失败，改走镜像：${(error as Error).message}`)
  }
  let lastError: unknown = null
  for (const mirror of MIRRORS) {
    try {
      return await fetchZip(`${mirror}https://github.com/${loc.owner}/${loc.repo}/archive/${ref}.zip`)
    } catch (error) {
      if (error instanceof NoRetryError) throw error
      lastError = error
    }
  }
  throw new Error(`GitHub 直连和镜像都失败：${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

/** 在解压出的文件里，挑出 subpath 下面的，返回去掉前缀后的相对路径。 */
export function pickSubtree(files: DownloadedFile[], subpath: string[]): DownloadedFile[] {
  if (!subpath.length) return files
  const prefix = subpath.join('/') + '/'
  return files.filter(f => f.path.startsWith(prefix)).map(f => ({ path: f.path.slice(prefix.length), bytes: f.bytes }))
}

/** 列出仓库根下所有一级目录，每个可能是一个技能。用于「从链接安装」时列出可选项。 */
export function topLevelDirs(files: DownloadedFile[]): string[] {
  const dirs = new Set<string>()
  for (const f of files) {
    const i = f.path.indexOf('/')
    if (i > 0) dirs.add(f.path.slice(0, i))
  }
  return [...dirs].sort()
}

/**
 * 解压 zip。zip 里每个条目的名字不可信，必须逐个校验：
 * 不能跳出目录（..）、不能是绝对路径、总大小和文件数有上限。返回的 path 已去掉仓库顶层目录。
 */
export function unpackRepoZip(zip: Uint8Array): DownloadedFile[] {
  let entries: Record<string, Uint8Array>
  try { entries = unzipSync(zip) } catch (error) { throw new Error(`压缩包损坏或不是 zip：${(error as Error).message}`) }
  const names = Object.keys(entries).filter(n => !n.endsWith('/'))
  if (names.length > MAX_UNPACKED_FILES) throw new Error(`仓库文件过多（${names.length} 个，上限 ${MAX_UNPACKED_FILES}）`)
  // 顶层目录名形如 repo-main/，所有文件都在它下面
  const top = names[0]?.split('/')[0]
  if (!top || !names.every(n => n.startsWith(top + '/'))) throw new Error('压缩包结构不符合预期')
  const out: DownloadedFile[] = []
  let total = 0
  for (const name of names) {
    const rel = name.slice(top.length + 1)
    if (!rel || isUnsafePath(rel)) continue
    const bytes = entries[name]
    total += bytes.byteLength
    if (total > MAX_UNPACKED_BYTES) throw new Error('解压后内容过大')
    out.push({ path: rel, bytes })
  }
  return out
}

/** 危险路径：绝对、含 ..、含反斜杠或空字节、指向符号链接。 */
export function isUnsafePath(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return true
  const parts = rel.split('/')
  return parts.some(p => p === '..' || p === '')
}

/** 解压一个文件直接在根目录的 zip（ClawHub 的格式），不剥顶层目录。校验规则和 unpackRepoZip 一样。 */
export function unpackFlatZip(zip: Uint8Array): DownloadedFile[] {
  let entries: Record<string, Uint8Array>
  try { entries = unzipSync(zip) } catch (error) { throw new Error(`压缩包损坏或不是 zip：${(error as Error).message}`) }
  const names = Object.keys(entries).filter(n => !n.endsWith('/'))
  if (names.length > MAX_UNPACKED_FILES) throw new Error(`文件过多（${names.length} 个）`)
  const out: DownloadedFile[] = []
  let total = 0
  for (const name of names) {
    if (isUnsafePath(name)) continue
    const bytes = entries[name]
    total += bytes.byteLength
    if (total > MAX_UNPACKED_BYTES) throw new Error('解压后内容过大')
    out.push({ path: name, bytes })
  }
  if (!out.length) throw new Error('压缩包是空的')
  return out
}

/**
 * 在仓库文件里找出所有技能：每个含 SKILL.md 的目录都是一个。
 * skills.sh 只给出 owner/repo 不给子目录，魔搭有时也只给到仓库，靠这个列出可选项让用户勾。
 * 返回的 subpath 是技能目录相对仓库根的路径，整个仓库根有 SKILL.md 时为空数组。
 */
export function findSkillsInRepo(files: DownloadedFile[]): Array<{ name: string; subpath: string[]; description: string }> {
  const skillFiles = files.filter(f => f.path === 'SKILL.md' || f.path.endsWith('/SKILL.md'))
  const out: Array<{ name: string; subpath: string[]; description: string }> = []
  for (const f of skillFiles) {
    const dir = f.path === 'SKILL.md' ? '' : f.path.slice(0, -'/SKILL.md'.length)
    const subpath = dir ? dir.split('/') : []
    if (subpath.length > 6) continue
    const text = new TextDecoder().decode(f.bytes).replace(/\r\n/g, '\n')
    const m = /^---\n([\s\S]*?)\n---/.exec(text)
    const desc = m ? (/^description:\s*(.*)$/m.exec(m[1])?.[1] ?? '').trim().replace(/^["']|["']$/g, '') : ''
    out.push({ name: subpath[subpath.length - 1] ?? '', subpath, description: desc.slice(0, 500) })
  }
  out.sort((a, b) => a.subpath.join('/').localeCompare(b.subpath.join('/')))
  return out
}

/** 下载并解压，一步到位。 */
export async function fetchRepo(loc: RepoLocation, useMirror: boolean): Promise<DownloadedFile[]> {
  const zip = await downloadRepoZip(loc, useMirror)
  return unpackRepoZip(zip)
}

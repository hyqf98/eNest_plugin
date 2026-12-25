/**
 * 各 AI 工具的技能目录表。内置常用工具，用户可加自定义条目。
 * 路径是相对于用户主目录的，运行时再拼成绝对路径。国内版和国际版路径不同的工具两个都列，
 * 哪个存在就算装了。copyOnly 表示这个工具读不了目录外的软链，只能拷贝。
 */

export interface ToolDef {
  id: string
  name: string
  /** 相对主目录的路径，以 ~ 开头 */
  path: string
  /** 国内版和国际版路径不同的工具，另一个版本的路径。哪个存在就算装了 */
  alt?: string
  /** 读不了软链，只能拷贝 */
  copyOnly?: boolean
}

export interface ToolState extends ToolDef {
  /** 本机有没有这个目录 */
  present: boolean
  /** 用户定义的，不在内置表里 */
  custom: boolean
}

export const BUILTIN_TOOLS: readonly ToolDef[] = [
  { id: 'agents', name: '通用目录', path: '~/.agents/skills' },
  { id: 'claude', name: 'Claude Code', path: '~/.claude/skills' },
  { id: 'codex', name: 'Codex', path: '~/.codex/skills' },
  { id: 'gemini', name: 'Gemini CLI', path: '~/.gemini/skills' },
  { id: 'cursor', name: 'Cursor', path: '~/.cursor/skills' },
  { id: 'opencode', name: 'OpenCode', path: '~/.config/opencode/skills' },
  { id: 'trae', name: 'Trae', path: '~/.trae-cn/skills', alt: '~/.trae/skills' },
  { id: 'qoder', name: 'Qoder', path: '~/.qoder-cn/skills', alt: '~/.qoder/skills' },
  { id: 'codebuddy', name: 'CodeBuddy', path: '~/.codebuddy/skills' },
  { id: 'lingma', name: '灵码', path: '~/.lingma/skills' },
  { id: 'kimi', name: 'Kimi Code', path: '~/.kimi/skills' },
  { id: 'antigravity', name: 'Antigravity', path: '~/.gemini/config/skills', copyOnly: true },
] as const

export interface CustomTool extends ToolDef {
  custom: true
}

/** 把 ~ 开头的路径拼成绝对路径。其他开头的原样返回。 */
export function expandHome(p: string, home: string): string {
  if (p === '~') return home
  if (p.startsWith('~/')) return home + p.slice(1)
  return p
}

/** 把绝对路径缩回 ~ 开头，只用于显示。 */
export function collapseHome(p: string, home: string): string {
  return p === home || p.startsWith(home + '/') ? '~' + p.slice(home.length) : p
}

export function toolById(id: string, custom: readonly CustomTool[]): ToolDef | undefined {
  return BUILTIN_TOOLS.find(t => t.id === id) ?? custom.find(t => t.id === id)
}

/** 路径规范化：统一分隔符，去掉末尾斜杠，解析 ./ 和 ../，不碰文件系统。
 *  保留 Windows 盘符前缀（C:）和 UNC 开头（//server）。 */
export function normalizePath(p: string): string {
  const unc = /^[\\/]{2}/.test(p)
  const drive = /^[A-Za-z]:/.exec(p)
  const body = drive ? p.slice(drive[0].length) : p
  const abs = body.startsWith('/')
  const parts: string[] = []
  for (const seg of body.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue
    if (seg === '..') { if (parts.length && parts[parts.length - 1] !== '..') parts.pop(); continue }
    parts.push(seg)
  }
  const joined = parts.join('/')
  return (drive ? drive[0] : '') + (unc ? '//' : abs ? '/' : '') + joined
}

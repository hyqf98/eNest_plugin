/**
 * 插件设置。全部存在宿主统一的插件 KV 里，键前缀 settings.，页面和后端读写同一份。
 * 页面传来的设置一律当不可信输入校验后再写。
 */
import { homedir } from 'node:os'
import { parse } from 'node:path'
import { storageGet, storageSet } from './runtime.ts'
import { BUILTIN_TOOLS, type CustomTool } from './paths.ts'

export interface SkillManagerSettings {
  /** 统一管理总开关。开着：技能集中到 mainPath，各工具目录建软链。默认开 */
  unify: boolean
  /** 主副本目录，绝对路径。默认 ~/.agents/skills */
  mainPath: string
  /** 用户加的自定义工具 */
  customTools: CustomTool[]
  /** 上次安装时勾的工具 id。null 表示还没装过，首次按本机已装的全勾 */
  lastTools: string[] | null
  /** 启用翻译 */
  translate: boolean
  /** 译文语言代码 */
  targetLang: string
  /** 翻译服务：free（谷歌 / MyMemory）或 llm（国内大模型） */
  translateEngine: 'free' | 'llm'
  /** 国内大模型的接口地址和密钥引用。密钥只存引用，不存明文 */
  llmEndpoint: string
  llmSecretRef: string
  /** 启用的数据源 */
  sources: Record<string, boolean>
  /** GitHub 加速镜像 */
  githubMirror: boolean
  /** 用户加的自定义仓库 */
  customRepos: Array<{ id: string; url: string; host: string }>
  /** 自动检查更新 */
  autoUpdate: boolean
}

export const DEFAULT_SETTINGS: SkillManagerSettings = {
  unify: true,
  mainPath: '',
  customTools: [],
  lastTools: null,
  translate: true,
  targetLang: 'zh-CN',
  translateEngine: 'free',
  llmEndpoint: '',
  llmSecretRef: '',
  sources: { modelscope: true, skillhub: true, skillssh: true, clawhub: false },
  githubMirror: true,
  customRepos: [],
  autoUpdate: true,
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isString = (v: unknown, max = 4096): v is string => typeof v === 'string' && v.length <= max && !v.includes('\0')
/** macOS 和 Linux 上不该放用户技能的系统目录。Windows 另按盘符判 */
const SYSTEM_DIRS = new Set(['/etc', '/usr', '/var', '/tmp', '/bin', '/sbin', '/lib', '/boot', '/dev', '/proc', '/sys', '/opt', '/private', '/System', '/Library', '/Applications'])
// 只拦这些前缀。/var/folders、/private/var/folders 是 macOS 给每个用户的临时和沙盒目录，用户数据就在里面，不能拦
const SYSTEM_PREFIXES = ['/usr/', '/System/', '/Library/', '/private/etc', '/private/var/db', '/private/var/root', '/etc/']

/**
 * 主副本会被往里写、卸载时会在里面删文件夹，所以位置不能太宽或太要紧。
 * 返回拒绝的原因；可以用就返回空串。规则比壳的目录授权严：那边是提醒，这边直接不让设。
 */
export function mainPathProblem(raw: string): string {
  if (!raw.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(raw) && !raw.startsWith('\\\\')) return '主副本位置必须是绝对路径'
  // 根目录去掉尾斜杠就成空串了，所以先按原样判根
  const root = parse(raw).root
  if (raw.replace(/[\\/]+$/, '') === root || raw === root) return process.platform === 'win32' ? '不能把整个磁盘的根目录当技能目录' : '不能把文件系统的根目录当技能目录'
  const path = raw.replace(/[\\/]+$/, '')
  if (process.platform === 'win32') {
    const systemDrive = (process.env.SystemDrive || 'C:').toUpperCase()
    const driveRoot = parse(path).root.toUpperCase()
    if (driveRoot === `${systemDrive}\\`) return '不能把 Windows 系统盘当技能目录'
    if (driveRoot.startsWith('\\\\')) return '不能把网络共享的根目录当技能目录'
    return ''
  }
  const home = homedir().replace(/[\\/]+$/, '')
  if (path === home) return '不能把整个用户主目录当技能目录'
  if (home.startsWith(path + '/')) return '不能把用户主目录的上级目录当技能目录'
  if (SYSTEM_DIRS.has(path) || SYSTEM_PREFIXES.some(p => path.startsWith(p))) return '不能把系统目录当技能目录'
  // Windows 盘符路径（C:\...）在 macOS 和 Linux 上只是个相对名字
  if (/^[A-Za-z]:/.test(path)) return '主副本位置必须是绝对路径'
  return ''
}

/** 开关只认真正的布尔值。以前写成「不是 true 就当 false」，传进来 1、'yes' 这类值会把开关悄悄关掉 */
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'

const CUSTOM_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const CUSTOM_MAX = 64

/** 一条自定义工具哪里不合法。能用就返回空串。 */
function customToolProblem(item: unknown, taken: Set<string>, takenPaths: Set<string>): string {
  if (!isRecord(item)) return '自定义工具的格式不对'
  if (!isString(item.id, 64) || !CUSTOM_ID_RE.test(item.id)) return '自定义工具的 id 只能由字母、数字、连字符组成，且以字母或数字开头'
  if (BUILTIN_TOOLS.some(t => t.id === item.id)) return `「${item.id}」是内置工具的 id，不能重复`
  if (taken.has(item.id)) return `自定义工具的 id「${item.id}」重复了`
  if (!isString(item.name, 64) || !item.name.trim()) return '自定义工具要有个名字'
  if (!isString(item.path, 1024)) return '自定义工具的目录必须是绝对路径'
  const problem = mainPathProblem(item.path.replace(/^~(?=[/\\]|$)/, homedir()))
  if (problem) return `自定义工具的目录不可以用：${problem}`
  // 两个工具指向同一个目录时，装技能会往同一处建同名软链，后一个一定失败
  if (takenPaths.has(sameDirKey(item.path))) return `自定义工具「${item.name}」的目录和另一个自定义工具是同一个`
  return ''
}

/** 判断两个路径是不是同一个目录用的键：展开 ~、去尾斜杠、不分大小写（macOS 和 Windows 默认都不分） */
function sameDirKey(p: string): string { return p.replace(/^~(?=[/\\]|$)/, homedir()).replace(/[\\/]+$/, '').toLowerCase() }

/** 读旧数据时用：不合法的条目悄悄丢掉，不让一条坏数据把所有设置弄没 */
function asCustomTools(v: unknown): CustomTool[] {
  if (!Array.isArray(v)) return []
  const out: CustomTool[] = []
  for (const item of v.slice(0, CUSTOM_MAX)) {
    if (!customToolProblem(item, new Set(out.map(t => t.id)), new Set(out.map(t => sameDirKey(t.path))))) out.push({ id: (item as Record<string, unknown>).id as string, name: (item as Record<string, unknown>).name as string, path: (item as Record<string, unknown>).path as string, custom: true })
  }
  return out
}

/** 用户提交时用：任何一条不合法就整批拒绝。悄悄跳过会让一次手误把用户加好的工具全清空 */
function parseCustomTools(v: unknown): CustomTool[] {
  if (!Array.isArray(v)) throw new Error('自定义工具的格式不对')
  if (v.length > CUSTOM_MAX) throw new Error(`自定义工具最多 ${CUSTOM_MAX} 个`)
  const out: CustomTool[] = []
  for (const item of v) {
    const problem = customToolProblem(item, new Set(out.map(t => t.id)), new Set(out.map(t => sameDirKey(t.path))))
    if (problem) throw new Error(problem)
    out.push({ id: item.id as string, name: item.name as string, path: item.path as string, custom: true })
  }
  return out
}

function asRepos(v: unknown): SkillManagerSettings['customRepos'] {
  if (!Array.isArray(v)) return []
  const out: SkillManagerSettings['customRepos'] = []
  for (const item of v.slice(0, 64)) {
    if (!isRecord(item) || !isString(item.id, 64) || !isString(item.url, 2048) || !isString(item.host, 32)) continue
    if (!/^https?:\/\//i.test(item.url)) continue
    out.push({ id: item.id, url: item.url, host: item.host })
  }
  return out
}

/** 把存下来的原始值整理成完整设置，缺的用默认值补上，类型不对的丢掉。 */
export function normalizeSettings(raw: unknown, home: string): SkillManagerSettings {
  const r = isRecord(raw) ? raw : {}
  const defaultPath = home + '/.agents/skills'
  const sources = isRecord(r.sources) ? r.sources : {}
  const engine = r.translateEngine === 'llm' ? 'llm' : 'free'
  return {
    unify: r.unify === undefined ? DEFAULT_SETTINGS.unify : isBool(r.unify) ? r.unify : DEFAULT_SETTINGS.unify,
    mainPath: isString(r.mainPath, 1024) && !mainPathProblem(r.mainPath) ? r.mainPath : defaultPath,
    customTools: asCustomTools(r.customTools),
    lastTools: Array.isArray(r.lastTools) ? r.lastTools.filter((x): x is string => isString(x, 64)).slice(0, 64) : null,
    translate: r.translate === undefined ? DEFAULT_SETTINGS.translate : isBool(r.translate) ? r.translate : DEFAULT_SETTINGS.translate,
    targetLang: isString(r.targetLang, 16) ? r.targetLang : DEFAULT_SETTINGS.targetLang,
    translateEngine: engine,
    llmEndpoint: isString(r.llmEndpoint, 2048) ? r.llmEndpoint : '',
    llmSecretRef: isString(r.llmSecretRef, 256) ? r.llmSecretRef : '',
    sources: {
      modelscope: sources.modelscope === undefined ? DEFAULT_SETTINGS.sources.modelscope : isBool(sources.modelscope) ? sources.modelscope : DEFAULT_SETTINGS.sources.modelscope,
      skillhub: sources.skillhub === undefined ? DEFAULT_SETTINGS.sources.skillhub : isBool(sources.skillhub) ? sources.skillhub : DEFAULT_SETTINGS.sources.skillhub,
      skillssh: sources.skillssh === undefined ? DEFAULT_SETTINGS.sources.skillssh : isBool(sources.skillssh) ? sources.skillssh : DEFAULT_SETTINGS.sources.skillssh,
      clawhub: sources.clawhub === undefined ? DEFAULT_SETTINGS.sources.clawhub : isBool(sources.clawhub) ? sources.clawhub : DEFAULT_SETTINGS.sources.clawhub,
    },
    githubMirror: r.githubMirror === undefined ? DEFAULT_SETTINGS.githubMirror : isBool(r.githubMirror) ? r.githubMirror : DEFAULT_SETTINGS.githubMirror,
    customRepos: asRepos(r.customRepos),
    autoUpdate: r.autoUpdate === undefined ? DEFAULT_SETTINGS.autoUpdate : isBool(r.autoUpdate) ? r.autoUpdate : DEFAULT_SETTINGS.autoUpdate,
  }
}

export async function loadSettings(home: string): Promise<SkillManagerSettings> {
  return normalizeSettings(await storageGet('settings'), home)
}

/** 页面提交的改动。只接受它认识的字段，每个字段单独校验。 */
export async function saveSettings(home: string, patch: unknown): Promise<SkillManagerSettings> {
  if (!isRecord(patch)) throw new Error('settings patch must be an object')
  const current = await loadSettings(home)
  const next: SkillManagerSettings = { ...current }
  if ('unify' in patch) { if (!isBool(patch.unify)) throw new Error('统一管理开关的值不合法'); next.unify = patch.unify }
  if ('mainPath' in patch) {
    if (!isString(patch.mainPath, 1024)) throw new Error('主副本位置必须是绝对路径')
    const problem = mainPathProblem(patch.mainPath)
    if (problem) throw new Error(problem)
    next.mainPath = patch.mainPath
  }
  if ('customTools' in patch) next.customTools = parseCustomTools(patch.customTools)
  if ('lastTools' in patch) next.lastTools = patch.lastTools === null ? null : Array.isArray(patch.lastTools) ? patch.lastTools.filter((x): x is string => isString(x, 64)).slice(0, 64) : next.lastTools
  if ('translate' in patch) { if (!isBool(patch.translate)) throw new Error('翻译开关的值不合法'); next.translate = patch.translate }
  if ('targetLang' in patch) { if (!isString(patch.targetLang, 16)) throw new Error('译文语言不合法'); next.targetLang = patch.targetLang }
  if ('translateEngine' in patch) next.translateEngine = patch.translateEngine === 'llm' ? 'llm' : 'free'
  if ('llmEndpoint' in patch) { if (!isString(patch.llmEndpoint, 2048)) throw new Error('接口地址不合法'); next.llmEndpoint = patch.llmEndpoint }
  if ('llmSecretRef' in patch) { if (!isString(patch.llmSecretRef, 256)) throw new Error('密钥引用不合法'); next.llmSecretRef = patch.llmSecretRef }
  if ('sources' in patch && isRecord(patch.sources)) {
    for (const key of Object.keys(DEFAULT_SETTINGS.sources) as Array<keyof SkillManagerSettings['sources']>) {
      if (key in patch.sources) { if (!isBool(patch.sources[key])) throw new Error(`数据源「${key}」开关的值不合法`); next.sources[key] = patch.sources[key] }
    }
  }
  if ('githubMirror' in patch) { if (!isBool(patch.githubMirror)) throw new Error('镜像开关的值不合法'); next.githubMirror = patch.githubMirror }
  if ('customRepos' in patch) next.customRepos = asRepos(patch.customRepos)
  if ('autoUpdate' in patch) { if (!isBool(patch.autoUpdate)) throw new Error('自动更新开关的值不合法'); next.autoUpdate = patch.autoUpdate }
  await storageSet('settings', next)
  return next
}

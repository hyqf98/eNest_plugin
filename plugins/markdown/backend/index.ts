/**
 * markdown v2 后端 —— utilityProcess 入口。
 * 职责：本地 .md 持续读写（原子写 + watch）、目录树、最近文件、速记收件箱、
 * 图床（本地 assets / PicList / GitHub / 自定义 JS 沙箱）、用户主题索引、图片资产索引。
 * 零 npm 依赖：全部 Node 内置 + Node 22 原生 fetch/FormData。
 *
 * 存储模型（统一存储，不再自管 ~/.eNest/plugins 目录）：
 *  - 业务数据（config / recent / inbox / themes）全部走 host.request 的
 *    storage.get / storage.set，落宿主统一插件 KV；
 *  - 图片缓存与「存本地」图片是文件型数据，写在宿主授权数据目录
 *    {pluginDataPath}/（cache/ 可重建、assets/ 为业务文件）；
 *  - token 不进 KV 明文：config 只保存 vault secretRef，上传时经
 *    secret.resolve 解出使用，明文不落盘、不回渲染层。
 *
 * 安全约定：
 *  - 路径越界一律拒绝：文件只允许打开用户经选择器/拖拽授权过的路径或其所在工作根内；
 *  - 自定义上传脚本在 node:vm 中执行，无 require/process/fs，15s 超时；
 *  - 凭证只经宿主密钥库（vault），脚本明文与错误消息不带 token。
 */
import { createHash, randomUUID, webcrypto } from 'node:crypto'
import { constants } from 'node:fs'
import { readFile, writeFile, mkdir, readdir, stat, rm, copyFile, lstat, realpath, open } from 'node:fs/promises'
import { dirname, join, relative, resolve, basename, extname, isAbsolute, sep } from 'node:path'
import vm from 'node:vm'
import { documentMethods } from './documents'

type Request = {
  type?: string
  id?: number
  pluginId?: string
  generation?: number
  wcId?: number
  context?: unknown
  method?: string
  args?: unknown[]
}
interface ParentPort {
  on(event: 'message', listener: (message: { data: Request & { ok?: boolean; data?: unknown; error?: string } }) => void): void
  postMessage(message: unknown): void
}
const maybePort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
if (!maybePort) throw new Error('This entry requires the eNest utility process')
const port: ParentPort = maybePort

const PLUGIN_ID = 'com.github.eNest.markdown'
/** init 时绑定当前插件的后端目录，旧版图片继续按原引用只读。 */
let pluginDataPath = ''
let previousAssets = ''
let approvedImport = ''
let allowLegacyHomeMigration = false
let owner: string | undefined

/* ---------------- 宿主控制通道（storage / secret / log） ---------------- */
interface PendingHost {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}
const HOST_TIMEOUT_MS = 30_000
let hostSequence = 0
const hostControls = new Map<number, PendingHost>()

function assertReady(): void {
  if (!owner || !pluginDataPath) throw new Error('后端尚未就绪，请稍后重试')
}
/** host.request：storage.get/set、secret.resolve 等宿主能力，带超时与在途表 */
function hostRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
  assertReady()
  if (hostControls.size >= 64) return Promise.reject(new Error('后端控制请求过多，请稍后重试'))
  const id = ++hostSequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { hostControls.delete(id); reject(new Error('宿主控制请求超时')) }, HOST_TIMEOUT_MS)
    timer.unref()
    hostControls.set(id, { resolve, reject, timer })
    try {
      port.postMessage({ type: 'host.request', id, method, params })
    } catch (error) {
      hostControls.delete(id)
      clearTimeout(timer)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
const storageGet = (key: string): Promise<unknown> => hostRequest('storage.get', { key })
async function storageSet(key: string, value: unknown): Promise<void> {
  await hostRequest('storage.set', { key, value })
}
/** 解 vault 引用；未配置（空 ref）返回空串 */
async function resolveSecret(ref: string): Promise<string> {
  if (!ref) return ''
  const value = await hostRequest('secret.resolve', { ref })
  return typeof value === 'string' ? value : ''
}

/* ---------------- 数据根 ---------------- */
/** 插件文件数据目录：{pluginDataPath}/（宿主授权数据目录，只放 cache 与 assets） */
function dataLocalRoot(): string {
  assertReady()
  return pluginDataPath
}
async function ensureDir(dir: string): Promise<void> {
  const root = dataLocalRoot()
  if (dirname(dir) !== root || await realpath(dirname(root)) !== dirname(root)) throw new Error('图片目录已变化')
  for (const directory of [root, dir]) {
    await mkdir(directory, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
    if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) throw new Error('图片目录已变化')
  }
}

/* ---------------- 路径授权 ---------------- */
async function resolveFile(handleId: unknown, access: 'read' | 'write'): Promise<string> {
  if (typeof handleId !== 'string' || !handleId) throw new Error('请重新选择文件')
  const path = await hostRequest('files.resolve', { handleId, access })
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('请重新选择文件')
  return path
}

/** 配置和文稿里的路径只用于定位。每次访问外部图片都要由宿主按当前实例重新核对目录句柄。 */
const imageDirectories = new Map<string, string>()
let directoryRevision = 0
const normalize = (path: string) => resolve(path)
const imageExtension = /\.(png|jpe?g|webp|gif|svg|bmp|avif|heic|tiff?|ico)$/i

async function restoreImageDirectories(handles: unknown) {
  if (!Array.isArray(handles) || handles.length > 33) throw new Error('请重新选择本地图片目录')
  const revision = ++directoryRevision
  // 只接受宿主持续授权的引用。保存的路径、导入数据和文件句柄都不能扩展为目录权限。
  const slots = [...new Set(handles.filter((id): id is string =>
    typeof id === 'string' && /^directory-grant(?::[\w-]{1,48})?$/.test(id)))]
  const restored = await Promise.allSettled(slots.map(id => resolveFile(id, 'read')))
  if (revision !== directoryRevision) throw new Error('图片目录已切换')
  imageDirectories.clear()
  restored.forEach((result, index) => {
    if (result.status === 'fulfilled') imageDirectories.set(result.value, slots[index])
  })
}

async function imageDirectoryHandle(directory: string, access: 'read' | 'write') {
  const handleId = imageDirectories.get(directory)
  if (!handleId || await resolveFile(handleId, access) !== directory) {
    throw new Error('请在设置中选择图片目录并确认授权')
  }
  return handleId
}

async function regularImage(path: string) {
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || await realpath(path) !== path) throw new Error('图片路径已变化，请重新选择目录')
  return path
}

/** 预览只读已打开的普通文件，防止文件在路径检查后被替换为链接。 */
async function readImageBytes(path: string) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const [opened, entry, actual] = await Promise.all([file.stat(), lstat(path), realpath(path)])
    if (!opened.isFile() || opened.nlink !== 1 || !entry.isFile() || actual !== path
      || opened.dev !== entry.dev || opened.ino !== entry.ino) throw new Error('图片路径已变化，请重新选择目录')
    return await file.readFile()
  } finally { await file.close() }
}

async function readableImage(path: string): Promise<string> {
  const abs = normalize(path)
  if (!imageExtension.test(abs)) throw new Error('请选择图片文件')
  if (dirname(abs) === defaultAssetDir() || dirname(abs) === previousAssets) return regularImage(abs)
  for (const directory of imageDirectories.keys()) {
    const rel = relative(directory, abs)
    if (rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) {
      await imageDirectoryHandle(directory, 'read')
      return regularImage(abs)
    }
  }
  throw new Error('请在设置中选择图片目录并确认授权')
}

/* ---------------- 配置（KV：key 'config'） ---------------- */
interface UploaderConfig {
  active: string
  piclist: { server: string }
  github: { repo: string; branch: string; tokenRef: string; pathTemplate: string; cdn: string; commitMessage: string }
  script: { code: string }
}
interface PluginConfig {
  uploaders: UploaderConfig
  lightTheme: string
  darkTheme: string
  recentRoots: string[]
  migrated: boolean
  /** 本地图片目录（用户手输的原始值，如 `~/图片`）；空 = 插件私有 assets */
  imageDir: string
}
const CONFIG_KEY = 'config'
const defaultConfig = (): PluginConfig => ({
  uploaders: {
    active: 'local',
    piclist: { server: 'http://127.0.0.1:36677' },
    github: { repo: '', branch: 'main', tokenRef: '', pathTemplate: 'images/{date}/{name}', cdn: '', commitMessage: 'upload by eNest markdown' },
    script: { code: SCRIPT_TEMPLATE },
  },
  lightTheme: 'enest-minimal',
  darkTheme: 'enest-minimal-dark',
  recentRoots: [],
  migrated: false,
  imageDir: '',
})
const SCRIPT_TEMPLATE = `// 自定义图床脚本：module.exports = async (ctx) => url 或 { url, markdown }
// ctx = { fileName, mime, bytes(Uint8Array), config, log }；可用全局：fetch/FormData/Blob/Buffer/crypto/URL/TextEncoder
// 返回字符串 url，或 { url, markdown }（markdown 缺省为 "![](url)")
module.exports = async (ctx) => {
  const form = new FormData()
  form.append('smfile', new Blob([ctx.bytes], { type: ctx.mime }), ctx.fileName)
  const res = await fetch('https://smms.app/api/v2/upload', { method: 'POST', headers: { Authorization: \`Basic \${ctx.config.token}\` }, body: form })
  const data = await res.json()
  ctx.log('sm.ms response: ' + data.code)
  return data.data.url
}
`
/** 读取旧字段兼容：token（明文，迁移前遗留）→ 不再使用，仅迁移导出时读取 */
async function loadConfig(): Promise<PluginConfig> {
  const stored = (await storageGet(CONFIG_KEY)) as Partial<PluginConfig> | null ?? {}
  const def = defaultConfig()
  return {
    ...def,
    ...stored,
    uploaders: {
      ...def.uploaders,
      ...(stored.uploaders ?? {}),
      piclist: { ...def.uploaders.piclist, ...(stored.uploaders?.piclist ?? {}) },
      github: { ...def.uploaders.github, ...(stored.uploaders?.github ?? {}) },
      script: { ...def.uploaders.script, ...(stored.uploaders?.script ?? {}) },
    },
  }
}
async function saveConfig(next: PluginConfig): Promise<void> {
  await storageSet(CONFIG_KEY, next)
}
/** 上传用 GitHub 配置：tokenRef → secret.resolve 解出明文 token（只在内存使用） */
async function githubRuntimeConfig(): Promise<{ repo: string; branch: string; token: string; pathTemplate: string; cdn: string; commitMessage: string }> {
  const cfg = await loadConfig()
  const token = await resolveSecret(cfg.uploaders.github.tokenRef)
  return { ...cfg.uploaders.github, token }
}

/* ---------------- 图片资产 ---------------- */

/** 插件私有 assets 目录（默认图片落盘位置）：{dataLocalRoot}/assets */
function defaultAssetDir(): string {
  return join(dataLocalRoot(), 'assets')
}

/** 默认只在插件私有 assets 内创建图片。外部目录由宿主按可写句柄核对文件名和目标。 */
async function createAsset(targetDir: string, fileName: string, bytes: Uint8Array) {
  if (!imageExtension.test(fileName) || basename(fileName) !== fileName) throw new Error('请选择图片文件')
  const finalPath = join(targetDir, fileName)
  if (targetDir === defaultAssetDir()) await ensureDir(targetDir)
  else {
    const handleId = await imageDirectoryHandle(targetDir, 'write')
    const target = await hostRequest('files.directoryTarget', { handleId, name: fileName })
    if (target !== finalPath) throw new Error('图片目录已变化，请重新选择')
  }
  await writeFile(finalPath, bytes, { flag: 'wx' })
  return finalPath
}

async function saveAssetBytes(docPath: string, fileName: string, bytes: Uint8Array, dir?: string): Promise<{ url: string; dir: string }> {
  const targetDir = dir ? normalize(dir) : defaultAssetDir()
  // 连续粘贴可能使用同一个文件名。独占创建，遇到同名只用随机后缀重试一次。
  let finalPath: string
  try { finalPath = await createAsset(targetDir, fileName, bytes) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const ext = extname(fileName)
    const unique = basename(fileName, ext) + '-' + randomUUID() + ext
    finalPath = await createAsset(targetDir, unique, bytes)
  }

  const abs = docPath ? normalize(docPath) : ''
  if (abs) {
    // 优先写相对文档的路径（移动整个文件夹后仍然有效）
    const rel = relative(dirname(abs), finalPath)
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return { url: `./${rel.split(sep).join('/')}`, dir: targetDir }
  }
  return { url: finalPath.split(sep).join('/'), dir: targetDir }
}

/* ---------------- 上传器 ---------------- */
function extOf(mime: string, fileName: string): string {
  const fromName = extname(fileName)
  if (imageExtension.test(fromName)) return fromName
  const map: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/bmp': '.bmp' }
  return map[mime] ?? '.png'
}
function stampName(prefix: string, mime: string, fileName: string): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const cleanName = fileName ? basename(fileName, extname(fileName)).replace(/\.[^.]*$/, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '-') : 'image'
  const ext = extOf(mime, fileName)
  return `${date}-${time}-${cleanName}${ext}`
}

async function uploadLocal(docPath: string, fileName: string, mime: string, bytes: Uint8Array, dir?: string): Promise<{ url: string; markdown: string; dir: string }> {
  const saved = await saveAssetBytes(docPath, stampName('', mime, fileName), bytes, dir)
  return { url: saved.url, markdown: `![](${saved.url})`, dir: saved.dir }
}

async function uploadPiclist(server: string, fileName: string, mime: string, bytes: Uint8Array): Promise<{ url: string; markdown: string }> {
  const base = server.replace(/\/+$/, '')
  const form = new FormData()
  form.append('file', new Blob([bytes as unknown as Blob], { type: mime }), fileName)
  const res = await fetch(`${base}/upload`, { method: 'POST', body: form, headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`PicList HTTP ${res.status}`)
  const data: any = await res.json().catch(() => null)
  const url = data?.success ? (data.result ?? '') : (data?.result?.[0] ?? data?.url ?? '')
  if (!url) throw new Error(data?.message ? `PicList: ${data.message}` : 'PicList 响应中没有图片地址')
  return { url, markdown: `![](${url})` }
}

interface GithubRuntime { repo: string; branch: string; token: string; pathTemplate: string; cdn: string; commitMessage: string }
async function uploadGithub(cfg: GithubRuntime, fileName: string, mime: string, bytes: Uint8Array): Promise<{ url: string; markdown: string }> {
  if (!cfg.repo || !cfg.token) throw new Error('GitHub 图床未配置 repo 或 token')
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const rendered = (cfg.pathTemplate || 'images/{date}/{name}')
    .replaceAll('{date}', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)
    .replaceAll('{name}', stampName('', mime, fileName))
  const branch = cfg.branch || 'main'
  const api = `https://api.github.com/repos/${cfg.repo}/contents/${encodeURI(rendered).replaceAll('%2F', '/')}?ref=${encodeURIComponent(branch)}`
  const content = Buffer.from(bytes).toString('base64')
  const put = await fetch(api, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: cfg.commitMessage || 'upload image', branch, content }),
  })
  if (!put.ok) {
    const errText = (await put.text()).slice(0, 200)
    throw new Error(`GitHub HTTP ${put.status}${put.status === 422 ? '（文件可能已存在）' : ''}${errText ? `: ${errText}` : ''}`)
  }
  const data: any = await put.json()
  let url: string = data?.content?.download_url ?? ''
  if (cfg.cdn) {
    url = cfg.cdn.replace(/\/+$/, '') + '/' + rendered
  }
  if (!url) throw new Error('GitHub 响应中没有 download_url')
  return { url, markdown: `![](${url})` }
}

/** 自定义脚本沙箱：无 require/process/fs；15s 超时 */
function buildScriptSandbox() {
  return {
    fetch,
    FormData,
    Blob,
    Buffer,
    crypto: {
      getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
      subtle: webcrypto.subtle,
      randomUUID: () => createHash('md5').update(String(Date.now()) + String(Math.random())).digest('hex').slice(0, 8) + '-' + Date.now().toString(16),
    },
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
  }
}
/**
 * 脚本 ctx.config.token 的取值策略：脚本是用户自写的任意上传逻辑（模板即 sm.ms），
 * 它约定的 token 语义就是「图床凭证」。凭证统一进 vault 后，脚本运行前由后端
 * 解引用注入（明文只存在于沙箱内存，不落盘不回传）；未配置时为空串。
 */
async function runUploadScript(code: string, ctxBase: { fileName: string; mime: string; bytes: Uint8Array }): Promise<{ url: string; markdown: string; logs: string[] }> {
  const sandbox = buildScriptSandbox()
  const context = vm.createContext({ ...sandbox, module: { exports: {} as any }, exports: {} as any })
  // CommonJS 契约：module.exports = async (ctx) => ...
  vm.runInContext(code, context, { timeout: 3000, filename: 'uploader.js' })
  const factory = (context as any).module.exports
  if (typeof factory !== 'function') throw new Error('脚本必须 module.exports = async (ctx) => ...')
  const logs2: string[] = []
  const cfg = await loadConfig()
  const token = await resolveSecret(cfg.uploaders.github.tokenRef)
  const ctx = {
    ...ctxBase,
    config: {
      token,
      piclist: cfg.uploaders.piclist,
      // github 子对象沿用「脱敏」约定，避免脚本把它打进日志
      github: { ...cfg.uploaders.github, token: token ? '(已配置)' : '' },
      raw: cfg.uploaders,
    },
    log: (msg: string) => { logs2.push(String(msg).slice(0, 500)); if (logs2.length > 50) logs2.shift() },
  }
  const result = await Promise.race([
    Promise.resolve(factory(ctx)),
    new Promise((_, reject) => { const t = setTimeout(() => reject(new Error('脚本执行超时（15s）')), 15000); t.unref?.() }),
  ])
  const url = typeof result === 'string' ? result : result?.url
  if (!url || typeof url !== 'string') throw new Error('脚本未返回 url 字符串')
  const markdown = (typeof result === 'object' && result?.markdown) || `![](${url})`
  return { url, markdown: String(markdown), logs: logs2 }
}

/* ---------------- 目录树 ---------------- */
async function listTree(root: string, maxDepth = 6): Promise<unknown> {
  const abs = root
  async function walk(dir: string, depth: number): Promise<unknown> {
    if (depth > maxDepth) return []
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    const nodes = []
    for (const entry of entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name, 'zh') : a.isDirectory() ? -1 : 1))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        nodes.push({ type: 'dir', name: entry.name, path: full, children: await walk(full, depth + 1) })
      } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
        let size = 0, mtime = 0
        try { const s = await stat(full); size = s.size; mtime = s.mtimeMs } catch { /* 忽略 */ }
        nodes.push({ type: 'file', name: entry.name, path: full, size, mtime })
      }
    }
    // 只含空目录时折叠掉
    return nodes.filter((n: any) => n.type === 'file' || (n.children && n.children.length))
  }
  return walk(abs, 0)
}

/* ---------------- 图片资产索引 ---------------- */
async function indexAssets(docPath: string, docText: string): Promise<unknown> {
  const abs = normalize(docPath)
  const refs: Array<{ raw: string; url: string; kind: 'remote' | 'local' | 'data' | 'missing'; file?: string; size?: number }> = []
  const seen = new Map<string, number>()
  const imgRe = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<img[^>]+src=["']([^"']+)["']/gi
  let m
  while ((m = imgRe.exec(docText))) {
    const url = (m[1] || m[2] || '').trim()
    if (!url || seen.has(url)) continue
    seen.set(url, 1)
    if (url.startsWith('data:')) { refs.push({ raw: m[0], url, kind: 'data' }); continue }
    if (/^https?:\/\//i.test(url)) { refs.push({ raw: m[0], url, kind: 'remote' }); continue }
    const localPath = resolve(dirname(abs), decodeURIComponent(url))
    try {
      const s = await stat(await readableImage(localPath))
      refs.push({ raw: m[0], url, kind: 'local', file: localPath, size: s.size })
    } catch {
      refs.push({ raw: m[0], url, kind: 'missing' })
    }
  }
  return { refs }
}

/* ---------------- 最近文件（KV：key 'recent'） ---------------- */
const RECENT_KEY = 'recent'
type RecentEntry = { path: string; name: string; at: number }
async function readRecent(): Promise<RecentEntry[]> {
  const stored = await storageGet(RECENT_KEY)
  return Array.isArray(stored) ? (stored as RecentEntry[]) : []
}
async function pushRecent(path: string): Promise<void> {
  const abs = normalize(path)
  const list = (await readRecent()).filter((n) => n.path !== abs)
  list.unshift({ path: abs, name: basename(abs), at: Date.now() })
  await storageSet(RECENT_KEY, list.slice(0, 30))
}

/* ---------------- 速记收件箱（KV：key 'inbox'） ---------------- */
const INBOX_KEY = 'inbox'
async function readInbox(): Promise<string> {
  const stored = await storageGet(INBOX_KEY)
  return typeof stored === 'string' ? stored : ''
}
async function appendInbox(text: string): Promise<void> {
  const prev = await readInbox()
  await storageSet(INBOX_KEY, prev ? `${prev}\n\n---\n\n${text}` : text)
}

/* ---------------- 用户主题（KV：'themes.index' + 'theme:{name}'） ---------------- */
const THEME_INDEX_KEY = 'themes.index'
const themeKey = (name: string) => `theme:${name}`
/** 主题名清洗：去掉路径分隔符，只留安全文件名语义字符 */
function cleanThemeName(name: unknown): string {
  return String(name).replace(/[/\\]/g, '')
}
async function themeIndex(): Promise<string[]> {
  const stored = await storageGet(THEME_INDEX_KEY)
  const list = Array.isArray(stored) ? stored.map(cleanThemeName).filter(Boolean) : []
  return [...new Set(list)]
}
/** 内容和索引一起交给宿主提交；老宿主沿用兼容写法。 */
async function commitTheme(name: string, css?: string) {
  const key = themeKey(name)
  const index = await themeIndex()
  const names = css === undefined ? index.filter(item => item !== name) : [...new Set([...index, name])]
  try {
    await hostRequest('storage.commit', { operations: [
      css === undefined ? { op: 'remove', key } : { op: 'set', key, value: css },
      { op: 'set', key: THEME_INDEX_KEY, value: names }
    ] })
  } catch (error) {
    if (!String(error).includes('Unsupported backend host control')) throw error
    await storageSet(key, css ?? '')
    await storageSet(THEME_INDEX_KEY, names)
  }
}
/* ---------------- 旧数据迁移（~/.eNest/plugins/com.github.eNest.markdown） ---------------- */
/** 旧自管数据目录：仅迁移期读取（读旧数据 + 拷贝 assets），迁移完成后不再 touch */
function legacyRoot(): string {
  if (!allowLegacyHomeMigration) return ''
  const home = process.env.HOME || process.env.USERPROFILE || ''
  if (!home) return ''
  return join(home, '.eNest', 'plugins', 'com.github.eNest.markdown')
}
async function pathExists(p: string): Promise<boolean> {
  try { await stat(p); return true } catch { return false }
}
/** 安装目录也可能同名。只在发现旧版业务文件时询问用户，不沿链接读取。 */
async function legacySource(root: string) {
  if (!root || await realpath(root).catch(() => '') !== root) return ''
  const info = await lstat(root, { bigint: true })
  if (!info.isDirectory()) return ''
  const entries = await readdir(root, { withFileTypes: true })
  const exists = entries.some(entry => entry.isFile() && ['config.json', 'recent.json'].includes(entry.name)
    || entry.isDirectory() && ['inbox', 'themes'].includes(entry.name))
  return exists ? [info.dev, info.ino, info.birthtimeNs].join(':') : ''
}

/** 同一来源只弹一次。拒绝与导入成功分别记录，换了来源要重新确认。 */
let inspection: ReturnType<typeof inspectLegacy> | undefined
async function inspectLegacy() {
  const root = legacyRoot()
  const done = root ? (await loadConfig()).migrated === true : false
  const source = done ? '' : await legacySource(root)
  const skipped = { needed: false, done, legacyRoot: root }
  if (approvedImport !== source) approvedImport = ''
  if (!source || await storageGet('legacy.declined') === source) return skipped
  if (source !== approvedImport) {
    const confirmed = await hostRequest('dialog.confirm', {
      title: '导入旧版 Markdown 数据', message: '从以下目录导入设置、最近记录、速记和图片？',
      detail: `${root}\n取消后将保留原文件，启动时跳过这个目录。`
    })
    if (confirmed !== true) {
      await storageSet('legacy.declined', source)
      return skipped
    }
    if (await legacySource(root) !== source) throw new Error('旧版数据目录已变化，请重新确认')
    approvedImport = source
  }
  return { ...skipped, needed: true }
}
async function requireApprovedImport() {
  const root = legacyRoot()
  if (!approvedImport || await legacySource(root) !== approvedImport) {
    approvedImport = ''
    throw new Error('请先确认旧版数据来源')
  }
  return root
}
async function readLegacyText(path: string) {
  if (await realpath(path) !== path || !(await lstat(path)).isFile()) throw new Error('旧版文件路径已变化')
  return readFile(path, 'utf8')
}
interface LegacyData {
  config?: Record<string, unknown> | null
  recent?: unknown[] | null
  inbox?: string | null
  /** token 一次性明文返回（前端 vault.set 后即丢） */
  token?: string
  themes: Array<{ name: string; css: string }>
  assetsDir: string
}
/**
 * 导出旧目录数据（一次性）：config.json / recent.json / inbox 当日文件 / themes/*.css。
 * token 以明文随响应返回给前端，由前端 vault.set 落密钥库；本方法不再写任何文件。
 */
async function legacyExport(): Promise<LegacyData> {
  const root = legacyRoot()
  const empty: LegacyData = { config: null, recent: null, inbox: null, themes: [], assetsDir: root ? join(root, 'assets') : '' }
  if (!root || !(await pathExists(root))) return empty
  const readJsonFile = async <T>(p: string): Promise<T | null> => {
    try { return JSON.parse(await readLegacyText(p)) as T } catch { return null }
  }
  const config = await readJsonFile<Record<string, unknown>>(join(root, 'config.json'))
  const recent = await readJsonFile<unknown[]>(join(root, 'recent.json'))
  // inbox 是按日期命名的多个文件（YYYY-MM-DD.md），全部合并导出（旧→新）
  const inboxTexts: string[] = []
  try {
    const inboxDir = join(root, 'inbox')
    if (await realpath(inboxDir) !== inboxDir) throw new Error('旧速记目录已变化')
    const files = (await readdir(inboxDir)).filter((f) => /\.md$/i.test(f)).sort()
    for (const f of files) {
      try { inboxTexts.push(await readLegacyText(join(inboxDir, f))) } catch { /* 单文件损坏跳过 */ }
    }
  } catch { /* 无 inbox 目录 */ }
  const themes: Array<{ name: string; css: string }> = []
  try {
    const themesDir = join(root, 'themes')
    if (await realpath(themesDir) !== themesDir) throw new Error('旧主题目录已变化')
    const files = (await readdir(themesDir)).filter((f) => /\.css$/i.test(f)).sort()
    for (const f of files) {
      try {
        themes.push({ name: cleanThemeName(f.replace(/\.css$/i, '')), css: await readLegacyText(join(themesDir, f)) })
      } catch { /* 单文件损坏跳过 */ }
    }
  } catch { /* 无 themes 目录 */ }
  const token = typeof (config?.uploaders as any)?.github?.token === 'string' ? String((config?.uploaders as any).github.token) : ''
  return {
    config,
    recent: Array.isArray(recent) ? recent : null,
    inbox: inboxTexts.length ? inboxTexts.join('\n\n---\n\n') : null,
    token: token && token !== '(已配置)' ? token : '',
    themes,
    assetsDir: join(root, 'assets'),
  }
}

/* ---------------- 方法表 ---------------- */
const methods: Record<string, (args: unknown[]) => Promise<unknown>> = {
  /* —— 文档 —— */
  ...documentMethods(resolveFile, handleId => port.postMessage({ event: 'doc.changed', data: { handleId } }), pushRecent),

  /* —— 目录 —— */
  'dir.list': async ([handleId]) => {
    const path = await resolveFile(handleId, 'read')
    if (!(await stat(path)).isDirectory()) throw new Error('请选择目录')
    const cfg = await loadConfig()
    if (!cfg.recentRoots.includes(path)) {
      cfg.recentRoots.unshift(path)
      cfg.recentRoots = cfg.recentRoots.slice(0, 8)
      await saveConfig(cfg)
    }
    return listTree(path)
  },
  'dir.recentRoots': async () => {
    const cfg = await loadConfig()
    return { roots: cfg.recentRoots }
  },

  /* —— 最近文件 —— */
  'recent.list': async () => {
    return { list: await readRecent() }
  },
  'recent.clear': async () => {
    await storageSet(RECENT_KEY, [])
    return { ok: true }
  },

  /* —— 速记 —— */
  'scratch.append': async ([text]) => {
    await appendInbox(String(text))
    return { ok: true }
  },
  'scratch.read': async () => {
    return { text: await readInbox() }
  },

  /* —— 图床 —— */
  'uploader.config': async () => {
    const cfg = await loadConfig()
    // token 不回明文：返回已配置/未配置布尔，前端据此时显示占位
    const configured = Boolean(cfg.uploaders.github.tokenRef)
    return {
      uploaders: {
        ...cfg.uploaders,
        github: { ...cfg.uploaders.github, tokenConfigured: configured },
        script: cfg.uploaders.script,
      },
    }
  },
  'uploader.saveConfig': async ([next]) => {
    const cfg = await loadConfig()
    const patch = (next ?? {}) as any
    if (patch.active !== undefined) cfg.uploaders.active = String(patch.active)
    if (patch.piclist?.server !== undefined) cfg.uploaders.piclist.server = String(patch.piclist.server)
    if (patch.github) {
      for (const key of ['repo', 'branch', 'tokenRef', 'pathTemplate', 'cdn', 'commitMessage'] as const) {
        if (patch.github[key] !== undefined) (cfg.uploaders.github as any)[key] = String(patch.github[key])
      }
    }
    if (typeof patch.script?.code === 'string') cfg.uploaders.script.code = patch.script.code
    await saveConfig(cfg)
    return { ok: true }
  },
  'uploader.test': async ([which]) => {
    // 1x1 PNG
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
    const cfg = await loadConfig()
    const name = stampName('', 'image/png', 'connectivity-test')
    if (which === 'piclist') return uploadPiclist(cfg.uploaders.piclist.server, name, 'image/png', png)
    if (which === 'github') return uploadGithub(await githubRuntimeConfig(), name, 'image/png', png)
    if (which === 'script') return runUploadScript(cfg.uploaders.script.code, { fileName: name, mime: 'image/png', bytes: png })
    throw new Error('未知图床: ' + which)
  },
  /**
   * 保存粘贴/拖入的图片。
   * `imageDir` 是前端用 `shell.resolvePath({ base: 'data' })` 解析出的绝对路径；
   * 空/缺省时落到插件私有 assets 目录。
   */
  'upload.run': async ([docPath, fileName, mime, bytesB64, imageDir]) => {
    const cfg = await loadConfig()
    const bytes = Buffer.from(String(bytesB64), 'base64')
    const name = stampName('', String(mime), String(fileName))
    const which = cfg.uploaders.active
    const dir = typeof imageDir === 'string' && imageDir.trim() ? imageDir.trim() : undefined
    if (which === 'local') {
      return uploadLocal(docPath ? String(docPath) : '', name, String(mime), bytes, dir)
    }
    if (which === 'piclist') return uploadPiclist(cfg.uploaders.piclist.server, name, String(mime), bytes)
    if (which === 'github') return uploadGithub(await githubRuntimeConfig(), name, String(mime), bytes)
    if (which === 'script') return runUploadScript(cfg.uploaders.script.code, { fileName: name, mime: String(mime), bytes })
    throw new Error('未知图床: ' + which)
  },
  /** 单独存本地图片（与图床选择无关；前端"存本地"动作直接走这里） */
  'upload.local': async ([docPath, fileName, mime, bytesB64, imageDir]) => {
    const bytes = Buffer.from(String(bytesB64), 'base64')
    const name = stampName('', String(mime), String(fileName))
    const dir = typeof imageDir === 'string' && imageDir.trim() ? imageDir.trim() : undefined
    return uploadLocal(docPath ? String(docPath) : '', name, String(mime), bytes, dir)
  },
  'script.compileCheck': async ([code]) => {
    const sandbox = buildScriptSandbox()
    const context = vm.createContext({ ...sandbox, module: { exports: {} as any }, exports: {} as any })
    vm.runInContext(String(code), context, { timeout: 3000, filename: 'uploader-check.js' })
    const factory = (context as any).module.exports
    if (typeof factory !== 'function') throw new Error('脚本必须 module.exports = async (ctx) => ...')
    return { ok: true }
  },

  /* —— 图片资产 —— */
  'assets.resolveRelative': async ([docPath, url]) => {
    const abs = String(docPath)
    const decoded = decodeURIComponent(String(url).split(/[?#]/)[0])
    return readableImage(resolve(dirname(abs), decoded))
  },
  'assets.readDataUrl': async ([path]) => {
    let target: string
    const p = String(path)
    if (/^https?:\/\//i.test(p)) {
      // 远程图：下载后转 dataUrl（预览通道；缓存到临时目录避免重复下载）
      const cacheDir = join(dataLocalRoot(), 'cache')
      await ensureDir(cacheDir)
      const key = createHash('sha1').update(p).digest('hex')
      const cached = join(cacheDir, key)
      if (!await pathExists(cached)) {
        const res = await fetch(p, { signal: AbortSignal.timeout(20000) })
        if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`)
        await writeFile(cached, new Uint8Array(await res.arrayBuffer()), { flag: 'wx' }).catch(error => {
          if (error.code !== 'EEXIST') throw error
        })
      }
      target = await regularImage(cached)
    } else {
      target = await readableImage(p)
    }
    const buf = await readImageBytes(target)
    const ext = extname(target).toLowerCase()
    const mime: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp' }
    let contentType = mime[ext] ?? 'application/octet-stream'
    if (contentType === 'application/octet-stream') {
      const sniff = buf.subarray(0, 12)
      if (sniff[0] === 0x89 && sniff[1] === 0x50) contentType = 'image/png'
      else if (sniff[0] === 0xff && sniff[1] === 0xd8) contentType = 'image/jpeg'
      else if (sniff[0] === 0x47 && sniff[1] === 0x49) contentType = 'image/gif'
      else if (sniff[8] === 0x57 && sniff[9] === 0x45) contentType = 'image/webp'
    }
    return { dataUrl: `data:${contentType};base64,${buf.toString('base64')}` }
  },
  'assets.index': async ([docPath, docText]) => {
    return indexAssets(String(docPath), String(docText ?? ''))
  },
  'assets.externalize': async ([docPath, url, imageDir]) => {
    // 外链转本地：下载到配置的图片目录（缺省为插件私有 assets），返回可写进源码的链接
    if (!/^https?:\/\//i.test(String(url))) throw new Error('仅支持 http(s) 外链')
    const res = await fetch(String(url), { signal: AbortSignal.timeout(20000) })
    if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    const mime = res.headers.get('content-type')?.split(';')[0] ?? 'image/png'
    const dir = typeof imageDir === 'string' && imageDir.trim() ? imageDir.trim() : undefined
    const saved = await saveAssetBytes(String(docPath), stampName('', mime, basename(new URL(String(url)).pathname) || 'image'), buf, dir)
    return { url: saved.url, dir: saved.dir }
  },
  'assets.remove': async ([path]) => {
    const abs = normalize(String(path))
    if (dirname(abs) !== defaultAssetDir()) throw new Error('仅可删除插件私有目录内的图片')
    await readableImage(abs)
    await rm(abs, { force: true })
    return { ok: true }
  },

  /* —— 主题 —— */
  'theme.list': async () => {
    const names = await themeIndex()
    return { themes: names.map((name) => ({ name })) }
  },
  'theme.read': async ([name]) => {
    const clean = cleanThemeName(name)
    const stored = await storageGet(themeKey(clean))
    return { css: typeof stored === 'string' ? stored : '' }
  },
  'theme.write': async ([name, css]) => {
    await commitTheme(cleanThemeName(name), String(css))
    return { ok: true }
  },
  'theme.delete': async ([name]) => {
    await commitTheme(cleanThemeName(name))
    return { ok: true }
  },
  'theme.prefs': async () => {
    const cfg = await loadConfig()
    return { lightTheme: cfg.lightTheme, darkTheme: cfg.darkTheme }
  },
  'theme.setPrefs': async ([light, dark]) => {
    const cfg = await loadConfig()
    if (typeof light === 'string' && light) cfg.lightTheme = light
    if (typeof dark === 'string' && dark) cfg.darkTheme = dark
    await saveConfig(cfg)
    return { ok: true }
  },

  /* —— 旧数据迁移 —— */
  /** 迁移状态探测：旧目录存在且未 migrated 时返回待迁移清单 */
  'legacy.inspect': () => inspection ??= inspectLegacy().finally(() => { inspection = undefined }),
  /** 一次性导出旧目录数据（含 token 明文）；只在迁移期调用 */
  'legacy.export': async () => {
    await requireApprovedImport()
    return legacyExport()
  },
  /**
   * 提交迁移：前端已 vault.set 存好 token，携带脱敏后的 config / recent / themes / inbox
   * 全量写入 KV，旧 assets 逐文件拷贝到新目录（不删原目录），置 migrated 标记。
   * KV set 幂等覆盖：中途失败下次启动重试不会损坏已写数据。
   */
  'legacy.commit': async ([payload]) => {
    const root = await requireApprovedImport()
    const input = (payload ?? {}) as {
      config?: Record<string, unknown>
      recent?: unknown[]
      inbox?: string
      themes?: Array<{ name: string; css: string }>
    }
    const cfg = await loadConfig()
    // config：以旧值覆盖默认值（tokenRef 已由前端换好，旧 token 字段丢弃）
    if (input.config && typeof input.config === 'object') {
      const legacy = input.config as Partial<PluginConfig> & { uploaders?: Partial<UploaderConfig> & { github?: Record<string, unknown> } }
      if (Array.isArray(legacy.recentRoots)) cfg.recentRoots = legacy.recentRoots.slice(0, 8)
      if (typeof legacy.imageDir === 'string') cfg.imageDir = legacy.imageDir
      if (typeof legacy.lightTheme === 'string' && legacy.lightTheme) cfg.lightTheme = legacy.lightTheme
      if (typeof legacy.darkTheme === 'string' && legacy.darkTheme) cfg.darkTheme = legacy.darkTheme
      if (legacy.uploaders?.piclist && typeof legacy.uploaders.piclist.server === 'string') cfg.uploaders.piclist.server = legacy.uploaders.piclist.server
      if (legacy.uploaders?.github) {
        const gh = legacy.uploaders.github
        if (typeof gh.repo === 'string') cfg.uploaders.github.repo = gh.repo
        if (typeof gh.branch === 'string' && gh.branch) cfg.uploaders.github.branch = gh.branch
        if (typeof gh.pathTemplate === 'string' && gh.pathTemplate) cfg.uploaders.github.pathTemplate = gh.pathTemplate
        if (typeof gh.cdn === 'string') cfg.uploaders.github.cdn = gh.cdn
        if (typeof gh.commitMessage === 'string' && gh.commitMessage) cfg.uploaders.github.commitMessage = gh.commitMessage
        if (typeof gh.tokenRef === 'string') cfg.uploaders.github.tokenRef = gh.tokenRef
      }
      if (typeof legacy.uploaders?.script?.code === 'string' && legacy.uploaders.script.code) cfg.uploaders.script.code = legacy.uploaders.script.code
      if (typeof legacy.uploaders?.active === 'string' && legacy.uploaders.active) cfg.uploaders.active = legacy.uploaders.active
    }
    // recent / themes：旧值非空才覆盖（迁移重试时不回退已更新的 KV）
    if (Array.isArray(input.recent) && input.recent.length) await storageSet(RECENT_KEY, input.recent.slice(0, 30))
    // inbox：只在 KV 仍为空时导入旧文本（重试时已非空，避免重复追加）
    if (typeof input.inbox === 'string' && input.inbox && !(await readInbox())) {
      await storageSet(INBOX_KEY, input.inbox)
    }
    for (const theme of Array.isArray(input.themes) ? input.themes : []) {
      if (theme?.name && typeof theme.css === 'string') await commitTheme(cleanThemeName(theme.name), theme.css)
    }
    // 旧 assets 逐文件拷贝到新授权目录（保留原目录不删；旧 cache 不迁）
    if (await pathExists(join(root, 'assets'))) {
      const targetDir = join(dataLocalRoot(), 'assets')
      await ensureDir(targetDir)
      const sourceDir = join(root, 'assets')
      if (await realpath(sourceDir) !== sourceDir) throw new Error('旧图片目录已变化')
      for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.') || !imageExtension.test(entry.name)) continue
        const target = join(targetDir, entry.name)
        if (!(await pathExists(target))) {
          const source = await regularImage(join(sourceDir, entry.name))
          await copyFile(source, target, constants.COPYFILE_EXCL)
        }
      }
    }
    cfg.migrated = true
    await saveConfig(cfg)
    approvedImport = ''
    return { ok: true }
  },
  /** 旧版清理（历史方法保留：只置标记，不再删除任何文件） */
  'legacy.cleanup': async () => {
    const cfg = await loadConfig()
    if (cfg.migrated) return { ok: true, skipped: true }
    approvedImport = ''
    cfg.migrated = true
    await saveConfig(cfg)
    return { ok: true, skipped: false }
  },

  /* —— 路径信息 —— */
  'info.paths': async () => {
    const cfg = await loadConfig()
    return {
      dataRoot: dataLocalRoot(),
      assetsDir: defaultAssetDir(),
      imageDir: cfg.imageDir || '',
    }
  },
  /** 页面只传目录选择结果和宿主签发的引用。启动与导入时都不从普通设置恢复访问权。 */
  'images.setDir': async ([abs, raw, handles]) => {
    if (handles !== undefined) await restoreImageDirectories(handles)
    const dir = typeof abs === 'string' && abs ? abs : defaultAssetDir()
    if (dir !== defaultAssetDir()) await imageDirectoryHandle(dir, 'write')
    return { ok: true, assetsDir: defaultAssetDir(), imageDir: typeof raw === 'string' ? raw.trim() : '' }
  },
}

port.on('message', ({ data: request }) => {
  // host.request 应答：匹配在途控制表
  if (request.type === 'host.response') {
    const pending = hostControls.get(Number(request.id))
    if (!pending) return
    hostControls.delete(Number(request.id))
    clearTimeout(pending.timer)
    if (request.ok === true) pending.resolve(request.data)
    else pending.reject(new Error(String(request.error || '宿主控制请求失败').slice(0, 4096)))
    return
  }
  if (request.type === 'init') {
    if (owner || typeof request.pluginId !== 'string') return
    // 仅兼容缺少插件私有目录的旧宿主。
    const ctx = request.context as { protocolVersion?: unknown; appDataPath?: unknown; pluginDataPath?: unknown; allowLegacyHomeMigration?: unknown } | undefined
    const valid = request.pluginId === PLUGIN_ID
      && Number.isSafeInteger(request.generation) && Number(request.generation) >= 1
      && Number.isSafeInteger(request.wcId)
      && ctx?.protocolVersion === 1
      && typeof ctx.appDataPath === 'string' && isAbsolute(String(ctx.appDataPath))
    if (!valid) return
    owner = request.pluginId
    const legacy = join(String(ctx.appDataPath), 'markdown')
    pluginDataPath = typeof ctx.pluginDataPath === 'string' && isAbsolute(ctx.pluginDataPath) ? ctx.pluginDataPath : legacy
    previousAssets = join(legacy, 'assets')
    allowLegacyHomeMigration = ctx.allowLegacyHomeMigration === true
    return
  }
  if (!Number.isSafeInteger(request.id)) return
  void (async () => {
    if (!owner || request.pluginId !== owner) throw new Error('Invalid backend owner')
    const handler = methods[request.method ?? '']
    if (!handler) throw new Error(`Unknown backend method: ${request.method}`)
    return handler(request.args ?? [])
  })().then(
    (data) => port.postMessage({ id: request.id, ok: true, data }),
    (error) => port.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) })
  )
})

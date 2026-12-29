/**
 * skill-manager 后端入口：接收宿主消息，分发到技能目录扫描、安装、数据源与翻译。
 * 信任边界：页面传来的内容一律当作不可信输入校验；所有文件路径先校验再拼接；
 * 危险操作（覆盖、删除、搬迁）前用宿主的原生确认框，页面传来的 confirmed 字段不起作用。
 * 网络走宿主的 network.*，设置走宿主的 storage.*，日志走宿主的 log.*。
 */
import { beginShutdown, confirmWithUser, currentScope, initializeRuntime, isClosing, parentPort, receiveHostResponse, resolveSecret, storageGet, storageSet } from './runtime.ts'
import { homedir } from 'node:os'
import { lstat, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { loadSettings, saveSettings } from './settings.ts'
import { assertDirName, assertRelativePath, listTree, NAME_RE, nestTree, parseFrontmatter, readForEdit, readSkillFile, scanToolDir, toolStates, writeSkillFile } from './skills.ts'
import { BUILTIN_TOOLS, expandHome, type CustomTool, type ToolDef } from './paths.ts'
import { fetchRepo, findSkillsInRepo, parseGithubUrl, pickSubtree, unpackFlatZip, type DownloadedFile, type RepoLocation } from './download.ts'
import { ADAPTERS, downloadFromClawhub, searchAll, type SourceId } from './sources.ts'
import { splitBlocks, translateMarkdown, type TranslateOptions } from './translate.ts'
import { assertKnownSkillDir, backupSkill, freeDirName, installCopies, linkSkill, mainDir, unlinkSkill, writeSkillFiles, type LinkResult } from './install.ts'

const port = parentPort()

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/* ---------------- 设置 ---------------- */

async function getSettings(): Promise<unknown> {
  return loadSettings(homedir())
}

async function patchSettings(patch: unknown): Promise<unknown> {
  return saveSettings(homedir(), patch)
}

/* ---------------- 本机技能 ---------------- */

/** 一次返回工具状态和所有已安装技能，页面打开时调这一个就够。 */
async function scanInstalled(): Promise<unknown> {
  const home = homedir()
  const settings = await loadSettings(home)
  const tools = await toolStates(settings.customTools)
  const skills = []
  const errors: Array<{ toolId: string; message: string }> = []
  for (const t of tools) {
    if (!t.present) continue
    try {
      const found = await scanToolDir(t)
      // 带上安装时记的来源，界面靠它知道这个技能能不能更新、从哪更新。软链进来的按它指向的主副本名字查
      for (const s of found) {
        if (s.invalid) continue
        const origin = await loadOrigin(s.dir)
        if (origin) s.origin = { source: typeof origin.source === 'string' ? origin.source : 'github', repo: origin.repo ?? null, clawhub: origin.clawhub ?? null, installedAt: typeof origin.installedAt === 'number' ? origin.installedAt : null }
      }
      skills.push(...found)
    }
    catch (e) { errors.push({ toolId: t.id, message: errorText(e) }) }
  }
  return { home, settings, tools, skills, errors }
}

/** 列一个技能的文件树。skillDir 是页面传来的绝对路径，必须落在某个已知的工具目录内。 */
async function skillTree(raw: unknown): Promise<unknown> {
  const p = await resolveSkillDir(raw)
  // 软链指向的位置已经不在了：如实说，别回一个空文件树让人以为技能是空的
  let info
  try { info = await lstat(p) } catch { info = undefined }
  if (info?.isSymbolicLink()) {
    try { await realpath(p) } catch { throw new Error('这个软链指向的位置已经不存在了') }
  }
  const flat = await listTree(p)
  return { path: p, tree: nestTree(flat), count: flat.filter(n => n.kind === 'file').length }
}

async function skillRead(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const dir = await resolveSkillDir(r.dir)
  const file = await readSkillFile(dir, r.path)
  if (!file) throw new Error('文件不存在')
  // kind 告诉界面是不是二进制或图片，界面上就不把它当文本画出来
  return { path: file.path, text: file.text, size: file.size, truncated: file.truncated, kind: file.kind }
}

/** 编辑器读：带修改时间和文件类型。 */
async function skillReadForEdit(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const dir = await resolveSkillDir(r.dir)
  const file = await readForEdit(dir, r.path)
  if (!file) throw new Error('文件不存在')
  return { path: typeof r.path === 'string' ? r.path : '', ...file }
}

/** 编辑器保存。被外面改过时返回 { stale: true } 和最新内容，让页面让用户选；不直接覆盖。 */
async function skillSave(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const dir = await resolveSkillDir(r.dir)
  try {
    const saved = await writeSkillFile(dir, r.path, r.text, r.hash)
    return { ok: true, ...saved }
  } catch (error) {
    if ((error as { code?: string }).code === 'STALE') {
      const latest = await readForEdit(dir, r.path)
      return { ok: false, stale: true, latest }
    }
    throw error
  }
}

/** 页面传来的技能目录必须落在某个工具的技能目录内，防止读任意位置。 */
async function resolveSkillDir(raw: unknown): Promise<string> {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.includes('\0') || raw.length > 2048) throw new Error('技能目录不合法')
  const home = homedir()
  const settings = await loadSettings(home)
  const roots: string[] = []
  for (const t of [...BUILTIN_TOOLS, ...settings.customTools]) {
    roots.push(expandHome(t.path, home))
    if ('alt' in t && t.alt) roots.push(expandHome(t.alt, home))
  }
  roots.push(settings.mainPath)
  const normalized = raw.replace(/[\\/]+$/, '')
  const ok = roots.some(root => {
    const r = root.replace(/[\\/]+$/, '')
    return normalized.startsWith(r + '/') && normalized.slice(r.length + 1).split('/').length === 1
  })
  if (!ok) throw new Error('技能目录不在已知的工具目录内')
  try { return await (await import('node:fs/promises')).realpath(normalized) } catch { return normalized }
}

/* ---------------- 安装 / 卸载 / 更新 ---------------- */

/** 安装时记下的来源：{ source, repo, clawhub, subpath, installedAt }。不是本插件装的、或记录已被清掉时返回 null。 */
async function loadOrigin(dirName: string): Promise<Record<string, unknown> | null> {
  const record = await storageGet<unknown>(`skill.${dirName}`)
  return record && typeof record === 'object' && !Array.isArray(record) ? record as Record<string, unknown> : null
}

/** 页面传来的 GitHub 位置，逐字段校验。 */
function parseRepoInput(raw: unknown): RepoLocation {
  if (!raw || typeof raw !== 'object') throw new Error('仓库信息不合法')
  const r = raw as Record<string, unknown>
  const str = (v: unknown, max: number): string => { if (typeof v !== 'string' || !v || v.length > max || /[\s\0]/.test(v)) throw new Error('仓库信息不合法'); return v }
  const loc: RepoLocation = { owner: str(r.owner, 100), repo: str(r.repo, 100), subpath: [] }
  if (r.ref !== undefined && r.ref !== null && r.ref !== '') loc.ref = str(r.ref, 200)
  if (r.subpath !== undefined) {
    if (!Array.isArray(r.subpath) || r.subpath.length > 8) throw new Error('子目录不合法')
    loc.subpath = r.subpath.map(s => str(s, 100))
  }
  return loc
}

/** 页面传来的工具 id 列表，只认内置表和用户自定义里的。 */
function parseToolIds(raw: unknown, custom: readonly CustomTool[]): ToolDef[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 32) throw new Error('请至少选择一个工具')
  const out: ToolDef[] = []
  for (const id of raw) {
    if (typeof id !== 'string') continue
    const t = BUILTIN_TOOLS.find(x => x.id === id) ?? custom.find(x => x.id === id)
    if (t && !out.includes(t)) out.push(t)
  }
  if (!out.length) throw new Error('没有有效的工具')
  return out
}

/** 只接受扫描时选中的工具路径，备用目录或管理方式变化后由用户重新选择。 */
async function checkedTargets(input: Record<string, unknown>, settings: Awaited<ReturnType<typeof loadSettings>>): Promise<ToolDef[]> {
  const selected = parseToolIds(input.toolIds, settings.customTools)
  if (!input.expected) return selected
  const expected = rec(input.expected)
  const paths = rec(expected.paths)
  const states = await toolStates(settings.customTools)
  if (settings.unify !== expected.unify || settings.mainPath !== expected.mainPath || selected.length !== Object.keys(paths).length) throw new Error('安装设置已变，请重新选择位置')
  return selected.map(tool => {
    const actual = states.find(item => item.id === tool.id)
    if (!actual?.present || actual.path !== paths[tool.id]) throw new Error('工具目录已变，请重新选择位置')
    return { ...tool, path: actual.path, alt: undefined }
  })
}

/** 逐个工具回报结果。补装只添加选中的链接，其他目录归用户管理。 */
async function addLinks(tools: ToolDef[], dir: string): Promise<LinkResult[]> {
  const links: LinkResult[] = []
  for (const tool of tools) {
    try { links.push(await linkSkill(tool, dir)) }
    catch (error) { links.push({ toolId: tool.id, mode: 'symlink', ok: false, error: errorText(error) }) }
  }
  return links
}

/**
 * 安装一个技能。统一管理开着：写到主副本，给勾中的工具建软链；关着：分别写进每个工具目录。
 * 同名不覆盖：主副本里已有同名目录时，后来者写成 <名称>.<来源>。
 * 来源三种：GitHub 子目录（直接挑）；skills.sh（只给仓库，按目录名在里面找）；ClawHub（自己的 zip 接口）。
 * 文件夹名和展示名是两回事：ClawHub 的展示名可以是中文、带空格和斜杠，当不了文件夹名，用它的 slug。
 */
async function install(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const home = homedir()
  const settings = await loadSettings(home)
  const displayName = str(r.name, 120)
  // 展示名常是中文、带空格和斜杠，当不了文件夹名。带 slug 的条目（来自 ClawHub 或 SkillHub）先拿 slug 顶上；
  // 下载后再以 SKILL.md 里声明的 name 为准，见下面 declaredName
  const clawhubSlug = str(rec(r.clawhub).slug, 120)
  let name = clawhubSlug || displayName
  // 下载之前先挡住明显不合法的（路径穿越、绝对路径），免得白下载一场
  if (name.includes('..') || name.includes('/') || name.includes('\\')) throw new Error('技能名不合法')
  const scope = currentScope()
  if (r.resume) {
    const resume = rec(r.resume)
    const dir = await assertKnownSkillDir(resume.dir, settings.mainPath, settings.customTools)
    const dirName = dir.split(sep).pop() ?? ''
    assertDirName(dirName)
    const origin = await loadOrigin(dirName)
    const info = await lstat(dir)
    if (!settings.unify || dirname(dir) !== mainDir(settings.mainPath) || !info.isDirectory() || !origin ||
      origin.installedAt !== resume.installedAt || origin.source !== r.source || origin.device !== info.dev || origin.inode !== info.ino ||
      JSON.stringify(origin.repo) !== JSON.stringify(r.repo ?? null) || JSON.stringify(origin.clawhub) !== JSON.stringify(r.clawhub ?? null)) {
      throw new Error('主副本或来源已变，请重新扫描后核对')
    }
    const tools = await checkedTargets(r, settings)
    if (!scope.isCurrent()) throw new Error('插件实例已变化')
    return { unify: true, dir, installedAt: origin.installedAt, links: await addLinks(tools, dir) }
  }
  const files = await fetchSkillFiles(r, settings.githubMirror)
  const skillFile = files.find(f => f.path === 'SKILL.md')
  if (!skillFile) throw new Error(`「${displayName || name}」这个技能里没有 SKILL.md`)
  // AI 工具按 SKILL.md 里声明的 name 认技能，文件夹名要和它一致。站点上的 slug 常和它不同（SkillHub 上四成不一致）。
  // 声明的名字不合规（大小写、空格、中文）或没写时，保持上面取的名字
  const declared = parseFrontmatter(new TextDecoder().decode(skillFile.bytes))?.name
  if (declared && NAME_RE.test(declared)) name = declared
  const tools = await checkedTargets(r, await loadSettings(home))
  if (!scope.isCurrent()) throw new Error('插件实例已变化')
  assertDirName(name)
  // name 是给人看的展示名；实际文件夹名以 dir 的最后一段为准
  const result: Record<string, unknown> = { name: displayName || name, dirName: name, unify: settings.unify, dir: null, renamed: false, links: [] as LinkResult[], copies: [] as LinkResult[] }
  if (!settings.unify) {
    result.copies = await installCopies(tools, name, files)
    return result
  }
  const parent = mainDir(settings.mainPath)
  const sourceTag = r.source === 'clawhub' ? 'clawhub' : r.source === 'skillssh' ? 'skillssh' : r.source === 'skillhub' ? 'skillhub' : 'github'
  const picked = await freeDirName(parent, name, sourceTag)
  const skillDir = await writeSkillFiles(parent, picked.dir, files)
  result.dir = skillDir
  result.renamed = picked.renamed
  result.links = await addLinks(tools, skillDir)
  // 主副本已落盘，即使保存偏好失败，也要交回每个目标的实际结果。
  try {
    const info = await lstat(skillDir)
    const installedAt = Date.now()
    await storageSet('skill.' + picked.dir, { source: r.source, repo: r.repo ?? null, clawhub: r.clawhub ?? null, subpath: r.subpath ?? null, installedAt, device: info.dev, inode: info.ino })
    result.installedAt = installedAt
    await saveSettings(home, { lastTools: tools.map(t => t.id) })
  } catch (error) { result.warning = '记录安装信息失败：' + errorText(error) }
  return result
}

/** 按页面传来的来源描述把技能文件拉下来，统一返回去掉前缀的相对路径列表。 */
async function fetchSkillFiles(r: Record<string, unknown>, useMirror: boolean): Promise<DownloadedFile[]> {
  const source = r.source
  // 带 slug 的条目经 ClawHub 或 SkillHub 的下载接口拿 zip。按有没有 slug 判断，不按 source
  const slug = str(rec(r.clawhub).slug, 120), handle = str(rec(r.clawhub).ownerHandle, 120)
  if (slug || handle) {
    if (!slug || !handle) throw new Error('技能信息不完整，请回到发现页重新安装')
    return unpackFlatZip(await downloadFromClawhub(slug, handle, source === 'skillhub' ? 'skillhub' : 'clawhub'))
  }
  const loc = parseRepoInput(r.repo)
  const repoFiles = await fetchRepo(loc, useMirror)
  if (source === 'skillssh') {
    // skills.sh 只给仓库不给子目录，按技能名在里面找；找不到就把整个仓库当技能
    const wanted = assertDirName(r.name)
    const found = findSkillsInRepo(repoFiles).find(s => s.name === wanted)
    return found ? pickSubtree(repoFiles, found.subpath) : pickSubtree(repoFiles, loc.subpath)
  }
  return pickSubtree(repoFiles, loc.subpath)
}

/* ---------------- 发现：搜索与从链接列出技能 ---------------- */

async function search(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const query = typeof r.query === 'string' ? r.query.trim().slice(0, 200) : ''
  const settings = await loadSettings(homedir())
  const enabled = (Object.keys(ADAPTERS) as SourceId[]).filter(id => settings.sources[id] !== false)
  const limit = Number.isSafeInteger(r.limit) ? Math.min(Math.max(Number(r.limit), 1), 50) : 20
  const { entries, errors } = await searchAll(query, enabled, limit)
  // 同名同源的合并；按下载量降序，没下载数的排后面
  const seen = new Set<string>()
  const unique = entries.filter(e => { const k = `${e.source}:${e.id}`; if (seen.has(k)) return false; seen.add(k); return true })
  unique.sort((a, b) => (b.downloads ?? -1) - (a.downloads ?? -1))
  return { entries: unique, errors }
}

/** 粘贴一个 GitHub 地址，列出仓库里所有技能供勾选。 */
async function listRepo(raw: unknown): Promise<unknown> {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('地址不合法')
  const loc = parseGithubUrl(raw.trim())
  if (!loc) throw new Error('只支持 GitHub 仓库地址')
  const settings = await loadSettings(homedir())
  const files = await fetchRepo({ ...loc, subpath: [] }, settings.githubMirror)
  const skills = findSkillsInRepo(files)
  if (!skills.length) throw new Error('这个仓库里没有找到 SKILL.md')
  return { repo: loc, skills: skills.map(s => ({ name: s.name || loc.repo, subpath: s.subpath, description: s.description })) }
}

function rec(v: unknown): Record<string, unknown> { return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {} }
function str(v: unknown, max: number): string { return typeof v === 'string' ? v.slice(0, max) : '' }

/* ---------------- 翻译 ---------------- */

/** 翻译一个技能的 SKILL.md。返回按块切好的原文和译文，页面按序号左右对照。 */
async function translate(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const home = homedir()
  const settings = await loadSettings(home)
  if (!settings.translate) throw new Error('翻译已在设置里关闭')
  const dir = await resolveSkillDir(r.dir)
  const file = await readSkillFile(dir, 'SKILL.md')
  if (!file) throw new Error('这个技能没有 SKILL.md')
  if (file.truncated) throw new Error('SKILL.md 超过 1 MB，太长了，不能整个翻译')
  const opt: TranslateOptions = { engine: settings.translateEngine, targetLang: settings.targetLang }
  if (opt.engine === 'llm') {
    if (!settings.llmEndpoint || !settings.llmSecretRef) throw new Error('请在设置里填写大模型接口地址和密钥')
    const secret = await resolveSecret(settings.llmSecretRef)
    if (!secret) throw new Error('密钥解析失败，请在设置里重新填写')
    opt.llm = { endpoint: settings.llmEndpoint, secret, model: 'default' }
  }
  const { translated, failed } = await translateMarkdown(file.text, opt)
  const original = splitBlocks(file.text)
  return {
    blocks: original.map((b, i) => ({ kind: b.kind, translatable: b.translatable, original: b.text, translated: translated[i]?.text ?? b.text, failed: failed.includes(i) })),
    failed: failed.length,
  }
}

/** 卸载一个技能：先备份，再删主副本和各工具里的软链。需宿主原生确认。 */
async function uninstall(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const home = homedir()
  const settings = await loadSettings(home)
  const skillDir = await assertKnownSkillDir(r.dir, settings.mainPath, settings.customTools)
  const name = skillDir.split(sep).pop() ?? ''
  const scope = currentScope()
  const confirmed = await confirmWithUser('卸载技能', `确定卸载「${name}」？会删除技能目录和各工具里的软链，卸载前会留一份备份。`, skillDir)
  if (!confirmed) return { ok: false, cancelled: true }
  if (!scope.isCurrent()) throw new Error('插件实例已变化')
  const backup = await backupSkill(skillDir, currentScope().context.pluginDataPath)
  const removedLinks: string[] = []
  for (const tool of [...BUILTIN_TOOLS, ...settings.customTools]) if (await unlinkSkill(tool, skillDir)) removedLinks.push(tool.id)
  await rm(skillDir, { recursive: true, force: true })
  // 宿主的后端存储只有 get 和 set，没有 remove：把来源记录写成 null，读出来就当没有
  await storageSet(`skill.${name}`, null)
  return { ok: true, backup, removedLinks }
}

/** 已安装的技能改「装到哪些工具」：只增删软链，不重新下载。 */
async function relink(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const home = homedir()
  const settings = await loadSettings(home)
  const skillDir = await assertKnownSkillDir(r.dir, settings.mainPath, settings.customTools)
  const want = await checkedTargets(r, settings)
  if (!settings.unify) throw new Error('统一管理已关闭，技能是各目录里的独立拷贝，不能在这里改')
  const links = await addLinks(want, skillDir)
  if (links.some(link => !link.ok)) return { ok: false, links }
  for (const tool of [...BUILTIN_TOOLS, ...settings.customTools]) {
    if (!want.some(t => t.id === tool.id) && await unlinkSkill(tool, skillDir)) links.push({ toolId: tool.id, mode: 'symlink', ok: true })
  }
  await saveSettings(home, { lastTools: want.map(t => t.id) })
  return { ok: true, links }
}

/** 更新一个技能：备份后用源上的最新内容替换主副本。只更新由本插件装的（有来源记录）。 */
async function update(raw: unknown): Promise<unknown> {
  if (!raw || typeof raw !== 'object') throw new Error('参数不合法')
  const r = raw as Record<string, unknown>
  const home = homedir()
  const settings = await loadSettings(home)
  const skillDir = await assertKnownSkillDir(r.dir, settings.mainPath, settings.customTools)
  // 页面没带仓库地址时用安装时记的来源
  const origin = await loadOrigin(skillDir.split(sep).pop() ?? '')
  const repoInput = r.repo ?? origin?.repo ?? null
  if (!repoInput) {
    if (origin && origin.source !== 'github') throw new Error('这个技能是从 SkillHub 或 skills.sh 装的，目前还不能在这里更新')
    throw new Error('这个技能不是用本插件装的，不知道从哪更新')
  }
  const loc = parseRepoInput(repoInput)
  const scope = currentScope()
  const confirmed = await confirmWithUser('更新技能', `确定更新「${skillDir.split(sep).pop()}」？本地改动会被覆盖，更新前会留一份备份。`, skillDir)
  if (!confirmed) return { ok: false, cancelled: true }
  if (!scope.isCurrent()) throw new Error('插件实例已变化')
  const files = pickSubtree(await fetchRepo(loc, settings.githubMirror), loc.subpath)
  if (!files.some(f => f.path === 'SKILL.md')) throw new Error('源上这个目录里没有 SKILL.md')
  const backup = await backupSkill(skillDir, currentScope().context.pluginDataPath)
  // 先写到旁边的临时目录，成功后换掉旧的，中途失败旧的原样保留
  const parent = dirname(skillDir)
  const temp = join(parent, `.${skillDir.split(sep).pop()}.update-${process.pid}-${Date.now()}`)
  const old = join(parent, `.${skillDir.split(sep).pop()}.old-${process.pid}-${Date.now()}`)
  try {
    await mkdir(temp, { mode: 0o755 })
    for (const f of files) { const full = join(temp, assertRelativePath(f.path)); await mkdir(dirname(full), { recursive: true, mode: 0o755 }); await writeFile(full, f.bytes, { mode: 0o644 }) }
    await rename(skillDir, old)
    await rename(temp, skillDir)
    await rm(old, { recursive: true, force: true })
  } catch (error) {
    // 换到一半失败：把旧的挪回去
    await rm(temp, { recursive: true, force: true }).catch(() => {})
    try { await rename(old, skillDir) } catch { /* 旧的没挪过 */ }
    throw error
  }
  return { ok: true, backup }
}

/* ---------------- 分发 ---------------- */

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  switch (method) {
    case 'settings.get': return getSettings()
    case 'settings.patch': return patchSettings(args[0])
    case 'installed.scan': return scanInstalled()
    case 'skill.tree': return skillTree(args[0])
    case 'skill.read': return skillRead(args[0])
    case 'skill.readForEdit': return skillReadForEdit(args[0])
    case 'skill.save': return skillSave(args[0])
    case 'skill.install': return install(args[0])
    case 'skill.uninstall': return uninstall(args[0])
    case 'skill.relink': return relink(args[0])
    case 'skill.update': return update(args[0])
    case 'discover.search': return search(args[0])
    case 'discover.listRepo': return listRepo(args[0])
    case 'skill.translate': return translate(args[0])
    default: throw new Error(`未知后端方法：${method}`)
  }
}

async function handleRequest(id: number, method: string, rawArgs: unknown): Promise<void> {
  try {
    if (isClosing()) throw new Error('后端正在关闭')
    const scope = currentScope()
    const args = Array.isArray(rawArgs) ? rawArgs : []
    const data = await dispatch(method, args)
    // 请求处理期间实例可能已被替换，旧结果不能交给新实例
    if (!scope.isCurrent()) return
    port.postMessage({ id, ok: true, data })
  } catch (error) {
    if (isClosing()) return
    port.postMessage({ id, ok: false, error: errorText(error) })
  }
}

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  const message = data as Record<string, unknown>
  if (message.type === 'init') {
    try { initializeRuntime(message) } catch (error) { port.postMessage({ id: 0, ok: false, error: errorText(error) }) }
    return
  }
  if (message.type === 'host.response') { receiveHostResponse(message as never); return }
  if (message.type === 'shutdown') { beginShutdown(); return }
  if (!Number.isSafeInteger(message.id)) return
  if (typeof message.method !== 'string') {
    port.postMessage({ id: message.id, ok: false, error: 'invalid backend method' })
    return
  }
  void handleRequest(message.id as number, message.method, message.args)
})

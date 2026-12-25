/**
 * 数据源适配器。每个源一个对象，对外统一成同一套结果结构，发现页不用关心来源差异。
 * 所有网络请求走宿主 hostFetch（沿用用户代理）。每个源的字段形状都按 2026-12-23 实测写，
 * 接口没有稳定性承诺，所以每个源独立 try/catch，一个源挂了不影响别的。
 */
import { hostDownload, hostFetchText, logMessage } from './runtime.ts'
import { parseGithubUrl, type RepoLocation } from './download.ts'

export type SourceId = 'modelscope' | 'skillhub' | 'skillssh' | 'clawhub'

/** 统一的搜索结果条目 */
export interface SkillEntry {
  /** 源内的唯一 id，用于去重和回溯 */
  id: string
  source: SourceId
  name: string
  description: string
  /** 中文描述，源没给就等于 description */
  descriptionZh?: string
  category?: string
  downloads?: number
  /** 能下载到的方式。github：指向 GitHub 子目录；clawhub：ClawHub 自己的 zip 接口 */
  kind: 'github' | 'clawhub'
  repo?: RepoLocation
  clawhub?: { slug: string; ownerHandle: string }
}

export interface SourceAdapter {
  id: SourceId
  name: string
  region: '国内' | '国际'
  search(query: string, limit: number): Promise<SkillEntry[]>
  /** 不带关键词时的热门列表 */
  popular(limit: number): Promise<SkillEntry[]>
}

const TEXT_MAX = 2000
const clean = (v: unknown, max = TEXT_MAX): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number | undefined => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined }
const safeJson = (text: string): unknown => { try { return JSON.parse(text) } catch { throw new Error('接口返回的不是 JSON') } }
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** 魔搭的 source_url 指向 GitHub 子目录，解析成 RepoLocation；解析不了就跳过这条 */
function fromModelscope(url: string, id: string): RepoLocation | undefined {
  const loc = parseGithubUrl(url)
  if (!loc) return undefined
  // .../tree/main/skills/xxx → 子目录就是技能根
  if (loc.subpath.length === 0) return undefined
  return loc
}

/* ---------------- 魔搭技能中心 ---------------- */
const modelscope: SourceAdapter = {
  id: 'modelscope', name: '魔搭技能中心', region: '国内',
  async search(query, limit) { return modelscopeFetch(query, limit) },
  async popular(limit) { return modelscopeFetch('', limit) },
}
async function modelscopeFetch(query: string, limit: number): Promise<SkillEntry[]> {
  const url = new URL('https://modelscope.cn/openapi/v1/skills')
  if (query) url.searchParams.set('search', query)
  url.searchParams.set('page_size', String(Math.min(Math.max(limit, 1), 100)))
  const { status, text } = await hostFetchText(url.toString())
  if (status !== 200) throw new Error(`魔搭接口 HTTP ${status}`)
  const data = rec(rec(safeJson(text)).data)
  const items = Array.isArray(data.skills) ? data.skills : Array.isArray(data.items) ? data.items : []
  const out: SkillEntry[] = []
  for (const raw of items) {
    const it = rec(raw)
    const repo = fromModelscope(clean(it.source_url, 2048), clean(it.id, 200))
    if (!repo) continue
    const locales = rec(it.locales)
    out.push({
      id: clean(it.id, 200), source: 'modelscope', kind: 'github',
      name: clean(it.display_name, 120) || clean(it.id, 120).split('/').pop() || '',
      description: clean(it.description), descriptionZh: clean(rec(locales.zh).description),
      category: clean(rec(locales.zh).category, 60) || clean(it.category, 60),
      downloads: num(it.downloads), repo,
    })
  }
  return out
}

/* ---------------- 腾讯 SkillHub ---------------- */
const skillhub: SourceAdapter = {
  id: 'skillhub', name: '腾讯 SkillHub', region: '国内',
  async search(query, limit) { return skillhubFetch(query, limit) },
  async popular(limit) { return skillhubFetch('', limit) },
}
async function skillhubFetch(query: string, limit: number): Promise<SkillEntry[]> {
  const url = new URL('https://api.skillhub.cn/api/skills')
  if (query) url.searchParams.set('keyword', query)
  url.searchParams.set('pageSize', String(Math.min(Math.max(limit, 1), 50)))
  if (!query) url.searchParams.set('sortBy', 'downloads')
  const { status, text } = await hostFetchText(url.toString())
  if (status !== 200) throw new Error(`SkillHub 接口 HTTP ${status}`)
  // 返回是 { code, data: { skills, total }, message }，列表在 data.skills
  const data = rec(rec(safeJson(text)).data)
  const items = Array.isArray(data.skills) ? data.skills : []
  const out: SkillEntry[] = []
  for (const raw of items) {
    const it = rec(raw)
    const slug = clean(it.slug, 120)
    const handle = clean(rec(it.namespace).handle, 120) || clean(it.ownerName, 120)
    if (!slug || !handle) continue
    out.push({
      id: `${handle}/${slug}`, source: 'skillhub', kind: 'clawhub',
      name: clean(it.name, 120) || slug,
      description: clean(it.description), descriptionZh: clean(it.description_zh),
      category: clean(rec((it.subCategories as unknown[] | undefined)?.[0]).name, 60) || clean(it.category, 60),
      downloads: num(it.downloads),
      clawhub: { slug, ownerHandle: handle },
    })
  }
  return out
}

/* ---------------- skills.sh ---------------- */
const skillssh: SourceAdapter = {
  id: 'skillssh', name: 'skills.sh', region: '国际',
  async search(query, limit) {
    if (!query) return []  // 没有热门接口，只有搜索
    const url = new URL('https://skills.sh/api/search')
    url.searchParams.set('q', query)
    url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 50)))
    const { status, text } = await hostFetchText(url.toString())
    if (status !== 200) throw new Error(`skills.sh 接口 HTTP ${status}`)
    const items = Array.isArray(rec(safeJson(text)).skills) ? rec(safeJson(text)).skills as unknown[] : []
    const out: SkillEntry[] = []
    for (const raw of items) {
      const it = rec(raw)
      const source = clean(it.source, 200)   // owner/repo
      const skillId = clean(it.skillId, 120)
      const [owner, repo] = source.split('/')
      if (!owner || !repo || !skillId) continue
      // skills.sh 不告诉技能在仓库的哪个子目录，装的时候先拉仓库再按目录名找
      out.push({
        id: `${source}/${skillId}`, source: 'skillssh', kind: 'github',
        name: clean(it.name, 120) || skillId, description: clean(it.description),
        downloads: num(it.installs),
        repo: { owner, repo, subpath: [] },
      })
    }
    return out
  },
  async popular() { return [] },
}

/* ---------------- ClawHub ---------------- */
const clawhub: SourceAdapter = {
  id: 'clawhub', name: 'ClawHub', region: '国际',
  async search(query, limit) { return clawhubFetch(query, limit) },
  async popular(limit) { return clawhubFetch('', limit) },
}
async function clawhubFetch(query: string, limit: number): Promise<SkillEntry[]> {
  const url = new URL('https://clawhub.ai/api/v1/search')
  if (query) url.searchParams.set('q', query)
  url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 50)))
  const { status, text } = await hostFetchText(url.toString())
  if (status !== 200) throw new Error(`ClawHub 接口 HTTP ${status}`)
  const items = Array.isArray(rec(safeJson(text)).results) ? rec(safeJson(text)).results as unknown[] : []
  const out: SkillEntry[] = []
  for (const raw of items) {
    const it = rec(raw)
    const slug = clean(it.slug, 120), handle = clean(it.ownerHandle, 120)
    if (!slug || !handle) continue
    out.push({
      id: `${handle}/${slug}`, source: 'clawhub', kind: 'clawhub',
      name: clean(it.displayName, 120) || slug, description: clean(it.summary),
      downloads: num(it.downloads), clawhub: { slug, ownerHandle: handle },
    })
  }
  return out
}

export const ADAPTERS: Record<SourceId, SourceAdapter> = { modelscope, skillhub, skillssh, clawhub }

/** 跨源搜索。每个源独立容错，挂掉的源记进 errors，不拖累其他源。 */
export async function searchAll(query: string, enabled: SourceId[], limitPerSource = 20): Promise<{ entries: SkillEntry[]; errors: Array<{ source: SourceId; message: string }> }> {
  const entries: SkillEntry[] = []
  const errors: Array<{ source: SourceId; message: string }> = []
  await Promise.all(enabled.map(async id => {
    const adapter = ADAPTERS[id]
    if (!adapter) return
    try {
      const list = query ? await adapter.search(query, limitPerSource) : await adapter.popular(limitPerSource)
      entries.push(...list)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push({ source: id, message })
      logMessage('warn', 'skill-manager', `数据源 ${id} 搜索失败：${message}`)
    }
  }))
  return { entries, errors }
}

/** 两个站的下载接口路径相同、域名不同。SkillHub 上有三类技能（它自己的、企业的、从 ClawHub 同步的），都从 SkillHub 自己的接口下；
 *  发到 clawhub.ai 会 404。 */
const DOWNLOAD_HOSTS = { clawhub: 'https://clawhub.ai', skillhub: 'https://api.skillhub.cn' } as const
export type DownloadSite = keyof typeof DOWNLOAD_HOSTS

export async function downloadFromClawhub(slug: string, ownerHandle: string, site: DownloadSite = 'clawhub'): Promise<Uint8Array> {
  const label = site === 'skillhub' ? 'SkillHub' : 'ClawHub'
  const url = new URL(DOWNLOAD_HOSTS[site] + '/api/v1/download')
  url.searchParams.set('slug', slug)
  url.searchParams.set('ownerHandle', ownerHandle)
  // 同仓库压缩包一样走流式接口：network.fetch 一次最多回 4 MiB
  let bin
  try {
    bin = await hostDownload(url.toString(), { timeoutMs: 60_000, maxBytes: 64 * 1024 * 1024 })
  } catch (error) {
    throw new Error(`${label} 下载失败：${error instanceof Error ? error.message : String(error)}`)
  }
  if (bin.status !== 200) throw new Error(`${label} 下载失败：HTTP ${bin.status}`)
  return bin.bytes
}

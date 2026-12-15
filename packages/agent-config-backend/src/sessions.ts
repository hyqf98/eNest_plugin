/**
 * sessions.ts — 会话日志通道：白名单目录扫描、分窗口行读取与受控删除
 */
import { closeSync, readSync, readdirSync, statSync, openSync, type Dirent } from 'node:fs'
import { join } from 'node:path'
import type { AgentAdapter, AgentSessionFile, AgentSessionLine, AgentSessionsDeleteResult, AgentSessionsListResult, AgentSessionsReadResult } from './contracts'

/** 单文件会话条目上限（防止超大目录把返回撑爆 IPC） */
const SESSIONS_LIST_MAX_FILES = 2000
/** 单次 list 目录扫描的 fs.stat 数量上限（超大目录按 mtime 排序后截断） */
const SESSIONS_READ_MAX_BYTES = 512 * 1024
/** sessions.read 单行长度上限：超过截断该行并标记 truncated（防单行超大 base64 撑爆渲染层） */
const SESSIONS_READ_MAX_LINE_BYTES = 256 * 1024

export interface SessionsFsDeps {
  existsSync(path: string): boolean
  statSync(path: string): { isFile(): boolean; size: number; mtimeMs: number }
  openSync(path: string, flags: string): number
  unlinkSync(path: string): void
}

/** 规范化相对路径：拒绝绝对路径 / ../ 逃逸 / 空段 */
export function safeRelPath(rel: string): string | null {
  if (typeof rel !== 'string' || !rel || rel.length > 1024 || /[:\\%\u0000-\u001f\u007f<>"|?*]/.test(rel)) return null
  const segs = rel.split('/')
  if (segs.some(s => !s || s === '.' || s === '..' || /[. ]$/.test(s))) return null
  return segs.join('/')
}

/** claude-code：projects/<encoded-project> 的第二段解码出项目路径（-m-- 编码与 cc-switch 对齐，尽力而为） */
function projectOf(rel: string): string | undefined {
  const segs = rel.split('/')
  if (segs[0] !== 'projects' || segs.length < 2) return undefined
  try {
    return segs[1].replace(/-m--/g, '@').replace(/-s--/g, '/').replace(/-d--/g, '.')
  } catch {
    return undefined
  }
}

function openReadHandle(path: string): number {
  return openSync(path, 'r')
}
function readHandle(fd: number, buffer: Buffer, offset = 0): { bytesRead: number } {
  const bytesRead = readSync(fd, buffer, 0, buffer.length, offset)
  return { bytesRead }
}
function closeHandle(fd: number): void {
  try { closeSync(fd) } catch { /* 已关闭 */ }
}

export function createSessionsService(fs: SessionsFsDeps) {
  /** 深度优先收集目录下 .jsonl/.json 文件（跟随白名单根；限制总深度与数量） */
  function collectSessionFiles(rootDir: string, baseRel: string, out: AgentSessionFile[], budget: { count: number }): void {
    if (budget.count <= 0 || out.length >= SESSIONS_LIST_MAX_FILES) return
    let entries: Dirent[]
    try {
      entries = readdirSync(rootDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (--budget.count < 0 || out.length >= SESSIONS_LIST_MAX_FILES) return
      const abs = join(rootDir, entry.name)
      if (entry.isDirectory()) {
        // 会话目录常规深度：projects/<proj>/<sid>/subagents/workflows/wf_*（≤6 层）
        if (baseRel.split('/').length >= 7) continue
        collectSessionFiles(abs, baseRel ? `${baseRel}/${entry.name}` : entry.name, out, budget)
      } else if (entry.isFile() && /\.jsonl?$/.test(entry.name)) {
        try {
          const st = statSync(abs)
          out.push({
            file: baseRel ? `${baseRel}/${entry.name}` : entry.name,
            path: abs,
            bytes: st.size,
            modifiedAt: Math.round(st.mtimeMs),
            project: projectOf(baseRel ? `${baseRel}/${entry.name}` : entry.name)
          })
        } catch {
          /* 单文件 stat 失败跳过 */
        }
      }
    }
  }

  function agentSessionsList(_pluginId: string, app: string, findAdapter: (app: string) => AgentAdapter): AgentSessionsListResult[] {
    const adapter = findAdapter(String(app ?? ''))
    if (!adapter.sessionDirs || adapter.sessionDirs.length === 0) {
      throw new Error(`app "${adapter.app}" has no session directories`)
    }
    const results: AgentSessionsListResult[] = []
    for (const dir of adapter.sessionDirs) {
      if (!fs.existsSync(dir)) continue
      const collected: AgentSessionFile[] = [], budget = { count: 5000 }
      collectSessionFiles(dir, '', collected, budget)
      const files = collected.filter(file => !adapter.sessionMatch || adapter.sessionMatch(file.file))
      files.sort((a, b) => b.modifiedAt - a.modifiedAt)
      const truncated = collected.length >= SESSIONS_LIST_MAX_FILES || budget.count <= 0
      results.push({
        app: adapter.app,
        root: dir,
        files: files.slice(0, SESSIONS_LIST_MAX_FILES),
        truncated
      })
    }
    return results
  }

  /** 校验相对会话路径并定位到白名单根目录下的真实文件（多根时按存在命中） */
  function resolveSessionFile(adapter: AgentAdapter, file: string, action: 'read' | 'delete'): { rel: string; abs: string } {
    const rel = safeRelPath(String(file ?? ''))
    if (!rel) throw new Error('file must be a safe relative path')
    if (!/\.jsonl?$/.test(rel)) throw new Error(`Only JSON/JSONL session files may be ${action === 'read' ? 'read' : 'deleted'}`)
    if (adapter.sessionMatch && !adapter.sessionMatch(rel)) {
      throw new Error(`file "${rel}" rejected by session whitelist for ${adapter.app}`)
    }
    // 在白名单根目录下定位（多根时按存在命中；经 normalize 防符号前缀逃逸）
    for (const dir of adapter.sessionDirs ?? []) {
      const candidate = join(dir, rel)
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return { rel, abs: candidate }
    }
    throw new Error(`session file not found: ${rel}`)
  }

  function agentSessionsRead(
    _pluginId: string,
    input: { app: string; file: string; maxBytes?: number; fromEnd?: boolean },
    findAdapter: (app: string) => AgentAdapter
  ): AgentSessionsReadResult {
    const adapter = findAdapter(String(input?.app ?? ''))
    const { rel, abs } = resolveSessionFile(adapter, input?.file, 'read')
    const maxBytes = Math.min(Math.max(Number(input?.maxBytes) || SESSIONS_READ_MAX_BYTES, 4 * 1024), SESSIONS_READ_MAX_BYTES)
    const st = fs.statSync(abs)
    const handle = openReadHandle(abs)
    try {
      const buffer = Buffer.alloc(maxBytes)
      // 用量行集中在会话文件尾部：fromEnd 从文件尾读窗口，长会话头读截断会丢掉全部 usage
      const offset = input?.fromEnd === true ? Math.max(0, st.size - maxBytes) : 0
      const { bytesRead } = readHandle(handle, buffer, offset)
      const text = buffer.subarray(0, bytesRead).toString('utf-8')
      // 截到最后/首个完整行（尾读丢头段半行；fromEnd 首行本身残缺需跳过）
      let body: string
      if (input?.fromEnd === true) {
        const firstNewline = text.indexOf('\n')
        body = firstNewline >= 0 ? text.slice(firstNewline + 1) : ''
      } else {
        const lastNewline = text.lastIndexOf('\n')
        body = lastNewline >= 0 ? text.slice(0, lastNewline) : text
      }
      const lines: AgentSessionLine[] = []
      const parts = body.length > 0 ? body.split('\n') : []
      for (let i = 0; i < parts.length; i++) {
        const raw = parts[i]
        if (raw.trim().length === 0) continue
        let json: unknown = null
        try {
          json = JSON.parse(raw)
        } catch {
          /* 坏行保留原文 */
        }
        const truncatedLine = Buffer.byteLength(raw, 'utf-8') > SESSIONS_READ_MAX_LINE_BYTES
        lines.push({
          n: i + 1,
          json,
          raw: truncatedLine ? raw.slice(0, SESSIONS_READ_MAX_LINE_BYTES) : raw,
          truncated: truncatedLine
        })
      }
      return {
        app: adapter.app,
        file: rel,
        path: abs,
        bytes: st.size,
        readBytes: bytesRead,
        truncated: bytesRead < st.size,
        lines
      }
    } finally {
      closeHandle(handle)
    }
  }

  /** 批量删除会话文件：先完整校验全部相对路径/白名单/符号链接，再逐个 unlink，避免部分删除 */
  function agentSessionsDelete(
    _pluginId: string,
    input: { app: string; files: string[]; confirmed?: boolean },
    findAdapter: (app: string) => AgentAdapter
  ): AgentSessionsDeleteResult {
    if (input?.confirmed !== true) throw new Error('Session deletion requires confirmation')
    const adapter = findAdapter(String(input?.app ?? ''))
    if (!Array.isArray(input?.files) || input.files.length === 0 || input.files.length > 200) {
      throw new Error('Expected 1-200 session files')
    }
    const rels = [...new Set(input.files.map(file => String(file ?? '')))]
    const targets = rels.map(file => resolveSessionFile(adapter, file, 'delete'))
    for (const target of targets) {
      fs.statSync(target.abs)
      fs.unlinkSync(target.abs)
    }
    return { app: adapter.app, deleted: targets.map(target => target.rel) }
  }

  return { agentSessionsList, agentSessionsRead, agentSessionsDelete }
}

/**
 * sessionCompletion — 终端命令补全：静态词典、历史、片段、远程路径与上下文子命令
 */
import { posix } from 'node:path'
import type { SshCompletionItem, SshCompletionResult } from './contracts'
import {
  SSH_COMMAND_DICT,
  SSH_SUBCOMMANDS,
  detectDangerous,
  lookupDictCmd
} from './commandDict'
import { assertSessionCurrent, ownedStep, sessions, type SshSession } from './sessionCore'
import { getSftp } from './sessionSftp'

function currentWord(line: string, cursor?: number): { word: string; isPathLike: boolean; start: number } {
  const pos = cursor !== undefined && cursor >= 0 ? Math.min(cursor, line.length) : line.length
  const before = line.slice(0, pos)
  let start = 0, quote = '', escaped = false
  for (let i = 0; i < before.length; i++) {
    const char = before[i]
    if (escaped) { escaped = false; continue }
    if (char === '\\' && quote !== "'") { escaped = true; continue }
    if (quote) { if (char === quote) quote = ''; continue }
    if (char === "'" || char === '"') quote = char
    else if (/[\s|;&]/.test(char)) start = i + 1
  }
  const word = before.slice(start)
  return { word, isPathLike: word.includes('/'), start }
}

async function remotePathComplete(
  session: SshSession,
  prefix: string,
  cwd?: string
): Promise<string[]> {
  const cacheKey = `${cwd || ''}|${prefix}`
  const cached = session.pathCache.get(cacheKey)
  const now = Date.now()
  if (cached && now - cached.ts < 3000) return cached.items
  // Never interpolate user input into a remote shell command.
  try {
    const sftp = await getSftp(session)
    const home = await ownedStep<string>(session, (resolve, reject) => sftp.realpath('.', (e, p) => e ? reject(e) : resolve(p)))
    const unquoted = prefix.replace(/^['"]/, '').replace(/['"]$/, '').replace(/\\([\\ '"$`])/g, '$1')
    const normalized = unquoted.startsWith('~/') ? home + unquoted.slice(1) : unquoted
    const split = normalized.lastIndexOf('/')
    const relativeDirectory = split >= 0 ? normalized.slice(0, split + 1) : '.'
    const directory = posix.isAbsolute(relativeDirectory) ? relativeDirectory : cwd && posix.isAbsolute(cwd) ? posix.join(cwd, relativeDirectory) : relativeDirectory
    const word = normalized.slice(split + 1)
    const entries = await ownedStep<Array<{ filename: string; attrs: { isDirectory(): boolean } }>>(session, (resolve, reject) => sftp.readdir(directory, (e, list) => e ? reject(e) : resolve(list)))
    const items = entries.filter(x => x.filename.startsWith(word)).slice(0, 50).map(x => {
      const path = (split >= 0 ? normalized.slice(0, split + 1) : '') + x.filename + (x.attrs.isDirectory() ? '/' : '')
      return /[^a-zA-Z0-9_./~:@%+,-]/.test(path) ? `'${path.replace(/'/g, `'\\''`)}'` : path
    })
    assertSessionCurrent(session)
    if (session.pathCache.size >= 128) session.pathCache.delete(session.pathCache.keys().next().value!)
    session.pathCache.set(cacheKey, { ts: now, items })
    return items
  } catch { return [] }

}

export async function sshCompletionSuggest(
  pluginId: string,
  input: {
    sessionId: string
    line: string
    cursor?: number
    cwd?: string
    history?: string[]
    snippets?: Array<{ title: string; command: string }>
  }
): Promise<SshCompletionResult> {
  const items: SshCompletionItem[] = []
  const line = String(input.line ?? '')
  const { word, isPathLike } = currentWord(line, input.cursor)
  const lower = word.toLowerCase()

  const push = (item: SshCompletionItem) => {
    items.push(item)
  }

  // 危险命令检测（对整行）
  const danger = detectDangerous(line)

  // 片段（优先级 2）
  for (const sn of input.snippets ?? []) {
    const hit =
      sn.title?.toLowerCase().includes(lower) ||
      sn.command?.toLowerCase().startsWith(lower)
    if (!hit && word) continue
    if (!word && !sn.command) continue
    push({
      label: sn.title || sn.command,
      kind: 'snippet',
      detail: sn.command,
      insertText: sn.command,
      sortText: `1_${sn.title ?? sn.command}`,
      dangerous: detectDangerous(sn.command) !== null
    })
  }

  // 历史（优先级 3）
  for (const h of input.history ?? []) {
    if (word && !h.toLowerCase().startsWith(lower)) continue
    push({
      label: h,
      kind: 'history',
      detail: '历史命令',
      insertText: h,
      sortText: `2_${h}`,
      dangerous: detectDangerous(h) !== null
    })
  }

  // 远程路径（优先级 1，已连接且像路径）
  const s = sessions.get(input.sessionId)
  if (s && s.pluginId === pluginId && s.status === 'connected' && (isPathLike || input.cwd && /\s/.test(line) && !word.startsWith('-'))) {
    const paths = await remotePathComplete(s, word, input.cwd)
    for (const p of paths) {
      push({
        label: p,
        kind: 'path',
        detail: '远程路径',
        insertText: p,
        sortText: `0_${p}`
      })
    }
  }

  // 上下文：sudo / | 后的管道命令 / systemctl 动词
  const tokens = line.trim().split(/\s+/).filter(Boolean)
  const lastCmd = [...tokens].reverse().find((t) => !t.startsWith('-')) ?? ''
  const afterPipe = /\|\s*(\S*)$/.exec(line)?.[1]
  const contextCmd = afterPipe !== undefined ? afterPipe : word

  // 子命令上下文
  const subKey = tokens.length >= 2 && !tokens[tokens.length - 1]?.startsWith('-')
    ? tokens[tokens.length - 2]
    : tokens[0]
  if (subKey && SSH_SUBCOMMANDS[subKey] && tokens.length >= 2 && !isPathLike) {
    for (const sub of SSH_SUBCOMMANDS[subKey]) {
      if (!word || sub.toLowerCase().startsWith(lower)) {
        push({
          label: sub,
          kind: 'cmd',
          detail: `${subKey} 子命令`,
          insertText: sub,
          sortText: `3_${sub}`
        })
      }
    }
  }

  // 静态词典（优先级 4）
  if (!isPathLike) {
    const lookupPrefix = contextCmd || word
    if (lookupPrefix.length > 0 || !line.trim()) {
      const cmds = lookupDictCmd(lookupPrefix.length > 0 ? lookupPrefix : word)
      for (const c of cmds) {
        push({
          label: c.cmd,
          kind: 'cmd',
          detail: c.desc,
          insertText: c.cmd,
          sortText: `4_${c.cmd}`
        })
      }
    }
    // flags：当前命令的 flags
    const activeCmd = tokens.length > 0 && !tokens[0]!.startsWith('-') ? tokens[0]! : lastCmd
    const dict = SSH_COMMAND_DICT.find((c) => c.cmd === activeCmd)
    if (dict && word.startsWith('-')) {
      for (const f of dict.flags) {
        if (!word || f.name.toLowerCase().startsWith(lower)) {
          push({
            label: f.name,
            kind: 'flag',
            detail: f.desc,
            insertText: f.name,
            sortText: `5_${f.name}`,
            dangerous: f.desc.includes('危险')
          })
        }
      }
    }
  }

  // 去重 + 限流
  const seen = new Set<string>()
  const unique = items.filter((it) => {
    const k = `${it.kind}:${it.insertText}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  // 标记危险（整行）
  if (danger) {
    for (const it of unique) {
      if (it.kind === 'history' || it.kind === 'snippet') {
        it.dangerous = detectDangerous(it.insertText) !== null || it.dangerous
      }
    }
  }
  return { items: unique.slice(0, 50) }
}

/**
 * mcp.ts — 各应用自有 MCP 配置的读取、格式统一与安全写入纯函数。
 *
 * 读写直接面向应用白名单配置文件，未托管条目原样保留；返回给渲染层的
 * 密钥字段由 redactJson 清空，写回时留空字段沿用原配置里的值。
 * 路径与字段对照 cc-switch 最新 mcp 模块及各应用用户文档。
 */
import { dirname, join } from 'node:path'
import type {
  AgentAdapter, AgentMcpEntry, AgentMcpListResult,
} from './contracts'
import { isSecretKey, redactJson } from './live'
import { mergeJsonConfig, mergeYamlConfig, tomlValue } from './merge'

export interface McpFsDeps {
  existsSync(path: string): boolean
  readFileSync(path: string, encoding: BufferEncoding): string
}

export type McpDialect = 'claude' | 'codex' | 'gemini' | 'opencode'

export interface McpTarget {
  path: string
  format: 'json' | 'toml' | 'yaml'
  keyPath: string[]
  dialect: McpDialect
}

const record = (value: unknown): Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

/** 各应用 MCP 配置位置（与应用适配器 configPaths 同一目录，均为白名单根内路径） */
export function resolveMcpTarget(adapter: AgentAdapter, exists: (path: string) => boolean): McpTarget | null {
  const first = adapter.configPaths[0]
  switch (adapter.app) {
    case 'claude-code':
      return { path: adapter.configPaths[1] || join(dirname(first), '.claude.json'), format: 'json', keyPath: ['mcpServers'], dialect: 'claude' }
    case 'claude-desktop':
      return { path: first, format: 'json', keyPath: ['mcpServers'], dialect: 'claude' }
    case 'codex':
      return { path: first, format: 'toml', keyPath: ['mcp_servers'], dialect: 'codex' }
    case 'gemini-cli':
      return { path: first, format: 'json', keyPath: ['mcpServers'], dialect: 'gemini' }
    case 'grok-build':
      return { path: first, format: 'toml', keyPath: ['mcp_servers'], dialect: 'codex' }
    case 'opencode': {
      const path = adapter.configPaths.find(candidate => exists(candidate)) || first
      return { path, format: 'json', keyPath: ['mcp'], dialect: 'opencode' }
    }
    case 'openclaw':
      return { path: first, format: 'json', keyPath: ['mcpServers'], dialect: 'claude' }
    case 'hermes':
      return { path: first, format: 'yaml', keyPath: ['mcp_servers'], dialect: 'claude' }
    case 'pi':
      return { path: join(dirname(first), 'mcp.json'), format: 'json', keyPath: ['mcpServers'], dialect: 'claude' }
    case 'minimax-code':
      return { path: join(dirname(first), 'mcp.json'), format: 'json', keyPath: ['mcpServers'], dialect: 'claude' }
    case 'zcode': {
      // configPaths[0] = <ZCODE_DIR>/v2/provider_config.json；MCP 在 <ZCODE_DIR>/cli/config.json 的 mcp.servers
      const zcodeDir = dirname(dirname(first))
      return { path: join(zcodeDir, 'cli', 'config.json'), format: 'json', keyPath: ['mcp', 'servers'], dialect: 'claude' }
    }
    default:
      return null
  }
}

/** 去掉 JSON 里的注释与尾逗号（opencode.jsonc） */
function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  let quote = ''
  let mode: 'code' | 'line' | 'block' = 'code'
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const next = text[i + 1]
    if (mode === 'line') { if (ch === '\n') { mode = 'code'; out += ch } ; continue }
    if (mode === 'block') { if (ch === '*' && next === '/') { mode = 'code'; i++ } ; continue }
    if (inString) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i++ }
      else if (ch === quote) inString = false
      continue
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch; out += ch; continue }
    if (ch === '/' && next === '/') { mode = 'line'; i++; continue }
    if (ch === '/' && next === '*') { mode = 'block'; i++; continue }
    out += ch
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

function parseJsonDocument(source: string): Record<string, unknown> {
  if (!source.trim()) return {}
  const parsed = JSON.parse(stripJsonComments(source))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('config root is not a JSON object')
  return parsed as Record<string, unknown>
}

function getPath(root: unknown, keyPath: string[]): unknown {
  let cur: unknown = root
  for (const segment of keyPath) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined
    cur = (cur as Record<string, unknown>)[segment]
  }
  return cur
}

function setPath(root: Record<string, unknown>, keyPath: string[], value: unknown): void {
  let cur = root
  for (let i = 0; i < keyPath.length - 1; i++) {
    const key = keyPath[i]
    const next = cur[key]
    if (!next || typeof next !== 'object' || Array.isArray(next)) cur[key] = {}
    cur = cur[key] as Record<string, unknown>
  }
  cur[keyPath[keyPath.length - 1]] = value
}

/** 轻量 TOML 值解析：字符串 / 数字 / 布尔 / 数组 / 内联表 */
function parseTomlValue(input: string): unknown {
  const text = input.trim()
  let i = 0
  const skipWs = () => { while (i < text.length && /\s/.test(text[i])) i++ }
  const parseString = (): string => {
    const quote = text[i++]
    if (quote === "'") {
      const end = text.indexOf("'", i)
      if (end < 0) throw new Error('Unterminated TOML string')
      const value = text.slice(i, end)
      i = end + 1
      return value
    }
    let raw = '"'
    while (i < text.length) {
      const ch = text[i++]
      if (ch === '\\') { raw += ch + (text[i++] ?? ''); continue }
      raw += ch
      if (ch === '"') break
    }
    return JSON.parse(raw) as string
  }
  const parseValue = (): unknown => {
    skipWs()
    const ch = text[i]
    if (ch === '"' || ch === "'") return parseString()
    if (ch === '[') {
      i++
      const list: unknown[] = []
      while (i < text.length) {
        skipWs()
        if (text[i] === ']') { i++; break }
        list.push(parseValue())
        skipWs()
        if (text[i] === ',') i++
      }
      return list
    }
    if (ch === '{') {
      i++
      const obj: Record<string, unknown> = {}
      while (i < text.length) {
        skipWs()
        if (text[i] === '}') { i++; break }
        const keyStart = i
        while (i < text.length && !/[\s=}]/.test(text[i])) i++
        const key = text.slice(keyStart, i).trim().replace(/^["']|["']$/g, '')
        skipWs()
        if (text[i] === '=') i++
        obj[key] = parseValue()
        skipWs()
        if (text[i] === ',') i++
      }
      return obj
    }
    const start = i
    while (i < text.length && !/[\s,}\]]/.test(text[i])) i++
    const token = text.slice(start, i)
    if (token === 'true') return true
    if (token === 'false') return false
    if (/^[+-]?\d+(?:\.\d+)?$/.test(token)) return Number(token)
    return token
  }
  return parseValue()
}

function valueComplete(text: string): boolean {
  let depth = 0
  let inString = false
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (quote === '"' && ch === '\\') { i++; continue }
      if (ch === quote) inString = false
      continue
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch; continue }
    if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') depth--
  }
  return depth <= 0 && !inString
}

function splitTomlHeader(raw: string): string[] {
  const trimmed = raw.trim().replace(/^\[+|\]+$/g, '').trim()
  const parts: string[] = []
  let current = ''
  let quote = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (quote) {
      if (ch === quote) quote = ''
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '.') { parts.push(current.trim()); current = ''; continue }
    current += ch
  }
  if (current.trim() || !parts.length) parts.push(current.trim())
  return parts
}

function parseTomlMcp(source: string, key: string): Record<string, unknown> {
  const entries: Record<string, unknown> = {}
  const lines = source.split('\n')
  let currentId: string | null = null
  let subPath: string[] = []
  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index].trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const header = /^\[\[?([^\]]+)\]\]?\s*(?:#.*)?$/.exec(trimmed)
    if (header) {
      const path = splitTomlHeader(header[1])
      if (path[0] !== key) { currentId = null; subPath = []; continue }
      if (path.length < 2) { currentId = null; subPath = []; continue }
      currentId = path[1]
      subPath = path.slice(2)
      if (!record(entries[currentId]) || typeof entries[currentId] !== 'object') entries[currentId] = {}
      continue
    }
    if (!currentId) continue
    const pair = /^([A-Za-z0-9_"'.-]+)\s*=\s*(.*)$/.exec(trimmed)
    if (!pair) continue
    let valueText = pair[2]
    while (!valueComplete(valueText) && index + 1 < lines.length) valueText += '\n' + lines[++index]
    const keyName = pair[1].replace(/^["']|["']$/g, '')
    const entry = record(entries[currentId])
    if (subPath.length) {
      let cursor = entry
      for (const segment of subPath) {
        if (!cursor[segment] || typeof cursor[segment] !== 'object' || Array.isArray(cursor[segment])) cursor[segment] = {}
        cursor = cursor[segment] as Record<string, unknown>
      }
      cursor[keyName] = parseTomlValue(valueText)
    } else {
      entry[keyName] = parseTomlValue(valueText)
    }
    entries[currentId] = entry
  }
  return entries
}

/** 仅用于读取 YAML 里 mcp_servers 的块；写入由 mergeYamlConfig 负责。 */
function parseYamlScalar(raw: string): unknown {
  const text = raw.trim()
  if (!text) return ''
  if (text.startsWith('{') || text.startsWith('[')) {
    try { return JSON.parse(text) } catch { /* fallthrough */ }
  }
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) return text.slice(1, -1)
  if (text === 'true') return true
  if (text === 'false') return false
  if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) return Number(text)
  return text
}

function parseYamlMcp(source: string, key: string): Record<string, unknown> {
  const lines = source.split('\n')
  const entries: Record<string, unknown> = {}
  const top = new RegExp(`^${key}:\\s*(?:#.*)?$`)
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (top.test(lines[i])) { start = i + 1; break }
  }
  if (start < 0) return entries

  const block: Array<{ indent: number; text: string }> = []
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || line.trim().startsWith('#')) continue
    const indent = line.search(/\S/)
    if (indent === 0) break
    block.push({ indent, text: line.trim() })
  }
  if (!block.length) return entries
  const baseIndent = block[0].indent

  const parseNode = (index: number, indent: number): { value: unknown; next: number } => {
    if (block[index] && block[index].text.startsWith('-')) {
      const list: unknown[] = []
      while (index < block.length) {
        const item = block[index]
        if (item.indent < indent) break
        if (item.indent > indent) { index++; continue }
        if (!item.text.startsWith('-')) break
        const rest = item.text.slice(1).trim()
        list.push(rest ? parseYamlScalar(rest) : null)
        index++
      }
      return { value: list, next: index }
    }
    const obj: Record<string, unknown> = {}
    while (index < block.length) {
      const item = block[index]
      if (item.indent < indent) break
      if (item.indent > indent) { index++; continue }
      if (item.text.startsWith('-')) break
      const match = /^([^:]+):(?:\s*(.*))?$/.exec(item.text)
      if (!match) { index++; continue }
      const name = match[1].trim().replace(/^["']|["']$/g, '')
      const rest = match[2] || ''
      if (rest.trim()) {
        obj[name] = parseYamlScalar(rest)
        index++
      } else if (index + 1 < block.length && block[index + 1].indent > indent) {
        const nested = parseNode(index + 1, block[index + 1].indent)
        obj[name] = nested.value
        index = nested.next
      } else {
        obj[name] = {}
        index++
      }
    }
    return { value: obj, next: index }
  }
  let cursor = 0
  while (cursor < block.length) {
    const item = block[cursor]
    if (item.indent !== baseIndent) { cursor++; continue }
    const match = /^([^:]+):(?:\s*(.*))?$/.exec(item.text)
    if (!match) { cursor++; continue }
    const id = match[1].trim().replace(/^["']|["']$/g, '')
    const rest = match[2] || ''
    if (rest.trim()) {
      entries[id] = parseYamlScalar(rest)
      cursor++
    } else if (cursor + 1 < block.length && block[cursor + 1].indent > baseIndent) {
      const nested = parseNode(cursor + 1, block[cursor + 1].indent)
      entries[id] = nested.value
      cursor = nested.next
    } else {
      entries[id] = {}
      cursor++
    }
  }
  return entries
}

function readRawMap(target: McpTarget, source: string): Record<string, unknown> {
  if (!source.trim()) return {}
  if (target.format === 'json') {
    const doc = parseJsonDocument(source)
    return record(getPath(doc, target.keyPath))
  }
  if (target.format === 'toml') return parseTomlMcp(source, target.keyPath[0])
  return parseYamlMcp(source, target.keyPath[0])
}

/** 各应用原始条目 → 统一展示 spec（type/command/args/env 或 url/headers） */
function toUnified(dialect: McpDialect, raw: unknown): Record<string, unknown> {
  const input = record(raw)
  const out: Record<string, unknown> = { ...input }
  delete out.id
  delete out.name
  if (dialect === 'codex') {
    const httpHeaders = record(out.http_headers)
    if (Object.keys(httpHeaders).length) out.headers = httpHeaders
    delete out.http_headers
    out.type = out.url ? 'http' : 'stdio'
    return out
  }
  if (dialect === 'gemini') {
    if (out.httpUrl) { out.type = 'http'; out.url = out.httpUrl; delete out.httpUrl }
    else if (out.url && !out.command) out.type = out.type === 'sse' ? 'sse' : 'http'
    else out.type = 'stdio'
    return out
  }
  if (dialect === 'opencode') {
    if (out.type === 'remote' || (!out.command && out.url)) {
      return { type: 'http', url: out.url || '', headers: record(out.headers), ...(out.enabled === false ? { enabled: false } : {}) }
    }
    const command = Array.isArray(out.command) ? out.command.map(String) : (typeof out.command === 'string' ? [out.command] : [])
    return {
      type: 'stdio',
      command: command[0] || '',
      args: Array.isArray(out.command) ? command.slice(1) : (Array.isArray(out.args) ? out.args.map(String) : []),
      env: record(out.environment ?? out.env),
      ...(out.enabled === false ? { enabled: false } : {}),
    }
  }
  if (!out.type) out.type = out.url ? 'http' : 'stdio'
  return out
}

/** 统一 spec → 各应用原生条目 */
function fromUnified(dialect: McpDialect, specInput: unknown): Record<string, unknown> {
  const spec = record(specInput)
  const clean: Record<string, unknown> = { ...spec }
  delete clean.id
  delete clean.name
  if (dialect === 'codex') {
    const out: Record<string, unknown> = {}
    if (spec.type === 'http' || spec.type === 'sse') {
      if (spec.url) out.url = spec.url
      const headers = record(spec.headers)
      if (Object.keys(headers).length) {
        out.http_headers = {}
        for (const [k, v] of Object.entries(headers)) (out.http_headers as Record<string, string>)[k] = String(v)
      }
    } else {
      if (spec.command) out.command = spec.command
      if (Array.isArray(spec.args) && spec.args.length) out.args = spec.args.map(String)
      const env = record(spec.env)
      if (Object.keys(env).length) {
        out.env = {}
        for (const [k, v] of Object.entries(env)) (out.env as Record<string, string>)[k] = String(v)
      }
      if (spec.cwd) out.cwd = spec.cwd
    }
    return out
  }
  if (dialect === 'gemini') {
    const out: Record<string, unknown> = {}
    if (spec.type === 'http') {
      if (spec.url) out.httpUrl = spec.url
      const headers = record(spec.headers)
      if (Object.keys(headers).length) {
        out.headers = {}
        for (const [k, v] of Object.entries(headers)) (out.headers as Record<string, string>)[k] = String(v)
      }
    } else if (spec.type === 'sse') {
      if (spec.url) out.url = spec.url
    } else {
      if (spec.command) out.command = spec.command
      if (Array.isArray(spec.args) && spec.args.length) out.args = spec.args.map(String)
      const env = record(spec.env)
      if (Object.keys(env).length) {
        out.env = {}
        for (const [k, v] of Object.entries(env)) (out.env as Record<string, string>)[k] = String(v)
      }
    }
    out.timeout = typeof spec.timeout === 'number' ? spec.timeout : 60000
    return out
  }
  if (dialect === 'opencode') {
    if (spec.type === 'http' || spec.type === 'sse') {
      return { type: 'remote', url: spec.url || '', headers: record(spec.headers), enabled: spec.enabled !== false }
    }
    const command = [String(spec.command || ''), ...(Array.isArray(spec.args) ? spec.args.map(String) : [])]
    return { type: 'local', command, environment: record(spec.env), enabled: spec.enabled !== false }
  }
  if (!clean.type) clean.type = clean.url ? 'http' : 'stdio'
  return clean
}

/** MCP 里 env / headers 这类容器下的字符串值一律按密钥处理 */
const SECRET_CONTAINER_KEY = /^(?:env|environment|headers|http_headers)$/i

/** 渲染层读取 MCP 条目：除通用密钥键外，env / headers 下的值也清空 */
function redactMcpSpec(spec: Record<string, unknown>): { data: Record<string, unknown>; hasSecret: boolean } {
  const clean = redactJson(spec)
  let hit = clean.redacted
  const walk = (node: unknown, inSecret: boolean): unknown => {
    if (Array.isArray(node)) return node.map(child => walk(child, inSecret))
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      const secret = inSecret || SECRET_CONTAINER_KEY.test(key)
      if (secret && typeof child === 'string' && child) {
        out[key] = ''
        hit = true
      } else {
        out[key] = walk(child, secret)
      }
    }
    return out
  }
  return { data: record(walk(clean.data, false)), hasSecret: hit }
}

/** 留空的密钥字段沿用原配置值，避免编辑脱敏条目后把原密钥覆盖成空串 */
function preserveSecretValues(next: unknown, previous: unknown, inSecret = false): void {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return
  const target = next as Record<string, unknown>
  const prev = record(previous)
  for (const key of Object.keys(target)) {
    const secret = inSecret || SECRET_CONTAINER_KEY.test(key)
    const value = target[key]
    if (typeof value === 'string') {
      if (value === '' && (secret || isSecretKey(key)) && typeof prev[key] === 'string' && prev[key] !== '') target[key] = prev[key]
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      preserveSecretValues(value, prev[key], secret)
    }
  }
}

export function readMcpEntries(adapter: AgentAdapter, deps: McpFsDeps): AgentMcpListResult {
  const target = resolveMcpTarget(adapter, deps.existsSync)
  if (!target) return { app: adapter.app, path: null, exists: false, entries: [] }
  if (!deps.existsSync(target.path)) return { app: adapter.app, path: target.path, exists: false, entries: [] }
  const raw = readRawMap(target, deps.readFileSync(target.path, 'utf-8'))
  const entries: AgentMcpEntry[] = []
  for (const [id, item] of Object.entries(raw)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const unified = toUnified(target.dialect, item)
    const clean = redactMcpSpec(unified)
    entries.push({ id, spec: clean.data, hasSecret: clean.hasSecret })
  }
  entries.sort((a, b) => a.id.localeCompare(b.id))
  return { app: adapter.app, path: target.path, exists: true, entries }
}

/** 删除 TOML 中属于指定 id 的 [key.id] / [key.id.*] 表段 */
function removeTomlTables(source: string, key: string, ids: Set<string>): string {
  const lines = source.split('\n')
  const out: string[] = []
  let skipping = false
  for (const line of lines) {
    const trimmed = line.trim()
    const header = /^\[\[?([^\]]+)\]\]?\s*(?:#.*)?$/.exec(trimmed)
    if (header) {
      const path = splitTomlHeader(header[1])
      skipping = path[0] === key && path.length >= 2 && ids.has(path[1])
    }
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

/** 把 put/remove 应用到现有配置文本，返回新文本 */
export function mergeMcpConfig(
  adapter: AgentAdapter,
  source: string,
  input: { put?: Record<string, unknown>; remove?: string[] },
  exists: (path: string) => boolean,
): string {
  const target = resolveMcpTarget(adapter, exists)
  if (!target) throw new Error('该应用暂不支持 MCP 配置')
  const removeIds = new Set((input.remove || []).filter(id => /^[A-Za-z0-9_-]+$/.test(id)))
  const putInput = record(input.put)
  for (const [id, spec] of Object.entries(putInput)) {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid MCP server id: ${id}`)
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error(`Invalid MCP server spec: ${id}`)
  }
  const currentRaw = readRawMap(target, source)
  const putRaw: Record<string, unknown> = {}
  for (const [id, spec] of Object.entries(putInput)) {
    const converted = fromUnified(target.dialect, spec)
    preserveSecretValues(converted, currentRaw[id])
    putRaw[id] = converted
  }

  if (target.format === 'json') {
    const doc = source.trim() ? parseJsonDocument(source) : {}
    const existingMap = record(getPath(doc, target.keyPath))
    const merged: Record<string, unknown> = { ...existingMap }
    for (const id of removeIds) delete merged[id]
    Object.assign(merged, putRaw)
    setPath(doc, target.keyPath, merged)
    // parseJsonDocument 已兼容 jsonc；先用序列化文本喂给 mergeJsonConfig，避免它直接 JSON.parse 注释失败
    const cleanSource = source.trim() ? JSON.stringify(doc, null, 2) + '\n' : ''
    return mergeJsonConfig(cleanSource, { [target.keyPath[0]]: doc[target.keyPath[0]] })
  }
  if (target.format === 'toml') {
    const key = target.keyPath[0]
    const replaceIds = new Set([...removeIds, ...Object.keys(putRaw)])
    if (!replaceIds.size) return source
    // 先移除要改写/删除的条目整段（含已有子表），再按规范表头追加；
    // 避免已有 [mcp_servers.<id>.env] 子表与新内联 env 同时存在导致 TOML 重复定义。
    let out = removeTomlTables(source, key, replaceIds).replace(/\s+$/, '')
    for (const [id, spec] of Object.entries(putRaw)) {
      if (out) out += '\n\n'
      out += `[${key}.${id}]\n`
      const lines: string[] = []
      for (const [field, value] of Object.entries(record(spec))) {
        const fieldKey = /^[A-Za-z0-9_-]+$/.test(field) ? field : JSON.stringify(field)
        lines.push(`${fieldKey} = ${tomlValue(value)}`)
      }
      out += lines.join('\n')
    }
    return out ? out + '\n' : ''
  }
  // YAML：保留未触及条目（含原有字段），写回整个 mcp_servers 顶层键
  const merged: Record<string, unknown> = { ...currentRaw }
  for (const id of removeIds) delete merged[id]
  for (const [id, spec] of Object.entries(putRaw)) {
    const prev = record(currentRaw[id])
    if (spec && typeof spec === 'object') merged[id] = { ...prev, ...(spec as Record<string, unknown>) }
  }
  return mergeYamlConfig(source, { [target.keyPath[0]]: merged })
}
